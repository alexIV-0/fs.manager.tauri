// streamScene 0.1 (openspec/changes/add-stream-runner, группа 4): плагин «Сцена» — `scene.js`.
//
// Без браузера: холст, `<video>`, `<img>`, `createImageBitmap` и `OffscreenCanvas` — подделки,
// которые записывают вызовы; хозяин сцены — поддельный «браузерный» (как превью сайта) с файлами,
// шрифтами, звуком и слоями плагинов из таблиц ниже.
//   4.2  fit (contain / cover / fill); apply — изменён текст, добавлен и удалён слой, сменён canvas
//        (отказ), видимая камера (отказ); сведение двух источников с громкостью и ограничитель;
//        хозяин без звука (`audioSink: false`) — кадры рисуются, источники звука не запрашиваются,
//        audio() — тишина; шрифт — нужное имя среди загруженных без предупреждения, нет имени —
//        предупреждение и запасной, нечитаемый файл — предупреждение с именем файла; порядок слоёв,
//        opacity, visible.
//   4.3  склейка блоков = один длинный блок; стык треков без тишины; 100 смен трека без повтора
//        подряд, одно зерно — один порядок; видео с дорожкой глушит музыку с onlyWhenNoVideoAudio,
//        видео без дорожки и с volume 0 — нет; огибающая без скачка больше шага ~0,5 с; время по
//        модулю длины ролика.
//   4.4  слой плагина: props.style из карточки и из пресета, остальное как есть; apply с другим
//        стилем — update, а не create; без update — пересоздание; упавший слой не мешает остальным,
//        журнал — не чаще раза в минуту; офлайн-рендер ждёт prepare.
//   4.8  поворот и перспектива слоя (rotation, corners): матрица договора `sceneLayerHomography`
//        переносит углы рамки на `sceneLayerQuad`, обратная — назад; без полей — `null`; поворот и
//        углы параллелограммом — аффинная матрица ставится холсту перед слоем, у остальных её нет;
//        перспектива без WebGL (Node) — сетка 12 × 12 = 288 треугольников (clip + drawImage холста
//        слоя) с предупреждением, с прозрачностью — через промежуточный холст одним drawImage;
//        невыпуклые углы — слой не рисуется, предупреждение; холст 9:16 (1080 × 1920).

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const RATE = 44100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ── Поддельный 2D-контекст: записывает вызовы и присваивания ─────────────────────────────────
function recorder(width = 1920, height = 1080) {
	const calls = [];
	const state = {};
	const gradient = () => ({ addColorStop: () => {} });
	const target = {
		canvas: { width, height },
		measureText: (text) => ({ width: String(text).length * 10 }),
		createLinearGradient: gradient,
		createRadialGradient: gradient,
		getLineDash: () => [],
	};
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? r3(a) : a?.label ?? a))]);
		},
		set(_t, key, value) {
			state[key] = value;
			calls.push(['=' + String(key), value]);
			return true;
		},
	});
	return { ctx, calls };
}

// ── Поддельный DOM: <video>, <img>, createImageBitmap, OffscreenCanvas ───────────────────────
function fakeDom(mediaInfo) {
	const created = { video: [], div: [], canvas: [] };
	const listeners = () => {
		const map = new Map();
		return {
			addEventListener: (name, fn) => map.set(name, [...(map.get(name) ?? []), fn]),
			removeEventListener: (name, fn) => map.set(name, (map.get(name) ?? []).filter((f) => f !== fn)),
			fire: (name) => (map.get(name) ?? []).slice().forEach((fn) => fn()),
		};
	};
	class FakeVideo {
		constructor() {
			Object.assign(this, listeners());
			this.readyState = 0;
			this.paused = true;
			this.seeking = false;
			this.ended = false;
			this.playbackRate = 1;
			this._time = 0;
			this.seeks = [];
			this.plays = 0;
			this.removed = false;
			this.duration = NaN;
			this.videoWidth = 0;
			this.videoHeight = 0;
		}
		get label() {
			return `video:${this._src}`;
		}
		set src(url) {
			this._src = url;
			setTimeout(() => {
				const info = mediaInfo[url];
				if (!info) return this.fire('error');
				this.duration = info.duration;
				this.videoWidth = info.width;
				this.videoHeight = info.height;
				this.readyState = 1;
				this.fire('loadedmetadata');
				this.readyState = 2;
				this.fire('loadeddata');
			}, 0);
		}
		get src() {
			return this._src;
		}
		get currentTime() {
			return this._time;
		}
		set currentTime(v) {
			this._time = v;
			this.seeks.push(r3(v));
			setTimeout(() => this.fire('seeked'), 0);
		}
		play() {
			this.paused = false;
			this.plays++;
			return Promise.resolve();
		}
		pause() {
			this.paused = true;
		}
		removeAttribute() {}
		load() {}
		remove() {
			this.removed = true;
		}
	}
	class FakeImage {
		get label() {
			return `img:${this.src}`;
		}
		async decode() {
			const info = mediaInfo[this.src];
			if (!info) throw new Error('битая картинка');
			this.naturalWidth = info.width;
			this.naturalHeight = info.height;
		}
	}
	class FakeOffscreen {
		constructor(w, h) {
			this.width = w;
			this.height = h;
			this.rec = recorder(w, h);
			created.canvas.push(this);
		}
		get label() {
			return `surface:${this.width}x${this.height}`;
		}
		getContext(kind = '2d') {
			// WebGL в Node нет: сцена рисует перспективу сеткой треугольников.
			return kind === '2d' ? this.rec.ctx : null;
		}
	}
	const body = { appendChild: () => {} };
	const document = {
		body,
		createElement(tag) {
			if (tag === 'video') {
				const v = new FakeVideo();
				created.video.push(v);
				return v;
			}
			if (tag === 'canvas') return new FakeOffscreen(300, 150);
			const el = { tag, style: {}, setAttribute() {}, appendChild() {}, remove() {} };
			created.div.push(el);
			return el;
		},
	};
	const bitmaps = [];
	const globals = {
		document,
		Image: FakeImage,
		OffscreenCanvas: FakeOffscreen,
		createImageBitmap: async (img) => {
			const b = { label: `bitmap:${img.src}`, width: img.naturalWidth, height: img.naturalHeight, closed: false, close() { this.closed = true; } };
			bitmaps.push(b);
			return b;
		},
	};
	const saved = {};
	return {
		created,
		bitmaps,
		install() {
			for (const [k, v] of Object.entries(globals)) {
				saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
				Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
			}
		},
		restore() {
			for (const k of Object.keys(globals)) {
				if (saved[k]) Object.defineProperty(globalThis, k, saved[k]);
				else delete globalThis[k];
			}
		},
	};
}

