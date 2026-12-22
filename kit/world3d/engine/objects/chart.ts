// Объект `chart` (design Д8): свечи «лак» (скруглённый куб, MeshPhysicalMaterial), тени-цилиндры,
// живая свеча (свечение 0,7, ×1,12), вырастание новой, лента, линии цен и линия текущей цены.
// Числа и материалы — как у образца (`den_live.html`). Данные — `ChartObjectModel` от хозяина
// на каждый кадр; здесь ни времени, ни случайности.
//
// Линии индикаторов (add-chart-3d 6.2): ленты EMA у тел свечей, полоса Боллинджера — занавес плоскостью
// позади тел или дорожка на полу, кромки полосы — ленты потоньше; всё из `ChartLines3d` хозяина.
//
// Объём в 3D (задача 4а.2): столбики на полу под свечами — цвет свечи, полупрозрачные, высота — доля объёма окна
// (`model.volume`, числа образца `volGeo` / `volBull`: основание на полу, ширина 0,9 тела, непрозрачность 0,22
// при 50 %); выключен — объекта нет в кадре, вызовов столько же, сколько до объёма.
//
// Восковые свечи (задача 4а.3, вид `wax`): тело — капсула цвета свечи с долей воска, сверху оплывший край
// и лунка (градиент по высоте), фитиль, пламя — тело вращения капли высотой с верхнюю тень, ядро — та же капля
// у́же и ниже, ореол — билборд лицом к камере, свет без покрытия (прибавляет цвет, альфу не трогает); потёки —
// 1–3 тонких капсулы с каплей по боку тела и ниже него, до минимума. Пламя и ореол — `chartFlame` по времени
// кадра и зерну свечи (модель кадра), от кадра к кадру меняется только пламя. Всё из `model.wax`; его нет —
// объект рисует свечи и вызовов столько же, сколько до воска.
//
// Линия, область, комета (задача 4а.4): вместо свечей — лента по ценам закрытия окна в плоскости z = 0 (той же толщины
// по Катмуллу–Рому, что линии индикаторов), втрое широкое свечение (свет без покрытия) и, для области, занавес от ленты
// до пола. Комета — хвост по последним `tail` окна, ярче и толще к голове, ядро на последней цене, ореол и искры —
// билборды света (общий меш с ореолами пламени); искры — функция времени кадра и зерна экземпляра. Ничто из этого не
// пишет глубину: порядок прозрачных задан `renderOrder`, от кадра к кадру один и тот же. Индикаторы — как в плоском
// виде: сами по себе, при включённых переключателях.
//
// Вызовов отрисовки на кадр: тела и тени роста и падения (4 `InstancedMesh`), живая свеча и её
// тень, линии цен (1 `InstancedMesh`), линия цены, линии индикаторов (5 лент, по вызову на прогон); с объёмом —
// ещё 2 `InstancedMesh` (столбики роста и падения); с воском вместо свечей — тела роста и падения, живая, потёки,
// капли, фитили, пламя, ядро, ореол (9); линия — свечение и лента (2) и занавес области (1); комета — хвост, свечение,
// ядро, ореол и искры одним мешем (4).

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CHART_GRID_RIGHT, CHART_GRID_Z, CHART_VOLUME_MAX_HEIGHT, CHART_VOLUME_OPACITY, chartFlame, chartGridLeft, chartLiveX, chartMidY, chartPriceY, chartSparkAt, type ChartCandle3d, type ChartLines3d, type ChartObjectModel, type ChartRibbon3d } from '../../chart-model';
import { hash } from '../../noise';
import { glowTexture, textureCanvas } from '../textures';
import type { ChartObjectProps } from '../../defaults';
import { normalizeChartProps } from '../../normalize';
import type { Vec3, World3DObjectV1 } from '../../types';
import type { WorldObject3d } from '../registry';

/** Свечей в окне не больше (поле «Свечей на экране» — до 300). */
const CAPACITY = 640;
const MAX_GRID = 14;

const isModel = (m: unknown): m is ChartObjectModel =>
	!!m && typeof m === 'object' && Array.isArray((m as ChartObjectModel).candles) && typeof (m as ChartObjectModel).range === 'object';

// ─── Линии индикаторов ────────────────────────────────────────────────────────────────────────

/** Точек сплайна на отрезок между свечами (образец: `spline(pts, 8)`). */
const LINE_SEG = 8;
/** Точек ленты не больше: окно свечей × отрезок. */
const LINE_MAX = CAPACITY * LINE_SEG;
/** Где стоят линии позади плоскости свечей (z = 0), в долях ширины свечи: средние — у тел, полоса — за ними. */
const EMA_Z = -0.03 / 0.27;
const BAND_Z = -0.2 / 0.27;
/** Полоса не выходит за рамку графика с этим запасом, мировые единицы (образец: `yb`). */
const BAND_MARGIN = 0.25;
/** Полоса на полу: над плоскостью пола (свечение пола — 0,01); глубина дорожки — высота полосы × это. */
const FLOOR_Y = 0.012;
const FLOOR_DEPTH = 1.5;
/** Непрозрачность образца: ленты EMA, кромки полосы и их прибавка при пульсе. */
const EMA_OPACITY = 0.8;
const EDGE_OPACITY = 0.45;
const EDGE_PULSE = 0.45;
const FILL_PULSE = 0.06 / 0.045;
/** Столбики объёма: над плоскостью пола (как `v.vol.position.y = .006` образца; свечение пола — 0,01), ширина — доля тела. */
const VOL_Y = 0.006;
const VOL_WIDTH = 0.9;

// ─── Восковые свечи ──────────────────────────────────────────────────────────────────────────────

/** Цвет воска, к которому подмешивается цвет свечи (`WAX` плоского вида). */
const WAX = new THREE.Color('#f3e6c8');
/** Оплывший край светлее тела на столько (`rim` плоского вида: тело + 22 % белого); тело — тот же цвет темнее градиентом. */
const WAX_RIM = 0.22;
/** Потёк темнее тела на столько (`drip` плоского вида: тело − 18 %). */
const WAX_DRIP_DARK = 0.82;
/** Верхняя тень короче (мировые единицы) — не пламя, а тлеющий уголёк (в плоском — 1,5 пикселя шкалы). */
const FLAME_MIN = 0.03;
/** Нижняя тень короче (мировые единицы) — потёков нет (в плоском — 0,5 пикселя). */
const DRIP_MIN = 0.016;
/** Потёков на свечу не больше. */
const MAX_DRIPS = 3;
/** Фитиль: длина и ширина в долях ширины тела (`wickLen`, `wickW` плоского вида). */
const WICK_LEN = 0.32;
const WICK_W = 0.09;
/** Ядро пламени — та же капля у́же и ниже (нижняя половина капли плоского вида). */
const CORE_W = 0.55;
const CORE_H = 0.6;
/** Цвет фитиля (`WICK` плоского вида). */
const WICK = 0x2a2018;
/** Пламя: профиль капли плоского вида (`flamePath`) — радиус и высота в долях ширины и высоты пламени, от основания к кончику. */
const FLAME_PROFILE = [
	[0, 0],
	[0.3, 0.02],
	[0.46, 0.1],
	[0.5, 0.24],
	[0.43, 0.44],
	[0.28, 0.63],
	[0.12, 0.84],
	[0, 1],
].map(([x, y]) => new THREE.Vector2(x, y));

