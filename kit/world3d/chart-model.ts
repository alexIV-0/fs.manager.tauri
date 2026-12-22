// Модель кадра объекта `chart` (design Д8): что рисовать в этом кадре. Строит её хозяин данных
// (плагин `chart`, `plugins-dev/chart/world.ts`), движок только рисует. Здесь же — раскладка
// объекта без three.js (цена → высота, где линии цен и ярлык): ею пользуются и движок, и 2D
// поверх (подписи цен по проекциям точек). Координаты — локальные объекта: живая свеча на x = 0
// (плюс отставание ленты), лента уходит в −x, пол — y = 0, свечи — в плоскости z = 0.

import type { ChartObjectProps } from './defaults';
import { hash, noise } from './noise';

export type ChartCandle3d = {
	o: number;
	h: number;
	l: number;
	c: number;
	/** Объём свечи (для столбиков на полу, задача 4а.2); нет — столбика нет. */
	v?: number;
	/** Зерно свечи по времени открытия (`seedOf`) — для воска (4а.3): потёки и дрожание пламени; ставит хозяин, только когда воск включён. */
	seed?: number;
};

/**
 * Объём в 3D (add-chart-3d 4а.2): столбики на полу под свечами, цвет свечи, высота — доля объёма окна.
 * `intensity` 0…1 — непрозрачность (1 в стиле = непрозрачность 0,44 образца при 50 %), `height` 0…1 — какая доля
 * высоты шкалы приходится на свечу с наибольшим объёмом окна. Нет (`null`) — объём выключен, кадр как без него.
 */
export type ChartVolume3d = { intensity: number; height: number };

/** Непрозрачность столбика объёма по насыщенности стиля: 50 % → 0,22 образца (`M.volBull`). */
export const CHART_VOLUME_OPACITY = 0.44;
/** Наибольшая высота столбика — доля высоты шкалы (`height`), не больше: столбики не закрывают свечи. */
export const CHART_VOLUME_MAX_HEIGHT = 0.5;

/**
 * Восковые свечи в 3D (add-chart-3d 4а.3): тело — восковой цилиндр цвета свечи с долей воска (`tone` 0…0,85), пламя —
 * верхняя тень, потёки — нижняя. Пламя и ореол — функция времени кадра и зерна (`chartFlame`): тот же момент — тот же
 * кадр, в обратном порядке тоже. `time` — секунды (ролик — `t`, живой режим — `now / 1000`), `seed` — зерно экземпляра
 * (из id объекта: два графика в сцене дрожат по-разному), `forming` — живой режим (формирующаяся свеча дрожит сильнее).
 * `flameColor` — `null`, когда пламя цвета свечи (`flameColorBy: 'candle'`). Нет (`null` / `undefined`) — обычные свечи,
 * кадр тот же, что до воска.
 */
export type ChartWax3d = {
	tone: number;
	flameColor: string | null;
	/** Ореол пламени 0…1 (`flameGlow` / 100). */
	glow: number;
	/** Дрожание 0…1 (`flicker` / 100). */
	flicker: number;
	drips: boolean;
	time: number;
	seed: number;
	forming: boolean;
};

/**
 * Дрожание пламени в момент `time` по зерну свечи: `sway` — качание кончика в долях высоты (−0,35…0,35 при `amp` = 1),
 * `width` — множитель ширины (1 ± 0,2), `breath` — «дыхание» 0…1 (высота и яркость ореола). Те же формулы, что у плоского
 * вида (`plugins-dev/chart/render/wax.ts`): гладкий шум, без скачков — от кадра к кадру меняется только пламя.
 */
export function chartFlame(seed: number, time: number, amp: number): { sway: number; width: number; breath: number } {
	const a = Math.min(1, Math.max(0, Number.isFinite(amp) ? amp : 0));
	const t = Number.isFinite(time) ? time : 0;
	return {
		sway: a * 0.35 * (noise(seed, t * 3.1) * 2 - 1),
		width: 1 + a * 0.2 * (noise(seed ^ 0x51ed27, t * 4.7) * 2 - 1),
		breath: noise(seed ^ 0x2c1b3c, t * 6.3),
	};
}