// ── Поддельный хозяин сцены ──────────────────────────────────────────────────────────────────
const refKey = (ref) => (ref.kind === 'library-card' ? `${ref.cardId}/${ref.field}` : `${ref.projectId}/${ref.fileId}`);

/** Источник звука: значения каналов по номеру кадра. */
function pcm(length, left, right = left) {
	return {
		length,
		reads: 0,
		read(from, count) {
			this.reads++;
			const out = new Float32Array(count * 2);
			for (let i = 0; i < count; i++) {
				const k = from + i;
				if (k < 0 || k >= length) continue;
				out[i * 2] = typeof left === 'function' ? left(k) : left;
				out[i * 2 + 1] = typeof right === 'function' ? right(k) : right;
			}
			return out;
		},
	};
}

function makeHost({ files = {}, audio = {}, fonts = {}, layers = {}, audioSink = false, live = true } = {}) {
	const calls = { media: [], audio: [], loadFonts: [], layer: [] };
	const logs = [];
	const controller = new AbortController();
	const host = {
		fps: 30,
		audioSink,
		async media(ref) {
			calls.media.push(refKey(ref));
			const list = files[refKey(ref)];
			return list ? list.map((url) => ({ url, name: url })) : null;
		},
		async audio(ref) {
			calls.audio.push(refKey(ref));
			const list = audio[refKey(ref)];
			return list === undefined ? [] : list;
		},
		async loadFonts(ref) {
			calls.loadFonts.push(refKey(ref));
			const r = fonts[refKey(ref)];
			if (!r) throw new Error('нет карточки шрифтов');
			return r;
		},
		fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
		async layer(id, line) {
			calls.layer.push(`${id}@${line}`);
			const mod = layers[id];
			if (!mod) throw new Error(`нет слоя ${id}`);
			return mod;
		},
		layerEnv: () => ({ host: 'site', live, fetch: host.fetch, log: () => {}, signal: controller.signal }),
		log: (level, text) => logs.push([level, text]),
	};
	return { host, calls, logs };
}

// ── Сцена и слои ─────────────────────────────────────────────────────────────────────────────
const base = (id, type, props, over = {}) => ({ id, type, name: id, x: 0, y: 0, w: 1920, h: 1080, opacity: 1, visible: true, props, ...over });
const card = (cardId, field) => ({ kind: 'library-card', cardId, field });
const sceneOf = (layers, canvas = { width: 1920, height: 1080, fps: 30 }) => ({ version: 1, canvas, layers });
const textProps = (text, family, ref) => ({ text, font: ref ? { ref, family } : { family }, size: 40, color: '#FFFFFF', align: 'left', outline: null, shadow: null });

/** Поддельный модуль слоя плагина: записывает create/update/dispose. */
function fakeLayerModule(type, { withUpdate = true, throwOnDraw = false, presets } = {}) {
	const log = { create: [], update: [], dispose: 0, prepare: 0, draw: 0 };
	const create = async (props, env) => {
		log.create.push(JSON.parse(JSON.stringify(props)));
		let current = props;
		const inst = {
			draw(ctx, frame) {
				log.draw++;
				if (throwOnDraw) throw new Error('слой упал');
				ctx.fillRect(0, 0, frame.width, frame.height);
				ctx.fillText(`${type}:${JSON.stringify(current.style ?? null)}:${frame.t}`, 0, 0);
			},
			async prepare() {
				log.prepare++;
			},
			dispose() {
				log.dispose++;
			},
		};
		if (withUpdate) {
			inst.update = (p) => {
				log.update.push(JSON.parse(JSON.stringify(p)));
				current = { ...current, ...p };
			};
		}
		void env;
		return inst;
	};
	return { mod: { default: { type, create }, ...(presets ? { presets } : {}) }, log };
}

