// Видеослой следует такту (design Д6): `<video muted loop>` играет сам, сцена держит его у
// времени такта по модулю длины ролика — поправка скорости ±2 % при расхождении больше
// 40 мс, перемотка при расхождении больше 0,5 с. Звук видео идёт через PCM по номеру
// сэмпла (Д5), так что расхождение картинки ролика с его звуком = расхождение `<video>`
// с тактом.

export const NUDGE_SEC = 0.04;
export const SEEK_SEC = 0.5;
export const NUDGE_RATE = 0.02;

/** Расхождение `current − target` на круге длины `loop` в (−loop/2, loop/2]. */
export function loopDrift(current: number, target: number, loop: number): number {
	let d = (current - target) % loop;
	if (d > loop / 2) d -= loop;
	if (d <= -loop / 2) d += loop;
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

export interface VideoFollower {
	/** Подтянуть ролик к такту `n`; вернуть расхождение в мс (со знаком, «+» — ролик впереди). */
	follow(n: number): number;
	seeks(): number;
	stalls(): number;
	/** Отдаёт ли ролик кадр (есть данные текущего кадра). */
	hasFrame(): boolean;
}

export function createVideoFollower(video: HTMLVideoElement, fps: number, loopSec: number): VideoFollower {
	let seeks = 0;
	let stalls = 0;
	let lastTime = -1;
	return {
		follow(n) {
			const target = (n / fps) % loopSec;
			const current = video.currentTime;
			if (!video.seeking && current === lastTime && !video.paused) stalls++;
			lastTime = current;
			const action = followAction(current, target, loopSec);
			if (action.kind === 'seek') {
				if (!video.seeking) {
					video.currentTime = action.to;
					seeks++;
				}
				video.playbackRate = 1;
			} else if (video.playbackRate !== action.rate) {
				video.playbackRate = action.rate;
			}
			if (video.paused) void video.play().catch(() => {});
			return loopDrift(current, target, loopSec) * 1000;
		},
		seeks: () => seeks,
		stalls: () => stalls,
		hasFrame: () => video.readyState >= 2,
	};
}