/**
 * Линия, область и комета в 3D (add-chart-3d 4а.4): лента по ценам закрытия окна в плоскости свечей (z = 0) — той же
 * толщины по Катмуллу–Рому, что линии индикаторов, со свечением (втрое шире, свет без покрытия). Область — та же лента
 * с полупрозрачной заливкой от ленты до пола (`fill`). Комета — хвост по последним `tail` окна (ярче и толще к голове),
 * ядро и ореол на последней цене, искры назад вдоль хвоста (`sparks`, 0…24) — функция `time` и зерна `seed` (из id
 * объекта): тот же момент — тот же кадр. `color` — цвет ленты (кометы — уже решённый: свой или по движению). Нет (`null` /
 * `undefined`) — ленты нет, кадр тот же, что до задачи.
 */
export type ChartRibbon3d = {
	kind: 'line' | 'area' | 'comet';
	color: string;
	/** Половина толщины ленты, мировые единицы. */
	half: number;
	/** Непрозрачность заливки к полу 0…1 (0 — заливки нет). */
	fill: number;
	/** Комета: доля окна под хвостом 0…1. */
	tail: number;
	/** Комета: искр за головой 0…24. */
	sparks: number;
	/** Секунды кадра (ролик — `t`, живой режим — `now / 1000`): пульс головы и фазы искр. */
	time: number;
	seed: number;
};

/**
 * Искра кометы № `k` в момент `time`: `phase` 0…1 (0 — у головы, 1 — край досягаемости), `sideY` / `sideZ` — разброс
 * вбок в плоскости и в глубину, в толщинах ленты × 6 (формулы плоского вида — `drawComet`, зерно — экземпляра). Функция
 * времени и зерна: фаза растёт линейно со скоростью искры и перескакивает с 1 на 0 у края досягаемости — там искра уже
 * погасла (яркость и радиус падают до нуля с фазой, у головы она вспыхивает внутри ореола головы), скачка не видно.
 */
export function chartSparkAt(seed: number, time: number, k: number): { phase: number; sideY: number; sideZ: number } {
	const rate = 0.6 + 0.8 * hash(seed ^ 0x07, k);
	const phase = (((Number.isFinite(time) ? time : 0) * rate + hash(seed ^ 0x0b, k)) % 1 + 1) % 1;
	const spread = (h: number) => (h - 0.5) * 6 * phase;
	return { phase, sideY: spread(hash(seed ^ 0x0d, k)), sideZ: spread(hash(seed ^ 0x11, k)) };
}

/** Точка линии по слоту свечи: `null` — точки нет (ряда ещё нет или разрыв). */
export type ChartPoint3d = number | null;

/**
 * Линии индикаторов объекта `chart` (add-chart-3d 6.2): значения по слотам окна — та же длина, что `candles`
 * (короткий ряд смыкается по последней свечи). Числа — те же, что в плоском виде и у `signals()` слоя; цвета,
 * толщина и вид полосы — поля стиля хозяина. Считает хозяин (`plugins-dev/chart/world.ts`), движок только рисует.
 */
export type ChartLines3d = {
	/** Быстрая и медленная средняя (EMA). */
	fast: readonly ChartPoint3d[];
	slow: readonly ChartPoint3d[];
	/** Полоса Боллинджера: верх и низ. */
	upper: readonly ChartPoint3d[];
	lower: readonly ChartPoint3d[];
	fastColor: string;
	slowColor: string;
	/** Цвет полосы; при сжатии хозяин уже смешал его с янтарным. */
	bandColor: string;
	squeeze: boolean;
	/** Пульс сжатия 0…1 (нет сжатия или часов — 0): кромки и заливка ярче. */
	pulse: number;
	/** Половина толщины лент средних и кромок полосы, мировые единицы. */
	ribbonHalf: number;
	edgeHalf: number;
	/** Непрозрачность заливки полосы без пульса. */
	fillOpacity: number;
	ema: boolean;
	band: boolean;
	/**
	 * Где рисуется полоса: `curtain` — занавес за свечами (между кромками, плоскостью позади тел);
	 * `floor` — дорожка на полу под свечами (высота полосы становится глубиной).
	 */
	place: 'curtain' | 'floor';
};

