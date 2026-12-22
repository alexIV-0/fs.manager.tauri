// Камера ¾ (design Д1, Д5, Д7) — чистая математика без three.js: где камера и куда смотрит в
// момент `time`. Формула образца (`den_live.html`, кадр):
//   азимут = azimuth + (sin(t·0,05)·0,05 + sin(t·0,019)·0,03) · sway · (1 + шторм·(stormFactor − 1));
//   расстояние = distance · (1 − толчок · kick.zoom);
//   взгляд по высоте = середина объекта · (1 − follow) + цель · follow;
//   камера = (x + sin(аз)·R, взгляд + height + sin(t·0,07)·0,2·sway, z + cos(аз)·R), смотрит на
//   (x, взгляд, z); x, z — цель + lookOffset + сдвиг «держать в кадре» (`fit`) вдоль x.
// Всё — функция аргументов: один `time` — одна камера (ролик повторяем).

import type { Vec3, World3DCameraV1 } from './types';

export type CameraPose = { position: Vec3; look: Vec3; fov: number };

/** Покачивание азимута образца, рад (без множителя). */
export function swayAzimuth(time: number): number {
	return Math.sin(time * 0.05) * 0.05 + Math.sin(time * 0.019) * 0.03;
}

/** Покачивание высоты образца (без множителя). */
export function swayHeight(time: number): number {
	return Math.sin(time * 0.07) * 0.2;
}

/**
 * Поза камеры. `target` — точка взгляда цели (у графика — x, z живой свечи и высота цены, за
 * которой следить), `restY` — середина объекта по высоте; `lookY` — уже сглаженная высота взгляда
 * (живой режим), если хозяин её дал; `storm`, `kick` — 0…1; `fit` — сдвиг вдоль x, чтобы держать
 * часть в кадре.
 */
export function cameraPose(
	cam: World3DCameraV1,
	target: Vec3,
	restY: number,
	time: number,
	opts: { storm?: number; kick?: number; fit?: number; lookY?: number } = {},
): CameraPose {
	const storm = opts.storm ?? 0;
	const kick = opts.kick ?? 0;
	const t = Number.isFinite(time) ? time : 0;
	const az = cam.azimuth + swayAzimuth(t) * cam.sway.amount * (1 + storm * (cam.sway.stormFactor - 1));
	const r = cam.distance * (1 - kick * cam.kick.zoom);
	const lookY = (opts.lookY ?? restY * (1 - cam.follow) + target[1] * cam.follow) + cam.lookOffset[1];
	const x = target[0] + cam.lookOffset[0] + (opts.fit ?? 0);
	const z = target[2] + cam.lookOffset[2];
	return {
		position: [x + Math.sin(az) * r, lookY + cam.height + swayHeight(t) * cam.sway.amount, z + Math.cos(az) * r],
		look: [x, lookY, z],
		fov: cam.fov,
	};
}

/** Высота взгляда без сглаживания — её живой режим догоняет (`dampTo`). */
export const lookHeight = (cam: World3DCameraV1, targetY: number, restY: number) => restY * (1 - cam.follow) + targetY * cam.follow;

/** Экспоненциальное приближение к цели: `rate` в 1/с, `dtMs` — шаг часов. */
export function dampTo(from: number, to: number, rate: number, dtMs: number): number {
	if (!(dtMs > 0) || !Number.isFinite(from)) return to;
	return to + (from - to) * Math.exp((-rate * dtMs) / 1000);
}