// ─── Линия, область, комета ─────────────────────────────────────────────────────────────────────

/** Свечение ленты: во столько раз шире ленты и с такой непрозрачностью (широкий «lighter»-штрих кометы плоского вида — 0,18). */
const RIBBON_GLOW_WIDTH = 3;
const RIBBON_GLOW_ALPHA = 0.18;
/** Комета, голова: радиус (мировые единицы) — не меньше этого и 1,6 полных толщин ленты (плоский вид: max(4 px, 3,2 линии)). */
const COMET_HEAD_MIN = 0.09;
const COMET_HEAD_PER_LINE = 1.6;
/** Ореол головы — радиус головы × это, с пульсом ± столько (1,3 Гц); ядро — доля радиуса головы; свет ореола. */
const COMET_HALLO = 2.4;
const COMET_PULSE = 0.08;
const COMET_CORE = 0.45;
const COMET_HALLO_LIGHT = 0.8;
/** Искры: летят назад не дальше стольких шагов свечей (плоский вид: 6 слотов); радиус — не меньше (иначе меньше пикселя — мерцают); свет гаснет с фазой. */
const COMET_REACH_STEPS = 6;
const COMET_SPARK_MIN = 0.035;
const COMET_SPARK_LIGHT = 0.7;

/** Ореол всегда лицом к камере: центр и размер — из матрицы экземпляра, поворот объекта и камеры не наклоняют его. */
const BILLBOARD_PROJECT = `
#ifdef USE_INSTANCING
	vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	mvPosition.xy += transformed.xy * vec2( length( instanceMatrix[0].xyz ), length( instanceMatrix[1].xyz ) );
#else
	vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
#endif
	gl_Position = projectionMatrix * mvPosition;
`;

type Paint2d = CanvasRenderingContext2D;

/** Текстура, нарисованная кодом (квадрат `size`), sRGB; без холста (проверки в Node) — `null`. */
function painted(size: number, draw: (ctx: Paint2d, size: number) => void): THREE.CanvasTexture | null {
	const c = textureCanvas(size);
	if (!c) return null;
	draw(c.ctx as Paint2d, size);
	const t = new THREE.CanvasTexture(c.canvas as HTMLCanvasElement);
	t.colorSpace = THREE.SRGBColorSpace;
	return t;
}

/**
 * Градиент по высоте воскового тела (умножает цвет материала — цвет оплывшего края): тело темнее, у верха —
 * сам край (светлый), самая верхушка — лунка у фитиля (тёмная). Цвета стопов — во сколько раз темнее края.
 */
function waxShadeTexture(): THREE.CanvasTexture | null {
	return painted(16, (ctx, size) => {
		const g = ctx.createLinearGradient(0, size, 0, 0);
		g.addColorStop(0, '#c4c4c4');
		g.addColorStop(0.12, '#d2d2d2');
		g.addColorStop(0.86, '#d2d2d2');
		g.addColorStop(0.94, '#ffffff');
		g.addColorStop(0.985, '#9a9a9a');
		g.addColorStop(1, '#9a9a9a');
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, size, size);
	});
}

/** Ядро пламени по высоте: основание белое, к середине кремовое, к кончику — прозрачно (цвет пламени виден снаружи и у кончика). */
function coreShadeTexture(): THREE.CanvasTexture | null {
	return painted(16, (ctx, size) => {
		const g = ctx.createLinearGradient(0, size, 0, 0);
		g.addColorStop(0, 'rgba(255, 255, 255, 1)');
		g.addColorStop(0.25, 'rgba(255, 246, 200, 0.95)');
		g.addColorStop(0.6, 'rgba(255, 220, 120, 0.3)');
		g.addColorStop(1, 'rgba(255, 220, 120, 0)');
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, size, size);
	});
}

/**
 * Ореол — свет, а не покрытие: прибавляется только цвет, альфа пикселя остаётся альфой поверхностей под ореолом
 * (то же правило, что у свечения сцены и пятна пола). Цвет уже умножен на альфу (`premultipliedAlpha` у материалов мира).
 */
function lightOnly(m: THREE.Material): void {
	m.blending = THREE.CustomBlending;
	m.blendEquation = THREE.AddEquation;
	m.blendSrc = THREE.OneFactor;
	m.blendDst = THREE.OneFactor;
	m.blendEquationAlpha = THREE.AddEquation;
	m.blendSrcAlpha = THREE.ZeroFactor;
	m.blendDstAlpha = THREE.OneFactor;
}

type LineMesh = { mesh: THREE.Mesh; geo: THREE.BufferGeometry; pos: Float32Array; mat: THREE.MeshBasicMaterial };

/** Лента: буфер на `LINE_MAX` пар вершин и индексы четырёхугольников между соседними парами; рисуется группами — по прогону. */
function createLine(): LineMesh {
	const pos = new Float32Array(LINE_MAX * 6);
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	const idx: number[] = [];
	for (let i = 0; i < LINE_MAX - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
	geo.setIndex(idx);
	const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false });
	// Лист без толщины — одним вызовом (иначе three.js рисует прозрачную двустороннюю поверхность дважды:
	// сначала изнанку, потом лицо).
	mat.forceSinglePass = true;
	// Материал — массив из одного: так three.js рисует ленту по группам геометрии (прогон за прогоном); с одним
	// материалом группы игнорируются и рисовался бы весь индексный буфер — до пустых вершин в начале координат.
	const mesh = new THREE.Mesh(geo, [mat]);
	mesh.frustumCulled = false;
	mesh.visible = false;
	return { mesh, geo, pos, mat };
}

/** Курсор ленты: пары вершин пишутся подряд; прогон — своя группа геометрии (одна на прогон). */
class LineWriter {
	private v = 0;
	private start = 0;
	/** Нарисованные прогоны. */
	runs = 0;
	readonly line: LineMesh;
	constructor(line: LineMesh) {
		this.line = line;
		line.geo.clearGroups();
	}
	begin(): void {
		this.start = this.v;
	}
	/** Две вершины по бокам точки; места в буфере нет — false. */
	pair(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
		if (this.v >= LINE_MAX) return false;
		this.line.pos.set([ax, ay, az, bx, by, bz], this.v * 6);
		this.v++;
		return true;
	}
	end(): void {
		const n = this.v - this.start;
		if (n < 2) return;
		this.line.geo.addGroup(this.start * 6, (n - 1) * 6, 0);
		this.runs++;
	}
	/** Записать буфер; за записанными индексами рисовать нечего. true — есть что рисовать. */
	finish(): boolean {
		this.line.geo.attributes.position.needsUpdate = true;
		this.line.geo.setDrawRange(0, Math.max(0, (this.v - 1) * 6));
		return this.runs > 0;
	}
}

type GlowMesh = { mesh: THREE.Mesh; geo: THREE.BufferGeometry; pos: Float32Array; col: Float32Array; mat: THREE.MeshBasicMaterial };

