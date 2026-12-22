// `<video>` видеослоя (design Д6): элемент `muted` играет сам только картинку (звук видео идёт
// через `audio()` сцены, Д5), сцена держит его у времени такта — поправка скорости ±2 % при
// расхождении больше 40 мс, перемотка при расхождении больше 0,5 с. Тот же приём, что в прототипе
// окна эфира (`src/STREAM_WIN/videoFollow.ts`), — копия: плагину нельзя импортировать из `src/`.

export const NUDGE_SEC = 0.04;
export const SEEK_SEC = 0.5;
export const NUDGE_RATE = 0.02;

/** Расхождение `current − target` на круге длины `loop` в (−loop/2, loop/2]; без круга — `Infinity`. */
export function loopDrift(current: number, target: number, loop: number): number {
	let d = current - target;
	if (Number.isFinite(loop) && loop > 0) {
		d %= loop;
		if (d > loop / 2) d -= loop;
		if (d <= -loop / 2) d += loop;
	}
	return d;
}

export type FollowAction = { kind: 'seek'; to: number } | { kind: 'rate'; rate: number };

/** Что сделать с `<video>`, чтобы он догнал время такта. */
export function followAction(current: number, target: number, loop: number): FollowAction {
	const d = loopDrift(current, target, loop);
	if (Math.abs(d) > SEEK_SEC) return { kind: 'seek', to: target };
	if (d > NUDGE_SEC) return { kind: 'rate', rate: 1 - NUDGE_RATE };
	if (d < -NUDGE_SEC) return { kind: 'rate', rate: 1 + NUDGE_RATE };
	return { kind: 'rate', rate: 1 };
}

/**
 * Живой режим: подтянуть ролик к `target` (с); `loop` — длина круга или `Infinity`. `beforeSeek` —
 * перед перемоткой (сцена запоминает кадр, чтобы не показать чёрный, пока ролик ищет).
 */
export function followVideo(video: HTMLVideoElement, target: number, loop: number, beforeSeek?: () => void): void {
	const action = followAction(video.currentTime, target, loop);
	if (action.kind === 'seek') {
		if (!video.seeking) {
			beforeSeek?.();
			video.currentTime = action.to;
		}
		if (video.playbackRate !== 1) video.playbackRate = 1;
	} else if (video.playbackRate !== action.rate) {
		video.playbackRate = action.rate;
	}
	if (video.paused) void video.play()?.catch?.(() => {});
}

/**
 * Ждать событие элемента: `true` — пришло одно из `ok` (или `already()` уже верно), `false` —
 * ошибка элемента или `timeoutMs`.
 */
export function waitMedia(el: HTMLMediaElement, ok: string[], already: () => boolean, timeoutMs: number): Promise<boolean> {
	if (already()) return Promise.resolve(true);
	return new Promise((resolve) => {
		const done = (value: boolean) => {
			clearTimeout(timer);
			for (const name of ok) el.removeEventListener(name, onOk);
			el.removeEventListener('error', onError);
			resolve(value);
		};
		const onOk = () => done(true);
		const onError = () => done(false);
		const timer = setTimeout(() => done(already()), timeoutMs);
		for (const name of ok) el.addEventListener(name, onOk);
		el.addEventListener('error', onError);
	});
}

/** Офлайн-рендер: поставить ролик точно на `to` (с) и дождаться кадра. */
export async function seekExact(video: HTMLVideoElement, to: number, frameSec: number): Promise<boolean> {
	if (!video.paused) video.pause();
	if (!video.seeking && Math.abs(video.currentTime - to) <= frameSec / 4 && video.readyState >= 2) return true;
	const seeked = waitMedia(video, ['seeked'], () => false, 5000);
	video.currentTime = to;
	const okSeek = await seeked;
	return okSeek && (video.readyState >= 2 || (await waitMedia(video, ['loadeddata', 'canplay'], () => video.readyState >= 2, 5000)));
}
