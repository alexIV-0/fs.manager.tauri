// Картинка или видео фона и переднего плана (переделка 2026-12-18, задача 9.5). Файл — ссылка
// (`LayerFileRef`), адрес даёт хозяин (`env.fileUrl`); сайт отдаёт его со своего адреса, поэтому
// `crossOrigin = 'anonymous'`: картинка с чужого адреса без CORS «испортила» бы холст — ролик из
// него не собрать.
//
// Картинка или видео — по адресу (`data:`, расширение), иначе по заголовку ответа (GET, тело не
// качаем), иначе пробуем как картинку, потом как видео.
//
// Видео всегда без звука и по кругу:
//   - живой режим — играет само (`play`), кадр — текущий;
//   - ролик — на паузе; `seekVideo` перематывает к `t mod длительность` и ждёт `seeked` и
//     готовый кадр. Хозяин ждёт это (`LayerInstance.prepare`) перед `draw` — `draw` остаётся
//     синхронным и рисует кадр, который зависит только от `t`.
// Хозяин без `document` (внеэкранный холст в воркере) видео не откроет — файл пропускается с
// предупреждением, график рисуется.

/** Что рисовать: источник кадра для `drawImage` и его размер. */
export type MediaFrame = { source: CanvasImageSource; width: number; height: number };

export type MediaKind = 'image' | 'video';

export type LoadedMedia =
	| ({ kind: 'image' } & MediaFrame)
	| { kind: 'video'; el: HTMLVideoElement; duration: number };

/** Ждать открытия видео не дольше, мс. */
const OPEN_TIMEOUT_MS = 30_000;
/** Ждать перемотки видео не дольше, мс: битый файл не вешает сборку ролика. */
const SEEK_TIMEOUT_MS = 5_000;
/** Видео уже стоит на нужном кадре, если отличие меньше, с. */
const SAME_TIME = 1e-3;
/** HAVE_CURRENT_DATA: кадр текущего времени готов. */
const HAVE_CURRENT_DATA = 2;

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv|mkv)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

/** Картинка или видео по адресу и, если не понять, по заголовку ответа; не понять — null. */
export async function mediaKindOf(url: string): Promise<MediaKind | null> {
	const data = /^data:(image|video)\//i.exec(url);
	if (data) return data[1].toLowerCase() as MediaKind;
	let pathname = url;
	try {
		pathname = new URL(url, 'http://localhost/').pathname;
	} catch {
		/* адрес как есть */
	}
	if (VIDEO_EXT.test(pathname)) return 'video';
	if (IMAGE_EXT.test(pathname)) return 'image';
	if (/^(blob|data):/i.test(url)) return null;
	const g = globalThis as { fetch?: typeof fetch; AbortController?: typeof AbortController };
	if (typeof g.fetch !== 'function') return null;
	const ac = typeof g.AbortController === 'function' ? new g.AbortController() : null;
	try {
		const res = await g.fetch(url, { signal: ac?.signal });
		const type = (res.headers?.get?.('content-type') ?? '').toLowerCase();
		return type.startsWith('video/') ? 'video' : type.startsWith('image/') ? 'image' : null;
	} catch {
		return null;
	} finally {
		// Нужен только заголовок: тело (возможно, большое видео) не качаем.
		ac?.abort();
	}
}

/** Картинка: Image в окне, ImageBitmap во внеэкранном холсте. */
async function openImage(url: string): Promise<LoadedMedia> {
	const g = globalThis as { Image?: typeof Image; createImageBitmap?: typeof createImageBitmap; fetch?: typeof fetch };
	if (typeof g.Image === 'function') {
		const img = new g.Image();
		img.crossOrigin = 'anonymous';
		const loaded = new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(new Error('файл не открылся как картинка'));
		});
		img.src = url;
		await loaded;
		return { kind: 'image', source: img, width: img.naturalWidth, height: img.naturalHeight };
	}
	if (typeof g.createImageBitmap === 'function' && typeof g.fetch === 'function') {
		const res = await g.fetch(url);
		if (!res.ok) throw new Error(`ответ ${res.status}`);
		const bitmap = await g.createImageBitmap(await res.blob());
		return { kind: 'image', source: bitmap, width: bitmap.width, height: bitmap.height };
	}
	throw new Error('у хозяина нет способа открыть картинку');
}

/** Ждать событие элемента (или ошибку, или таймаут). */
function waitFor(el: HTMLVideoElement, event: string, timeoutMs: number, errorText: string | null): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = (err?: Error) => {
			if (timer !== undefined) clearTimeout(timer);
			el.removeEventListener(event, ok);
			el.removeEventListener('error', bad);
			if (err) reject(err);
			else resolve();
		};
		const ok = () => finish();
		const bad = () => finish(errorText === null ? undefined : new Error(errorText));
		el.addEventListener(event, ok);
		el.addEventListener('error', bad);
		timer = setTimeout(() => finish(errorText === null ? undefined : new Error(`${errorText} (нет ответа за ${Math.round(timeoutMs / 1000)} с)`)), timeoutMs);
	});
}