/**
 * Лента с цветом вершин (альфа меняется вдоль — хвост кометы, занавес области к полу): буфер на `LINE_MAX` пар вершин
 * (позиция и rgba) и индексы четырёхугольников; рисуется группами — по прогону. Как `createLine`, но с альфой вершин.
 */
function createGlow(): GlowMesh {
	const pos = new Float32Array(LINE_MAX * 6);
	const col = new Float32Array(LINE_MAX * 8);
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
	const idx: number[] = [];
	for (let i = 0; i < LINE_MAX - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
	geo.setIndex(idx);
	const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false });
	mat.forceSinglePass = true;
	const mesh = new THREE.Mesh(geo, [mat]);
	mesh.frustumCulled = false;
	mesh.visible = false;
	return { mesh, geo, pos, col, mat };
}

/** Писатель ленты с альфой вершин: `alphaA` / `alphaB` — альфа левой и правой вершины следующей пары. */
class GlowWriter {
	private v = 0;
	private start = 0;
	/** Нарисованные прогоны. */
	runs = 0;
	alphaA = 1;
	alphaB = 1;
	constructor(private readonly g: GlowMesh) {
		g.geo.clearGroups();
	}
	begin(): void {
		this.start = this.v;
	}
	pair(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
		if (this.v >= LINE_MAX) return false;
		this.g.pos.set([ax, ay, az, bx, by, bz], this.v * 6);
		this.g.col.set([1, 1, 1, this.alphaA, 1, 1, 1, this.alphaB], this.v * 8);
		this.v++;
		return true;
	}
	end(): void {
		const n = this.v - this.start;
		if (n < 2) return;
		this.g.geo.addGroup(this.start * 6, (n - 1) * 6, 0);
		this.runs++;
	}
	/** Записать буферы; true — есть что рисовать. */
	finish(): boolean {
		this.g.geo.attributes.position.needsUpdate = true;
		this.g.geo.attributes.color.needsUpdate = true;
		this.g.geo.setDrawRange(0, Math.max(0, (this.v - 1) * 6));
		return this.runs > 0;
	}
}

/** Катмулл–Ром: точка кривой p1→p2 (соседи p0, p3; на краях — те же) в доле `t`; следом — её производная (касательная). */
const spline = (p0: number, p1: number, p2: number, p3: number, t: number): number => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
const splineTangent = (p0: number, p1: number, p2: number, p3: number, t: number): number => 0.5 * (p2 - p0 + 2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * t + 3 * (3 * p1 - p0 - 3 * p2 + p3) * t * t);

