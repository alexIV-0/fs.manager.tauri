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
//   2.5  (add-chart-3d) части сборки и файлы поля: слой плагина получает от хозяина сцены `loadPart`
//        (`host.layerPart(id, line, name)` — своего плагина и линии, часть из байтов хозяина доходит до
//        кадра) и `files` (`host.files(ref)` — все файлы поля по порядку); у хозяина без них — у слоя без
//        них, 3D-слой рисует сообщение «3D недоступен» и не падает; отказ хозяина — сообщение с причиной;
//        apply без update — новое окружение, смена линии — перезагрузка с частью новой линии.
//   шрифт сайта (решение владельца 2026-12-22): ссылку `site-font` подставляет сайт, «Сцена» только зовёт
//        `loadFonts` по ней (один раз на семейство); без файла у хозяина, семейство не зарегистрировано, семейство
//        не из списка — одно предупреждение у слоя, текст рисует запасной `sans-serif`; карточка — как раньше.
//   шрифты кадра (`scene.fonts`: поля стиля слоёв плагинов) — все у хозяина до `ready()`, даже если слой их не
//        просил; неудача — предупреждение вне слоёв; `apply` — новый список, прежние из кеша; нет поля — нет запросов.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const RATE = 44100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ── Поддельный 2D-контекст: записывает вызовы и присваивания ─────────────────────────────────
/** Path2D (иконки плашек кодом, add-scene-widgets 7.2): подделка хранит путь — запись вызовов остаётся текстом. */
class FakePath2D {
	constructor(d) {
		this.d = String(d);
	}
}

function recorder(width = 1920, height = 1080) {
	const calls = [];
	const state = { globalAlpha: 1 };
	// save / restore — как у настоящего холста: состояние (альфа, цвет, шрифт) возвращается (нужно плашкам, 7.2).
	const stack = [];
	const gradient = () => ({ addColorStop: () => {} });
	const target = {
		canvas: { width, height },
		measureText: (text) => ({ width: String(text).length * 10 }),
		createLinearGradient: gradient,
		createRadialGradient: gradient,
		getLineDash: () => [],
		save: () => {
			calls.push(['save']);
			stack.push({ ...state });
		},
		restore: () => {
			calls.push(['restore']);
			Object.assign(state, stack.pop() ?? { globalAlpha: 1 });
		},
	};
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? r3(a) : a instanceof FakePath2D ? { path: a.d } : a?.label ?? a))]);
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
		Path2D: FakePath2D,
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
const refKey = (ref) => (ref.kind === 'library-card' ? `${ref.cardId}/${ref.field}` : ref.kind === 'site-font' ? `site-font:${ref.family}` : `${ref.projectId}/${ref.fileId}`);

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

