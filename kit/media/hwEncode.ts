// Чистый выбор аппаратного энкодера и аргументы ffmpeg. Никакого IPC и модульного
// состояния: возможности машины передаёт хозяин аргументом. Приложение реэкспортирует
// функции из src/Utils/hwaccel.ts, а плагины v2 собирают этот модуль внутрь run.js.

/** Структурный минимум пробы; сгенерированный bindings.HwCaps содержит ещё сведения для UI. */
export type HwCaps = { encoders: HwEncoder[] };
export type HwQualityMode = 'cq' | 'qp' | 'bitrate';
export type HwEncoder = { id: string; codec: string; backend: string; quality_mode: HwQualityMode };

/** Аппаратный энкодер под codec-id; альфа и отсутствие пробы — откат на CPU. */
export function pickHwEncoder(codec: string, wantAlpha: boolean, from: HwCaps | null): HwEncoder | null {
	if (!from || wantAlpha) return null;
	if (codec !== 'h264' && codec !== 'h265') return null;
	return from.encoders.find((e) => e.codec === codec) ?? null;
}

export function hwEncodeAvailable(from: HwCaps | null): boolean {
	return Boolean(from && from.encoders.length > 0);
}

const NVENC_PRESETS: Record<string, string> = {
	ultrafast: 'p1', superfast: 'p1', veryfast: 'p2', faster: 'p3', fast: 'p4',
	medium: 'p4', slow: 'p5', slower: 'p6', veryslow: 'p7',
};
const QSV_PRESETS: Record<string, string> = {
	ultrafast: 'veryfast', superfast: 'veryfast', veryfast: 'veryfast', faster: 'faster',
	fast: 'fast', medium: 'medium', slow: 'slow', slower: 'slower', veryslow: 'veryslow',
};

export const HW_DEFAULT_BITRATE_MBPS = 12;

export interface HwQualityInput {
	crf: number;
	preset: string;
	bitrateMbps?: number;
}

/** Аргументы `-c:v …`; режим качества приходит из живой пробы, не угадывается по имени. */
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

/** crf (0 лучший … 51 худший) → VideoToolbox `-q:v` (1 худший … 100 лучший). */
function vtQuality(crf: number): number {
	return Math.max(10, Math.min(100, Math.round(100 - crf * 1.6)));
}