export type ChartObjectModel = {
	/** Окно свечей слева направо; последняя — живая (формируется), если `live`. */
	candles: ChartCandle3d[];
	/** Последняя свеча формируется — подсветка и крупнее. */
	live: boolean;
	/** Отставание ленты, шагов: последняя свеча стоит на x = rail · step (0 — на месте). */
	rail: number;
	/** Вырастание последней свечи (0…1, уже со сглаживанием). */
	grow: number;
	/** Масштаб цены (с запасом): низ и верх шкалы. */
	range: { lo: number; hi: number };
	/** Цена, за которой следует взгляд камеры (по высоте). */
	focus: number;
	/** Цвета роста и падения. */
	up: string;
	down: string;
	/** Цены линий сетки. */
	grid: number[];
	/** Тренд для свечения пола и «настроения»: −1…1 (0 — нет). */
	trend: number;
	/** Линии индикаторов; нет или обе выключены — не рисуются. */
	lines?: ChartLines3d | null;
	/** «Шторм» рынка 0…1 (сглаженный): покачивание камеры сильнее (`camera.sway.stormFactor`); нет — 0. */
	storm?: number;
	/** Объём столбиками на полу (4а.2); нет или `null` — без столбиков, кадр тот же, что до объёма. */
	volume?: ChartVolume3d | null;
	/** Восковые свечи (4а.3); нет или `null` — обычные свечи, кадр тот же, что до воска. */
	wax?: ChartWax3d | null;
	/** Линия, область или комета вместо свечей (4а.4); нет или `null` — кадр тот же, что до задачи. */
	ribbon?: ChartRibbon3d | null;
};

/** Правый край линий цен, место подписей и ярлыка цены — числа образца. */
export const CHART_GRID_RIGHT = 1.3;
export const CHART_LABEL_X = CHART_GRID_RIGHT + 0.1;
export const CHART_GRID_Z = -0.5;
export const CHART_TAG_X = 0.45;

/** Цена → высота над полом (как `Yc` образца: ниже 0,04 и выше 1,3 высоты шкалы — не уходит). */
export function chartPriceY(p: Pick<ChartObjectProps, 'base' | 'height'>, range: { lo: number; hi: number }, price: number): number {
	const span = range.hi - range.lo;
	const k = span > 0 && Number.isFinite(span) ? (price - range.lo) / span : 0.5;
	const y = p.base + k * p.height;
	return Math.min(p.base + p.height * 1.3, Math.max(0.04, Number.isFinite(y) ? y : p.base));
}

/** X живой свечи (с отставанием ленты). */
export const chartLiveX = (p: Pick<ChartObjectProps, 'step'>, rail: number) => rail * p.step;

/** Левый край линий цен: дальше всех свечей окна. */
export const chartGridLeft = (p: Pick<ChartObjectProps, 'step'>, n: number) => -Math.max(1, n) * p.step - 2;

/** Середина объекта по высоте — куда смотрит камера, когда не следует за ценой. */
export const chartMidY = (p: Pick<ChartObjectProps, 'base' | 'height'>) => p.base + p.height * 0.5;

/** «Круглый» шаг линий цен — как у образца: около пяти линий на шкалу. */
export function chartGridStep(span: number): number {
	if (!(span > 0) || !Number.isFinite(span)) return 1;
	const raw = span / 5;
	const p = 10 ** Math.floor(Math.log10(raw));
	const m = raw / p;
	return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

/** Цены линий сетки по шкале (не больше 14). */
export function chartGridPrices(range: { lo: number; hi: number }): number[] {
	const step = chartGridStep(range.hi - range.lo);
	const out: number[] = [];
	for (let i = Math.ceil(range.lo / step); i * step <= range.hi + step * 0.01 && out.length < 14; i++) out.push(i * step);
	return out;
}