function makeHost({ files = {}, audio = {}, fonts = {}, layers = {}, parts = null, hostFiles = null, audioSink = false, live = true } = {}) {
	const calls = { media: [], audio: [], loadFonts: [], layer: [], layerPart: [], files: [] };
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
		layerEnv: () => ({ host: 'site', live, fetch: host.fetch, log: (level, text) => logs.push([level, text]), signal: controller.signal }),
		log: (level, text) => logs.push([level, text]),
	};
	// add-chart-3d 2.5: хозяин, который даёт слоям части сборки и файлы поля. Часть — ESM-текст «с диска»
	// хозяина (модуль из байтов) или готовый объект; части нет — отказ с причиной.
	if (parts)
		host.layerPart = async (id, line, name) => {
			calls.layerPart.push(`${id}@${line}/${name}`);
			const part = parts[`${id}@${line}/${name}`];
			if (part === undefined) throw new Error(`нет части ${name} у ${id}@${line}`);
			return typeof part === 'string' ? import(`data:text/javascript,${encodeURIComponent(part)}`) : part;
		};
	if (hostFiles)
		host.files = async (ref) => {
			calls.files.push(refKey(ref));
			return hostFiles(ref);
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

/** Поддельный слой «как chart@0.2»: 3D-стиль грузит часть `view3d` через `env.loadPart` (нет её — сообщение «3D недоступен»), файл объекта мира — `env.files`. */
function fake3dLayerModule() {
	const log = { envs: [], loadPart: [], files: [], create: 0, dispose: 0, drawn: [] };
	const create = async (props, env) => {
		log.create++;
		log.envs.push({ loadPart: typeof env.loadPart, files: typeof env.files });
		let part = null;
		let error = null;
		if (props.style?.view === '3d') {
			if (typeof env.loadPart !== 'function') error = '3D недоступен: хозяин не загружает части сборки';
			else {
				log.loadPart.push('view3d');
				try {
					part = await env.loadPart('view3d');
				} catch (e) {
					error = `3D недоступен: ${e.message}`;
				}
			}
		}
		const src = props.style?.world?.objects?.[0]?.props?.src;
		if (src && typeof env.files === 'function') log.files.push(await env.files(src));
		return {
			draw(ctx) {
				const text = part ? `world:${part.createWorld3d().render()}` : (error ?? 'flat');
				log.drawn.push(text);
				ctx.fillText(text, 0, 0);
			},
			dispose() {
				log.dispose++;
			},
		};
	};
	return { mod: { default: { type: 'fake3d', create } }, log };
}

export default async function pluginCase(t) {
	const { root, distr, fail, expectEqual, exists, loadTs } = t;
	const note = (text) => Array.isArray(t.notes) && t.notes.push(`${where}: ${text}`);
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

		// ── add-chart-3d 2.5: слою — loadPart и files от хозяина сцены ─────────────────────────────────
		{
			// Часть «на диске хозяина» — байты ESM; слой получает из них модуль и рисует его результат.
			const PART_SRC = "export const marker = 'view3d-part'; export function createWorld3d() { return { render: () => marker }; }";
			const chart = fake3dLayerModule();
			const model = card('m', 'model');
			const fieldFiles = [{ name: 'a.gltf', url: 'lib/a.gltf' }, { name: 'a.bin', url: 'lib/a.bin' }, { name: 'tex.png', url: 'lib/tex.png' }];
			const { host, calls } = makeHost({
				layers: { fake3d: chart.mod },
				parts: { 'fake3d@0.2/view3d': PART_SRC },
				hostFiles: (ref) => (refKey(ref) === 'm/model' ? fieldFiles : []),
			});
			const den = base('den', 'plugin', { plugin: { id: 'fake3d', line: '0.2' }, style: { view: '3d', world: { objects: [{ type: 'model', props: { src: model } }] } } }, { w: 640, h: 360 });
			const old = base('old', 'plugin', { plugin: { id: 'fake3d', line: '0.1' }, style: { view: '3d' } }, { x: 640, w: 640, h: 360 });
			const flat = base('flat', 'plugin', { plugin: { id: 'fake3d', line: '0.2' }, style: { view: '2d' } }, { x: 1280, w: 640, h: 360 });
			const rec = recorder();
			const scene = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => rec.ctx }, scene: sceneOf([den, old, flat]), cards: {}, host });
			const ready = await scene.ready();
			const frame = await scene.renderFrame(1, 1_000_000);
			expectEqual(`${where}: 2.5 слой получает от хозяина loadPart и files`, chart.log.envs, [
				{ loadPart: 'function', files: 'function' },
				{ loadPart: 'function', files: 'function' },
				{ loadPart: 'function', files: 'function' },
			]);
			expectEqual(`${where}: 2.5 часть — своего плагина и линии (как layer.js), плоский стиль части не просит`, [calls.layerPart, chart.log.loadPart], [['fake3d@0.2/view3d', 'fake3d@0.1/view3d'], ['view3d', 'view3d']]);
			expectEqual(`${where}: 2.5 байты части дошли до слоя и нарисованы; у линии без части — «3D недоступен» с причиной; плоский — без части`, chart.log.drawn, ['world:view3d-part', '3D недоступен: нет части view3d у fake3d@0.1', 'flat']);
			expectEqual(`${where}: 2.5 нарисовано в холст слоя и перенесено в кадр`, [dom.created.canvas.filter((c) => c.rec.calls.some((k) => k[0] === 'fillText' && k[1] === 'world:view3d-part')).length, rec.calls.filter((c) => c[0] === 'drawImage' && c[1] === 'surface:640x360').length, frame.layerErrors], [1, 3, []]);
			expectEqual(`${where}: 2.5 файлы поля — через host.files со ссылкой слоя, все файлы по порядку`, [calls.files, chart.log.files], [['m/model'], [fieldFiles]]);
			expectEqual(`${where}: 2.5 отказ хозяина — не ошибка слоя, предупреждения по слою`, [ready.byLayer.den, ready.byLayer.old], [undefined, undefined]);
			// apply: у слоя нет update — новый экземпляр с новым окружением (та же линия — та же часть); смена линии — перезагрузка.
			const tuned = { ...den, props: { ...den.props, style: { ...den.props.style, lang: 'en' } } };
			expectEqual(`${where}: 2.5 apply — новая сцена принята`, await scene.apply(sceneOf([tuned, old, flat]), {}), { ok: true });
			await scene.renderFrame(2, 1_033_000);
			expectEqual(`${where}: 2.5 apply без update — новое окружение слоя, часть та же, старый экземпляр освобождён`, [chart.log.envs.length, calls.layerPart, chart.log.dispose], [4, ['fake3d@0.2/view3d', 'fake3d@0.1/view3d', 'fake3d@0.2/view3d'], 1]);
			const moved = { ...tuned, props: { ...tuned.props, plugin: { id: 'fake3d', line: '0.3' } } };
			expectEqual(`${where}: 2.5 apply со сменой линии — новая сцена принята`, await scene.apply(sceneOf([moved, old, flat]), {}), { ok: true });
			await scene.renderFrame(3, 1_066_000);
			expectEqual(`${where}: 2.5 смена линии — перезагрузка с частью новой линии`, [calls.layerPart.at(-1), chart.log.drawn.at(-3)], ['fake3d@0.3/view3d', '3D недоступен: нет части view3d у fake3d@0.3']);
			scene.dispose();

			// Хозяин без layerPart и files (окно эфира до add-stream-runner 4.5): у слоя их нет — как раньше.
			const bare = fake3dLayerModule();
			const bareHost = makeHost({ layers: { fake3d: bare.mod } });
			const bareScene = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: sceneOf([den]), cards: {}, host: bareHost.host });
			await bareScene.ready();
			const bareFrame = await bareScene.renderFrame(1, 1_000_000);
			expectEqual(`${where}: 2.5 хозяин без части — у слоя нет loadPart и files, кадр с сообщением «3D недоступен», слой не падает`, [bare.log.envs, bare.log.drawn, bareFrame.layerErrors, bareHost.calls.layerPart], [[{ loadPart: 'undefined', files: 'undefined' }], ['3D недоступен: хозяин не загружает части сборки'], [], []]);
			expectEqual(`${where}: 2.5 хозяин без files — файлов поля слой не просит`, bare.log.files, []);
			bareScene.dispose();

			// Настоящий chart@0.2 (сборка на диске; add-chart-3d): через «Сцену» его 3D-слой получает свою часть — хозяина
			// зовут с `chart@0.2/view3d`, и в журнале нет «хозяин не загружает части сборки»; у хозяина без части — есть.
			const realPartFile = path.join(distr, 'chart@0.2', 'view3d.part.js');
			if (await exists(realPartFile)) {
				const realMod = await import(pathToFileURL(path.join(distr, 'chart@0.2', 'layer.js')).href + '?case=streamScene');
				const realPart = await import(pathToFileURL(realPartFile).href + '?case=streamScene');
				const denScene = () => sceneOf([base('c3', 'plugin', { plugin: { id: 'chart', line: '0.2' }, style: { preset: 'den3d' } }, { w: 640, h: 360 })]);
				const run = async (opts) => {
					const h = makeHost({ layers: { chart: realMod }, ...opts });
					const s = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: denScene(), cards: {}, host: h.host });
					await s.ready();
					const f = await s.renderFrame(1, 1_000_000);
					s.dispose();
					return { part: h.calls.layerPart, errors: f.layerErrors, noHost: h.logs.some(([, text]) => /хозяин не загружает части сборки|the host cannot load build parts/.test(text)) };
				};
				const withPart = await run({ parts: { 'chart@0.2/view3d': realPart } });
				const without = await run({});
				expectEqual(`${where}: 2.5 настоящий chart@0.2 — часть через хозяина сцены (сообщения хозяина без части нет), без неё — сообщение`, [withPart, without], [
					{ part: ['chart@0.2/view3d'], errors: [], noHost: false },
					{ part: [], errors: [], noHost: true },
				]);
			} else note('chart@0.2 с частью view3d на диске нет — настоящий «График» через «Сцену» не проверен');

		}

		// ── Шрифт сайта (решение владельца 2026-12-22): ссылку подставляет сайт, «Сцена» зовёт loadFonts и называет шрифт сайта ──

		{

			const siteFont = (family) => ({ kind: 'site-font', family });

			// Хозяину известны два семейства; у «Caveat» под именем семейства зарегистрирован другой шрифт; «Unbounded» не доставлен.

			const { host, calls } = makeHost({

				fonts: { 'site-font:Russo One': { families: ['Russo One'], failed: [] }, 'site-font:Caveat': { families: ['Other'], failed: [] } },

			});

			const rec = recorder();

			const text = (id, family, ref) => base(id, 'text', textProps(id, family, ref), { x: 0, y: 0, w: 1920, h: 120 });

			const scene = await createScene({

				canvas: { width: 1920, height: 1080, getContext: () => rec.ctx },

				scene: sceneOf([text('ok', 'Russo One', siteFont('Russo One')), text('other', 'Caveat', siteFont('Caveat')), text('nofile', 'Unbounded', siteFont('Unbounded')), text('sys', 'sans-serif'), text('unknown', 'Arial')]),

				cards: {},

				host,

			});

			const ready = await scene.ready();

			await scene.renderFrame(1, 1_000_000);

			const kind = (id) => (ready.byLayer[id] ?? []).map((w) => (/не зарегистрирован хозяином/.test(w) ? 'unregistered' : /шрифт сайта .* не загрузился/.test(w) ? 'failed' : /нет файла/.test(w) ? 'nofile' : w));

			expectEqual(`${where}: шрифт сайта — файл по ссылке без предупреждения; не тот, не доставлен, не из списка — одно предупреждение`, [kind('ok'), kind('other'), kind('nofile'), kind('sys'), kind('unknown')], [[], ['unregistered'], ['failed'], [], ['nofile']]);

			expectEqual(`${where}: шрифт сайта — хозяина просят по ссылке, один раз на семейство`, calls.loadFonts, ['site-font:Russo One', 'site-font:Caveat', 'site-font:Unbounded']);

			expectEqual(`${where}: шрифт сайта — текст семейством слоя с запасным sans-serif`, rec.calls.filter((c) => c[0] === '=font').map((c) => c[1]), ['40px "Russo One", sans-serif', '40px "Caveat", sans-serif', '40px "Unbounded", sans-serif', '40px sans-serif', '40px "Arial", sans-serif']);

			// Смена шрифта на лету: оба семейства хозяин уже регистрировал — новых запросов нет, предупреждение — по новому шрифту.

			const moved = sceneOf([text('ok', 'Caveat', siteFont('Caveat')), text('other', 'Russo One', siteFont('Russo One')), text('nofile', 'Unbounded', siteFont('Unbounded')), text('sys', 'sans-serif'), text('unknown', 'Arial')]);

			expectEqual(`${where}: шрифт сайта — apply принят`, await scene.apply(moved, {}), { ok: true });

			const after = await scene.ready();

			expectEqual(`${where}: шрифт сайта — apply: предупреждения по новым шрифтам, кеш хозяина не спрашивают зря`, [calls.loadFonts.length, (after.byLayer.ok ?? []).length, (after.byLayer.other ?? []).length], [3, 1, 0]);

			scene.dispose();

		}


		// ── Шрифты кадра (`scene.fonts`: поля стиля слоёв плагинов): регистрируются у хозяина до первого кадра ──

		{

			const siteFont = (family) => ({ kind: 'site-font', family });

			// «Caveat» доставлен с нечитаемым файлом, «Unbounded» хозяину не известен.

			const chart = fakeLayerModule('fakeChart');

			const { host, calls } = makeHost({ layers: { fakeChart: chart.mod }, fonts: { 'site-font:Russo One': { families: ['Russo One'], failed: [] }, 'site-font:Caveat': { families: ['Caveat'], failed: ['x.ttf'] } } });

			const rec = recorder();

			const withFonts = (fonts) => ({ ...sceneOf([base('c', 'plugin', { plugin: { id: 'fakeChart', line: '0.2' } })]), fonts });

			const scene = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => rec.ctx }, scene: withFonts([siteFont('Russo One'), siteFont('Caveat'), siteFont('Unbounded')]), cards: {}, host });

			const ready = await scene.ready();

			const fontWarns = (w) => w.filter((x) => /шрифт/.test(x)).map((x) => (/не читается/.test(x) ? 'broken' : /не загрузился/.test(x) ? 'failed' : x));

			expectEqual(`${where}: шрифты кадра — каждый у хозяина до ready, даже если ни один слой его не просил`, calls.loadFonts, ['site-font:Russo One', 'site-font:Caveat', 'site-font:Unbounded']);

			expectEqual(`${where}: шрифты кадра — предупреждения вне слоёв: нечитаемый файл назван, не доставленный — запасной`, [fontWarns(ready.warnings), Object.keys(ready.byLayer).length], [['broken', 'failed'], 0]);

			// apply с другим набором: новый список предупреждений, прежние шрифты — из кеша хозяина.

			expectEqual(`${where}: шрифты кадра — apply принят`, await scene.apply(withFonts([siteFont('Russo One')]), {}), { ok: true });

			const after = await scene.ready();

			expectEqual(`${where}: шрифты кадра — apply: предупреждения только по новым, кеш хозяина не спрашивают зря`, [fontWarns(after.warnings), calls.loadFonts.length], [[], 3]);

			scene.dispose();

		}


		// Без `fonts` в сцене (старые сцены) — хозяина о шрифтах кадра не спрашивают.

		{

			const chart = fakeLayerModule('fakeChart');

			const { host, calls } = makeHost({ layers: { fakeChart: chart.mod } });

			const scene = await createScene({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: sceneOf([base('c', 'plugin', { plugin: { id: 'fakeChart', line: '0.2' } }, { w: 640, h: 360 })]), cards: {}, host });

			await scene.ready();

			expectEqual(`${where}: шрифты кадра — нет поля, нет запросов`, calls.loadFonts, []);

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

	// ── 0.2 (add-scene-widgets 6.1–6.3): сцена v2 — строгий разбор, опрос источников, текст с bind ─────────
	{
		const where2 = `${ID} 0.2`;
		const file2 = path.join(distr, `${ID}@0.2`, 'scene.js');
		if (!(await exists(file2))) t.notes.push(`${where2}: нет сборки ${ID}@0.2 — раздел 0.2 пропущен (частная сборка или npm run plug:build ${ID})`);
		else {
			const S2 = await import(pathToFileURL(file2).href + '?case=streamScene');
			const create2 = S2.default;
			const chartLine = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
			const chartFile = path.join(distr, `chart@${chartLine}`, 'layer.js');
			// Каталог графика — настоящий (из сборки); нет сборки — минимальный с теми же id и форматами.
			const catalog = (await exists(chartFile)) ? (await import(pathToFileURL(chartFile).href + '?case=streamScene')).signalCatalog : [
				{ id: 'price', kind: 'value', title: { ru: 'Цена', en: 'Price' }, format: 'price' },
				{ id: 'priceDigits', kind: 'value', title: { ru: 'Знаков у цены', en: 'Price digits' }, format: 'integer' },
				{ id: 'rsi', kind: 'value', title: { ru: 'RSI', en: 'RSI' }, format: 'integer' },
				{ id: 'trend', kind: 'state', title: { ru: 'Тренд', en: 'Trend' }, states: [{ id: 'bull', title: { ru: 'быки', en: 'bull' } }, { id: 'bear', title: { ru: 'медведи', en: 'bear' } }, { id: 'none', title: { ru: 'тренда нет', en: 'none' } }] },
			];
			const canvasOf = (rec) => ({ width: 1920, height: 1080, getContext: () => rec.ctx });
			const texts = (rec) => rec.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);

			// Поддельный слой-источник «как график»: draw, signals(frame) (считает вызовы и кадры), каталог — именованный экспорт.
			const fakeSourceModule = (id, { throwSignals = false } = {}) => {
				const log = { signals: 0, frames: [], draw: 0, value: 87123.45, states: { tick: 'up' }, changes: {} };
				const create = async () => ({
					draw(ctx, frame) {
						log.draw++;
						ctx.fillRect(0, 0, frame.width, frame.height);
						ctx.fillText(`${id}:${frame.t}`, 0, 0);
					},
					signals(frame) {
						log.signals++;
						log.frames.push(JSON.parse(JSON.stringify(frame)));
						if (throwSignals) throw new Error('источник упал');
						return { ready: true, values: { price: log.value, priceDigits: 2, rsi: 62 }, states: { trend: 'bull', ...log.states }, changes: log.changes ?? {}, events: [] };
					},
					dispose() {},
				});
				return { mod: { default: { type: id, create }, signalCatalog: catalog }, log };
			};
			const badge = (id, kind, source, over = {}) => base(id, 'badge', { kind, source, lang: 'en', colors: { text: '#EEF2F6', muted: '#7D8796', up: '#22E3A1', down: '#FF4D61', hot: '#FF6B3D', cold: '#5CC8FF', warn: '#FFC24B', panel: '#0B0F14', border: '#1F2630' }, panel: null, align: 'left', animate: true, font: { family: 'sans-serif' } }, { w: 420, h: 110, ...over });
			const scene2 = (layers, over = {}) => ({ version: 2, canvas: { width: 1920, height: 1080, fps: 30 }, layers, ...over });
			const textLayer = (id, text, bind, over = {}) => base(id, 'text', { ...textProps(text, 'Inter Tight', { kind: 'site-font', family: 'Inter Tight' }), ...(bind ? { bind } : {}) }, over);
			const FONTS = { 'site-font:Inter Tight': { families: ['Inter Tight'], failed: [] } };
			const runFrames = async (scene, n, now0 = 1_700_000_000_000) => {
				for (let i = 0; i < n; i++) await scene.renderFrame(i, now0 + i * 33);
			};

			// 1.2 пример сцены v2 (fixtures/stream-scene-v2.example.json — тот же, что docs сайта): скрытый график-источник,
			// видимый график, 8 плашек, текст «BTC {price} · RSI {rsi}»; с add-stream-reactions 2.2 — персонаж, баннер, музыка
			// и 6 правил «Как в Den» (слой правил — тот же скрытый источник: вызов по-прежнему один за такт) — принимается
			// «Сценой» 0.2, в пределах v2. Случая stream-task.mjs (схема задачи) ещё нет — группа 8 ждёт add-stream-runner 3.2.
			{
				const { STREAM_SCENE_LIMITS_V2, SCENE_BADGE_KINDS } = await loadTs('kit/plugin/contract.ts', 'streamScene-contract');
				const raw = await (await import('fs/promises')).readFile(path.join(root, 'scripts', 'plugin-cases', 'fixtures', 'stream-scene-v2.example.json'), 'utf8');
				const example = JSON.parse(raw);
				const src = fakeSourceModule('chart-source');
				// Персонаж примера: 18 полей карточки — по файлу у хозяина (клипы в Node не играют — без DOM).
				const den = example.layers.find((l) => l.type === 'character');
				const denFiles = Object.fromEntries(den.props.states.map((state) => [`${den.props.card.cardId}/${state}`, [`${state}-1.webm`, `${state}-2.webm`]]));
				const { host } = makeHost({ files: denFiles, fonts: { ...FONTS, 'site-font:JetBrains Mono': { families: ['JetBrains Mono'], failed: [] }, 'site-font:Anton': { families: ['Anton'], failed: [] } }, layers: { chart: src.mod } });
				const cardId = example.layers.find((l) => l.type === 'plugin').props.style.cardId;
				const scene = await create2({ canvas: canvasOf(recorder()), scene: example, cards: { [cardId]: { title: 'Стиль графика', values: { style: '{"view":"2d"}' } } }, host });
				const ready = await scene.ready();
				await runFrames(scene, 3);
				expectEqual(`${where2}: 1.2 пример сцены v2 — принимается, в пределах v2, 8 видов плашек по одному, персонаж / баннер / музыка и 6 правил, скрытый источник опрашивается раз за такт, одно предупреждение — клипы персонажа без метаданных у этого хозяина`, [S2.rejectReason(example, null), new TextEncoder().encode(raw).length <= STREAM_SCENE_LIMITS_V2.maxSceneBytes, example.layers.length, example.layers.filter((l) => ['character', 'banner', 'audio'].includes(l.type)).map((l) => l.type), example.reactions.rules.length, example.layers.filter((l) => l.type === 'badge').map((l) => l.props.kind).sort(), [...SCENE_BADGE_KINDS].sort(), example.layers.find((l) => l.id === 'chart-source').visible, src.log.signals, ready.warnings], [null, true, 14, ['audio', 'character', 'banner'], 6, ['change', 'countdown', 'heat', 'live', 'pair', 'price', 'trend', 'weather'], ['change', 'countdown', 'heat', 'live', 'pair', 'price', 'trend', 'weather'], false, 3, [`«Ведущий»: клипы не читаются (нет длительности) — пропущены (36): idle/idle-1.webm, idle/idle-2.webm, bored/bored-1.webm, bored/bored-2.webm, watch/watch-1.webm, watch/watch-2.webm, sleepy/sleepy-1.webm, sleepy/sleepy-2.webm, tense1/tense1-1.webm, tense1/tense1-2.webm, tense2/tense2-1.webm, tense2/tense2-2.webm, …`]]);
				scene.dispose();
			}

			// 6.1 v1-сцена рисуется побайтно как в 0.1 (запись вызовов холста кадра): текст с подстановочными скобками
			// без bind, слой плагина со signals (в v1 не опрашивается), незнакомый тип слоя (пропуск с предупреждением).
			{
				const mod = fakeLayerModule('demo');
				const layers = [textLayer('t', 'BTC {price} · x {{y}}'), base('p', 'plugin', { plugin: { id: 'demo', line: '1.0' }, mode: 'live' }, { x: 10, y: 20, w: 300, h: 200 }), base('u', 'foo', {})];
				const run = async (create) => {
					const rec = recorder();
					const { host, logs } = makeHost({ fonts: FONTS, layers: { demo: mod.mod } });
					const scene = await create({ canvas: canvasOf(rec), scene: sceneOf(layers), cards: {}, host });
					const ready = await scene.ready();
					await runFrames(scene, 4);
					const out = { calls: JSON.stringify(rec.calls), ready, signals: typeof scene.signals, logs: logs.filter((l) => l[0] === 'warn') };
					scene.dispose();
					return out;
				};
				const a = await run(createScene);
				const b = await run(create2);
				expectEqual(`${where2}: 6.1 v1-сцена на «Сцене» 0.2 — те же вызовы холста, предупреждения и журнал, что на 0.1 (запись ${JSON.parse(a.calls).length} вызовов)`, [b.calls === a.calls, b.ready, b.logs, a.signals, b.signals], [true, a.ready, a.logs, 'undefined', 'function']);
				expectEqual(`${where2}: 6.1 v1: незнакомый тип слоя — по-прежнему пропуск с предупреждением (не отказ)`, [a.ready.byLayer.u, b.ready.byLayer.u], [['«u»: тип слоя «foo» этой линии «Сцены» неизвестен — слой пропущен'], ['«u»: тип слоя «foo» этой линии «Сцены» неизвестен — слой пропущен']]);
			}
			// 6.1 строгий разбор v2: незнакомый тип слоя, вид плашки, ключ верхнего уровня — отказ с причиной; версия.
			{
				const refuse = async (scene) => {
					try {
						await create2({ canvas: canvasOf(recorder()), scene, cards: {}, host: makeHost({}).host });
						return null;
					} catch (e) {
						return String(e.message ?? e);
					}
				};
				// add-stream-reactions Д2 (группа 4.2): сцена с `reactions` и слоями `character` / `banner` принимается и разбирается
				// строго: негодное правило, персонаж без карточки, слоёв больше предела — отказ с причиной; прочее (пределы реакций,
				// подстановки сцены) — случай streamScene-reactions.mjs.
				const character = base('den', 'character', { card: { cardId: 'c' }, states: ['idle'], base: 'idle', volume: 1, feather: { top: 0, bottom: 0.22 } });
				const banner = () => base('b', 'banner', { font: { family: 'sans-serif' }, titleSize: 118, subtitleSize: 34, glow: true, uppercaseSubtitle: true, enterSec: 0.35 });
				const reactions = { warmupSec: 8, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en', rules: [{ id: 'r1', name: '', enabled: true, when: { layer: 'chart', signal: 'pumpUp', cond: { op: 'event' } }, mode: 'once', cooldownSec: 60, priority: 50, urgent: false, actions: [{ type: 'visible', target: { layer: 'b' }, visible: false, sec: 10 }] }] };
				const bad = (over) => scene2([], { reactions: { ...reactions, rules: [{ ...reactions.rules[0], ...over }] } });
				const [t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11, t12] = [
					await refuse(scene2([base('x', 'foo', {})])),
					await refuse(scene2([badge('b', 'nope', 'chart')])),
					await refuse(scene2([], { rules: [] })),
					await refuse({ ...scene2([]), version: 3 }),
					await refuse(scene2([], { reactions })),
					await refuse(scene2([character])),
					await refuse(scene2([banner()])),
					await refuse(bad({ when: { layer: 'chart', cond: { op: 'event' } } })),
					await refuse(bad({ actions: [{ type: 'effect', layer: 'chart', effect: 'nope' }] })),
					await refuse({ ...scene2([character, base('den2', 'character', character.props), base('den3', 'character', character.props)]), reactions }),
					await refuse({ ...scene2([banner(), base('b2', 'banner', banner().props)]), reactions }),
					await refuse(scene2([base('den', 'character', { states: ['idle'] })])),
				];
				expectEqual(`${where2}: 6.1 строгий разбор v2 — незнакомый тип слоя, вид плашки, ключ верхнего уровня, версия: отказ с причиной; с реакциями (add-stream-reactions 4.2) — сцена с правилами, персонажем и баннером принимается, негодное правило, лишние слои и персонаж без карточки — отказ с причиной`, [t1, t2, t3, t4, S2.SCENE_KEYS_V2, t5, t6, t7, t8, t9, t10, t11, t12], [
					'сборка «Сцены» не знает слой «x» (тип «foo») — обновите набор плагинов',
					'сборка «Сцены» не знает вид плашки «nope» (слой «b») — обновите набор плагинов',
					'у сцены v2 незнакомый ключ «rules» — эта сборка «Сцены» его не знает, обновите набор плагинов',
					'версия сцены не 1 и не 2 — нужна другая линия «Сцены»',
					['version', 'canvas', 'layers', 'fonts', 'reactions'],
					null,
					null,
					null,
					'реакции сцены не разбираются: правило «r1»: нужен слой и сигнал (layer, signal) или встроенный сигнал сцены (scene)',
					'реакции сцены не разбираются: правило «r1», действие №1: незнакомый эффект «nope» — обновите набор плагинов',
					'слоёв «Персонаж» больше 2',
					'слоёв «Баннер» больше 1',
					'слой «den» (персонаж): у персонажа нет карточки (props.card.cardId)',
				]);
				// apply со сменой версии — отказ: линия «Сцены» уже загружена, меняется только перезапуском эфира.
				const v1 = sceneOf([textLayer('t', 'v1')]);
				const v2 = scene2([textLayer('t', 'v2')]);
				for (const [first, second, label] of [[v1, v2, '1 → 2'], [v2, v1, '2 → 1']]) {
					const rec = recorder();
					const scene = await create2({ canvas: canvasOf(rec), scene: first, cards: {}, host: makeHost({ fonts: FONTS }).host });
					await scene.ready();
					const r = await scene.apply(second, {});
					expectEqual(`${where2}: 6.1 apply v${label} — отказ «меняется только перезапуском эфира»; сцена та же`, [r, scene === null ? null : (await scene.ready()).warnings], [{ ok: false, reason: `версия сцены меняется (${label}) только перезапуском эфира — линия «Сцены» уже загружена` }, []]);
					scene.dispose();
				}
				const v2b = scene2([textLayer('t', 'a')]);
				const rec = recorder();
				const scene = await create2({ canvas: canvasOf(rec), scene: v2b, cards: {}, host: makeHost({ fonts: FONTS }).host });
				await scene.ready();
				expectEqual(`${where2}: 6.1 apply внутри v2 (те же версия и холст) — принимается`, await scene.apply(scene2([textLayer('t', 'b'), badge('bd', 'price', 'chart')]), {}), { ok: true });
				scene.dispose();
			}
			// 6.2 опрос источников: один вызов signals за такт на источник (две плашки + текст), скрытый источник тоже;
			// без ссылок — не опрашивается; `{слой.имя}` — тоже источник; упавший — пустые данные и строка журнала раз в минуту.
			{
				const chart = fakeSourceModule('chart');
				const chart2 = fakeSourceModule('chart2');
				const layers = [base('chart', 'plugin', { plugin: { id: 'chart', line: '0.2' }, mode: 'live' }, { x: 120, y: 140, w: 1100, h: 620 }), badge('price', 'price', 'chart'), badge('trend', 'trend', 'chart'), textLayer('txt', 'BTC {price}', { source: 'chart' })];
				const { host, logs } = makeHost({ fonts: FONTS, layers: { chart: chart.mod, chart2: chart2.mod } });
				const rec = recorder();
				const scene = await create2({ canvas: canvasOf(rec), scene: scene2(layers), cards: {}, host });
				const ready = await scene.ready();
				await runFrames(scene, 3);
				const first = JSON.stringify(chart.log.frames);
				expectEqual(`${where2}: 6.2 две плашки и текст на один источник — signals(frame) один раз за такт, кадр — как у draw слоя (рамка, t, now)`, [chart.log.signals, chart2.log.signals, first, texts(rec).slice(-1)], [3, 0, JSON.stringify([0, 1, 2].map((n) => ({ t: n / 30, now: 1_700_000_000_000 + n * 33, width: 1100, height: 620, pixelRatio: 1 }))), ['BTC 87,123.45']]);
				expectEqual(`${where2}: 6.2 ready() без предупреждений (имена есть в каталоге); SceneInstance.signals() — данные источников по id, копия`, [ready, Object.keys(scene.signals()), scene.signals().chart.values, (scene.signals().chart.values.price = 1, scene.signals().chart.values.price)], [{ warnings: [], byLayer: {} }, ['chart'], { price: 87123.45, priceDigits: 2, rsi: 62 }, 87123.45]);
				// Скрытый источник (график-источник без рисования) — опрашивается так же.
				const hidden = scene2(layers.map((l) => (l.id === 'chart' ? { ...l, visible: false } : l)));
				expectEqual(`${where2}: 6.2 скрытый график-источник — apply и снова один вызов за такт`, [await scene.apply(hidden, {}), chart.log.signals, (await runFrames(scene, 2), chart.log.signals)], [{ ok: true }, 3, 5]);
				// `{слой.имя}` — второй источник; после apply без ссылок на него — не опрашивается.
				await scene.apply(scene2([layers[0], base('chart2', 'plugin', { plugin: { id: 'chart2', line: '0.2' } }), textLayer('txt', '{chart2.price} и {price}', { source: 'chart' })]), {});
				await runFrames(scene, 2);
				const after = [chart.log.signals, chart2.log.signals, Object.keys(scene.signals()).sort()];
				await scene.apply(scene2([layers[0], textLayer('txt', 'просто текст')]), {});
				await runFrames(scene, 2);
				expectEqual(`${where2}: 6.2 «{слой.имя}» добавляет источник; без ссылок источник не опрашивается`, [after, chart.log.signals, chart2.log.signals], [[7, 2, ['chart', 'chart2']], 7, 2]);
				scene.dispose();
				// Упавший источник: пустые данные на такт, в журнал — одна строка за минуту.
				const broken = fakeSourceModule('broken', { throwSignals: true });
				const b = makeHost({ fonts: FONTS, layers: { broken: broken.mod } });
				const s2 = await create2({ canvas: canvasOf(recorder()), scene: scene2([base('chart', 'plugin', { plugin: { id: 'broken', line: '0.2' } }), badge('bd', 'price', 'chart')]), cards: {}, host: b.host });
				await s2.ready();
				await runFrames(s2, 60);
				const inMinute = b.logs.filter((l) => l[0] === 'error').length;
				await s2.renderFrame(60, 1_700_000_000_000 + 60_000);
				await s2.renderFrame(61, 1_700_000_000_000 + 60_033);
				expectEqual(`${where2}: 6.2 упавший источник — пустые данные, плашка рисуется, журнал — не чаще раза в минуту`, [s2.signals().chart, inMinute, b.logs.filter((l) => l[0] === 'error').length, b.logs.find((l) => l[0] === 'error')?.[1]], [{ ready: false, values: {}, states: {}, changes: {}, events: [] }, 1, 2, 'источник «chart» не отдал данные: источник упал']);
				s2.dispose();
			}
			// 6.3 текст с bind: подстановка каждый такт, bind.lang, без bind — как есть; предупреждения — в ready().
			{
				const chart = fakeSourceModule('chart');
				const { host } = makeHost({ fonts: FONTS, layers: { chart: chart.mod } });
				const rec = recorder();
				const scene = await create2({
					canvas: canvasOf(rec),
					scene: scene2([base('chart', 'plugin', { plugin: { id: 'chart', line: '0.2' } }), textLayer('en', 'BTC {price}', { source: 'chart' }), textLayer('ru', 'BTC {price} · RSI {rsi} · {trend}', { source: 'chart', lang: 'ru' }), textLayer('raw', '{price} и {{price}}'), textLayer('nosrc', '{price}', {}), textLayer('unknown', '{foo} {price}', { source: 'chart' })], { fonts: [{ kind: 'site-font', family: 'Inter Tight' }] }),
					cards: {},
					host,
				});
				const ready = await scene.ready();
				await runFrames(scene, 1);
				const t1 = texts(rec);
				chart.log.value = 87150.5;
				await runFrames(scene, 1, 1_700_000_000_100);
				const t2 = texts(rec).slice(-5);
				expectEqual(`${where2}: 6.3 «BTC {price}» на поддельных данных — «BTC 87,123.45», lang ru — «BTC 87 123,45 · RSI 62 · быки»; без bind — как написано; каждый такт — новые числа`, [t1, t2], [
					['BTC 87,123.45', 'BTC 87 123,45 · RSI 62 · быки', '{price} и {{price}}', '{price}', '{foo} 87,123.45'],
					['BTC 87,150.50', 'BTC 87 150,50 · RSI 62 · быки', '{price} и {{price}}', '{price}', '{foo} 87,150.50'],
				]);
				expectEqual(`${where2}: 6.3 ready() — предупреждения подстановок у слоя: без источника, незнакомое имя; у остальных чисто`, [ready.byLayer, ready.warnings.length], [{ nosrc: ['«nosrc»: «{price}»: у слоя не задан источник — оставлено как написано'], unknown: ['«unknown»: «{foo}»: источник не отдаёт «foo» — оставлено как написано'] }, 2]);
				scene.dispose();
			}
			// 7.2 плашки в сцене: слой `badge` рисует в кадр сцены (цена — цветом тика, вписанная в рамку), шрифты плашки —
			// у хозяина (`font` и `numberFont`; незарегистрированное семейство — предупреждение, у цифрового «(цифры)»),
			// скрытая плашка не рисуется, источник `stale` — прозрачность 0,6, без источника — прочерк; иконки — без эмодзи.
			{
				const src = fakeSourceModule('chart');
				const fonts = { ...FONTS, 'site-font:JetBrains Mono': { families: ['JetBrains Mono'], failed: [] } };
				const { host, calls } = makeHost({ fonts, layers: { chart: src.mod } });
				const rec = recorder();
				const withFonts = (id, kind, fonts2, over = {}) => base(id, 'badge', { ...badge(id, kind, 'chart').props, ...fonts2 }, { x: 100, y: 40, w: 840, h: 220, ...over });
				const scene = await create2({
					canvas: canvasOf(rec),
					scene: scene2([
						base('chart', 'plugin', { plugin: { id: 'chart', line: '0.2' } }),
						withFonts('price', 'price', { font: { ref: { kind: 'site-font', family: 'Inter Tight' }, family: 'Inter Tight' }, numberFont: { ref: { kind: 'site-font', family: 'JetBrains Mono' }, family: 'JetBrains Mono' } }),
						withFonts('hidden', 'trend', {}, { visible: false }),
						withFonts('nosrc', 'countdown', { source: undefined }),
						withFonts('badfont', 'heat', { font: { family: 'Nope Sans' }, numberFont: { family: 'Nope Mono' } }, { x: 100, y: 300, w: 340, h: 64 }),
					]),
					cards: {},
					host,
				});
				const ready = await scene.ready();
				await runFrames(scene, 1);
				const lastStyle = (calls2, text) => {
					let style = '';
					for (const c of calls2) {
						if (c[0] === '=fillStyle') style = c[1];
						else if (c[0] === 'fillText' && c[1] === text) return style;
					}
					return null;
				};
				const at = () => rec.calls.findIndex((c, i) => c[0] === 'translate' && c[1] === 100 && c[2] === 40 && rec.calls[i + 1]?.[0] === 'scale' && rec.calls[i + 1][1] === 2);
				expectEqual(`${where2}: 7.2 плашки в сцене: цена в рамке (масштаб 2, по центру высоты) цветом тика, шрифты — у хозяина, скрытая не рисуется, без источника — прочерк, запись без эмодзи`, [
					rec.calls.slice(at() - 1, at() + 2),
					lastStyle(rec.calls, '87,123.45'),
					rec.calls.filter((c) => c[0] === '=font' && c[1] === '700 64px "JetBrains Mono", sans-serif').length,
					texts(rec).includes('BULLS IN CONTROL'),
					texts(rec).includes('—'),
					calls.loadFonts.filter((r) => r.startsWith('site-font:')).sort(),
					/\p{Extended_Pictographic}/u.test(JSON.stringify(rec.calls.map((c) => (c[1] && typeof c[1] === 'object' && 'path' in c[1] ? [c[0], c[1].path] : c)))),
				], [[['save'], ['translate', 100, 40], ['scale', 2, 2]], '#22E3A1', 1, false, true, ['site-font:Inter Tight', 'site-font:JetBrains Mono'], false]);
				expectEqual(`${where2}: 7.2 шрифты плашки: незарегистрированное семейство без файла — предупреждения у слоя, у цифрового с пометкой «(цифры)»`, [ready.byLayer.badfont, ready.byLayer.price ?? null], [['«badfont»: у шрифта «Nope Sans» нет файла (не из списка шрифтов сайта) — запасной (системный или программы)', '«badfont» (цифры): у шрифта «Nope Mono» нет файла (не из списка шрифтов сайта) — запасной (системный или программы)'], null]);
				// Источник stale: плашка рисуется с прозрачностью 0,6 (числа — последние).
				src.log.states = { feed: 'stale' };
				await runFrames(scene, 1);
				const staleAt = rec.calls.findLastIndex((c) => c[0] === 'fillText' && c[1] === '87,123.45');
				const alphas = rec.calls.slice(0, staleAt).filter((c) => c[0] === '=globalAlpha').slice(-2).map((c) => c[1]);
				expectEqual(`${where2}: 7.2 источник stale — плашка с прозрачностью 0,6, числа последние`, [alphas, rec.calls[staleAt][1]], [[1, 0.6], '87,123.45']);
				scene.dispose();
			}
		}
	}
	} finally {
		dom.restore();
	}
}
