// src/Utils/hwaccel.ts
//
// Аппаратное ускорение энкода: что умеет ЭТА машина и как это ложится в аргументы.
// Замеры, решения и грабли — `ideasAndTest/HWACCEL_PLAN.md`.
//
// ── Правило, ради которого модуль вообще существует ──────────────────────────
//
// **Настройка хранит намерение, энкодер выбирает машина.** В `options.json` лежит
// `hw: true` («этому шагу железо разрешено»), а `h264_nvenc` / `h264_videotoolbox` /
// `libx264` подставляется в момент запуска по пробе. Флоу собирают на одной машине, а
// исполняют на другой — записанный в файл `h264_nvenc` приехал бы на мак и упал бы на
// «Unknown encoder». По той же причине отсутствие пробы (не загрузилась, машина без
// железа) — не ошибка, а тихий откат на CPU.
//
// ── Почему модуль без импортов Tauri ─────────────────────────────────────────
//
// Его тянет `ffmpegCaps.ts`, а тот бандлится esbuild'ом внутрь каждого плагина. Тип
// `HwCaps` берём из биндингов через `import type` (стирается компилятором дочиста, в
// бандл не попадает), а IPC-половина вынесена в `hwCapsLoad.ts`.
//
// ── Почему возможности передаются аргументом, а не берутся из модуля ─────────
//
// Хранилище ниже (`setHwCaps`/`getHwCaps`) живёт ТОЛЬКО в realm'е приложения. У плагина
// своя копия этого модуля внутри бандла, и её `caps` навсегда остались бы `null` —
// аппаратный путь молча не включался бы никогда, а выглядело бы это как «галочка не
// работает». Поэтому `pickHwEncoder` и `buildEncodeArgs` требуют caps ЯВНО: приложение
// кладёт их в `ctx.hwCaps` (`processItem`), плагин передаёт оттуда.

import type { HwCaps, HwEncoder } from '@/bindings';

export type { HwCaps, HwEncoder };

// ── Хранилище возможностей ───────────────────────────────────────────────────

let caps: HwCaps | null = null;

/** Кладёт результат пробы. Зовёт приложение (`startProcessing`, окно настроек ноды). */
export function setHwCaps(next: HwCaps | null): void {
	caps = next;
}

/** Возможности машины или `null`, если проба ещё не приезжала. Синхронно — его зовёт
 *  `buildEncodeArgs` из плагина, где ждать промис негде. */
export function getHwCaps(): HwCaps | null {
	return caps;
}

// ── Выбор энкодера ───────────────────────────────────────────────────────────

/**
 * Аппаратный энкодер под наш codec-id или `null`.
 *
 * Альфа отсекается здесь, а не в вызывающем коде: ни NVENC, ни VideoToolbox, ни QSV
 * альфу не несут вовсе, и «ускорить кеинг» означало бы отдать наружу непрозрачный
 * файл — то есть тихо испортить результат вместо честного отказа. Hap, ProRes и DNxHD
 * не проходят по другой причине: аппаратных энкодеров для них нет ни у кого, и в
 * `HwEncoder.codec` они не появятся.
 */
export function pickHwEncoder(codec: string, wantAlpha: boolean, from: HwCaps | null): HwEncoder | null {
	if (!from || wantAlpha) return null;
	if (codec !== 'h264' && codec !== 'h265') return null;
	return from.encoders.find((e) => e.codec === codec) ?? null;
}

/** Есть ли у машины хоть один аппаратный энкодер (для показа галочки в UI). */
export function hwEncodeAvailable(from: HwCaps | null): boolean {
	return Boolean(from && from.encoders.length > 0);
}

// ── Перевод настроек в аргументы ─────────────────────────────────────────────

/**
 * `preset` x264 → пресет NVENC (`p1` быстрый … `p7` качественный).
 *
 * Один в один шкалы не ложатся: у x264 девять ступеней, у nvenc семь, и «medium» у них
 * про разное. Держим соответствие по СМЫСЛУ (край шкалы → край шкалы), чтобы включение
 * железа не переворачивало выбор пользователя «быстро» в «медленно».
 */
const NVENC_PRESETS: Record<string, string> = {
	ultrafast: 'p1', superfast: 'p1', veryfast: 'p2', faster: 'p3', fast: 'p4',
	medium: 'p4', slow: 'p5', slower: 'p6', veryslow: 'p7',
};

/** Пресеты QSV повторяют имена x264, но их семь — крайние сводим к соседним. */
const QSV_PRESETS: Record<string, string> = {
	ultrafast: 'veryfast', superfast: 'veryfast', veryfast: 'veryfast', faster: 'faster',
	fast: 'fast', medium: 'medium', slow: 'slow', slower: 'slower', veryslow: 'veryslow',
};

/**
 * Битрейт для энкодеров БЕЗ индекса качества (`h264_videotoolbox` на Intel-маке:
 * `qscale not available for encoder. Use -b:v bitrate instead`).
 *
 * Разрешения кадра здесь нет и быть не может — `buildEncodeArgs` его не видит, — поэтому
 * шкала грубая и намеренно щедрая: hw-энкод применяется к промежуточным файлам, где
 * лишние мегабиты дешевле артефактов. Точное значение задаётся полем `hwBitrateMbps`.
 */
export const HW_DEFAULT_BITRATE_MBPS = 12;

export interface HwQualityInput {
	/** crf из настроек: шкала 0–51, меньше = лучше. */
	crf: number;
	/** preset из настроек (имена x264). */
	preset: string;
	/** Явный битрейт для энкодеров без индекса качества. */
	bitrateMbps?: number;
}

/**
 * Аргументы `-c:v …` для аппаратного энкодера.
 *
 * Режим качества берётся из пробы (`quality_mode`), а не угадывается по имени: у
 * VideoToolbox он разный на Apple Silicon и на Intel, и таблица здесь врала бы на
 * половине маков.
 */
export function buildHwEncodeArgs(hw: HwEncoder, q: HwQualityInput): string[] {
	const out: string[] = ['-c:v', hw.id];
	const crf = Math.max(0, Math.min(51, Math.round(q.crf)));

	switch (hw.backend) {
		case 'cuda':
			out.push('-preset', NVENC_PRESETS[q.preset] ?? 'p4');
			break;
		case 'qsv':
			out.push('-preset', QSV_PRESETS[q.preset] ?? 'medium');
			break;
	}

	switch (hw.quality_mode) {
		case 'cq':
			// nvenc требует `-b:v 0`, иначе `-cq` работает как потолок, а не как цель.
			if (hw.backend === 'cuda') out.push('-rc', 'vbr', '-cq', String(crf), '-b:v', '0');
			else if (hw.backend === 'qsv') out.push('-global_quality', String(crf));
			else out.push('-q:v', String(vtQuality(crf)));
			break;
		case 'qp':
			if (hw.backend === 'amf') out.push('-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf));
			else out.push('-qp', String(crf));
			break;
		case 'bitrate':
			out.push('-b:v', `${Math.max(1, Math.round(q.bitrateMbps ?? HW_DEFAULT_BITRATE_MBPS))}M`);
			break;
	}
	return out;
}

/** crf (0 лучший … 51 худший) → шкала VideoToolbox `-q:v` (1 худший … 100 лучший). */
function vtQuality(crf: number): number {
	return Math.max(10, Math.min(100, Math.round(100 - crf * 1.6)));
}