/** Точка кривой с касательной: `x, a, b` и производные по ним. Вернула false — места нет, прогон брошен. */
type CurvePoint = (x: number, a: number, b: number, tx: number, ta: number, tb: number) => boolean;
/** Что нужно `sampleRuns` от писателя: прогон — `begin` / `end`, пара вершин — `pair`. */
type CurveSink = { begin(): void; pair(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean; end(): void };

/**
 * Прогоны точек `[x, a, b]` через сплайн (две точки — прямой отрезок), `LINE_SEG` точек на отрезок: на каждую
 * точку кривой — `emit`. Прогоны — с `begin` / `end` писателя; не поместившийся в буфер прочь целиком.
 */
function sampleRuns(runs: readonly number[][], w: CurveSink, emit: CurvePoint): void {
	for (const run of runs) {
		const count = run.length / 3;
		if (count < 2) continue;
		w.begin();
		let ok = true;
		if (count === 2) {
			const tx = run[3] - run[0];
			const ta = run[4] - run[1];
			const tb = run[5] - run[2];
			ok = emit(run[0], run[1], run[2], tx, ta, tb) && emit(run[3], run[4], run[5], tx, ta, tb);
		} else {
			const total = (count - 1) * LINE_SEG + 1;
			for (let k = 0; ok && k < total; k++) {
				const seg = Math.min(count - 2, Math.floor(k / LINE_SEG));
				const t = (k - seg * LINE_SEG) / LINE_SEG;
				const i0 = Math.max(0, seg - 1) * 3;
				const i1 = seg * 3;
				const i2 = i1 + 3;
				const i3 = Math.min(count - 1, seg + 2) * 3;
				ok = emit(spline(run[i0], run[i1], run[i2], run[i3], t), spline(run[i0 + 1], run[i1 + 1], run[i2 + 1], run[i3 + 1], t), spline(run[i0 + 2], run[i1 + 2], run[i2 + 2], run[i3 + 2], t), splineTangent(run[i0], run[i1], run[i2], run[i3], t), splineTangent(run[i0 + 1], run[i1 + 1], run[i2 + 1], run[i3 + 1], t), splineTangent(run[i0 + 2], run[i1 + 2], run[i2 + 2], run[i3 + 2], t));
			}
		}
		if (ok) w.end();
	}
}

/** Число из модели (негодное — запасное). */
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** Ряд из модели: не массив — пустой. */
const row = (v: unknown): readonly (number | null)[] => (Array.isArray(v) ? (v as readonly (number | null)[]) : []);
const isPoint = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Прогоны линии по слотам: точки ряда (тот смыкается по последней свече окна), `null` — разрыв.
 * `at` даёт по слоту три координаты; вернула false — точки нет.
 */
function runsOf(values: readonly (number | null)[], n: number, at: (i: number, v: number) => number[] | null): number[][] {
	const off = n - Math.min(n, values.length);
	const runs: number[][] = [];
	let run: number[] = [];
	for (let i = off; i < n; i++) {
		const v = values[i - off];
		const p = isPoint(v) ? at(i, v) : null;
		if (!p) {
			if (run.length) runs.push(run);
			run = [];
			continue;
		}
		run.push(...p);
	}
	if (run.length) runs.push(run);
	return runs;
}

export function createChartObject(): WorldObject3d {
	let props: ChartObjectProps = normalizeChartProps({});
	const group = new THREE.Group();
	group.name = 'chart';

	const bodyGeo = new RoundedBoxGeometry(1, 1, 1, 2, 0.12);
	const wickGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
	const gridGeo = new THREE.BoxGeometry(1, 0.008, 0.008);
	// Столбик объёма: единичный куб с основанием на y = 0 (масштаб по высоте растит его вверх).
	const volGeo = new THREE.BoxGeometry(1, 1, 1);
	volGeo.translate(0, 0.5, 0);
	const lineGeo = new THREE.BoxGeometry(1, 0.009, 0.009);
	lineGeo.translate(-0.5, 0, 0);
	// Воск: капсула (ширина 1, высота 2), потёк — тонкая капсула, капля — шар, пламя и ядро — тело вращения, ореол — квадрат.
	const waxGeo = new THREE.CapsuleGeometry(0.5, 1, 3, 10);
	const dripGeo = new THREE.CapsuleGeometry(0.5, 1, 2, 6);
	const dropGeo = new THREE.SphereGeometry(0.5, 8, 6);
	const flameGeo = new THREE.LatheGeometry(FLAME_PROFILE, 10);
	const haloGeo = new THREE.PlaneGeometry(1, 1);
	const waxShade = waxShadeTexture();
	const coreShade = coreShadeTexture();
	const haloMap = glowTexture();

	const physical = (emissive: number) =>
		new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: props.roughness, metalness: props.metalness, clearcoat: props.clearcoat, clearcoatRoughness: props.clearcoatRoughness, emissive: 0xffffff, emissiveIntensity: emissive });
	const mat = { up: physical(props.emissive), down: physical(props.emissive), liveUp: physical(props.liveEmissive), liveDown: physical(props.liveEmissive) };
	const gridMat = new THREE.MeshBasicMaterial({ color: props.gridColor, transparent: true, opacity: props.gridOpacity, depthWrite: false });
	// Образец: `MeshBasicMaterial({ transparent, opacity: .22, depthWrite: false })`; непрозрачность — из модели кадра.
	const volMat = { up: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: CHART_VOLUME_OPACITY, depthWrite: false }), down: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: CHART_VOLUME_OPACITY, depthWrite: false }) };
	const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
	// Воск: тела — тот же лак, цвет — цвет свечи с долей воска (по кадру); потёки — цвет экземпляра; пламя и ореол — цвет
	// экземпляра (цвет пламени или свечи); ядро — градиент по высоте.
	const waxMat = { up: physical(props.emissive), down: physical(props.emissive), liveUp: physical(props.liveEmissive), liveDown: physical(props.liveEmissive) };
	for (const m of [waxMat.up, waxMat.down, waxMat.liveUp, waxMat.liveDown]) m.map = waxShade;
	const dripMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: props.roughness, metalness: props.metalness, clearcoat: props.clearcoat, clearcoatRoughness: props.clearcoatRoughness, emissive: 0xffffff, emissiveIntensity: props.emissive * WAX_DRIP_DARK });
	const wickMat = new THREE.MeshBasicMaterial({ color: WICK });
	const flameMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, depthWrite: false });
	const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: coreShade, transparent: true, opacity: 1, depthWrite: false });
	const haloMat = new THREE.MeshBasicMaterial({ map: haloMap, color: 0xffffff, transparent: true, opacity: 1, depthWrite: false });
	lightOnly(haloMat);
	haloMat.onBeforeCompile = (shader) => {
		shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', BILLBOARD_PROJECT);
	};
	haloMat.customProgramCacheKey = () => 'chart-halo';

	const instanced = (geo: THREE.BufferGeometry, m: THREE.Material, n: number) => {
		const mesh = new THREE.InstancedMesh(geo, m, n);
		mesh.count = 0;
		mesh.frustumCulled = false;
		mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		group.add(mesh);
		return mesh;
	};
	const bodies = { up: instanced(bodyGeo, mat.up, CAPACITY), down: instanced(bodyGeo, mat.down, CAPACITY) };
	const wicks = { up: instanced(wickGeo, mat.up, CAPACITY), down: instanced(wickGeo, mat.down, CAPACITY) };
	const liveBody = new THREE.Mesh(bodyGeo, mat.liveUp);
	const liveWick = new THREE.Mesh(wickGeo, mat.liveUp);
	group.add(liveBody, liveWick);
	const grid = instanced(gridGeo, gridMat, MAX_GRID);
	const vols = { up: instanced(volGeo, volMat.up, CAPACITY), down: instanced(volGeo, volMat.down, CAPACITY) };
	// Столбики — после линий индикаторов (0) и до свечей (1): ленты и полоса за полупрозрачным столбиком видны,
	// свечи — поверх. (`renderOrder` — число; тройка сортирует прозрачные по нему, потом по удалённости.)
	for (const m of [vols.up, vols.down]) m.renderOrder = 0.5;
	const priceLine = new THREE.Mesh(lineGeo, lineMat);
	group.add(priceLine);
	// Линии индикаторов — порядок отрисовки: заливка полосы, её кромки, медленная и быстрая средняя.
	const bandFill = createLine();
	const bandUp = createLine();
	const bandLo = createLine();
	const emaSlow = createLine();
	const emaFast = createLine();
	const LINES: LineMesh[] = [bandFill, bandUp, bandLo, emaSlow, emaFast];
	for (const l of LINES) group.add(l.mesh);
	// Свечи — последними среди прозрачных (туман «Растворять»): линии за ними рисуются раньше, и сквозь
	// полупрозрачную свечу видно и линию за ней, как пол.
	for (const m of [bodies.up, bodies.down, wicks.up, wicks.down, liveBody, liveWick]) m.renderOrder = 1;
	// Линия, область, комета: занавес области — раньше всех прозрачных (линии индикаторов — поверх него), свечение и лента —
	// после столбиков объёма (0,5), до свечей (1); ядро кометы — с лентой, ореол и искры — общим мешем ореолов (1,3).
	const ribbonCore = createGlow();
	const ribbonGlow = createGlow();
	const areaFill = createGlow();
	lightOnly(ribbonGlow.mat);
	for (const g of [areaFill, ribbonGlow, ribbonCore]) group.add(g.mesh);
	areaFill.mesh.renderOrder = -0.5;
	ribbonGlow.mesh.renderOrder = 0.8;
	ribbonCore.mesh.renderOrder = 0.9;
	areaFill.mesh.name = 'area-fill';
	ribbonGlow.mesh.name = 'ribbon-glow';
	ribbonCore.mesh.name = 'ribbon';
	const cometHeadGeo = new THREE.SphereGeometry(0.5, 12, 8);
	const cometHeadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, depthWrite: false });
	const cometHead = new THREE.Mesh(cometHeadGeo, cometHeadMat);
	cometHead.name = 'comet-head';
	cometHead.renderOrder = 0.95;
	cometHead.visible = false;
	group.add(cometHead);
	const RIBBON_MESHES = [areaFill.mesh, ribbonGlow.mesh, ribbonCore.mesh, cometHead];
	const hideRibbon = () => {
		for (const m of RIBBON_MESHES) m.visible = false;
	};
	hideRibbon();
	// Воск: тела, потёки, фитили — со свечами (1); пламя, ядро и ореол — после них, поверх соседних тел (как второй проход плоского вида).
	const waxBodies = { up: instanced(waxGeo, waxMat.up, CAPACITY), down: instanced(waxGeo, waxMat.down, CAPACITY) };
	const liveWax = new THREE.Mesh(waxGeo, waxMat.liveUp);
	liveWax.visible = false;
	liveWax.renderOrder = 1;
	group.add(liveWax);
	const drips = instanced(dripGeo, dripMat, CAPACITY * MAX_DRIPS);
	const drops = instanced(dropGeo, dripMat, CAPACITY * MAX_DRIPS);
	const wicksWax = instanced(wickGeo, wickMat, CAPACITY);
	const flames = instanced(flameGeo, flameMat, CAPACITY);
	const cores = instanced(flameGeo, coreMat, CAPACITY);
	const halos = instanced(haloGeo, haloMat, CAPACITY);
	for (const m of [waxBodies.up, waxBodies.down, drips, drops, wicksWax]) m.renderOrder = 1;
	flames.renderOrder = 1.1;
	cores.renderOrder = 1.2;
	halos.renderOrder = 1.3;
	// Имена — по ним проверки и хозяин отличают воск от свечей.
	for (const [m, name] of [[waxBodies.up, 'wax-up'], [waxBodies.down, 'wax-down'], [drips, 'wax-drips'], [drops, 'wax-drops'], [wicksWax, 'wax-wicks'], [flames, 'wax-flames'], [cores, 'wax-cores'], [halos, 'wax-halos']] as const) m.name = name;
	liveWax.name = 'wax-live';
	const WAX_MESHES = [waxBodies.up, waxBodies.down, drips, drops, wicksWax, flames, cores, halos];
	const WAX_COLORED = [drips, drops, flames, halos];
	const white = new THREE.Color(0xffffff);
	// Цвета экземпляров — с создания (буфер есть, программа одна с самого начала).
	for (const m of WAX_COLORED) for (let i = 0; i < m.instanceMatrix.count; i++) m.setColorAt(i, white);
	const hideWax = () => {
		for (const m of WAX_MESHES) {
			m.visible = false;
			m.count = 0;
		}
		liveWax.visible = false;
	};
	hideWax();
	/** Цвета воска кадра: тела (и потёки) по цветам роста и падения; пламя — своё или цвета свечи. */
	const waxCol = { key: '', body: { up: new THREE.Color(), down: new THREE.Color() }, drip: { up: new THREE.Color(), down: new THREE.Color() }, flame: { up: new THREE.Color(), down: new THREE.Color() } };
	const setWaxColors = (wax: NonNullable<ChartObjectModel['wax']>, up: string, down: string) => {
		const key = `${up}|${down}|${wax.tone}|${wax.flameColor ?? ''}`;
		if (waxCol.key === key) return;
		waxCol.key = key;
		for (const k of ['up', 'down'] as const) {
			const c = k === 'up' ? up : down;
			waxCol.body[k].set(c).lerp(WAX, wax.tone);
			waxCol.drip[k].copy(waxCol.body[k]).multiplyScalar(WAX_DRIP_DARK);
			waxCol.flame[k].set(wax.flameColor ?? c);
			for (const m of k === 'up' ? [waxMat.up, waxMat.liveUp] : [waxMat.down, waxMat.liveDown]) {
				// Цвет материала — оплывший край (светлее тела); тело — тот же цвет, темнее градиентом текстуры.
				m.color.copy(waxCol.body[k]).lerp(white, WAX_RIM);
				m.emissive.copy(waxCol.body[k]);
			}
		}
	};
	const tilt = new THREE.Quaternion();
	const tmpColor = new THREE.Color();
	const Z_AXIS = new THREE.Vector3(0, 0, 1);
	const putTilted = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, angle: number) => {
		pos.set(x, y, z);
		scl.set(sx, sy, sz);
		tilt.setFromAxisAngle(Z_AXIS, angle);
		m4.compose(pos, tilt, scl);
		mesh.setMatrixAt(i, m4);
	};

	let colors = { up: '', down: '' };
	let last: { model: ChartObjectModel; liveX: number; focusY: number; minY: number; maxY: number; firstX: number } | null = null;
	/** «Шторм» последнего кадра (0…1) — множитель покачивания камеры. */
	let stormNow = 0;

	const hideLines = () => {
		for (const l of LINES) l.mesh.visible = false;
	};

	/** Линии индикаторов кадра (6.2): `n` свечей окна, `rail` — отставание ленты, `Y` — цена → высота. */
	const drawLines = (lines: ChartLines3d | null | undefined, n: number, rail: number, Y: (p: number) => number): void => {
		hideLines();
		if (!lines || !(lines.ema || lines.band)) return;
		const x = (i: number) => (i - (n - 1) + rail) * props.step;
		const pulse = Math.min(1, Math.max(0, num(lines.pulse, 0)));
		if (lines.band) {
			// Полоса не выходит за рамку графика с запасом (образец: `yb`).
			const lo = props.base - BAND_MARGIN;
			const hi = props.base + props.height + BAND_MARGIN;
			const clamp = (p: number) => Math.min(hi, Math.max(lo, Y(p)));
			const upper = row(lines.upper);
			const lower = row(lines.lower);
			const off = n - Math.min(n, upper.length, lower.length);
			const runs: number[][] = [];
			let run: number[] = [];
			for (let i = off; i < n; i++) {
				const u = upper[i - off];
				const l = lower[i - off];
				if (!isPoint(u) || !isPoint(l)) {
					if (run.length) runs.push(run);
					run = [];
					continue;
				}
				run.push(x(i), clamp(u), clamp(l));
			}
			if (run.length) runs.push(run);
			const floor = lines.place === 'floor';
			const z = props.width * BAND_Z;
			// Заливка: занавес — между кромками, плоскостью позади тел; на полу — высота полосы становится глубиной.
			const fill = new LineWriter(bandFill);
			sampleRuns(runs, fill, (px, top, bottom) => {
				if (!floor) return fill.pair(px, top, z, px, bottom, z);
				const half = ((top - bottom) / 2) * FLOOR_DEPTH;
				return fill.pair(px, FLOOR_Y, -half, px, FLOOR_Y, half);
			});
			bandFill.mesh.visible = fill.finish();
			bandFill.mat.color.set(lines.bandColor);
			bandFill.mat.opacity = Math.min(1, Math.max(0, num(lines.fillOpacity, 0.045) * (1 + pulse * FILL_PULSE)));
			// Кромки — ленты той же кривой: верхняя и нижняя; сторона — касательная × «вверх» плоскости.
			const half = Math.max(0, num(lines.edgeHalf, 0.005));
			for (const [line, side] of [
				[bandUp, 1],
				[bandLo, -1],
			] as const) {
				const w = new LineWriter(line);
				sampleRuns(runs, w, (px, top, bottom, tx, ta, tb) => {
					if (!floor) {
						const y = side > 0 ? top : bottom;
						const ty = side > 0 ? ta : tb;
						const len = Math.hypot(tx, ty) || 1;
						const nx = ((-ty / len) * half);
						const ny = ((tx / len) * half);
						return w.pair(px + nx, y + ny, z, px - nx, y - ny, z);
					}
					const d = side * ((top - bottom) / 2) * FLOOR_DEPTH;
					const td = side * ((ta - tb) / 2) * FLOOR_DEPTH;
					const len = Math.hypot(td, tx) || 1;
					const ox = ((-td / len) * half);
					const oz = ((tx / len) * half);
					return w.pair(px + ox, FLOOR_Y, d + oz, px - ox, FLOOR_Y, d - oz);
				});
				line.mesh.visible = w.finish();
				line.mat.color.set(lines.bandColor);
				line.mat.opacity = EDGE_OPACITY + pulse * EDGE_PULSE;
			}
		}
		if (lines.ema) {
			const half = Math.max(0, num(lines.ribbonHalf, 0.0075));
			const z = props.width * EMA_Z;
			const draw = (line: LineMesh, values: readonly (number | null)[], color: string) => {
				const w = new LineWriter(line);
				sampleRuns(runsOf(values, n, (i, v) => [x(i), Y(v), 0]), w, (px, y, _b, tx, ty) => {
					const len = Math.hypot(tx, ty) || 1;
					const nx = ((-ty / len) * half);
					const ny = ((tx / len) * half);
					return w.pair(px + nx, y + ny, z, px - nx, y - ny, z);
				});
				line.mesh.visible = w.finish();
				line.mat.color.set(color);
				line.mat.opacity = EMA_OPACITY;
			};
			// Медленная — под быстрой, как в плоском виде.
			draw(emaSlow, row(lines.slow), lines.slowColor);
			draw(emaFast, row(lines.fast), lines.fastColor);
		}
	};

	const m4 = new THREE.Matrix4();
	const pos = new THREE.Vector3();
	const scl = new THREE.Vector3();
	const rot = new THREE.Quaternion();
	const put = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
		pos.set(x, y, z);
		scl.set(sx, sy, sz);
		m4.compose(pos, rot, scl);
		mesh.setMatrixAt(i, m4);
	};

	const applyMaterials = () => {
		for (const m of [mat.up, mat.down, mat.liveUp, mat.liveDown]) {
			m.roughness = props.roughness;
			m.metalness = props.metalness;
			m.clearcoat = props.clearcoat;
			m.clearcoatRoughness = props.clearcoatRoughness;
		}
		mat.up.emissiveIntensity = mat.down.emissiveIntensity = props.emissive;
		mat.liveUp.emissiveIntensity = mat.liveDown.emissiveIntensity = props.liveEmissive;
		gridMat.color.set(props.gridColor);
		gridMat.opacity = props.gridOpacity;
	};

	const setColors = (up: string, down: string) => {
		if (colors.up === up && colors.down === down) return;
		colors = { up, down };
		for (const [m, c] of [
			[mat.up, up],
			[mat.liveUp, up],
			[mat.down, down],
			[mat.liveDown, down],
		] as const) {
			m.color.set(c);
			m.emissive.set(c);
		}
		volMat.up.color.set(up);
		volMat.down.color.set(down);
	};

	/**
	 * Линия, область, комета (4а.4): лента по ценам закрытия окна (комета — по последним `tail` окна) в плоскости z = 0,
	 * втрое широкое свечение (свет без покрытия) и, для области, занавес от ленты до пола (альфа вершины — высота над
	 * полом, у пола 0). Комета: хвост от прозрачного к яркому (0 → 0,45 на 60 % → 1) и от 0,75 до 1,5 толщины к голове,
	 * ядро на последней цене, ореол с пульсом и искры назад вдоль хвоста — билборды света общего меша ореолов.
	 */
	const drawRibbon = (r: ChartRibbon3d, list: ChartCandle3d[], n: number, rail: number, Y: (p: number) => number, wc: { halo: number }): void => {
		const x = (i: number) => (i - (n - 1) + rail) * props.step;
		const comet = r.kind === 'comet';
		const from = comet ? Math.max(0, n - Math.max(2, Math.round(n * r.tail))) : 0;
		const run: number[] = [];
		for (let i = from; i < n; i++) run.push(x(i), Y(list[i].c), 0);
		const x0 = x(from);
		const x1 = x(n - 1);
		const kAt = (px: number) => (x1 > x0 ? Math.min(1, Math.max(0, (px - x0) / (x1 - x0))) : 1);
		const alphaAt = (k: number) => (comet ? (k < 0.6 ? 0.75 * k : 0.45 + 0.55 * ((k - 0.6) / 0.4)) : 1);
		const halfAt = (k: number) => r.half * (comet ? 0.75 + 0.75 * k : 1);
		const stroke = (g: GlowMesh, width: number, alpha: number) => {
			const w = new GlowWriter(g);
			sampleRuns([run], w, (px, y, _b, tx, ty) => {
				const k = kAt(px);
				const len = Math.hypot(tx, ty) || 1;
				const nx = ((-ty / len) * halfAt(k)) * width;
				const ny = ((tx / len) * halfAt(k)) * width;
				w.alphaA = w.alphaB = alphaAt(k);
				return w.pair(px + nx, y + ny, 0, px - nx, y - ny, 0);
			});
			g.mesh.visible = w.finish();
			g.mat.color.set(r.color);
			g.mat.opacity = alpha;
		};
		if (r.fill > 0) {
			const w = new GlowWriter(areaFill);
			const top = props.base + props.height;
			sampleRuns([run], w, (px, y) => {
				w.alphaA = Math.min(1, Math.max(0, y / top));
				w.alphaB = 0;
				return w.pair(px, y, 0, px, 0, 0);
			});
			areaFill.mesh.visible = w.finish();
			areaFill.mat.color.set(r.color);
			areaFill.mat.opacity = r.fill;
		}
		stroke(ribbonGlow, RIBBON_GLOW_WIDTH, RIBBON_GLOW_ALPHA);
		stroke(ribbonCore, 1, 1);
		if (!comet) return;
		// Голова — на последней цене; назад — к предыдущей точке (одна свеча в окне — вдоль ленты).
		const headX = x(n - 1);
		const headY = Y(list[n - 1].c);
		let dx = n > 1 ? x(n - 2) - headX : -props.step;
		let dy = n > 1 ? Y(list[n - 2].c) - headY : 0;
		const dl = Math.hypot(dx, dy);
		if (dl < 1e-6) {
			dx = -1;
			dy = 0;
		} else {
			dx /= dl;
			dy /= dl;
		}
		const head = Math.max(COMET_HEAD_MIN, COMET_HEAD_PER_LINE * r.half * 2);
		const pulse = 1 + COMET_PULSE * Math.sin(r.time * 6.3);
		cometHead.visible = true;
		cometHead.position.set(headX, headY, 0);
		cometHead.scale.setScalar(2 * head * COMET_CORE);
		cometHeadMat.color.set(r.color).lerp(white, 0.5);
		const haloR = head * COMET_HALLO * pulse;
		halos.setColorAt(wc.halo, tmpColor.copy(cometHeadMat.color).multiplyScalar(COMET_HALLO_LIGHT));
		put(halos, wc.halo++, headX, headY, 0, haloR * 2, haloR * 2, 1);
		// Искры: назад вдоль хвоста до `reach`, с разбросом вбок — в плоскости и в глубину; гаснут и уменьшаются с фазой.
		const line = r.half * 2;
		const reach = COMET_REACH_STEPS * props.step;
		for (let k = 0; k < r.sparks; k++) {
			const sp = chartSparkAt(r.seed, r.time, k);
			const fade = 1 - sp.phase;
			const radius = Math.max(COMET_SPARK_MIN, line * 0.7 * fade);
			halos.setColorAt(wc.halo, tmpColor.copy(cometHeadMat.color).multiplyScalar(COMET_SPARK_LIGHT * fade));
			put(halos, wc.halo++, headX + dx * reach * sp.phase - dy * line * sp.sideY, headY + dy * reach * sp.phase + dx * line * sp.sideY, line * sp.sideZ, radius * 2, radius * 2, 1);
		}
	};

	return {
		group,
		update(obj: World3DObjectV1) {
			props = normalizeChartProps(obj.props);
			applyMaterials();
		},
		frame(model: unknown) {
			const counts = { bu: 0, bd: 0, wu: 0, wd: 0, vu: 0, vd: 0 };
			const wc = { bu: 0, bd: 0, drip: 0, drop: 0, wick: 0, flame: 0, halo: 0 };
			liveBody.visible = liveWick.visible = false;
			hideWax();
			hideRibbon();
			priceLine.visible = false;
			grid.count = 0;
			hideLines();
			stormNow = 0;
			if (!isModel(model) || !model.candles.length) {
				for (const k of ['up', 'down'] as const) bodies[k].count = wicks[k].count = vols[k].count = 0;
				last = null;
				return;
			}
			setColors(model.up, model.down);
			const n = Math.min(model.candles.length, CAPACITY);
			const list = model.candles.slice(-n);
			const range = model.range;
			const Y = (p: number) => chartPriceY(props, range, p);
			// Объём: наибольший объём окна — вся высота `height` (доля шкалы, не больше половины).
			const volume = model.volume && num(model.volume.intensity, 0) > 0 ? model.volume : null;
			let vMax = 0;
			if (volume) for (const c of list) if (typeof c.v === 'number' && Number.isFinite(c.v) && c.v > vMax) vMax = c.v;
			const volHeight = volume ? Math.min(CHART_VOLUME_MAX_HEIGHT, Math.max(0, num(volume.height, 0))) * props.height : 0;
			// Воск: модель кадра с `wax` (вид `wax`); иначе — свечи, как раньше.
			const wax = model.wax && typeof model.wax === 'object' ? model.wax : null;
			if (wax) setWaxColors(wax, model.up, model.down);
			// Линия, область, комета (4а.4): модель кадра с `ribbon`; иначе — свечи или воск.
			const ribbon = model.ribbon && typeof model.ribbon === 'object' && (model.ribbon.kind === 'line' || model.ribbon.kind === 'area' || model.ribbon.kind === 'comet') ? model.ribbon : null;
			volMat.up.opacity = volMat.down.opacity = volume ? CHART_VOLUME_OPACITY * Math.min(1, Math.max(0, num(volume.intensity, 0))) : 0;
			let minY = Infinity;
			let maxY = -Infinity;
			for (let i = 0; i < n; i++) {
				const c = list[i];
				const isLast = i === n - 1;
				const live = isLast && model.live;
				const up = c.c >= c.o;
				// Не 0: вырожденная матрица даёт NaN в нормалях, а свечение (bloom) разносит NaN на весь кадр.
				const g = isLast ? Math.max(1e-3, Math.min(1, model.grow)) : 1;
				const x = (i - (n - 1) + model.rail) * props.step;
				const yo = Y(c.o);
				const yc = Y(c.c);
				const yh = Y(c.h);
				const yl = Y(c.l);
				minY = Math.min(minY, yl);
				maxY = Math.max(maxY, yh);
				const s = live ? props.liveScale : 1;
				const bodyH = Math.max(0.02, Math.abs(yc - yo)) * g;
				const wickH = Math.max(0.001, (yh - yl) * g);
				// Столбик объёма под свечой (и под живой): цвет — цвет этой свечи, высота — доля объёма окна × вырастание.
				if (volume && vMax > 0 && typeof c.v === 'number' && Number.isFinite(c.v) && c.v > 0) {
					const vh = Math.max(0.001, (c.v / vMax) * volHeight * g);
					// Ширина — как у образца: 0,9 тела без увеличения живой свечи (крупнее только тело).
					const vw = props.width * VOL_WIDTH;
					put(vols[up ? 'up' : 'down'], up ? counts.vu++ : counts.vd++, x, VOL_Y, 0, vw, vh, vw);
				}
				if (wax) {
					// Тело — капсула ровно высотой тела (скруглены верх и низ), пламя и потёки — от его краёв.
					const top = Math.max(yo, yc);
					const bottom = Math.min(yo, yc);
					const w = props.width * s;
					const halfH = Math.max(1e-3, bodyH) / 2;
					const k = up ? 'up' : 'down';
					if (live) {
						liveWax.material = up ? waxMat.liveUp : waxMat.liveDown;
						liveWax.position.set(x, (top + bottom) / 2, 0);
						liveWax.scale.set(w, halfH, w);
						liveWax.visible = true;
					} else put(waxBodies[k], up ? wc.bu++ : wc.bd++, x, (top + bottom) / 2, 0, w, halfH, w);
					// Зерно свечи: зерно экземпляра (id объекта) с временем открытия — у двух графиков в сцене потёки и дрожание разные.
					const seed = (wax.seed ^ (typeof c.seed === 'number' && Number.isFinite(c.seed) ? c.seed : 0)) | 0;
					// Потёки: по боку тела и ниже него, самый длинный кончается каплей на минимуме; число, место и длина — от зерна свечи.
					const low = bottom - yl;
					if (wax.drips && low >= DRIP_MIN) {
						const nDrips = 1 + Math.floor(hash(seed, 11) * MAX_DRIPS);
						const longest = Math.floor(hash(seed, 12) * nDrips);
						const start = Math.max(top - 0.08 * w, bottom + 0.2 * bodyH);
						const half = w / 2;
						for (let d = 0; d < nDrips; d++) {
							const dw = Math.max(props.wick, w * (0.13 + 0.09 * hash(seed, 20 + d)));
							const dx = (-0.34 + 0.68 * hash(seed, 30 + d)) * w;
							const end = bottom - low * (d === longest ? 1 : 0.3 + 0.5 * hash(seed, 40 + d));
							// Капля — под полоской и не ниже конца потёка: места под полоской (её наименьшая длина `dw`) и каплей не хватает —
							// капля меньше; полоска не помещается (тело короче ширины потёка) — потёка нет.
							const room = start - dw - end;
							if (room <= 0) continue;
							const drop = Math.min(dw * 0.75, room);
							const cy = end + drop;
							// На поверхности тела, лицом к камере (камера — со стороны +z): половина выступает.
							const z = Math.sqrt(Math.max(0, half * half - dx * dx)) + dw * 0.1;
							const len = start - cy;
							drips.setColorAt(wc.drip, waxCol.drip[k]);
							put(drips, wc.drip++, x + dx, (start + cy) / 2, z, dw, (len + dw) / 2, dw);
							drops.setColorAt(wc.drop, waxCol.drip[k]);
							put(drops, wc.drop++, x + dx, cy, z, drop * 2, drop * 2, drop * 2);
						}
					}
					// Фитиль.
					const wickLen = WICK_LEN * w;
					const wickW = Math.max(props.wick, WICK_W * w);
					put(wicksWax, wc.wick++, x, top + wickLen / 2, 0, wickW, wickLen, wickW);
					// Пламя: высота — верхняя тень (короче порога — тлеющий уголёк), дрожание — функция времени и зерна;
					// формирующаяся свеча живого графика дрожит сильнее (×1,6, как в плоском виде). Пламя наклонено у основания:
					// кончик — на `sway` высот в сторону.
					const upper = yh - top;
					const amp = Math.min(1, Math.max(0, num(wax.flicker, 0)) * (wax.forming && live ? 1.6 : 1));
					const fl = chartFlame(seed, num(wax.time, 0), amp);
					const ember = !(upper >= FLAME_MIN);
					const fh = ember ? FLAME_MIN : upper * (1 - amp * 0.12 * fl.breath);
					const fw = Math.max(1e-3, ember ? w * 0.5 : w * 0.8 * fl.width);
					const angle = -Math.atan(fl.sway);
					flames.setColorAt(wc.flame, waxCol.flame[k]);
					putTilted(flames, wc.flame++, x, top, 0, fw, fh, fw, angle);
					putTilted(cores, wc.flame - 1, x, top, 0, fw * CORE_W, fh * CORE_H, fw * CORE_W, angle);
					// Ореол: радиус и яркость — как в плоском виде (дыхание гасит), свет без покрытия.
					if (wax.glow > 0 && !ember) {
						const r = Math.max(fw * 1.6, fh * 0.7);
						// (цвет — через временный цвет, не через `scl`: тот занят матрицами)
						tmpColor.copy(waxCol.flame[k]).multiplyScalar(Math.min(1, Math.max(0, wax.glow * 0.6 * (1 - amp * 0.3 * fl.breath))));
						halos.setColorAt(wc.halo, tmpColor);
						put(halos, wc.halo++, x + fl.sway * fw * 0.5, top + fh * 0.45, 0, r * 2, r * 2, 1);
					}
					continue;
				}
				// Линия, область, комета: свечей нет — только столбик объёма под свечой (он сам по себе).
				if (ribbon) continue;
				if (live) {
					liveBody.material = liveWick.material = up ? mat.liveUp : mat.liveDown;
					liveBody.position.set(x, (yo + yc) / 2, 0);
					liveBody.scale.set(props.width * s, bodyH, props.width * s);
					liveWick.position.set(x, (yh + yl) / 2, 0);
					liveWick.scale.set(props.wick, wickH, props.wick);
					liveBody.visible = liveWick.visible = true;
					continue;
				}
				if (up) {
					put(bodies.up, counts.bu++, x, (yo + yc) / 2, 0, props.width, bodyH, props.width);
					put(wicks.up, counts.wu++, x, (yh + yl) / 2, 0, props.wick, wickH, props.wick);
				} else {
					put(bodies.down, counts.bd++, x, (yo + yc) / 2, 0, props.width, bodyH, props.width);
					put(wicks.down, counts.wd++, x, (yh + yl) / 2, 0, props.wick, wickH, props.wick);
				}
			}
			bodies.up.count = counts.bu;
			bodies.down.count = counts.bd;
			wicks.up.count = counts.wu;
			wicks.down.count = counts.wd;
			for (const mesh of [bodies.up, bodies.down, wicks.up, wicks.down, vols.up, vols.down]) mesh.instanceMatrix.needsUpdate = true;
			vols.up.count = counts.vu;
			vols.down.count = counts.vd;
			if (wax) {
				waxBodies.up.count = wc.bu;
				waxBodies.down.count = wc.bd;
				drips.count = wc.drip;
				drops.count = wc.drop;
				wicksWax.count = wc.wick;
				flames.count = wc.flame;
				cores.count = wc.flame;
				halos.count = wc.halo;
				for (const m of WAX_MESHES) {
					m.visible = m.count > 0;
					m.instanceMatrix.needsUpdate = true;
				}
				for (const m of WAX_COLORED) if (m.instanceColor) m.instanceColor.needsUpdate = true;
			}
			if (ribbon) drawRibbon(ribbon, list, n, model.rail, Y, wc);
			if (ribbon && !wax) {
				halos.count = wc.halo;
				halos.visible = wc.halo > 0;
				halos.instanceMatrix.needsUpdate = true;
				if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
			}

			const gx0 = chartGridLeft(props, n);
			if (props.gridLines) {
				let gi = 0;
				for (const p of model.grid) {
					if (gi >= MAX_GRID) break;
					put(grid, gi++, (gx0 + CHART_GRID_RIGHT) / 2, Y(p), CHART_GRID_Z, CHART_GRID_RIGHT - gx0, 1, 1);
				}
				grid.count = gi;
				grid.instanceMatrix.needsUpdate = true;
			}
			const lastC = list[n - 1];
			const yNow = Y(lastC.c);
			if (props.priceLine) {
				lineMat.color.set(lastC.c >= lastC.o ? model.up : model.down);
				priceLine.position.set(CHART_GRID_RIGHT, yNow, 0);
				priceLine.scale.set(CHART_GRID_RIGHT - gx0, 1, 1);
				priceLine.visible = true;
			}
			drawLines(model.lines, n, model.rail, Y);
			stormNow = Math.min(1, Math.max(0, num(model.storm, 0)));
			last = { model, liveX: chartLiveX(props, model.rail), focusY: Y(model.focus), minY, maxY, firstX: (-(n - 1) + model.rail) * props.step };
		},
		target(): Vec3 | null {
			// Камера смотрит на место живой свечи (x = 0: лента едет, камера — нет), по высоте — на цену.
			return last ? [0, last.focusY, 0] : [0, chartMidY(props), 0];
		},
		restY: () => chartMidY(props),
		/** «Шторм» кадра 0…1: покачивание камеры сильнее во столько (`camera.sway.stormFactor`). */
		swayStorm: () => stormNow,
		glowAt() {
			if (!last || !last.model.trend) return null;
			return { local: [last.liveX, 0, 0] as Vec3, color: last.model.trend > 0 ? last.model.up : last.model.down, amount: Math.min(1, Math.abs(last.model.trend)) };
		},
		bounds() {
			if (!last) return null;
			const w = props.width * props.liveScale;
			const ribbon = last.model.ribbon ?? null;
			// Со столбиками объёма или заливкой области рамка идёт до пола (столбики стоят на y = 0, занавес — до пола).
			const bottom = vols.up.count + vols.down.count > 0 || !!ribbon?.fill ? 0 : Math.min(last.minY, props.base);
			// Комета: ореол головы и разброс искр (±3 толщины ленты) выходят за габарит свечей — рамка шире на их размер,
			// щелчок по ним открывает «Вид».
			const comet = ribbon?.kind === 'comet' ? Math.max(COMET_HEAD_MIN, COMET_HEAD_PER_LINE * ribbon.half * 2) * COMET_HALLO * (1 + COMET_PULSE) + ribbon.half * 6 : 0;
			const z = Math.max(w, comet);
			return new THREE.Box3(new THREE.Vector3(last.firstX - w, bottom, -z), new THREE.Vector3(last.liveX + Math.max(w, comet), Math.max(last.maxY, props.base + props.height) + comet, z));
		},
		dispose() {
			for (const g of [bodyGeo, wickGeo, gridGeo, lineGeo, volGeo, waxGeo, dripGeo, dropGeo, flameGeo, haloGeo, areaFill.geo, ribbonGlow.geo, ribbonCore.geo, cometHeadGeo]) g.dispose();
			for (const m of [mat.up, mat.down, mat.liveUp, mat.liveDown, gridMat, lineMat, volMat.up, volMat.down, waxMat.up, waxMat.down, waxMat.liveUp, waxMat.liveDown, dripMat, wickMat, flameMat, coreMat, haloMat, areaFill.mat, ribbonGlow.mat, ribbonCore.mat, cometHeadMat]) m.dispose();
			for (const mesh of [bodies.up, bodies.down, wicks.up, wicks.down, grid, vols.up, vols.down, ...WAX_MESHES]) mesh.dispose();
			waxShade?.dispose();
			coreShade?.dispose();
			haloMap?.dispose();
			for (const l of LINES) {
				l.geo.dispose();
				l.mat.dispose();
			}
		},
	};
}