export default async function pluginCase(t) {
	const { distr, fail, expectEqual, exists } = t;
	const where = `${ID} 0.1`;
	const file = path.join(distr, `${ID}@0.1`, 'scene.js');
	if (!(await exists(file))) return fail(where, `нет сборки ${ID}@0.1 — npm run plug:build ${ID}`);
	const S = await import(pathToFileURL(file).href + '?case=streamScene');
	const createScene = S.default;

	// ── 4.2 fit ─────────────────────────────────────────────────────────────────────────────
	{
		const box = { x: 10, y: 20, w: 400, h: 400 };
		const round = (p) => p && Object.fromEntries(Object.entries(p).map(([k, v]) => [k, r3(v)]));
		expectEqual(`${where}: fit contain`, round(S.fitRect('contain', 1920, 1080, box)), { sx: 0, sy: 0, sw: 1920, sh: 1080, dx: 10, dy: 107.5, dw: 400, dh: 225 });
		expectEqual(`${where}: fit cover`, round(S.fitRect('cover', 1920, 1080, box)), { sx: 420, sy: 0, sw: 1080, sh: 1080, dx: 10, dy: 20, dw: 400, dh: 400 });
		expectEqual(`${where}: fit fill`, round(S.fitRect('fill', 1920, 1080, box)), { sx: 0, sy: 0, sw: 1920, sh: 1080, dx: 10, dy: 20, dw: 400, dh: 400 });
		expectEqual(`${where}: fit contain — высокая картинка`, round(S.fitRect('contain', 100, 200, box)), { sx: 0, sy: 0, sw: 100, sh: 200, dx: 110, dy: 20, dw: 200, dh: 400 });
		expectEqual(`${where}: fit — пустой источник или рамка`, [S.fitRect('contain', 0, 10, box), S.fitRect('cover', 10, 10, { ...box, w: 0 })], [null, null]);
	}

	// ── 4.8 поворот и перспектива (чистая часть, расчёт договора) ─────────────────────────────────
	{
		const at = (m, x, y) => {
			const p = S.sceneProject(m, x, y);
			return p ? [r3(p[0]) + 0, r3(p[1]) + 0] : null;
		};
		const box = { x: 100, y: 100, w: 200, h: 100 };
		const geo = (over) => S.layerGeometry(base('a', 'image', {}, { ...box, ...over }));
		expectEqual(`${where}: без поворота и углов — null`, [S.sceneLayerHomography(geo({})), S.sceneLayerHomography(geo({ rotation: 0, corners: { tl: [0, 0], tr: [0, 0], br: [0, 0], bl: [0, 0] } })), S.sceneLayerHomography(geo({ rotation: 360 }))], [null, null, null]);
		const turn = S.sceneLayerHomography(geo({ rotation: 90 }));
		expectEqual(`${where}: поворот 90° по часовой вокруг середины — аффинный`, [S.isProjective(turn), at(turn, 100, 100), at(turn, 200, 150)], [false, [250, 50], [200, 150]]);
		const corners = { tl: [20, 10], tr: [-30, 0], br: [10, 25], bl: [0, -15] };
		const pin = geo({ corners, rotation: 17 });
		const m = S.sceneLayerHomography(pin);
		const quad = S.sceneLayerQuad(pin).map(([x, y]) => [r3(x) + 0, r3(y) + 0]);
		expectEqual(`${where}: углы рамки → четырёхугольник sceneLayerQuad (перспектива + поворот)`, [S.isProjective(m), [at(m, 100, 100), at(m, 300, 100), at(m, 300, 200), at(m, 100, 200)]], [true, quad]);
		const inv = S.sceneHomographyInverse(m);
		expectEqual(`${where}: обратная матрица — назад в рамку`, at(inv, ...S.sceneLayerQuad(pin)[2]), [300, 200]);
		const shear = S.sceneLayerHomography(geo({ corners: { tl: [40, 0], tr: [40, 0], br: [0, 0], bl: [0, 0] } }));
		expectEqual(`${where}: углы параллелограммом — аффинная матрица`, [S.isProjective(shear), at(shear, 100, 100), at(shear, 100, 200)], [false, [140, 100], [100, 200]]);
		const twisted = geo({ corners: { tl: [260, 130], tr: [0, 0], br: [0, 0], bl: [0, 0] } });
		expectEqual(`${where}: невыпуклые углы — матрицы нет`, [S.isConvexQuad(S.sceneLayerQuad(twisted)), S.sceneLayerHomography(twisted)], [false, null]);
		const tris = S.meshTriangles(box, m);
		const t0 = tris[0];
		const aff = S.triangleAffine(t0.src, t0.dst);
		const mapped = t0.src.map(([x, y]) => [r3(aff[0] * x + aff[2] * y + aff[4]) + 0, r3(aff[1] * x + aff[3] * y + aff[5]) + 0]);
		expectEqual(`${where}: сетка 12 × 12 — 288 треугольников, кусок переносится аффинно точно в вершины`, [S.MESH_CELLS, tris.length, mapped], [12, 288, t0.dst.map(([x, y]) => [r3(x) + 0, r3(y) + 0])]);
		expectEqual(`${where}: охватывающий прямоугольник — целые пиксели с запасом, обрезан кадром`, [S.quadBounds([[10.2, 5.5], [50.7, 5.5], [50.7, 40.1], [10.2, 40.1]], 1920, 1080), S.quadBounds([[-50, -50], [30, -50], [30, 30], [-50, 30]], 1920, 1080), S.quadBounds([[2000, 0], [2100, 0], [2100, 10], [2000, 10]], 1920, 1080)], [{ x: 9, y: 4, w: 43, h: 38 }, { x: 0, y: 0, w: 31, h: 31 }, null]);
	}

	// ── 4.2 сопоставление слоёв для apply (чистая часть) ───────────────────────────────────────
	{
		const video = base('bg', 'video', { src: card('c1', 'loops'), loop: true, volume: 1 });
		const text = base('title', 'text', textProps('Раз', 'sans-serif'));
		const image = base('logo', 'image', { src: card('c2', 'img'), fit: 'contain' });
		const cur = sceneOf([video, text, image]);
		const textChanged = sceneOf([video, { ...text, props: { ...text.props, text: 'Два' } }, image]);
		expectEqual(`${where}: apply-план — изменён текст`, S.planApply(cur, textChanged), { kept: ['bg', 'logo'], changed: ['title'], reloaded: [], added: [], removed: [] });
		const extra = base('extra', 'text', textProps('Новый', 'sans-serif'));
		expectEqual(`${where}: apply-план — добавлен и удалён`, S.planApply(cur, sceneOf([video, text, extra])), { kept: ['bg', 'title'], changed: [], reloaded: [], added: ['extra'], removed: ['logo'] });
		const volume = sceneOf([{ ...video, props: { ...video.props, volume: 0.2 } }, text, image]);
		const src = sceneOf([{ ...video, props: { ...video.props, src: card('c9', 'loops') } }, text, image]);
		expectEqual(`${where}: apply-план — громкость видео не перезагружает, смена файла — да`, [S.planApply(cur, volume).changed, S.planApply(cur, src).reloaded], [['bg'], ['bg']]);
		// Порядок ключей не важен.
		const reordered = sceneOf([{ props: video.props, visible: true, opacity: 1, h: 1080, w: 1920, y: 0, x: 0, name: 'bg', type: 'video', id: 'bg' }, text, image]);
		expectEqual(`${where}: apply-план — порядок ключей`, S.planApply(cur, reordered).kept, ['bg', 'title', 'logo']);
		const reasons = [
			S.rejectReason(sceneOf([video], { width: 1280, height: 720, fps: 30 }), cur),
			S.rejectReason(sceneOf([video], { width: 1920, height: 1080, fps: 60 }), cur),
			S.rejectReason(sceneOf([base('cam', 'camera', {})]), cur),
			S.rejectReason(sceneOf([base('cam', 'camera', {}, { visible: false })]), cur),
			S.rejectReason({ ...cur, version: 2 }, null),
		];
		expectEqual(`${where}: отказ — canvas, частота, видимая камера; скрытая — можно; версия`, reasons.map((r) => (r === null ? null : /canvas/.test(r) ? 'canvas' : /камер/.test(r) ? 'camera' : /версия/.test(r) ? 'version' : r)), ['canvas', 'canvas', 'camera', null, 'version']);
	}

	// ── 4.3 чистые части звука ───────────────────────────────────────────────────────────────
	{
		const n = 4;
		const a = new Float32Array(n * 2).fill(0.5);
		const b = new Float32Array(n * 2).map((_, i) => (i % 2 ? -0.25 : 0.25));
		const mixed = S.mixSources([{ data: a, gain: 0.8 }, { data: b, gain: 0.4 }], n);
		expectEqual(`${where}: сведение двух источников с громкостью`, [...mixed].map(r3), [0.5, 0.3, 0.5, 0.3, 0.5, 0.3, 0.5, 0.3]);
		const loud = [0.5, 0.95, 1.2, 3, -3].map(S.softLimit);
		const limitOk = loud[0] === 0.5 && loud[1] > 0.9 && loud[1] < 0.95 && loud[2] < 1 && loud[2] > loud[1] && loud[3] <= 1 && loud[3] > loud[2] && loud[4] === -loud[3];
		expectEqual(`${where}: мягкий ограничитель — до 0,9 как есть, дальше монотонно и не выше 1`, limitOk, true);

		const starts = S.sampleStarts([100 / RATE, 150 / RATE]);
		expectEqual(`${where}: плейлист — начала в сэмплах`, starts, [0, 100, 250]);
		expectEqual(`${where}: плейлист по кругу через стык`, S.playlistSegments(starts, true, 240, 30), [
			{ file: 1, from: 140, outFrom: 0, count: 10 },
			{ file: 0, from: 0, outFrom: 10, count: 20 },
		]);
		expectEqual(`${where}: плейлист без круга кончается тишиной, до начала — тишина`, [S.playlistSegments(starts, false, 240, 30), S.playlistSegments(starts, false, -5, 10)], [[{ file: 1, from: 140, outFrom: 0, count: 10 }], [{ file: 0, from: 0, outFrom: 5, count: 5 }]]);
		expectEqual(`${where}: время ролика по модулю длины (картинка)`, S.playlistAt([20], true, 65.5), { file: 0, offset: 5.5, ended: false });

		// 100 смен трека без повтора подряд; одно зерно — один порядок.
		const lengths = [1000, 2000, 1500, 800, 1200];
		const order = new S.TrackSchedule(lengths, 'music').order(101);
		const again = new S.TrackSchedule(lengths, 'music').order(101);
		const other = new S.TrackSchedule(lengths, 'music-2').order(101);
		const repeats = order.filter((x, i) => i > 0 && x === order[i - 1]).length;
		expectEqual(`${where}: 100 смен трека — без повтора подряд, все треки звучат`, [order.length, repeats, new Set(order).size], [101, 0, 5]);
		expectEqual(`${where}: одно зерно — один порядок, другое — другой`, [JSON.stringify(order) === JSON.stringify(again), JSON.stringify(order) === JSON.stringify(other)], [true, false]);
		expectEqual(`${where}: один трек — играет по кругу`, new S.TrackSchedule([500], 'x').order(4), [0, 0, 0, 0]);
		expectEqual(`${where}: трек нулевой длины не играет`, new Set(new S.TrackSchedule([0, 300, 300], 'z').order(40)).has(0), false);

		// Огибающая: от 1 к 0 не быстрее шага, ~0,5 с; блоками — как одним куском.
		const step = S.envelopeStep();
		const whole = S.envelopeBlock({ gain: 1, end: 0 }, 0, 0, 30000, step).gains;
		let maxJump = 1 - whole[0];
		for (let i = 1; i < whole.length; i++) maxJump = Math.max(maxJump, Math.abs(whole[i] - whole[i - 1]));
		const zeroAt = whole.findIndex((g) => g === 0);
		expectEqual(`${where}: огибающая без скачка больше шага, затухание ~0,5 с`, [maxJump <= step * 1.01, zeroAt >= 0.49 * RATE && zeroAt <= 0.51 * RATE], [true, true]);
		let state = { gain: 1, end: 0 };
		const pieces = [];
		for (let from = 0; from < 30000; from += 1470) {
			const r = S.envelopeBlock(state, 0, from, Math.min(1470, 30000 - from), step);
			state = r.state;
			pieces.push(...r.gains);
		}
		expectEqual(`${where}: огибающая блоками = одним куском`, pieces.every((g, i) => g === whole[i]), true);
	}

	const dom = fakeDom({
		'bg.mp4': { duration: 2, width: 1920, height: 1080 },
		'clip-a.mp4': { duration: 1, width: 1280, height: 720 },
		'clip-b.mp4': { duration: 1.5, width: 1280, height: 720 },
		'logo.png': { duration: 0, width: 400, height: 200 },
	});
	dom.install();
	try {
		// ── 4.2/4.4 хозяин без звука: кадр, порядок, шрифты, слои плагинов ─────────────────────────
		{
			const chart = fakeLayerModule('fakeChart', { presets: [{ id: 'dark', style: { bg: '#000' } }] });
			const plain = fakeLayerModule('fakePlain', { withUpdate: false });
			const boom = fakeLayerModule('boom', { throwOnDraw: true });
			const { host, calls, logs } = makeHost({
				files: { 'v/loops': ['bg.mp4'], 'i/img': ['logo.png'] },
				fonts: { 'f/fonts': { families: ['Inter-Regular', 'Inter-Bold'], failed: ['Broken.ttf'] } },
				layers: { fakeChart: chart.mod, fakePlain: plain.mod, boom: boom.mod },
			});
			const cards = { st1: { title: 'Тёмный', values: { style: JSON.stringify({ kind: 'line', up: '#0f0' }) } }, st2: { values: { style: JSON.stringify({ kind: 'area' }) } } };
			const layers = [
				base('bg', 'video', { src: card('v', 'loops'), loop: true, volume: 1 }),
				base('logo', 'image', { src: card('i', 'img'), fit: 'cover' }, { x: 100, y: 100, w: 200, h: 200, opacity: 0.5, rotation: 90 }),
				base('chart', 'plugin', { plugin: { id: 'fakeChart', line: '0.1' }, instrument: { symbol: 'SBER' }, style: { cardId: 'st1' }, mode: 'live' }, { x: 120, y: 140, w: 1100, h: 620, corners: { tl: [100, 0], tr: [100, 0], br: [0, 0], bl: [0, 0] } }),
				base('preset', 'plugin', { plugin: { id: 'fakeChart', line: '0.1' }, style: { preset: 'dark' } }, { w: 300, h: 200 }),
				base('plain', 'plugin', { plugin: { id: 'fakePlain', line: '0.1' }, style: { cardId: 'st1' } }, { w: 300, h: 200 }),
				base('boom', 'plugin', { plugin: { id: 'boom', line: '0.1' } }, { w: 100, h: 100 }),
				base('title', 'text', textProps('Котировки', 'Inter-Bold', card('f', 'fonts')), { x: 1260, y: 160, w: 560, h: 120 }),
				base('missing', 'text', textProps('Без шрифта', 'Roboto-Black', card('f', 'fonts')), { x: 0, y: 900, w: 800, h: 100 }),
				base('hidden', 'text', textProps('Скрыт', 'sans-serif'), { visible: false }),
				base('music', 'audio', { src: card('m', 'tracks'), volume: 0.5, onlyWhenNoVideoAudio: true }),
				base('cam', 'camera', {}, { visible: false }),
			];
			// Контекст сцена берёт один раз; `rec.calls` — вызовы последнего кадра (`frame()` режет запись).
			const main = recorder();
			const rec = { calls: [] };
			const canvas = { width: 300, height: 150, getContext: () => main.ctx };
			const frameAt = async (n, now) => {
				const start = main.calls.length;
				const out = await scene.renderFrame(n, now);
				rec.calls = main.calls.slice(start);
				return out;
			};
			const scene = await createScene({ canvas, scene: sceneOf(layers), cards, host });
			const ready = await scene.ready();
			expectEqual(`${where}: холст получил размер сцены`, [canvas.width, canvas.height], [1920, 1080]);
			const fontWarn = ready.byLayer;
			expectEqual(`${where}: шрифт из карточки — без «нет шрифта», нечитаемый файл назван`, (fontWarn.title ?? []).map((w) => (/Broken\.ttf/.test(w) ? 'broken' : /нет шрифта/.test(w) ? 'missing' : w)), ['broken']);
			expectEqual(`${where}: нет имени в карточке — предупреждение и запасной`, (fontWarn.missing ?? []).some((w) => /нет шрифта «Roboto-Black»/.test(w) && /запасной/.test(w)), true);
			expectEqual(`${where}: шрифты карточки грузятся один раз на ссылку`, calls.loadFonts, ['f/fonts']);
			expectEqual(`${where}: без звука — источники не запрашиваются`, calls.audio, []);

			const frame = await frameAt(30, 1_000_000);
			const drawn = rec.calls.filter((c) => c[0] === 'drawImage').map((c) => c[1]);
			expectEqual(`${where}: порядок слоёв — видео, картинка, слои плагинов, текст поверх`, drawn, ['video:bg.mp4', 'bitmap:logo.png', 'surface:1100x620', 'surface:300x200', 'surface:300x200']);
			const texts = rec.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
			expectEqual(`${where}: тексты нарисованы, скрытый — нет`, texts, ['Котировки', 'Без шрифта']);
			const fonts = rec.calls.filter((c) => c[0] === '=font').map((c) => c[1]);
			expectEqual(`${where}: семейство из карточки и запасное`, fonts, ['40px "Inter-Bold", sans-serif', '40px "Roboto-Black", sans-serif']);
			const alpha = rec.calls.filter((c) => c[0] === '=globalAlpha').map((c) => c[1]);
			expectEqual(`${where}: opacity слоя`, alpha.includes(0.5), true);
			const logoAt = rec.calls.find((c) => c[0] === 'drawImage' && c[1] === 'bitmap:logo.png');
			expectEqual(`${where}: картинка cover в рамке`, logoAt.slice(2), [100, 0, 200, 200, 100, 100, 200, 200]);
			// Поворот и углы параллелограммом: аффинная матрица слоя — прямо перед его отрисовкой, у остальных её нет.
			const matrixBefore = (label) => {
				const i = rec.calls.findIndex((c) => c[0] === 'drawImage' && c[1] === label);
				const set = rec.calls.slice(0, i).filter((c) => c[0] === 'setTransform' || c[0] === 'restore').at(-1);
				return set && set[0] === 'setTransform' ? set.slice(1).map((v) => v + 0) : null;
			};
			expectEqual(`${where}: картинка повёрнута на 90° вокруг середины, верх графика сдвинут (параллелограмм), видео — нет`, [matrixBefore('bitmap:logo.png'), matrixBefore('surface:1100x620'), matrixBefore('video:bg.mp4')], [[0, 1, -1, 0, 400, 0], [1, 0, -0.161, 1, 122.581, 0], [1, 0, 0, 1, 0, 0]]);
			expectEqual(`${where}: преобразование не протекает к следующим слоям`, rec.calls.filter((c) => c[0] === 'setTransform').length, 3);
			expectEqual(`${where}: упавший слой плагина назван, остальные нарисованы`, [frame.layerErrors.length, /слой упал/.test(frame.layerErrors[0] ?? '')], [1, true]);
			const chartProps = chart.log.create.map((p) => p.style);
			expectEqual(`${where}: props.style из карточки и из пресета, ссылка не уходит плагину`, chartProps, [{ kind: 'line', up: '#0f0' }, { bg: '#000' }]);
			expectEqual(`${where}: остальные props — как есть, без plugin`, chart.log.create[0], { instrument: { symbol: 'SBER' }, mode: 'live', style: { kind: 'line', up: '#0f0' } });
			const video = dom.created.video[0];
			expectEqual(`${where}: видео — muted, по кругу, играет, перемотка к такту 30/30 = 1 с`, [video.muted, video.loop, video.paused, video.seeks], [true, true, false, [1]]);

			// Журнал ошибки слоя — не чаще раза в минуту.
			await frameAt(46, 1_001_000);
			await frameAt(47, 1_061_000);
			expectEqual(`${where}: ошибка слоя в журнале — раз в минуту`, logs.filter(([level, text]) => level === 'error' && /слой упал/.test(text)).length, 2);

			// Один и тот же такт — тот же кадр (видео — на месте).
			video.seeks.length = 0;
			await frameAt(47, 1_061_000);
			const first = JSON.stringify(rec.calls);
			await frameAt(47, 1_061_000);
			expectEqual(`${where}: один такт — один кадр`, JSON.stringify(rec.calls) === first, true);
			expectEqual(`${where}: audio() без приёмника — тишина`, [...(await scene.audio(0, 4))], [0, 0, 0, 0, 0, 0, 0, 0]);

			// apply: сменили текст — видео не перезапускается и не перезагружается.
			const mediaBefore = calls.media.length;
			const videosBefore = dom.created.video.length;
			const textChanged = layers.map((l) => (l.id === 'title' ? { ...l, props: { ...l.props, text: 'Новый текст' } } : l));
			expectEqual(`${where}: apply — изменён текст`, await scene.apply(sceneOf(textChanged), cards), { ok: true });
			await frameAt(48, 1_062_000);
			expectEqual(`${where}: apply — текст со следующего кадра, видео то же`, [rec.calls.filter((c) => c[0] === 'fillText').map((c) => c[1])[0], dom.created.video.length - videosBefore, calls.media.length - mediaBefore, video.removed], ['Новый текст', 0, 0, false]);

			// apply: другой стиль — update, а не create; без update — пересоздание.
			const styleChanged = textChanged.map((l) => (l.id === 'chart' || l.id === 'plain' ? { ...l, props: { ...l.props, style: { cardId: 'st2' } } } : l));
			const before = { chart: chart.log.create.length, plain: plain.log.create.length };
			expectEqual(`${where}: apply — другой стиль`, await scene.apply(sceneOf(styleChanged), cards), { ok: true });
			expectEqual(`${where}: apply со стилем — update у слоя с update, без create`, [chart.log.create.length - before.chart, chart.log.update.map((p) => p.style)], [0, [{ kind: 'area' }]]);
			expectEqual(`${where}: apply со стилем — без update пересоздание, старый освобождён`, [plain.log.create.length - before.plain, plain.log.dispose, plain.log.create.at(-1).style], [1, 1, { kind: 'area' }]);
			// Тот же стиль, но новое значение карточки — тоже update.
			const cards2 = { ...cards, st2: { values: { style: JSON.stringify({ kind: 'candles' }) } } };
			await scene.apply(sceneOf(styleChanged), cards2);
			expectEqual(`${where}: apply — карточка стиля изменилась, сцена та же — update`, chart.log.update.at(-1).style, { kind: 'candles' });

			// apply: добавили и удалили слой.
			const added = [...styleChanged.filter((l) => l.id !== 'logo'), base('extra', 'text', textProps('Добавлен', 'sans-serif'), { x: 10, y: 10, w: 900, h: 60 })];
			expectEqual(`${where}: apply — добавлен и удалён слой`, await scene.apply(sceneOf(added), cards2), { ok: true });
			await frameAt(49, 1_063_000);
			expectEqual(`${where}: добавленный нарисован, удалённая картинка освобождена`, [rec.calls.some((c) => c[0] === 'fillText' && c[1] === 'Добавлен'), dom.bitmaps[0].closed, rec.calls.some((c) => c[1] === 'bitmap:logo.png')], [true, true, false]);

			// apply: сменили canvas — отказ, сцена прежняя.
			const res = await scene.apply(sceneOf(added, { width: 1280, height: 720, fps: 30 }), cards2);
			await frameAt(50, 1_064_000);
			expectEqual(`${where}: apply со сменой canvas — отказ, кадр прежний`, [res.ok, /canvas/.test(res.reason ?? ''), rec.calls.some((c) => c[1] === 'Добавлен')], [false, true, true]);
			const cam = await scene.apply(sceneOf([...added, base('cam2', 'camera', {})]), cards2);
			expectEqual(`${where}: apply с видимой камерой — отказ`, cam.ok, false);

			scene.dispose();
			expectEqual(`${where}: dispose — видео снято, слои плагинов освобождены`, [video.removed, chart.log.dispose >= 2, boom.log.dispose], [true, true, 1]);
			// Видимая камера в первой сцене — отказ createScene.
			let camError = '';
			try {
				await createScene({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: sceneOf([base('c', 'camera', {})]), cards: {}, host });
			} catch (e) {
				camError = e.message;
			}
			expectEqual(`${where}: createScene с видимой камерой — отказ`, /камер/.test(camError), true);
		}

		// ── 4.8 перспектива без WebGL (сетка), невыпуклые углы, холст 9:16 ─────────────────────────
		{
			const { host, logs } = makeHost({ files: { 'i/img': ['logo.png'] } });
			const rec = recorder(1080, 1920);
			const canvas = { width: 300, height: 150, getContext: () => rec.ctx };
			const corners = { tl: [20, 10], tr: [-30, 0], br: [10, 25], bl: [0, -15] };
			const scene = await createScene({
				canvas,
				scene: sceneOf(
					[
						base('pin', 'image', { src: card('i', 'img'), fit: 'fill' }, { x: 100, y: 300, w: 240, h: 120, corners }),
						base('half', 'image', { src: card('i', 'img'), fit: 'fill' }, { x: 400, y: 900, w: 240, h: 120, opacity: 0.5, corners }),
						base('twist', 'image', { src: card('i', 'img'), fit: 'fill' }, { x: 100, y: 1200, w: 240, h: 120, corners: { tl: [300, 150], tr: [0, 0], br: [0, 0], bl: [0, 0] } }),
					],
					{ width: 1080, height: 1920, fps: 30 },
				),
				cards: {},
				host,
			});
			expectEqual(`${where}: холст 9:16 — размер из scene.canvas`, [canvas.width, canvas.height], [1080, 1920]);
			const ready = await scene.ready();
			const note = (id) => (ready.byLayer[id] ?? []).map((w) => (/сеткой из треугольников/.test(w) ? 'mesh' : /не выпуклый/.test(w) ? 'twist' : w));
			expectEqual(`${where}: без WebGL — предупреждение «сетка», невыпуклые углы — «не рисуется»`, [note('pin'), note('half'), note('twist')], [['mesh'], ['mesh'], ['twist']]);
			const start = rec.calls.length;
			await scene.renderFrame(1, 1_000_000);
			const calls = rec.calls.slice(start);
			const draws = calls.filter((c) => c[0] === 'drawImage').map((c) => c[1]);
			const scratch = draws.filter((l) => l === 'surface:240x120').length;
			const other = draws.filter((l) => l !== 'surface:240x120');
			expectEqual(`${where}: перспектива сеткой — 288 кусков холста слоя по своему clip, прозрачный — одним drawImage промежуточного холста`, [scratch, calls.filter((c) => c[0] === 'clip').length, other.length, /^surface:/.test(other[0] ?? '')], [288, 288, 1, true]);
			expectEqual(`${where}: невыпуклый слой не рисуется даже в свой холст`, dom.created.canvas.filter((c) => c.rec.calls.some((k) => k[0] === 'drawImage' && k[1] === 'bitmap:logo.png')).length, 2);
			await scene.renderFrame(2, 1_000_033);
			expectEqual(`${where}: предупреждение преобразования — в журнал один раз на слой`, logs.filter(([level, text]) => level === 'warn' && /сеткой|не выпуклый/.test(text)).length, 3);
			scene.dispose();
		}

		// ── 4.4 офлайн-рендер: перемотка видео и prepare слоя плагина до кадра ──────────────────────
		{
			const chart = fakeLayerModule('fakeChart');
			const { host } = makeHost({ files: { 'v/list': ['clip-a.mp4', 'clip-b.mp4'] }, layers: { fakeChart: chart.mod }, live: false });
			const rec = recorder();
			const videosBefore = dom.created.video.length;
			const scene = await createScene({
				canvas: { width: 1920, height: 1080, getContext: () => rec.ctx },
				scene: sceneOf([base('v', 'video', { src: card('v', 'list'), loop: true, volume: 1 }), base('c', 'plugin', { plugin: { id: 'fakeChart', line: '0.1' } }, { w: 640, h: 360 })]),
				cards: {},
				host,
			});
			await scene.ready();
			// Плейлист 1 + 1,5 с по кругу: такт 90 (3 с) → второй круг, 0,5 с первого файла; такт 60 (2 с) → 1 с второго.
			await scene.renderFrame(90, 0);
			await scene.renderFrame(60, 0);
			const [a, b] = dom.created.video.slice(videosBefore);
			expectEqual(`${where}: офлайн — плейлист по кругу, точная перемотка, ролик на паузе`, [a.seeks.includes(0.5), b.seeks.includes(1), a.paused, b.paused, a.loop], [true, true, true, true, false]);
			expectEqual(`${where}: офлайн — prepare слоя плагина перед каждым кадром`, chart.log.prepare, 2);
			scene.dispose();
		}

		// ── 4.3 звук сцены ───────────────────────────────────────────────────────────────────────
		const clipLen = 2 * RATE;
		const audioScene = async ({ videoAudio, videoVolume = 1, videoVisible = true, tracks, only = true }) => {
			// Треки одного уровня: стык треков сам по себе не скачок, скачок мог бы дать только огибающая.
			const sources = tracks ?? [pcm(30000, 0, 0.3), pcm(20000, 0, 0.3), pcm(25000, 0, 0.3)];
			const { host, calls } = makeHost({
				files: { 'v/loops': ['bg.mp4'] },
				audio: { 'v/loops': videoAudio, 'm/tracks': sources },
				audioSink: true,
			});
			const layers = [
				base('bg', 'video', { src: card('v', 'loops'), loop: true, volume: videoVolume }, { visible: videoVisible }),
				base('music', 'audio', { src: card('m', 'tracks'), volume: 0.5, onlyWhenNoVideoAudio: only }),
			];
			const scene = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: sceneOf(layers), cards: {}, host });
			await scene.ready();
			return { scene, layers, calls, sources };
		};
		/** Видео: левый канал — номер кадра ролика (для проверки времени), правый — тишина; музыка — только справа. */
		const clipAudio = () => [pcm(clipLen, (k) => (k % 1000) / 1000, 0)];
		{
			// Склейка блоков = один длинный блок (видео + музыка, огибающая, стыки треков).
			const one = await audioScene({ videoAudio: clipAudio() });
			const two = await audioScene({ videoAudio: clipAudio() });
			const total = 3 * RATE;
			const long = await one.scene.audio(0, total);
			const parts = new Float32Array(total * 2);
			for (let from = 0, i = 0; from < total; i++) {
				const count = Math.min([1470, 1000, 2205, 1][i % 4], total - from);
				parts.set(await two.scene.audio(from, count), from * 2);
				from += count;
			}
			let diff = 0;
			for (let i = 0; i < long.length; i++) diff = Math.max(diff, Math.abs(long[i] - parts[i]));
			expectEqual(`${where}: звук блоками = одним блоком`, diff, 0);
			// Время видео — по модулю длины ролика: на 2,5 с звучит кадр ролика 0,5 с.
			const k = Math.round(2.5 * RATE);
			expectEqual(`${where}: звук видео по модулю длины ролика`, r3(long[k * 2]), r3((Math.round(0.5 * RATE) % 1000) / 1000));
			// Видео с дорожкой и громкостью 1 глушит музыку (правый канал) с самого начала.
			const right = (buf, from, to) => Math.max(...Array.from({ length: to - from }, (_, i) => Math.abs(buf[(from + i) * 2 + 1])));
			expectEqual(`${where}: видео с дорожкой глушит музыку с onlyWhenNoVideoAudio`, right(long, 0, RATE), 0);
			// Скрыли видео — музыка плавно возвращается за ~0,5 с, без скачка.
			const hidden = one.layers.map((l) => (l.id === 'bg' ? { ...l, visible: false } : l));
			await one.scene.renderFrame(90, 0);
			await one.scene.apply(sceneOf(hidden), {});
			const back = await one.scene.audio(total, RATE);
			let jump = 0;
			for (let i = 1; i < RATE; i++) jump = Math.max(jump, Math.abs(back[i * 2 + 1] - back[(i - 1) * 2 + 1]));
			const level = Math.max(...one.sources.map((s) => s.read(0, 1)[1])) * 0.5;
			expectEqual(`${where}: музыка возвращается плавно за ~0,5 с`, [right(back, 0, 10) < 0.01, right(back, Math.round(0.6 * RATE), RATE) > 0, jump <= level * S.envelopeStep() * 1.01 + 1e-7], [true, true, true]);
			expectEqual(`${where}: скрытое видео не звучит`, Math.max(...Array.from({ length: RATE }, (_, i) => Math.abs(back[i * 2]))), 0);
			one.scene.dispose();
			two.scene.dispose();
		}
		{
			// Видео без дорожки и видео с volume 0 музыку не глушат.
			const noTrack = await audioScene({ videoAudio: [] });
			const silent = await audioScene({ videoAudio: clipAudio(), videoVolume: 0 });
			const a = await noTrack.scene.audio(0, 2000);
			const b = await silent.scene.audio(0, 2000);
			expectEqual(`${where}: видео без дорожки и с volume 0 — музыка играет`, [a[1] > 0, b[1] > 0, b[0]], [true, true, 0]);
			noTrack.scene.dispose();
			silent.scene.dispose();
		}
		{
			// Стык треков без тишины: музыка одна, треки — постоянный уровень своего номера.
			const tracks = [pcm(3000, 0.1), pcm(2000, 0.2), pcm(2500, 0.3)];
			const { scene } = await audioScene({ videoAudio: [], tracks, videoVisible: false, only: false });
			const buf = await scene.audio(0, 20000);
			const levels = [];
			let silentFrames = 0;
			for (let i = 0; i < 20000; i++) {
				const v = r3(buf[i * 2]);
				if (v === 0) silentFrames++;
				if (levels.at(-1) !== v) levels.push(v);
			}
			const order = new S.TrackSchedule([3000, 2000, 2500], 'music').order(levels.length);
			expectEqual(`${where}: стык треков без тишины, порядок — расписание с зерном id слоя`, [silentFrames, levels], [0, order.map((k) => r3([0.1, 0.2, 0.3][k] * 0.5))]);
			scene.dispose();
		}
		{
			// Хозяин включил звук после создания (превью): источники догружаются, до того — тишина.
			const { host, calls } = makeHost({ files: { 'v/loops': ['bg.mp4'] }, audio: { 'm/tracks': [pcm(5000, 0.4)] } });
			const scene = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: sceneOf([base('music', 'audio', { src: card('m', 'tracks'), volume: 1, onlyWhenNoVideoAudio: false })]), cards: {}, host });
			await scene.ready();
			const quiet = await scene.audio(0, 10);
			host.audioSink = true;
			const firstBlock = await scene.audio(10, 10);
			await tick();
			const later = await scene.audio(20, 10);
			expectEqual(`${where}: звук включён на ходу — догрузка, сначала тишина`, [calls.audio, quiet[0], firstBlock[0], r3(later[0])], [['m/tracks'], 0, 0, 0.4]);
			scene.dispose();
		}
	} finally {
		dom.restore();
	}
}