/** Видео без звука, по кругу, на паузе; открыто, когда готов первый кадр. */
async function openVideo(url: string): Promise<LoadedMedia> {
	const doc = (globalThis as { document?: Document }).document;
	if (!doc || typeof doc.createElement !== 'function') throw new Error('у хозяина нет видео (нет document)');
	const el = doc.createElement('video');
	el.crossOrigin = 'anonymous';
	el.muted = true;
	el.loop = true;
	el.playsInline = true;
	el.preload = 'auto';
	// Атрибуты — для правил автовоспроизведения (без звука и внутри страницы).
	el.setAttribute?.('muted', '');
	el.setAttribute?.('playsinline', '');
	const ready = waitFor(el, 'loadeddata', OPEN_TIMEOUT_MS, 'файл не открылся как видео');
	el.src = url;
	try {
		await ready;
	} catch (e) {
		closeMedia({ kind: 'video', el, duration: 0 });
		throw e;
	}
	return { kind: 'video', el, duration: el.duration };
}

/** Открыть файл по адресу хозяина: картинка или видео. */
export async function openMedia(url: string): Promise<LoadedMedia> {
	const kind = await mediaKindOf(url);
	if (kind === 'video') return openVideo(url);
	if (kind === 'image') return openImage(url);
	try {
		return await openImage(url);
	} catch (imageError) {
		try {
			return await openVideo(url);
		} catch {
			throw imageError;
		}
	}
}

/** Кадр для рисования: картинка — всегда; видео — когда кадр текущего времени готов. */
export function frameOf(m: LoadedMedia | null): MediaFrame | null {
	if (!m) return null;
	if (m.kind === 'image') return m;
	const el = m.el;
	if (!(el.readyState >= HAVE_CURRENT_DATA) || !(el.videoWidth > 0) || !(el.videoHeight > 0)) return null;
	return { source: el, width: el.videoWidth, height: el.videoHeight };
}

/** Время видео для момента ролика `t`, с: по кругу. */
export function videoTimeAt(m: LoadedMedia, t: number): number {
	if (m.kind !== 'video') return 0;
	const d = Number.isFinite(m.el.duration) && m.el.duration > 0 ? m.el.duration : m.duration;
	if (!(d > 0) || !Number.isFinite(d) || !Number.isFinite(t)) return 0;
	return ((t % d) + d) % d;
}

/**
 * Ролик: видео на паузе — к `t mod длительность`; ждём `seeked` и готовый кадр. Уже на месте —
 * сразу. Битый файл не вешает сборку: ждём не дольше `SEEK_TIMEOUT_MS`.
 */
export async function seekVideo(m: LoadedMedia, t: number): Promise<void> {
	if (m.kind !== 'video') return;
	const el = m.el;
	if (!el.paused) el.pause();
	const target = videoTimeAt(m, t);
	if (!el.seeking && Math.abs(el.currentTime - target) < SAME_TIME && el.readyState >= HAVE_CURRENT_DATA) return;
	const seeked = waitFor(el, 'seeked', SEEK_TIMEOUT_MS, null);
	el.currentTime = target;
	await seeked;
	// После `seeked` кадр обычно уже готов; нет — ждём, пока браузер его декодирует.
	if (el.readyState < HAVE_CURRENT_DATA) await waitFor(el, 'canplay', SEEK_TIMEOUT_MS, null);
}

/**
 * Предпросмотр ролика без `prepare` (хозяин рисует кадры, не дожидаясь перемотки): видео
 * догоняет `t` само, без ожидания. При сборке ролика `prepare` уже поставил видео на место — здесь
 * ничего не происходит.
 */
export function nudgeVideo(m: LoadedMedia, t: number): void {
	if (m.kind !== 'video') return;
	const el = m.el;
	if (el.seeking) return;
	const target = videoTimeAt(m, t);
	if (Math.abs(el.currentTime - target) < 1 / 60) return;
	if (!el.paused) el.pause();
	el.currentTime = target;
}

/** Живой режим — видео играет по кругу; ролик — стоит (кадр ставит `seekVideo`). */
export function setPlaying(m: LoadedMedia | null, playing: boolean): void {
	if (!m || m.kind !== 'video') return;
	const el = m.el;
	if (playing) {
		if (!el.paused) return;
		el.loop = true;
		const p = el.play?.();
		// Браузер может отказать (правила автовоспроизведения) или прервать паузой — не ошибка кадра.
		if (p && typeof p.catch === 'function') p.catch(() => {});
	} else if (!el.paused) {
		el.pause();
	}
}

/** Отпустить файл: видео — остановить и отцепить адрес, картинку-ImageBitmap — закрыть. */
export function closeMedia(m: LoadedMedia | null): void {
	if (!m) return;
	if (m.kind === 'video') {
		const el = m.el;
		try {
			el.pause?.();
			el.removeAttribute?.('src');
			el.load?.();
		} catch {
			/* элемент уже отпущен */
		}
		return;
	}
	const source = m.source as { close?: () => void };
	if (typeof ImageBitmap !== 'undefined' && m.source instanceof ImageBitmap) source.close?.();
}
