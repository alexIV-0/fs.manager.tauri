// Валидация видео под режим VK (ffprobe). НЕ конвертируем — только гейт.
//   video  → мягко (есть видеопоток, ≤2 GB)
//   clip/both → 9:16 (±допуск), ≤3 мин, ≤100 MB

import type { MachineContext } from '../../kit/plugin/define';

// Сервисы приходят параметром из ctx точки входа через границу модуля —
// у файла не остаётся собственного состояния, плагин кэшируется.

export type PostMode = 'video' | 'clip' | 'both';

export interface CheckResult {
	ok: boolean;
	reason?: string;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export async function videoCheck(file: string, mode: PostMode, ctx: MachineContext['machine']): Promise<CheckResult> {
	const { ffmpeg, fs } = ctx;
	let size = 0;
	try {
		size = (await fs.stat(file)).size;
	} catch {}

	let info: Awaited<ReturnType<typeof ffmpeg.getInfo>>;
	try {
		info = await ffmpeg.getInfo(file);
	} catch (e) {
		return { ok: false, reason: 'ffprobe не смог прочитать файл: ' + String(e) };
	}

	if (!info.hasVideo) return { ok: false, reason: 'нет видеопотока' };

	if (mode === 'video') {
		if (size > 2 * GB) return { ok: false, reason: `видео > 2 ГБ (${Math.round(size / MB)} МБ)` };
		return { ok: true };
	}

	// clip / both
	if (size > 100 * MB) return { ok: false, reason: `клип > 100 МБ (${Math.round(size / MB)} МБ)` };
	if (info.durationInSeconds > 180) return { ok: false, reason: `клип > 3 мин (${Math.round(info.durationInSeconds)} с)` };
	// Стороны кадра, а не потока: вертикальный ролик с телефона лежит в файле как
	// 1920×1080 + поворот 90°, и по сторонам потока проверка его отклоняла.
	const w = info.displayWidth || info.width;
	const h = info.displayHeight || info.height;
	if (!w || !h) return { ok: false, reason: 'не определились размеры кадра' };
	const ratio = w / h;
	const target = 9 / 16;
	if (Math.abs(ratio - target) > 0.03) {
		return { ok: false, reason: `клип не 9:16 (${w}×${h})` };
	}
	return { ok: true };
}
