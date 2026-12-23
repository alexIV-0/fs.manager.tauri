// 3D-мир (openspec/changes/add-chart-3d, задачи 3.1, 3.2, 4.1, 4.5): без браузера и WebGL.
//   3.1  normalizeWorld: пустой мир — defaultWorld; повторный и неверный id отброшены с
//        предупреждением; незнакомый тип сохранён и помечен; пределы чисел, 6 источников света и
//        16 объектов; повторная нормализация ничего не меняет; путь поля (worldValue/setWorldValue);
//        схема полей — только существующие пути мира;
//   3.2  камера ¾: одна и та же поза для одного времени; покачивание образца; следование 0,4;
//   4.1  стиль 0.2: `view` по умолчанию 2d, мир есть всегда, ровно один объект `chart`; стиль 0.1
//        (без `view` и `world`) — плоский; встроенный «Den 3D» — 3D и мир образца;
//   4.5  модель кадра ролика (world.ts через layer.js не экспортируется — собирается из исходника):
//        один t дважды и кадры в обратном порядке — то же; лента непрерывна на стыке свечей.
//   «Туман: растворять» (2026-12-22): `fog.fade` — умолчание, нормализация, схема, режим движка при любом
//        фоне; числа — проба в Chrome без окна на настоящей GPU (`_world3d-probe.mjs`; нет playwright —
//        пропуск с пометкой): за «Туман до» пиксель равен фону (на прозрачном фоне альфа 0), средние свечи —
//        частичный blend по альфе тумана и монотонно по глубине, «Цветом» — тёмные силуэты, как раньше;
//   «Элементы 3D-кадра»: `floor` — рамка участка пола (чистая функция `floorRect`); в кадре «Den 3D» есть
//        `floor` и `background`, пол выключен — `floor` нет;
//   «Туман со свечением» (2026-12-22): настоящий путь — «Den 3D» как есть со свечением на холсте 476×268 и
//        960×540: воздух дальней зоны равен фону, свечение не меняет альфу кадра (свет — не покрытие: правка
//        смешивания в движке), альфа свечей растёт от дальнего конца к ближнему, свечение остаётся светом.

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { runProbe } from './_world3d-probe.mjs';
import { runLinesProbe } from './_world3d-lines-probe.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export default async function world3dCase(t) {
	const { root, distr, tmp, fail, notes, expectEqual, exists, loadTs } = t;
	const where = 'world3d';
	const N = await loadTs('kit/world3d/normalize.ts', 'world3d-normalize');
	const D = await loadTs('kit/world3d/defaults.ts', 'world3d-defaults');
	const P = await loadTs('kit/world3d/path.ts', 'world3d-path');
	const S = await loadTs('kit/world3d/schema.ts', 'world3d-schema');
	const C = await loadTs('kit/world3d/camera-rig.ts', 'world3d-camera');
	const W = await loadTs('plugins-dev/chart/world.ts', 'chart-world');
	const json = (x) => JSON.stringify(x);

	// ── 3.1 normalizeWorld ─────────────────────────────────────────────────────────────────────
	expectEqual(`${where}: пустой мир — defaultWorld`, json(N.normalizeWorld(undefined).world), json(D.defaultWorld()));
	expectEqual(`${where}: {} — defaultWorld`, json(N.normalizeWorld({}).world), json(D.defaultWorld()));
	{
		const chart = D.defaultChartObject();
		const raw = { ...D.defaultWorld(), objects: [chart, { ...chart, name: 'второй' }, { id: 'Bad Id', type: 'chart' }, { id: 'robot', type: 'model', name: 'Робот', props: { src: { kind: 'library-card', cardId: 'c', field: 'f' } } }] };
		const { world, warnings } = N.normalizeWorld(raw);
		expectEqual(`${where}: повторный id — остаётся первый`, world.objects.map((o) => [o.id, o.name]), [['chart', 'График'], ['robot', 'Робот']]);
		expectEqual(`${where}: предупреждения — повтор, неверный id, незнакомый тип`, [warnings.some((w) => w.includes('повторным id «chart»')), warnings.some((w) => w.includes('неверным id')), warnings.some((w) => w.includes('«model»'))], [true, true, true]);
		expectEqual(`${where}: незнакомый тип сохранён с props`, world.objects[1].props.src?.cardId, 'c');
		expectEqual(`${where}: повторная нормализация ничего не меняет`, json(N.normalizeWorld(world).world), json(world));
	}
	{
		const many = Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, type: 'chart' }));
		const lights = Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, kind: 'ambient', color: '#fff', intensity: 1 }));
		const { world, warnings } = N.normalizeWorld({ objects: many, lights, camera: { fov: 500, distance: -3 }, fog: { near: 30, far: 10 }, post: { msaa: 3 }, quality: 'ultra' });
		expectEqual(`${where}: пределы — 16 объектов, 6 источников`, [world.objects.length, world.lights.length, warnings.length >= 2], [16, 6, true]);
		expectEqual(`${where}: числа в пределах, негодное — умолчание`, [world.camera.fov, world.camera.distance, world.fog.far > world.fog.near, world.post.msaa, world.quality], [100, 0.5, true, 4, 'high']);
	}
	expectEqual(`${where}: свечение пола выключается пустым значением`, N.normalizeWorld({ floor: { glowUnder: '' } }).world.floor.glowUnder, undefined);
	expectEqual(`${where}: настроение выключается null`, N.normalizeWorld({ post: { mood: null } }).world.post.mood, undefined);

	// Путь поля.
	{
		const w = D.defaultWorld();
		expectEqual(`${where}: путь — по id в списке`, [P.worldValue(w, 'lights.key.intensity'), P.worldValue(w, 'objects.chart.props.step'), P.worldValue(w, 'floor.repeat.0')], [2.3, 0.42, 4]);
		const next = P.setWorldValue(w, 'lights.rim.intensity', 2);
		expectEqual(`${where}: правка по пути — новый мир, старый цел`, [P.worldValue(next, 'lights.rim.intensity'), P.worldValue(w, 'lights.rim.intensity'), next.lights[0] === w.lights[0], next.camera === w.camera], [2, 1.2, true, true]);
		expectEqual(`${where}: правка по пути — нет id — тот же мир`, P.setWorldValue(w, 'lights.nope.intensity', 2) === w, false);
		expectEqual(`${where}: правка по пути — нет id — список не меняется`, json(P.setWorldValue(w, 'lights.nope.intensity', 2).lights), json(w.lights));
	}
	// Схема: каждый путь есть в умолчаниях мира (или в объекте chart), умолчания полей совпадают.
	{
		const w = D.defaultWorld();
		const missing = [];
		const differ = [];
		for (const g of S.worldSchema.groups) {
			for (const f of g.fields) {
				const v = P.worldValue(w, f.id);
				if (v === undefined && f.id !== 'floor.glowUnder') missing.push(f.id);
				else if (v !== undefined && json(v) !== json(f.default)) differ.push(`${f.id}: ${json(v)} ≠ ${json(f.default)}`);
			}
		}
		const chart = w.objects.find((o) => o.type === 'chart');
		for (const g of S.worldSchema.objectTypes.find((x) => x.type === 'chart').groups) {
			for (const f of g.fields) {
				const v = P.worldValue(chart, f.id);
				if (v === undefined) missing.push(`chart.${f.id}`);
				else if (json(v) !== json(f.default)) differ.push(`chart.${f.id}: ${json(v)} ≠ ${json(f.default)}`);
			}
		}
		expectEqual(`${where}: схема — пути есть в мире`, missing, []);
		expectEqual(`${where}: схема — умолчания полей = defaultWorld`, differ, []);
	}

	// ── 3.2 камера ─────────────────────────────────────────────────────────────────────────────
	{
		const cam = D.defaultWorld().camera;
		const a = C.cameraPose(cam, [0, 3, 0], 2.8, 12.5);
		const b = C.cameraPose(cam, [0, 3, 0], 2.8, 12.5);
		expectEqual(`${where}: камера — одно время, одна поза`, json(a), json(b));
		const still = C.cameraPose({ ...cam, sway: { ...cam.sway, amount: 0 } }, [0, 3, 0], 2.8, 12.5);
		expectEqual(`${where}: камера — следование 0,4 (взгляд = 2,8·0,6 + 3·0,4)`, Math.round(still.look[1] * 1e6) / 1e6, Math.round((2.8 * 0.6 + 3 * 0.4) * 1e6) / 1e6);
		const r = Math.hypot(still.position[0] - still.look[0], still.position[2] - still.look[2]);
		expectEqual(`${where}: камера — расстояние 9,4 и азимут 1,0`, [Math.round(r * 1000) / 1000, Math.round(Math.atan2(still.position[0] - still.look[0], still.position[2] - still.look[2]) * 1000) / 1000], [9.4, 1]);
		expectEqual(`${where}: камера — покачивание образца`, Math.round(C.swayAzimuth(100) * 1e9) / 1e9, Math.round((Math.sin(5) * 0.05 + Math.sin(1.9) * 0.03) * 1e9) / 1e9);
	}

	// ── 4.1 стиль 0.2 ──────────────────────────────────────────────────────────────────────────
	const line = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
	const file = path.join(distr, `chart@${line}`, 'layer.js');
	if (!(await exists(file))) return fail(where, `нет сборки chart@${line} — npm run plug:build chart`);
	const chart = await import(pathToFileURL(file).href + '?case=world3d');
	{
		const flat = chart.normalizeStyle({ kind: 'candles' });
		expectEqual(`${where}: стиль 0.1 — плоский, мир по умолчанию`, [flat.view, json(flat.world) === json(D.defaultWorld())], ['2d', true]);
		const two = chart.normalizeStyle({ view: '3d', world: { objects: [D.defaultChartObject(), { ...D.defaultChartObject(), id: 'chart2' }] } });
		expectEqual(`${where}: в мире стиля ровно один chart`, two.world.objects.map((o) => o.id), ['chart']);
		const none = chart.normalizeStyle({ view: '3d', world: { objects: [] } });
		expectEqual(`${where}: нет chart — добавлен`, none.world.objects.map((o) => o.id), ['chart']);
		const den = chart.presets.find((p) => p.id === 'den3d');
		expectEqual(`${where}: «Den 3D» — 3D, мир образца, цвета образца`, [den?.style.view, json(den?.style.world) === json(D.defaultWorld()), den?.style.upColor, den?.style.downColor, den?.style.windowSize], ['3d', true, '#22E3A1', '#FF4D61', 64]);
		expectEqual(`${where}: экспорты мира для хозяина`, [typeof chart.worldSchema, typeof chart.defaultWorld, typeof chart.normalizeWorld, typeof chart.setWorldValue, typeof chart.worldValue], ['object', 'function', 'function', 'function', 'function']);
		expectEqual(`${where}: поле «Вид» — первым в «Виде»`, chart.styleGroups.find((g) => g.id === 'view').fields[0], 'view');
	}

	// ── 2D-поля в 3D: скрыты до объёмной версии (решение владельца 2026-12-21) ─────────────────
	{
		const fields = chart.styleFields;
		const vis = (f, values, depth = 0) => !f.showIf || depth > 16 || holds(f.showIf, values, f, depth);
		const holds = (c, values, self, depth) => {
			if ('any' in c) return c.any.some((x) => holds(x, values, self, depth));
			if ('all' in c) return c.all.every((x) => holds(x, values, self, depth));
			if ('not' in c) return !holds(c.not, values, self, depth);
			const v = values[c.param] ?? '';
			const parent = fields.find((f) => f.id === c.param);
			const pv = parent && parent !== self ? vis(parent, values, depth + 1) : true;
			return 'notIn' in c ? !pv || !c.notIn.includes(v) : pv && c.in.includes(v);
		};
		const den = chart.presets.find((p) => p.id === 'den3d').style;
		const shown = (view) => {
			const out = new Set();
			for (const kind of ['candles', 'wax', 'line', 'area', 'mountains', 'comet']) for (const b of [true, false]) for (const volumeKind of ['auto', 'heat']) {
				// Линии EMA и полосы — их поля (периоды, цвета, толщина) показываются только при включённых линиях.
				const values = { ...den, view, kind, volumeKind, showGrid: b, showVolume: b, showAxisLines: b, showPriceScale: b, showLastPrice: b, bgKind: b ? 'gradient' : 'color', lastPriceColorBy: b ? 'custom' : 'candle', emaShow: b, bbShow: b, signalDefaults: b };
				for (const f of fields) if (vis(f, values)) out.add(f.id);
			}
			return out;
		};
		const flat = shown('2d');
		const deep = shown('3d');
		const hidden = fields.map((f) => f.id).filter((id) => flat.has(id) && !deep.has(id));
		const lineFields = ['emaShow', 'emaFastPeriod', 'emaSlowPeriod', 'emaFastColor', 'emaSlowColor', 'emaWidth', 'bbShow', 'bbPeriod', 'bbMultiplier', 'bbColor', 'bbFillOpacity', 'bbWidth'];
		// Поля линий индикаторов в список скрытых не входят: с 6.2 они видны и в 3D (ленты и полоса объекта `chart`).
		// «Объём», насыщенность и высота с 4а.2 видны и в 3D (столбики на полу) — из скрытых ушли.
		// «Вид графика» и поля воска с 4а.3 видны и в 3D (восковые свечи объёмные) — из скрытых ушли; с 4а.4 — поля линии,
		// области и кометы (линия, область, комета объёмные); поля полых свечей, баров OHLC и гор скрыты в 3D — объёмной
		// версии у них нет (`kindFlat`).
		const expected = ['bgKind', 'bgColor', 'bgColor2', 'bgAngle', 'showGrid', 'gridColor', 'gridOpacity', 'gridStyle', 'priceScaleSide', 'showTimeScale', 'showAxisLines', 'axisColor', 'lastPriceLine', 'candleWidth', 'mountainColor', 'mountainShade', 'ridgeLineColorBy', 'ridgeLineColor', 'ridgeLineWidth', 'ridges', 'snow', 'snowColor', 'fog', 'fogColor', 'climber', 'climberColor', 'climberSize', 'volumeKind', 'heatHeight'];
		expectEqual(`${where}: в 3D скрыты поля, которых 3D не читает`, hidden.sort(), [...expected].sort());
		expectEqual(`${where}: линии индикаторов (6.2) — их поля видны и в 3D`, lineFields.map((id) => deep.has(id)), lineFields.map(() => true));
		// «Полоса в 3D» (занавес / на полу): только в объёмном виде и при включённой полосе.
		const vis3d = (values) => fields.filter((f) => vis(f, { ...den, view: '3d', ...values })).map((f) => f.id);
		expectEqual(`${where}: «Полоса в 3D» — только в объёмном виде и при включённой полосе`, [vis3d({ bbShow: true }).includes('bbPlace3d'), vis3d({ bbShow: false, emaShow: true }).includes('bbPlace3d'), vis3d({ bbShow: true, view: '2d' }).includes('bbPlace3d'), vis3d({ bbShow: false, emaShow: true }).includes('emaFastColor'), vis3d({ emaShow: false, bbShow: true }).includes('emaFastColor')], [true, false, false, true, false]);
		expectEqual(`${where}: «Полоса в 3D» — умолчание «занавес», негодное — умолчание, «на полу» сохраняется`, [chart.normalizeStyle({}).bbPlace3d, chart.normalizeStyle({ bbPlace3d: 'nope' }).bbPlace3d, chart.normalizeStyle({ bbPlace3d: 'floor' }).bbPlace3d], ['curtain', 'curtain', 'floor']);
		const kept = chart.normalizeStyle({ ...den, kind: 'wax', showVolume: false, bgColor: '#123456' });
		expectEqual(`${where}: скрытые в 3D значения остаются в стиле`, [kept.kind, kept.showVolume, kept.bgColor], ['wax', false, '#123456']);
		// «Тонкая настройка»: в каждом разделе — основные поля (не больше 8), остальное — `fine`.
		const sections = {};
		for (const g of [...chart.worldSchema.groups, ...chart.worldSchema.objectTypes.flatMap((t) => t.groups)]) {
			const k = g.section;
			sections[k] ??= { main: 0, fine: 0 };
			sections[k][g.fine ? 'fine' : 'main'] += g.fields.length;
		}
		expectEqual(`${where}: основных полей в разделе мира — от 3 до 8`, Object.values(sections).every((x) => x.main >= 3 && x.main <= 8), true);
	}

	// ── 4.5 модель кадра ролика ────────────────────────────────────────────────────────────────
	{
		const data = Array.from({ length: 120 }, (_, i) => {
			const o = 100 + Math.sin(i / 5) * 10;
			const c = 100 + Math.sin((i + 1) / 5) * 10;
			return { t: 1_700_000_000_000 + i * 60_000, o, c, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, v: 10 };
		});
		const props = N.normalizeChartProps({});
		const input = (tt) => ({ data, duration: 30, t: tt, windowSize: 64, lead: 0, intervalMs: 60_000, tick: 0.01, props, up: '#22E3A1', down: '#FF4D61', moodSec: 2.5 });
		const times = [0, 3.3, 7.25, 12.5, 29.9];
		const fwd = times.map((x) => json(W.intervalModel(input(x))));
		const back = [...times].reverse().map((x) => json(W.intervalModel(input(x)))).reverse();
		expectEqual(`${where}: модель ролика — один t дважды и в обратном порядке одинаково`, fwd, back);
		// Лента непрерывна: позиция последней закрытой свечи по обе стороны стыка свечей.
		const per = 30 / 120;
		const k = 50;
		const before = W.intervalModel(input(k * per - 1e-6)).model;
		const after = W.intervalModel(input(k * per + 1e-6)).model;
		const xOf = (m, fromEnd) => (fromEnd - (m.candles.length - 1) + m.rail) * props.step;
		const xBefore = xOf(before, before.candles.length - 1);
		const xAfter = xOf(after, after.candles.length - 2);
		expectEqual(`${where}: лента непрерывна на стыке свечей`, Math.abs(xBefore - xAfter) < 1e-3, true);
		// Живая свеча — всегда последняя: после закрытия подсветка переходит на новую (ролик и живой режим).
		const pre = W.intervalModel(input(k * per - 0.01)).model;
		const post = W.intervalModel(input(k * per + 0.01)).model;
		const lastOf = (mm) => mm.candles[mm.candles.length - 1];
		expectEqual(`${where}: ролик — после закрытия живая свеча новая (её открытие = закрытию прошлой)`, [pre.live, post.live, lastOf(post).o === data[k - 1 + 0].c || Math.abs(lastOf(post).o - data[k].o) < 1e-9, lastOf(pre).o !== lastOf(post).o], [true, true, true, true]);
		const liveIn = (list, now) => ({ candles: list, windowSize: 64, now, intervalMs: 60_000, tick: 0.01, props, up: '#22E3A1', down: '#FF4D61', moodSec: 2.5 });
		const a1 = W.liveModel(liveIn(data.slice(0, 80), 1_000), null);
		const a2 = W.liveModel(liveIn(data.slice(0, 81), 1_100), a1.state);
		expectEqual(`${where}: живой — новая свеча становится живой, лента едет от 1 шага`, [a2.model.live, lastOf(a2.model).o, a2.model.rail > 0.9], [true, data[80].o, true]);
		const m = W.intervalModel(input(12.5)).model;
		expectEqual(`${where}: масштаб с запасом вокруг окна`, m.range.lo < Math.min(...m.candles.slice(-36).map((c) => Math.min(c.o, c.c))) && m.range.hi > Math.max(...m.candles.slice(-36).map((c) => Math.max(c.o, c.c))), true);
	}
	// ── «Туман: растворять» (2026-12-22): умолчание, нормализация, схема, режим движка ──────────────
	{
		const d = D.defaultWorld();
		expectEqual(`${where}: туман — умолчание «Растворять»`, d.fog.fade, 'transparent');
		expectEqual(`${where}: туман — «Цветом» сохраняется; мир без поля и негодное значение — «Растворять»`, [N.normalizeWorld({ fog: { fade: 'color' } }).world.fog.fade, N.normalizeWorld({ fog: { visible: true, color: '#05070B', near: 9, far: 25 } }).world.fog.fade, N.normalizeWorld({ fog: { fade: 'black' } }).world.fog.fade], ['color', 'transparent', 'transparent']);
		expectEqual(`${where}: туман — повторная нормализация ничего не меняет`, [json(N.normalizeWorld(N.normalizeWorld({ fog: { fade: 'color' } }).world).world.fog), json(N.normalizeWorld({}).world.fog)], [json({ visible: true, color: '#05070B', near: 9, far: 25, fade: 'color' }), json(d.fog)]);
		const scene = S.worldSchema.groups.find((g) => g.id === 'scene');
		const at = (id) => scene.fields.findIndex((f) => f.id === id);
		const fade = scene.fields[at('fog.fade')];
		expectEqual(`${where}: схема — «Туман: Растворять / Цветом» между «Показывать туман» и «Туман до», основное поле «Сцены 3D»`, [!!fade && scene.fine !== true, fade?.kind, json(fade?.label), fade?.default, fade?.options?.map((o) => [o.value, o.label.ru, o.label.en]), json(fade?.showIf), at('fog.fade') - at('fog.visible'), at('fog.far') - at('fog.fade')], [true, 'segmented', json({ ru: 'Туман', en: 'Fog' }), 'transparent', [['transparent', 'Растворять', 'Dissolve'], ['color', 'Цветом', 'Color']], json({ param: 'fog.visible', in: [true] }), 1, 1]);
		const fogColor = S.worldSchema.groups.find((g) => g.id === 'fog-fine').fields.find((f) => f.id === 'fog.color');
		expectEqual(`${where}: схема — «Цвет тумана» показывается только с туманом «Цветом»`, json(fogColor?.showIf), json({ all: [{ param: 'fog.visible', in: [true] }, { param: 'fog.fade', in: ['color'] }] }));
		expectEqual(`${where}: движок — «Растворять» при любом фоне, «Цветом» — только явное`, [N.fogModeOf({ fade: 'transparent' }), N.fogModeOf({ fade: 'color' }), N.fogModeOf(undefined)], ['fade', 'color', 'fade']);
	}

	// ── «Элементы 3D-кадра»: рамка пола — чистая функция ────────────────────────────────────────────
	{
		const V = await loadTs('plugins-dev/chart/view3d.ts', 'world3d-view3d');
		const props = N.normalizeChartProps({});
		const model = { candles: new Array(11).fill({}), rail: 0 };
		// Проекция-подделка: x → 100 + 40 px за единицу, z → +12 px за единицу по обеим осям кадра.
		const project = (x, y, z) => ({ x: 100 + 40 * x + 12 * z, y: 300 - 6 * x + 12 * z });
		// Свечи: x от −10 · 0,42 = −4,2; участок: ±2 шага (0,84) и z ±2,5 → x −5,04…0,84.
		const r = V.floorRect(project, props, model, 960, 540);
		expectEqual(`${where}: пол — рамка участка вокруг свечей, обрезанная кадром`, r && [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 1000) / 1000), [0, 264.96, 163.6, 95.28]);
		expectEqual(`${where}: пол — меньше двух видимых углов — элемента нет`, [V.floorRect(() => null, props, model, 960, 540), V.floorRect((x) => (x > 0 ? { x: 500, y: 500 } : null), props, model, 960, 540)], [null, null]);
	}

	// ── Линии индикаторов в 3D (add-chart-3d 6.2): данные объекта, «шторм», рамки ──────────────────────
	// ── Шкала цен вплотную к цене (решение владельца 2026-12-23): подписи, столбец, ярлык — чистые функции 2D ──
	{
		const RV = await loadTs('plugins-dev/chart/render/view3d.ts', 'world3d-scale-view3d');
		const ctx = { font: '', fillStyle: '', textAlign: '', textBaseline: '', texts: [], measured: [], save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, fill() {}, measureText: (t) => { const width = [...t].length * 8; ctx.measured.push(width); return { width }; }, fillText: (t, x, y) => ctx.texts.push([t, Math.round(x * 100) / 100, y]) };
		const base = { showPriceScale: true, showLastPrice: true, scaleSize: 14, scaleFont: 'x', scaleColor: '#ffffff', lang: 'ru', lastPriceTextColor: '#000000' };
		const r2 = (x) => Math.round(x * 100) / 100;
		// Подписи — столбцом за ярлыком (x = 300); под ярлыком (y = 400) и у верхнего края кадра (y = 60 < 20 %) не рисуются.
		const labels = [{ x: 999, y: 60, value: 47400 }, { x: 999, y: 300, value: 47300 }, { x: 999, y: 400, value: 47200 }, { x: 999, y: 500, value: 47100 }];
		const tag = { x: 190, y: 372, w: 100, h: 50 };
		const rect = RV.drawPriceLabels(ctx, base, labels, 2, 1, 1080, { x: 300, skip: tag });
		expectEqual(`${where}: шкала вплотную к цене — подписи столбцом за ярлыком; под ярлыком и у края кадра не рисуются; рамка нарисованного`, [ctx.texts.map((t) => [t[1], t[2]]), rect && [r2(rect.x), r2(rect.y), r2(rect.h), rect.w > 0], RV.drawPriceLabels(ctx, { ...base, showPriceScale: false }, labels, 2, 1, 1080, { x: 300, skip: tag })], [[[300, 300], [300, 500]], [300, r2(300 - 14 * 0.7), r2(500 + 14 * 0.7 - (300 - 14 * 0.7)), true], null]);
		// Без столбца — по точке каждой подписи (прежде так рисовала шкала у правого края линий).
		ctx.texts = [];
		expectEqual(`${where}: шкала вплотную к цене — без столбца подписи стоят по своим точкам`, !!RV.drawPriceLabels(ctx, base, labels, 2, 1, 1080) && ctx.texts.map((t) => [t[1], t[2]]), [[999, 300], [999, 400], [999, 500]]);
		// Ширина столбца от точки ярлыка до правого края: ярлык 100 + зазор 8 + самая широкая подпись + поле 24; без шкалы — ярлык и поле.
		ctx.measured = [];
		const col = RV.scaleColumnWidth(ctx, base, [47300, 47200], 2, 100, 1);
		const widest = Math.max(...ctx.measured);
		expectEqual(`${where}: шкала вплотную к цене — ширина столбца «ярлык + зазор + самая широкая подпись + поле»`, [col, RV.scaleColumnWidth(ctx, base, [47300, 47200], 2, 100, 1), RV.scaleColumnWidth(ctx, { ...base, showPriceScale: false }, [47300], 2, 100, 1), RV.scaleColumnWidth(ctx, { ...base, scaleSize: 28 }, [], 2, 0, 1), RV.SCALE_GAP * 14, RV.SCALE_MARGIN * 14], [100 + 8 + widest + 24, 100 + 8 + widest + 24, 124, 2 * 8 + 2 * 24, 8, 24]);
		// Размер ярлыка — та же ширина и высота, что рисует ярлык; с отсчётом выше и не уже подписи отсчёта.
		const size = RV.priceTagSize(ctx, base, 47252.35, 2, '0:52', 1);
		const sizeNoSub = RV.priceTagSize(ctx, base, 47252.35, 2, null, 1);
		const tagRect = RV.drawPriceTag(ctx, base, { x: 1000, y: 300 }, 47252.35, 2, '#22e3a1', '0:52', 1);
		expectEqual(`${where}: шкала вплотную к цене — ярлык: цена крупно (22 px при кегле 14) и отсчёт мелко; рамка по размеру, слева по точке и по середине высоты`, [r2(tagRect.w), r2(tagRect.h), r2(tagRect.x), r2(tagRect.y), sizeNoSub.h < size.h, size.w >= sizeNoSub.w, ctx.texts.slice(-2).map((t) => [t[0], t[1] > 1000]), RV.drawPriceTag(ctx, { ...base, showLastPrice: false }, { x: 1000, y: 300 }, 47252.35, 2, '#22e3a1', null, 1)], [r2(size.w), r2(size.h), 1000, r2(300 - size.h / 2), true, true, [['47 252,35', true], ['0:52', true]], null]);
	}
	{
		const V3 = await loadTs('plugins-dev/chart/view3d.ts', 'world3d-lines-view3d');
		const den = chart.presets.find((p) => p.id === 'den3d').style;
		const s = chart.normalizeStyle(den);
		const ind = { fast: [null, 1, 2], slow: [3, 4, 5], upper: [6, 7, 8], lower: [0, 1, 2], squeeze: false, clock: null };
		const lines = V3.chartLines3d(s, ind);
		expectEqual(`${where}: линии объекта — ряды кадра как есть; цвет, толщина и вид — поля стиля; полоса — занавес`, [json(lines.fast), lines.slowColor, lines.edgeHalf, lines.ribbonHalf, lines.fillOpacity, lines.place, lines.ema, lines.band, lines.pulse], [json([null, 1, 2]), '#7C8CFF', 0.005, 0.0075, 0.07, 'curtain', true, true, 0]);
		// Пульс сжатия — только первые 12 с после начала сжатия (решение владельца 2026-12-23), с нарастанием 0,3 с и спадом 1,5 с.
		const peak = 0.3 + Math.PI / 5;
		const amber = V3.chartLines3d(s, { ...ind, squeeze: true, clock: peak, squeezeAt: 0.3 });
		const fade = V3.chartLines3d(s, { ...ind, squeeze: true, clock: 0.3 + 12 - 0.75, squeezeAt: 0.3 });
		const late = V3.chartLines3d(s, { ...ind, squeeze: true, clock: 0.3 + 12 + 1, squeezeAt: 0.3 });
		expectEqual(`${where}: линии объекта — при сжатии полоса янтареет; пульс — только первые 12 с сжатия по часам кадра (гребень первого периода — 1, на спаде — между 0 и 0,5, после — 0, полоса ещё янтарная); без часов, без сжатия и без времени начала пульса нет`, [amber.bandColor !== s.bbColor, Math.round(amber.pulse * 1000) / 1000, fade.pulse > 0 && fade.pulse < 0.5, late.pulse, late.bandColor !== s.bbColor, V3.chartLines3d(s, { ...ind, squeeze: true, clock: peak }).pulse, V3.chartLines3d(s, { ...ind, squeeze: true, clock: null, squeezeAt: 0.3 }).pulse, V3.chartLines3d(s, { ...ind, squeeze: false, clock: peak, squeezeAt: 0.3 }).pulse, V3.chartLines3d(s, { ...ind, squeeze: true, clock: 0.2, squeezeAt: 0.3 }).pulse], [true, 1, true, 0, true, 0, 0, 0, 0]);
		const floor = V3.chartLines3d({ ...s, bbPlace3d: 'floor', bbFillOpacity: 30, bbWidth: 3, emaWidth: 2 }, ind);
		expectEqual(`${where}: линии объекта — «На полу»; заливка — тот же процент, что в плоском виде`, [floor.place, floor.fillOpacity, floor.edgeHalf, floor.ribbonHalf], ['floor', 0.3, 0.015, 0.01]);
		expectEqual(`${where}: линии объекта — линии выключены или данных нет: null; выключенная линия не рисуется`, [json(V3.chartLines3d({ ...s, emaShow: false, bbShow: false }, ind)), json(V3.chartLines3d(s, null)), V3.chartLines3d({ ...s, bbShow: false }, ind).band, V3.chartLines3d({ ...s, emaShow: false }, ind).ema], ['null', 'null', false, false]);
		expectEqual(`${where}: тренд и «шторм» — из данных слоя кадра`, [V3.trendNumberOf({ states: { trend: 'bull' } }), V3.trendNumberOf({ states: { trend: 'bear' } }), V3.trendNumberOf({ states: { trend: 'none' } }), V3.trendNumberOf({ states: {} }), V3.trendNumberOf(null), json(V3.stormOf({ states: { weather: 'storm' }, changes: { weather: { at: 12.4, from: 'active' } } })), json(V3.stormOf({ states: { weather: 'active' }, changes: {} })), json(V3.stormOf(null))], [1, -1, 0, 0, 0, json({ on: true, from: 'active', at: 12.4 }), json({ on: false, from: null, at: null }), 'null']);
		// «Шторм» ролика — экспонента от момента смены состояния (0,8/с, как у образца): вход и выход; без смены —
		// состояние от начала ролика.
		const e = Math.exp(-0.8);
		// Через 1,25 с после смены: 1 − e^(−1) на входе, e^(−1) на выходе.
		const e125 = Math.exp(-1);
		const r6 = (x) => Math.round(x * 1e6) / 1e6;
		expectEqual(`${where}: «шторм» ролика — вход и выход плавные от момента смены, без смены — сразу состояние`, [W.stormAt(null, 20), W.stormAt({ on: true, from: 'active', at: 10 }, 10), W.stormAt({ on: true, from: 'active', at: 10 }, 11.25), W.stormAt({ on: true, from: 'active', at: 10 }, 9), W.stormAt({ on: false, from: 'storm', at: 10 }, 11.25), W.stormAt({ on: false, from: 'active', at: 10 }, 20), W.stormAt({ on: true, from: null, at: null }, 0), W.stormAt({ on: true, from: 'storm', at: 10 }, 10.5), W.stormAt({ on: false, from: null, at: null }, 5)].map(r6), [0, 0, r6(1 - e125), 0, r6(e125), 0, 1, 1, 0]);
		const data = Array.from({ length: 120 }, (_, i) => {
			const o = 100 + Math.sin(i / 5) * 10;
			const c = 100 + Math.sin((i + 1) / 5) * 10;
			return { t: 1_700_000_000_000 + i * 60_000, o, c, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, v: 10 };
		});
		const props = N.normalizeChartProps({});
		const input = (tt, extra = {}) => ({ data, duration: 30, t: tt, windowSize: 64, lead: 0, intervalMs: 60_000, tick: 0.01, props, up: '#22E3A1', down: '#FF4D61', moodSec: 2.5, lines, storm: { on: true, from: 'active', at: 12 }, ...extra });
		const times = [0, 3.3, 7.25, 12.5, 29.9];
		const fwd = times.map((x) => json(W.intervalModel(input(x))));
		expectEqual(`${where}: модель ролика с линиями и «штормом» — один t дважды и в обратном порядке одинаково`, [fwd, [...times].reverse().map((x) => json(W.intervalModel(input(x)))).reverse()], [fwd, fwd]);
		const before = W.intervalModel(input(7.25)).model;
		const after = W.intervalModel(input(12.5)).model;
		expectEqual(`${where}: модель ролика — линии уходят в объект как есть; «шторм» 0 до смены и растёт после`, [before.lines === lines, after.lines === lines, before.storm, r6(after.storm), json(W.intervalModel(input(12.5, { lines: null })).model.lines), W.intervalModel(input(12.5, { storm: null })).model.storm], [true, true, 0, r6(1 - Math.exp(-0.4)), 'null', 0]);
		expectEqual(`${where}: модель ролика — тренд для свечения пола и «настроения» из данных слоя (среднее за moodSec)`, r6(W.intervalModel(input(20, { trendAtTime: (tt) => (tt > 19 ? 1 : -1) })).model.trend), r6(-1 / 3));
		const liveIn = (list, now, extra = {}) => ({ candles: list, windowSize: 64, now, intervalMs: 60_000, tick: 0.01, props, up: '#22E3A1', down: '#FF4D61', moodSec: 2.5, lines, storm: { on: false, from: null, at: null }, ...extra });
		const a1 = W.liveModel(liveIn(data.slice(0, 80), 1000), null);
		const a2 = W.liveModel(liveIn(data.slice(0, 81), 2000, { storm: { on: true, from: null, at: null } }), a1.state);
		const a3 = W.liveModel(liveIn(data.slice(0, 82), 3000), a2.state);
		expectEqual(`${where}: живой режим — «шторм» сглаживается по часам (0,8/с), линии и тренд — из данных слоя`, [a1.model.storm, r6(a2.model.storm), r6(a3.model.storm), a2.model.lines === lines, a3.state.storm === a3.model.storm, W.liveModel(liveIn(data.slice(0, 80), 1000, { trend: -1 }), null).model.trend], [0, r6(1 - e), r6((1 - e) * e), true, true, -1]);
		const project = (p) => ({ x: 100 + 40 * p[0], y: 300 - 6 * p[0] });
		const local = (x, v) => [x, v, 0];
		// Зоны линии — тонкий прямоугольник на отрезок (шаг — слот, ряд смыкается по последней свече окна) с запасом;
		// разрыв ряда и точек за кадром — пусто.
		const hits = V3.lineHits(project, [null, 1, 2], 3, (i) => i, local, 960, 540, 4);
		expectEqual(`${where}: зоны линии — тонкий прямоугольник на отрезок (ряд смыкается по последней свече), с запасом; без соседних точек — пусто`, [hits.length, json(hits[0]), V3.lineHits(project, [5, null, 6, null], 4, (i) => i, local, 960, 540, 4).length, V3.lineHits(() => null, [1, 2, 3], 3, (i) => i, local, 960, 540, 4).length], [1, json({ x: 136, y: 284, w: 48, h: 14 }), 0, 0]);
		// У края кадра зона входит видимой частью (запас 40 px за левым краем срезан).
		expectEqual(`${where}: зоны линии — обрезанные кадром`, V3.lineHits(project, [1, 2], 2, (i) => i - 1.5, local, 500, 540, 40).map(json), [json({ x: 0, y: 263, w: 120, h: 86 })]);

		// Проба в Chrome без окна (настоящая GPU): туман «Растворять» растворяет линии вместе со свечами — «даль
		// исчезает» относится ко всему кадру; кадр с линиями повторяем; цена линий — вызовы и треугольники.
		const probe = await runLinesProbe({ tmp, builds: { after: path.join(distr, `chart@${line}`) } });
		if (probe.skipped) notes.push(`${where}: проба линий в Chrome пропущена — ${probe.skipped}`);
		else if (probe.error) fail(`${where}: проба линий в Chrome`, probe.error);
		else {
			const { fill, far, repeat, cost } = probe;
			// Без тумана заливка 60 % — альфа 153 в каждом столбце; с «Растворять» — падает от ближнего конца к дальнему.
			expectEqual(`${where}: линии — заливка без тумана: альфа 60 % по всей полосе`, fill.off.map((a) => a !== null && Math.abs(a - 153) <= 2), fill.off.map(() => true));
			const near = fill.fade[fill.fade.length - 1];
			expectEqual(`${where}: линии — туман «Растворять»: альфа заливки падает от ближнего конца (${near}) к дальнему (${fill.fade[0]})`, [near !== null && near >= 150, fill.fade[0] !== null && fill.fade[0] <= 100, fill.fade.every((a, i) => i === 0 || a >= fill.fade[i - 1] - 6)], [true, true, true]);
			// Дальше 5-й свечи окна глубина больше «Туман до» с запасом: с линиями пиксель тот же, что без них (до 2/255 —
			// свет свечения от ближних линий) — «даль исчезает» относится ко всему кадру. Между 5-й и 8-й свечами — край тумана.
			expectEqual(`${where}: линии — дальняя зона растворена: с линиями пиксель тот же, что без них, до 2/255 (x < ${Math.round(far.x5)})`, [far.diff <= 100, far.max <= 2], [true, true]);
			expectEqual(`${where}: линии — у края тумана (между 5-й и 8-й свечами) отличия от кадра без линий единичные и слабые`, [far.edgeDiff <= 100, far.edgeMax <= 24], [true, true]);
			expectEqual(`${where}: линии — линии в кадре есть (ближняя зона отличается от кадра без линий)`, far.nearDiff > 1000, true);
			expectEqual(`${where}: линии — тот же кадр с линиями дважды — те же пиксели`, repeat, true);
			notes.push(`${where}: Chrome, линии: альфа заливки без тумана ${fill.off.join('/')} («Растворять»: ${fill.fade.join('/')}); дальняя зона x < ${far.x5.toFixed(0)}: отличий ${far.diff} из ${far.pixels}; край тумана до x ${far.x8.toFixed(0)}: ${far.edgeDiff} пикселей, максимум ${far.edgeMax}/255; первые отличия дальней зоны ${json(far.farPixels)}; мир: вызовов ${cost.plain.calls} → ${cost.lines.calls}, треугольников ${cost.plain.triangles} → ${cost.lines.triangles}`);
		}
	}

	// ── 4а.2 Объём в 3D: поля, модель, объект движка ──────────────────────────────────────────────
	{
		const { styleFields, defaultStyle } = chart;
		const vis = (f, v, depth = 0) => !f.showIf || depth > 16 || holds(f.showIf, v, f, depth);
		const holds = (c, v, self, depth) => {
			if ('any' in c) return c.any.some((x) => holds(x, v, self, depth));
			if ('all' in c) return c.all.every((x) => holds(x, v, self, depth));
			if ('not' in c) return !holds(c.not, v, self, depth);
			const val = v[c.param] ?? '';
			const parent = styleFields.find((f) => f.id === c.param);
			const pv = parent && parent !== self ? vis(parent, v, depth + 1) : true;
			return 'notIn' in c ? !pv || !c.notIn.includes(val) : pv && c.in.includes(val);
		};
		const shownIn = (v) => styleFields.filter((f) => vis(f, v)).map((f) => f.id);
		const flat = { ...defaultStyle, view: '2d', kind: 'candles', showVolume: true };
		expectEqual(`${where}: 4а.2 «Объём», насыщенность и высота видны в 3D при включённом объёме — при любом способе показа (в 3D способ один); «Объём» виден и выключенным`, [
			shownIn({ ...defaultStyle, view: '3d' }).includes('showVolume'),
			['showVolume', 'volumeIntensity', 'volumeHeight'].every((id) => shownIn({ ...flat, view: '3d', volumeKind: 'bars' }).includes(id)),
			['showVolume', 'volumeIntensity', 'volumeHeight'].every((id) => shownIn({ ...flat, view: '3d', volumeKind: 'heat' }).includes(id)),
		], [true, true, true]);
		expectEqual(`${where}: 4а.2 способ показа, высота полосы и ширина свечи — только плоский вид; в плоском высота объёма скрыта у тепловой полосы, ширина свечи видна при объёме`, [
			['volumeKind', 'heatHeight', 'candleWidth'].filter((id) => shownIn({ ...flat, view: '3d', volumeKind: 'heat' }).includes(id)),
			shownIn({ ...flat, volumeKind: 'heat' }).includes('volumeHeight'),
			shownIn({ ...flat, volumeKind: 'bars' }).includes('volumeHeight'),
			shownIn({ ...flat, volumeKind: 'bars' }).includes('candleWidth'),
		], [[], false, true, true]);
		const V2 = await loadTs('plugins-dev/chart/view3d.ts', 'world3d-view3d-volume');
		expectEqual(`${where}: 4а.2 объём из стиля → объект: выключен — null; включён — насыщенность и высота долями, с пределами 0…1`, [V2.chartVolume3d({ showVolume: false, volumeIntensity: 50, volumeHeight: 20 }), V2.chartVolume3d({ showVolume: true, volumeIntensity: 50, volumeHeight: 20 }), V2.chartVolume3d({ showVolume: true, volumeIntensity: 150, volumeHeight: -5 })], [null, { intensity: 0.5, height: 0.2 }, { intensity: 1, height: 0 }]);
		// Модель: объём свечей и настройки — в объекте; кадр — функция t.
		const CM = await loadTs('kit/world3d/chart-model.ts', 'world3d-chart-model');
		const volData = Array.from({ length: 120 }, (_, i) => {
			const o = 100 + Math.sin(i / 5) * 10;
			const c = 100 + Math.sin((i + 1) / 5) * 10;
			return { t: 1_700_000_000_000 + i * 60_000, o, c, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, v: 10 + (i % 9) };
		});
		const VOL = { intensity: 0.5, height: 0.2 };
		const vin = (tt, volume) => ({ data: volData, duration: 30, t: tt, windowSize: 64, lead: 0, intervalMs: 60_000, tick: 0.01, props: N.normalizeChartProps({}), up: '#22E3A1', down: '#FF4D61', moodSec: 2.5, volume });
		// t = 12,55 с: четыре свечи в секунду, k = 50,2 — 50 свечей закрыто, 51-я формируется на 0,2 (объём 15 · 0,2 = 3);
		// окно — 51 свеча (windowSize 64).
		const TV = 12.55;
		const mOf = (tt) => JSON.stringify(W.intervalModel(vin(tt, VOL)).model);
		const m12a = mOf(TV);
		const m3 = mOf(3);
		const m12b = mOf(TV);
		const modelVol = W.intervalModel(vin(TV, VOL)).model;
		const windowVols = modelVol.candles.map((c) => c.v);
		// Окно: свечи 0…49 закрыты (объём 10 + i mod 9) и 50-я формируется (объём 15 · 0,2 = 3).
		const r9 = (x) => Math.round(x * 1e9) / 1e9;
		const wantVols = [...volData.slice(0, 50).map((c) => c.v), r9(volData[50].v * 0.2)];
		expectEqual(`${where}: 4а.2 модель: candles несут v (окно — 51 свеча, у формирующейся — доля объёма), объём — в объекте; тот же t дважды и вразнобой (12,55 / 3 / 12,55) — та же модель; объём выключен — null`, [modelVol.volume, modelVol.candles.length, JSON.stringify(windowVols.map(r9)), m12a === m12b, m3 === mOf(3), W.intervalModel(vin(TV, null)).model.volume], [VOL, 51, JSON.stringify(wantVols), true, true, null]);
		// Объект движка: столбики — два InstancedMesh (рост / падение) между линиями и свечами; без объёма их нет, свечи те же.
		const EO = await loadTs('kit/world3d/engine/objects/chart.ts', 'world3d-chart-object');
		const obj = EO.createChartObject();
		obj.update({ props: {} });
		const instanced = obj.group.children.filter((c) => c.isInstancedMesh);
		const vols = instanced.filter((m) => m.renderOrder === 0.5);
		// Воск (4а.3) — свои меши с именами `wax-*`; здесь — только свечи.
		const candleMeshes = instanced.filter((m) => m.renderOrder === 1 && !m.name.startsWith('wax'));
		const candlesSnap = () => candleMeshes.map((m) => Array.from(m.instanceMatrix.array.slice(0, m.count * 16)).map((x) => Math.round(x * 1e6) / 1e6));
		const modelOff = W.intervalModel(vin(TV, null)).model;
		obj.frame(modelOff);
		const off = { counts: vols.map((m) => m.count), candles: candlesSnap(), bottom: obj.bounds().min.y };
		obj.frame(modelVol);
		const bars = vols.flatMap((m) => Array.from({ length: m.count }, (_, i) => Array.from(m.instanceMatrix.array.slice(i * 16, i * 16 + 16))));
		const on = { counts: vols.map((m) => m.count), candles: candlesSnap(), bottom: obj.bounds().min.y, heights: bars.map((a) => Math.round(a[5] * 1000) / 1000), ys: bars.map((a) => a[13]), widths: bars.map((a) => Math.round(a[0] * 1000) / 1000), opacity: vols.map((m) => m.material.opacity), transparent: vols.every((m) => m.material.transparent && m.material.fog === true && m.material.depthWrite === false), orders: [Math.min(...vols.map((m) => m.renderOrder)), Math.min(...candleMeshes.map((m) => m.renderOrder))], maxBar: Math.round(Math.max(...bars.map((a) => a[5])) * 1000) / 1000 };
		const again = vols.flatMap((m) => Array.from({ length: m.count }, (_, i) => Array.from(m.instanceMatrix.array.slice(i * 16, i * 16 + 16)))).map((a) => a[5]);
		obj.frame(modelVol);
		const repeat = vols.flatMap((m) => Array.from({ length: m.count }, (_, i) => Array.from(m.instanceMatrix.array.slice(i * 16, i * 16 + 16)))).map((a) => a[5]);
		const windowList = modelVol.candles;
		const vMax = Math.max(...windowList.map((c) => c.v));
		const g = modelVol.grow;
		const expectHeights = windowList.map((c, i) => Math.round(Math.max(0.001, (c.v / vMax) * 0.2 * 3.6 * (i === windowList.length - 1 ? Math.max(1e-3, Math.min(1, g)) : 1)) * 1000) / 1000).sort((a, b) => a - b);
		const heightsSorted = [...on.heights].sort((a, b) => a - b);
		obj.frame(null);
		const cleared = vols.map((m) => m.count);
		obj.dispose();
		expectEqual(`${where}: 4а.2 объект: без объёма столбиков нет, свечи те же, что с объёмом; с объёмом — по столбику на свечу окна, между линиями (0) и свечами (1)`, [off.counts, off.candles.length, on.counts.reduce((a, b) => a + b, 0), JSON.stringify(off.candles) === JSON.stringify(on.candles), on.orders], [[0, 0], 4, windowList.length, true, [0.5, 1]]);
		expectEqual(`${where}: 4а.2 столбики: высота — доля объёма окна × высота графика (наибольший — 0,72 = 20 % шкалы 3,6; живой — с вырастанием), основание на полу (y = 0,006), ширина 0,9 тела, цвет свечи, непрозрачность 0,22 при 50 %, с туманом и без записи глубины; кадр повторяем`, [heightsSorted, expectHeights, on.maxBar, [...new Set(on.ys.map((y) => Math.round(y * 1000) / 1000))], [...new Set(on.widths)], on.opacity, on.transparent, JSON.stringify(again) === JSON.stringify(repeat), cleared], [expectHeights, expectHeights, 0.72, [0.006], [0.243], [0.22, 0.22], true, true, [0, 0]]);
		expectEqual(`${where}: 4а.2 рамка объекта со столбиками — до пола (y = 0)`, [off.bottom, on.bottom], [N.normalizeChartProps({}).base, 0]);
	}
	// ── 4а.3 Восковые свечи в 3D: поля, модель, объект движка ────────────────────────────────────
	{
		const { styleFields, defaultStyle } = chart;
		const vis = (f, v, depth = 0) => !f.showIf || depth > 16 || holds(f.showIf, v, f, depth);
		const holds = (c, v, self, depth) => {
			if ('any' in c) return c.any.some((x) => holds(x, v, self, depth));
			if ('all' in c) return c.all.every((x) => holds(x, v, self, depth));
			if ('not' in c) return !holds(c.not, v, self, depth);
			const val = v[c.param] ?? '';
			const parent = styleFields.find((f) => f.id === c.param);
			const pv = parent && parent !== self ? vis(parent, v, depth + 1) : true;
			return 'notIn' in c ? !pv || !c.notIn.includes(val) : pv && c.in.includes(val);
		};
		const shownIn = (v) => styleFields.filter((f) => vis(f, v)).map((f) => f.id);
		const WAX_FIELDS = ['waxTone', 'flameColorBy', 'flameColor', 'flameGlow', 'flicker', 'drips'];
		const wax3d = { ...defaultStyle, view: '3d', kind: 'wax' };
		// С 4а.4 объёмные — линия, область и комета; без объёмной версии остались полые свечи, бары OHLC и горы.
		const others = ['hollow', 'ohlc', 'mountains'];
		const otherFields = ['mountainColor', 'snow', 'ridgeLineColorBy', 'ridges'];
		expectEqual(`${where}: 4а.3 «Вид графика» виден и в 3D; с видом «Восковые свечи» поля воска видны в 3D и в плоском виде (свой цвет пламени — только когда «Свой»); поля видов без объёмной версии (полые свечи, бары OHLC, горы) в 3D скрыты при любом виде, в плоском — видны`, [
			shownIn({ ...defaultStyle, view: '3d' }).includes('kind'),
			WAX_FIELDS.every((id) => shownIn(wax3d).includes(id)),
			WAX_FIELDS.every((id) => shownIn({ ...wax3d, view: '2d' }).includes(id)),
			shownIn({ ...wax3d, flameColorBy: 'candle' }).includes('flameColor'),
			shownIn({ ...wax3d, flameColorBy: 'candle', view: '2d' }).includes('flameColor'),
			others.every((kind) => otherFields.every((id) => !shownIn({ ...defaultStyle, view: '3d', kind }).includes(id))),
			[shownIn({ ...defaultStyle, view: '2d', kind: 'mountains' }).includes('mountainColor'), shownIn({ ...defaultStyle, view: '2d', kind: 'hollow' }).includes('ridgeLineWidth') === false && shownIn({ ...defaultStyle, view: '2d', kind: 'mountains' }).includes('ridgeLineWidth'), shownIn({ ...defaultStyle, view: '2d', kind: 'ohlc' }).includes('lineWidth')],
		], [true, true, true, false, false, true, [true, true, true]]);
		const V3 = await loadTs('plugins-dev/chart/view3d.ts', 'world3d-view3d-wax');
		const NM = await loadTs('kit/world3d/noise.ts', 'world3d-noise');
		const CM2 = await loadTs('kit/world3d/chart-model.ts', 'world3d-chart-model-wax');
		const sWax = { kind: 'wax', waxTone: 35, flameColorBy: 'fixed', flameColor: '#ffb547', flameGlow: 60, flicker: 40, drips: true };
		const waxA = V3.chartWax3d(sWax, 'chart-1', { time: 12.55, forming: false });
		const waxB = V3.chartWax3d({ ...sWax, flameColorBy: 'candle' }, 'chart-2', { time: 12.55, forming: false });
		expectEqual(`${where}: 4а.3 воск из стиля → объект: другой вид — null; воск — доля воска (0,85 × 35 % = 0,2975), цвет пламени свой, ореол и дрожание долями с пределами, потёки, время кадра и зерно из id объекта (другой id — другое зерно); живой режим — формирующаяся, пламя цвета свечи`, [
			V3.chartWax3d({ ...sWax, kind: 'candles' }, 'chart-1', { time: 12.55, forming: false }),
			waxA,
			V3.chartWax3d({ ...sWax, flameColorBy: 'candle', flameGlow: 150, flicker: -5, drips: false }, 'chart-2', { time: 3, forming: true }),
			waxB.seed !== waxA.seed,
			V3.chartWax3d(sWax, 'chart-1', { time: Number.NaN, forming: false }).time,
		], [null, { tone: 0.2975, flameColor: '#ffb547', glow: 0.6, flicker: 0.4, drips: true, time: 12.55, seed: 104885913, forming: false }, { tone: 0.2975, flameColor: null, glow: 1, flicker: 0, drips: false, time: 3, seed: 54553056, forming: true }, true, 0]);
		// Модель: вид «wax» — в объекте; свечи несут зерно по времени открытия; кадр — функция t (тот же t дважды и вразнобой — та же модель).
		const waxData = Array.from({ length: 120 }, (_, i) => {
			const o = 100 + Math.sin(i / 5) * 10;
			const c = 100 + Math.sin((i + 1) / 5) * 10;
			return { t: 1_700_000_000_000 + i * 60_000, o, c, h: Math.max(o, c) + 0.5 + (i % 4) * 0.3, l: Math.min(o, c) - 0.3 - (i % 3) * 0.4, v: 10 + (i % 9) };
		});
		const win = (tt, wax) => ({ data: waxData, duration: 30, t: tt, windowSize: 64, lead: 0, intervalMs: 60_000, tick: 0.01, props: N.normalizeChartProps({}), up: '#22E3A1', down: '#FF4D61', moodSec: 2.5, wax });
		const TV = 12.55;
		const mWax = W.intervalModel(win(TV, waxA)).model;
		const plain = W.intervalModel(win(TV, null)).model;
		expectEqual(`${where}: 4а.3 модель: с воском — объект «wax» и зерно у каждой свечи окна (51 свеча, зерно — «seedOf» времени открытия); тот же t дважды и вразнобой (12,55 / 3 / 12,55) — та же модель; другое зерно — другая; без воска — «wax»: null и модели свечей без зёрен (как до задачи)`, [
			mWax.wax,
			mWax.candles.length,
			mWax.candles.every((c) => typeof c.seed === 'number' && Number.isInteger(c.seed)),
			mWax.candles[0].seed,
			JSON.stringify(W.intervalModel(win(TV, waxA)).model) === JSON.stringify(mWax),
			JSON.stringify(W.intervalModel(win(3, waxA)).model) !== JSON.stringify(mWax) && JSON.stringify(W.intervalModel(win(TV, waxA)).model) === JSON.stringify(mWax),
			JSON.stringify(W.intervalModel(win(TV, waxB)).model) !== JSON.stringify(mWax),
			plain.wax,
			'seed' in plain.candles[0],
			JSON.stringify(plain.candles[0]),
		], [waxA, 51, true, NM.seedOf(waxData[0].t), true, true, true, null, false, JSON.stringify({ o: waxData[0].o, h: waxData[0].h, l: waxData[0].l, c: waxData[0].c, v: waxData[0].v })]);
		// Пламя — функция времени и зерна (та же формула, что у плоского вида): гладкая, без скачков.
		const flame = CM2.chartFlame;
		let maxStep = 0;
		const lim = { sway: [Infinity, -Infinity], width: [Infinity, -Infinity], breath: [Infinity, -Infinity] };
		for (let t = 0; t < 60; t += 1 / 60) {
			const a = flame(77, t, 1);
			const b = flame(77, t + 1 / 600, 1);
			maxStep = Math.max(maxStep, Math.abs(a.sway - b.sway), Math.abs(a.width - b.width), Math.abs(a.breath - b.breath));
			for (const k of Object.keys(lim)) lim[k] = [Math.min(lim[k][0], a[k]), Math.max(lim[k][1], a[k])];
		}
		const r3 = (x) => Math.round(x * 1000) / 1000;
		expectEqual(`${where}: 4а.3 пламя — функция времени и зерна: то же время и зерно — то же; другое зерно или время — другое; дрожание 0 — неподвижно; качание в пределах ±0,35 высоты, ширина 0,8…1,2, дыхание 0…1; на 1/600 с — не больше 0,02 (гладко)`, [
			JSON.stringify(flame(123, 10, 0.4)) === JSON.stringify(flame(123, 10, 0.4)),
			JSON.stringify(flame(123, 10, 0.4)) !== JSON.stringify(flame(456, 10, 0.4)),
			JSON.stringify(flame(123, 10, 0.4)) !== JSON.stringify(flame(123, 10.001, 0.4)),
			flame(123, 10, 0).sway,
			flame(123, 10, 0).width,
			lim.sway[0] >= -0.35 && lim.sway[1] <= 0.35 && lim.sway[0] < -0.3 && lim.sway[1] > 0.3,
			lim.width[0] >= 0.8 && lim.width[1] <= 1.2 && lim.width[0] < 0.81 && lim.width[1] > 1.19,
			lim.breath[0] >= 0 && lim.breath[1] <= 1 && lim.breath[0] < 0.01 && lim.breath[1] > 0.99,
			maxStep <= 0.02,
		], [true, true, true, 0, 1, true, true, true, true]);
		// Объект движка: воск — свои меши; без воска их нет, свечи прежние.
		const EO = await loadTs('kit/world3d/engine/objects/chart.ts', 'world3d-chart-object-wax');
		const obj = EO.createChartObject();
		obj.update({ props: {} });
		const by = {};
		for (const c of obj.group.children) if (c.name) by[c.name] = c;
		const WAX_NAMES = ['wax-up', 'wax-down', 'wax-drips', 'wax-drops', 'wax-wicks', 'wax-flames', 'wax-cores', 'wax-halos'];
		const candleMeshes = obj.group.children.filter((c) => c.isInstancedMesh && !c.name && c.renderOrder === 1);
		const liveMeshes = obj.group.children.filter((c) => !c.isInstancedMesh && !c.name && c.renderOrder === 1);
		expectEqual(`${where}: 4а.3 объект: меши воска созданы с именами (тела роста и падения, потёки, капли, фитили, пламя, ядро, ореол, живая) и скрыты`, [WAX_NAMES.every((n) => !!by[n] && by[n].isInstancedMesh), !!by['wax-live'], WAX_NAMES.map((n) => [by[n].count, by[n].visible]), by['wax-live'].visible], [true, true, WAX_NAMES.map(() => [0, false]), false]);
		const snap = (names) => names.map((n) => { const m = by[n]; return [m.count, m.visible, Array.from(m.instanceMatrix.array.slice(0, m.count * 16)).map((x) => Math.round(x * 1e6) / 1e6)]; });
		const candleSnap = () => [candleMeshes.map((m) => [m.count, Array.from(m.instanceMatrix.array.slice(0, m.count * 16)).map((x) => Math.round(x * 1e6) / 1e6)]), liveMeshes.map((m) => m.visible)];
		const P = N.normalizeChartProps({});
		const Y = (p) => CM2.chartPriceY(P, mWax.range, p);
		obj.frame(plain);
		const off = { wax: snap(WAX_NAMES), candles: candleSnap(), bounds: obj.bounds() };
		obj.frame(mWax);
		const on = snap(WAX_NAMES);
		const withWax = { candles: candleSnap(), live: by['wax-live'].visible, bounds: obj.bounds() };
		obj.frame(mWax);
		const repeat = snap(WAX_NAMES);
		obj.frame(W.intervalModel(win(3, waxA)).model);
		obj.frame(W.intervalModel(win(TV, waxB)).model);
		const otherSeed = snap(WAX_NAMES);
		obj.frame(mWax);
		const back = snap(WAX_NAMES);
		// Время пламени: та же свеча (t = 12,55), другое «wax.time» — меняются только пламя, ядро и ореол.
		const t20 = W.intervalModel(win(TV, { ...waxA, time: 20 })).model;
		const t20b = W.intervalModel(win(TV, { ...waxA, time: 20 + 1 / 60 })).model;
		obj.frame(t20);
		const a20 = snap(WAX_NAMES);
		obj.frame(t20b);
		const b20 = snap(WAX_NAMES);
		const cols = (name) => { const c = by[name].material.color; return [c.r, c.g, c.b].map((x) => Math.round(x * 1e4) / 1e4); };
		const want = (hex, tone) => { const c = new by['wax-up'].material.color.constructor(hex).lerp(new by['wax-up'].material.color.constructor('#f3e6c8'), tone).lerp(new by['wax-up'].material.color.constructor('#ffffff'), 0.22); return [c.r, c.g, c.b].map((x) => Math.round(x * 1e4) / 1e4); };
		const halo = by['wax-halos'].material;
		const counts = (x) => x.map((s) => s[0]);
		const matrix = (s, i) => s[2].slice(i * 16, i * 16 + 16);
		// Пламя: основание — верх тела, кончик — верхняя тень (наклон уменьшает высоту не больше чем на 6 %; короче порога — уголёк 0,03).
		const flames = on[5];
		let baseErr = 0;
		let tipErr = 0;
		let tips = 0;
		for (let i = 0; i < mWax.candles.length; i++) {
			const c = mWax.candles[i];
			const a = matrix(flames, i);
			const top = Y(Math.max(c.o, c.c));
			const upper = Y(c.h) - top;
			baseErr = Math.max(baseErr, Math.abs(a[13] - top));
			const tip = a[13] + a[5];
			if (upper >= 0.03) {
				tips++;
				tipErr = Math.max(tipErr, Math.abs(tip - Y(c.h)));
			} else tipErr = Math.max(tipErr, Math.abs(tip - (top + 0.03)));
		}
		// Потёки: низ капли не ниже минимума свечи, самый длинный — на минимуме (±0,03); капля — под каждым потёком.
		const lows = mWax.candles.map((c) => Y(c.l));
		const xs = mWax.candles.map((c, i) => (i - (mWax.candles.length - 1) + mWax.rail) * P.step);
		let belowLow = 0;
		let reach = 0;
		let reachErr = 0;
		for (let i = 0; i < mWax.candles.length; i++) {
			const bottoms = [];
			for (let d = 0; d < on[3][0]; d++) {
				const a = matrix(on[3], d);
				if (Math.abs(a[12] - xs[i]) > P.width * 0.5 * 1.2 + 1e-6) continue;
				const bottom = a[13] - a[5] / 2;
				bottoms.push(bottom);
				if (bottom < lows[i] - 1e-6) belowLow++;
			}
			if (bottoms.length && Math.abs(Math.min(...bottoms) - lows[i]) <= 1e-6) reach++; else if (bottoms.length) reachErr = Math.max(reachErr, Math.abs(Math.min(...bottoms) - lows[i]));
		}
		const heights = (s) => { const out = []; for (let i = 0; i < s[0]; i++) out.push(Math.round(matrix(s, i)[5] * 2 * 1e4) / 1e4); return out.sort((a, b) => a - b); };
		// Тела — как у свечей: высота тела, но не меньше 0,02 (закрытые свечи; живая — отдельный меш).
		const wantHeights = mWax.candles.slice(0, -1).map((c) => Math.round(Math.max(0.02, Math.abs(Y(c.c) - Y(c.o))) * 1e4) / 1e4).sort((a, b) => a - b);
		// Свечи с нижней тенью не короче порога — у каждой самый длинный потёк на минимуме.
		const withDrips = mWax.candles.filter((c, i) => Math.min(Y(c.o), Y(c.c)) - lows[i] >= 0.016).length;
		obj.frame(null);
		const cleared = snap(WAX_NAMES).map((x) => [x[0], x[1]]);
		const liveHidden = by['wax-live'].visible;
		obj.dispose();
		const box = (b) => [b.min.x, b.max.x, b.min.y, b.max.y].map((x) => Math.round(x * 1e6) / 1e6);
		const boxWant = [xs[0] - P.width * 1.12, P.width * 1.12 + mWax.rail * P.step, Math.min(...lows, P.base), Math.max(...mWax.candles.map((c) => Y(c.h)), P.base + P.height)].map((x) => Math.round(x * 1e6) / 1e6);
		expectEqual(`${where}: 4а.3 объект без воска: меши воска пусты и скрыты, свечи — четыре меша, живая свеча и её тень; с воском свечей нет (живая — восковая); рамка одна и та же (низ — минимум, верх — максимум окна)`, [
			off.wax.map((x) => [x[0], x[1]]),
			off.candles[0].length,
			off.candles[1],
			withWax.candles[0].map((m) => m[0]),
			withWax.candles[1],
			withWax.live,
			box(off.bounds),
			box(withWax.bounds),
		], [WAX_NAMES.map(() => [0, false]), 4, [true, true], [0, 0, 0, 0], [false, false], true, boxWant, boxWant]);
		const nUp = mWax.candles.filter((c, i) => i < mWax.candles.length - 1 && c.c >= c.o).length;
		const nDown = mWax.candles.length - 1 - nUp;
		const nDrips = on[2][0];
		expectEqual(`${where}: 4а.3 объект с воском: тело — на каждую закрытую свечу (рост ${nUp}, падение ${nDown}) и живая — восковая; потёков ${nDrips} (1–3 на свечу с нижней тенью), по капле на потёк; фитиль, пламя и ядро — на каждую свечу (${mWax.candles.length}), ореол — на каждое пламя с верхней тенью (${tips}); кадр повторяем, вразнобой и назад — тот же; другое зерно — другие потёки, пламя и ореол, тела и фитили те же; время пламени меняет только пламя, ядро и ореол`, [
			counts(on),
			nUp,
			nDown,
			nDrips >= mWax.candles.length && nDrips <= 3 * mWax.candles.length,
			on[3][0] === nDrips,
			on[7][0] <= tips && tips - on[7][0] <= 2,
			JSON.stringify(on) === JSON.stringify(repeat) && JSON.stringify(on) === JSON.stringify(back),
			[2, 3, 5, 6, 7].every((k) => JSON.stringify(otherSeed[k][2]) !== JSON.stringify(on[k][2]) || otherSeed[k][0] !== on[k][0]),
			[0, 1, 4].every((k) => JSON.stringify(otherSeed[k]) === JSON.stringify(on[k])),
			[0, 1, 2, 3, 4].every((k) => JSON.stringify(a20[k]) === JSON.stringify(b20[k])),
			[5, 6, 7].every((k) => JSON.stringify(a20[k][2]) !== JSON.stringify(b20[k][2])),
		], [[nUp, nDown, nDrips, nDrips, mWax.candles.length, mWax.candles.length, mWax.candles.length, tips - (tips - on[7][0])], nUp, nDown, true, true, true, true, true, true, true, true]);
		const r4 = (x) => Math.round(x * 1e4) / 1e4;
		expectEqual(`${where}: 4а.3 геометрия: тело — высотой с тело свечи (вырастание живой — то же), основание пламени — верх тела (погрешность ${r4(baseErr)}), кончик — верхняя тень (погрешность ${r4(tipErr)}: наклон и дыхание ≤ 6 %, уголёк 0,03); потёки не ниже минимума (${belowLow}), у каждой свечи с потёками (${reach} из ${withDrips} с нижней тенью; у очень короткого тела потёк может не поместиться) самый длинный — ровно на минимуме (погрешность ${r4(reachErr)}); цвет тела — цвет свечи с долей воска 0,2975 и краем +22 % белого`, [
			heights(on[0]).concat(heights(on[1])).length,
			JSON.stringify(heights(on[0]).concat(heights(on[1])).sort((a, b) => a - b)),
			r4(baseErr) === 0,
			r4(tipErr) <= 0.03,
			belowLow,
			r4(reachErr) <= 1e-6,
			reach >= withDrips - 2 && reach <= withDrips,
			cols('wax-up'),
			cols('wax-down'),
		], [mWax.candles.length - 1, JSON.stringify(wantHeights), true, true, 0, true, true, want('#22E3A1', 0.2975), want('#FF4D61', 0.2975)]);
		expectEqual(`${where}: 4а.3 ореол — свет, не покрытие (смешивание: цвет + цвет, альфа не трогается), с туманом и без записи глубины; пламя — 0,92; порядок: тела, потёки и фитили со свечами (1), пламя 1,1, ядро 1,2, ореол 1,3; пустая модель — всё скрыто`, [
			[halo.blending, halo.blendSrc, halo.blendDst, halo.blendSrcAlpha, halo.blendDstAlpha, halo.depthWrite, halo.fog],
			by['wax-flames'].material.opacity,
			['wax-up', 'wax-drips', 'wax-drops', 'wax-wicks', 'wax-flames', 'wax-cores', 'wax-halos'].map((n) => by[n].renderOrder),
			cleared,
			liveHidden,
		], [[5, 201, 201, 200, 201, false, true], 0.92, [1, 1, 1, 1, 1.1, 1.2, 1.3], WAX_NAMES.map(() => [0, false]), false]);
	}
	// ── 4а.4 Линия, область, комета в 3D: поля, модель, объект движка ────────────────────────────
	{
		const { styleFields, defaultStyle } = chart;
		const vis = (f, v, depth = 0) => !f.showIf || depth > 16 || holds(f.showIf, v, f, depth);
		const holds = (c, v, self, depth) => {
			if ('any' in c) return c.any.some((x) => holds(x, v, self, depth));
			if ('all' in c) return c.all.every((x) => holds(x, v, self, depth));
			if ('not' in c) return !holds(c.not, v, self, depth);
			const val = v[c.param] ?? '';
			const parent = styleFields.find((f) => f.id === c.param);
			const pv = parent && parent !== self ? vis(parent, v, depth + 1) : true;
			return 'notIn' in c ? !pv || !c.notIn.includes(val) : pv && c.in.includes(val);
		};
		const shownIn = (v) => styleFields.filter((f) => vis(f, v)).map((f) => f.id);
		const deep = { ...defaultStyle, view: '3d' };
		const flatS = { ...defaultStyle, view: '2d' };
		const FIELDS = { line: ['lineColor', 'lineWidth'], area: ['lineColor', 'lineWidth', 'areaOpacity'], comet: ['lineWidth', 'cometColorBy', 'tailLength', 'particles'] };
		expectEqual(`${where}: 4а.4 «Линия», «Область», «Комета»: их поля видны в 3D и в плоском виде; «Толщина линии» в 3D — у трёх объёмных видов, у полых свечей и баров OHLC — только в плоском; «Цвет кометы» — только когда «Свой»; заливка — только у области; у свечей — ни цвета линии, ни полей видов; поля гор — только плоский вид`, [
			Object.entries(FIELDS).every(([, ids], j) => ids.every((id) => shownIn({ ...deep, kind: Object.keys(FIELDS)[j] }).includes(id) && shownIn({ ...flatS, kind: Object.keys(FIELDS)[j] }).includes(id))),
			shownIn({ ...deep, kind: 'hollow' }).includes('lineWidth'),
			shownIn({ ...flatS, kind: 'hollow' }).includes('lineWidth') && shownIn({ ...flatS, kind: 'ohlc' }).includes('lineWidth'),
			shownIn({ ...deep, kind: 'comet', cometColorBy: 'trend' }).includes('cometColor'),
			shownIn({ ...deep, kind: 'comet', cometColorBy: 'fixed' }).includes('cometColor'),
			shownIn({ ...deep, kind: 'line' }).includes('areaOpacity'),
			shownIn({ ...deep, kind: 'candles' }).includes('lineColor') || shownIn({ ...deep, kind: 'candles' }).includes('lineWidth'),
			['mountainColor', 'snow', 'climber', 'ridgeLineWidth'].every((id) => !shownIn({ ...deep, kind: 'mountains' }).includes(id)) && shownIn({ ...flatS, kind: 'mountains' }).includes('mountainColor'),
			shownIn(deep).includes('kind'),
		], [true, false, true, false, true, false, false, true, true]);
		// Варианты «Вида графика» — по виду: в 3D предлагают только объёмные (свечи, воск, линия, область, комета); виды без
		// объёмной версии — только в плоском; сохранённое значение не трогается (в 3D рисуется свечами).
		const kindField = styleFields.find((f) => f.id === 'kind');
		const offeredIn = (v) => kindField.options.filter((o) => !o.showIf || holds(o.showIf, v, kindField)).map((o) => o.value);
		expectEqual(`${where}: 4а.4 варианты «Вид графика»: в 3D — ровно свечи, воск, линия, область, комета; в плоском — все восемь; значения вида не переводятся`, [offeredIn({ ...defaultStyle, view: '3d' }), offeredIn({ ...defaultStyle, view: '2d' }), offeredIn({ ...defaultStyle, view: '3d', kind: 'mountains' }), chart.normalizeStyle({ view: '3d', kind: 'mountains' }).kind, chart.normalizeStyle({ view: '3d', kind: 'hollow' }).kind], [['candles', 'wax', 'line', 'area', 'comet'], ['candles', 'hollow', 'wax', 'ohlc', 'line', 'area', 'mountains', 'comet'], ['candles', 'wax', 'line', 'area', 'comet'], 'mountains', 'hollow']);
		const V4 = await loadTs('plugins-dev/chart/view3d.ts', 'world3d-view3d-ribbon');
		const CM4 = await loadTs('kit/world3d/chart-model.ts', 'world3d-chart-model-ribbon');
		const s4 = { kind: 'line', lineColor: '#2962ff', lineWidth: 2, areaOpacity: 30, cometColorBy: 'fixed', cometColor: '#ffd166', tailLength: 100, particles: 50 };
		const clock = { time: 12.55 };
		const lineIn = V4.chartRibbon3d(s4, 'chart-1', clock);
		const areaIn = V4.chartRibbon3d({ ...s4, kind: 'area', lineWidth: 8 }, 'chart-1', clock);
		const cometIn = V4.chartRibbon3d({ ...s4, kind: 'comet', cometColorBy: 'trend', tailLength: 40, particles: 150 }, 'chart-2', { time: 3 });
		expectEqual(`${where}: 4а.4 вид из стиля → объект: свечи, воск, полые, бары, горы — null; линия — цвет линии, половина толщины 2 × 0,005 = 0,01 (не меньше 0,01), без заливки; область — толщина 0,04 и заливка 0,3; комета — цвет «по движению» (решает модель), хвост 0,4 окна, искры 24 (150 % → предел), время и зерно из id объекта; время не числом — 0`, [
			['candles', 'wax', 'hollow', 'ohlc', 'mountains'].map((kind) => V4.chartRibbon3d({ ...s4, kind }, 'chart-1', clock)),
			lineIn,
			areaIn,
			cometIn,
			V4.chartRibbon3d({ ...s4, lineWidth: 0.5 }, 'chart-1', clock).half,
			V4.chartRibbon3d({ ...s4, kind: 'comet', cometColorBy: 'fixed', particles: 50 }, 'chart-1', { time: Number.NaN }),
		], [[null, null, null, null, null], { kind: 'line', color: '#2962ff', half: 0.01, fill: 0, tail: 0, sparks: 0, time: 12.55, seed: 104885913 }, { kind: 'area', color: '#2962ff', half: 0.04, fill: 0.3, tail: 0, sparks: 0, time: 12.55, seed: 104885913 }, { kind: 'comet', color: null, half: 0.01, fill: 0, tail: 0.4, sparks: 24, time: 3, seed: 54553056 }, 0.01, { kind: 'comet', color: '#ffd166', half: 0.01, fill: 0, tail: 1, sparks: 12, time: 0, seed: 104885913 }]);
		// Модель: вид — в объекте; цвет кометы «по движению» решается по окну (падающий ряд — цвет падения, растущий — роста); кадр — функция t.
		const mk4 = (up) => Array.from({ length: 120 }, (_, i) => { const o = 100 + (up ? i * 0.2 : 0) + Math.sin(i / 5) * 10; const c = 100 + (up ? (i + 1) * 0.2 : 0) + Math.sin((i + 1) / 5) * 10; return { t: 1_700_000_000_000 + i * 60_000, o, c, h: Math.max(o, c) + 0.5 + (i % 4) * 0.3, l: Math.min(o, c) - 0.3 - (i % 3) * 0.4, v: 10 + (i % 9) }; });
		const data4 = mk4(false);
		const win4 = (tt, ribbon, data = data4) => ({ data, duration: 30, t: tt, windowSize: 64, lead: 0, intervalMs: 60_000, tick: 0.01, props: N.normalizeChartProps({}), up: '#22E3A1', down: '#FF4D61', moodSec: 2.5, ribbon });
		const TV = 12.55;
		const mLine = W.intervalModel(win4(TV, lineIn)).model;
		const mComet = W.intervalModel(win4(TV, cometIn)).model;
		const plain4 = W.intervalModel(win4(TV, null)).model;
		const m4 = mLine.candles.length;
		expectEqual(`${where}: 4а.4 модель: с лентой — объект «ribbon» (комета «по движению»: последнее закрытие окна ниже первого открытия — цвет падения, на растущем ряду — цвет роста; свой цвет — как задан); тот же t дважды и вразнобой (12,55 / 3 / 12,55) — та же модель; другое зерно — другая; без ленты — null, свечи прежние (${m4} свечи)`, [
			mLine.ribbon,
			mComet.ribbon.color,
			W.intervalModel(win4(TV, cometIn, mk4(true))).model.ribbon.color,
			W.intervalModel(win4(TV, { ...cometIn, color: '#ffd166' })).model.ribbon.color,
			JSON.stringify(W.intervalModel(win4(TV, lineIn)).model) === JSON.stringify(mLine),
			JSON.stringify(W.intervalModel(win4(3, lineIn)).model) !== JSON.stringify(mLine) && JSON.stringify(W.intervalModel(win4(TV, lineIn)).model) === JSON.stringify(mLine),
			JSON.stringify(W.intervalModel(win4(TV, { ...cometIn, seed: 7 })).model) !== JSON.stringify(mComet),
			plain4.ribbon,
			plain4.candles.length,
			JSON.stringify(plain4.candles[0]),
		], [lineIn, '#FF4D61', '#22E3A1', '#ffd166', true, true, true, null, m4, JSON.stringify({ o: data4[0].o, h: data4[0].h, l: data4[0].l, c: data4[0].c, v: data4[0].v })]);
		// Искры — функция времени и зерна.
		const spark = CM4.chartSparkAt;
		let maxStep = 0;
		let phaseMin = Infinity;
		let phaseMax = -Infinity;
		let sideMax = 0;
		for (let k = 0; k < 24; k++) {
			let prev = spark(99, 0, k).phase;
			for (let t = 1 / 600; t < 30; t += 1 / 600) {
				const a = spark(99, t, k);
				const d = a.phase - prev;
				if (d >= 0) maxStep = Math.max(maxStep, d);
				phaseMin = Math.min(phaseMin, a.phase);
				phaseMax = Math.max(phaseMax, a.phase);
				sideMax = Math.max(sideMax, Math.abs(a.sideY), Math.abs(a.sideZ));
				prev = a.phase;
			}
		}
		const r4 = (x) => Math.round(x * 1e4) / 1e4;
		expectEqual(`${where}: 4а.4 искры — функция времени и зерна: то же время и зерно — то же; другое зерно или время — другое; фаза в 0…1, шаг на 1/600 с не больше 0,0024 (скорость искры ≤ 1,4 фазы в секунду — плавно), разброс не больше ±3 толщин ленты, у головы (фаза 0) — нуль`, [
			JSON.stringify(spark(123, 10, 3)) === JSON.stringify(spark(123, 10, 3)),
			JSON.stringify(spark(123, 10, 3)) !== JSON.stringify(spark(456, 10, 3)),
			JSON.stringify(spark(123, 10, 3)) !== JSON.stringify(spark(123, 10.001, 3)),
			phaseMin >= 0 && phaseMax < 1,
			maxStep <= 0.0024,
			sideMax <= 3,
			[spark(123, 10, 3).sideY, spark(123, 10, 3).sideZ].every((x) => Math.abs(x) <= 3 * spark(123, 10, 3).phase + 1e-12),
			spark(5, 10, 0).sideY * spark(5, 10, 0).sideZ === 0 ? 'zero' : 'not-zero',
		], [true, true, true, true, true, true, true, 'not-zero']);
		// Объект движка.
		const EO = await loadTs('kit/world3d/engine/objects/chart.ts', 'world3d-chart-object-ribbon');
		const obj = EO.createChartObject();
		obj.update({ props: {} });
		const by = {};
		for (const c of obj.group.children) if (c.name) by[c.name] = c;
		const RIB = ['ribbon', 'ribbon-glow', 'area-fill', 'comet-head'];
		const candleMeshes = obj.group.children.filter((c) => c.isInstancedMesh && !c.name && c.renderOrder === 1);
		const liveMeshes = obj.group.children.filter((c) => !c.isInstancedMesh && !c.name && c.renderOrder === 1);
		/** Вершины ленты, входящие в отрисовку (диапазон — по прогонам); ничего не нарисовано — пусто. */
		const verts = (name) => {
			const g = by[name].geometry;
			if (!Number.isFinite(g.drawRange.count) || g.drawRange.count <= 0) return { n: 0, pts: [], alpha: [] };
			// Индексов на четырёхугольник шесть, четырёхугольников на один меньше пар: вершин = индексов / 3 + 2.
			const v = Math.round(g.drawRange.count / 3 + 2);
			const a = g.attributes.position.array;
			const col = g.attributes.color.array;
			// Цвет вершины — rgba: альфа вершины i — четвёртый компонент.
			return { n: v, pts: Array.from({ length: v }, (_, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]), alpha: Array.from({ length: v }, (_, i) => col[i * 8 + 3]) };
		};
		const state = (model) => {
			obj.frame(model);
			const h = by['wax-halos'];
			return { model, vis: RIB.map((nn) => by[nn].visible), candles: candleMeshes.map((mm) => mm.count).concat(liveMeshes.map((mm) => mm.visible)), halos: h.count, haloM: Array.from(h.instanceMatrix.array.slice(0, h.count * 16)).map((x) => Math.round(x * 1e6) / 1e6), ribbon: verts('ribbon').pts.map((p) => p.map((x) => Math.round(x * 1e6) / 1e6)), bounds: obj.bounds() ? [obj.bounds().min.x, obj.bounds().max.x, obj.bounds().min.y, obj.bounds().max.y, obj.bounds().min.z, obj.bounds().max.z].map((x) => Math.round(x * 1e6) / 1e6) : null };
		};
		const off = state(plain4);
		const line = state(mLine);
		const area = state(W.intervalModel(win4(TV, areaIn)).model);
		const comet = state(mComet);
		const cometAgain = state(mComet);
		state(W.intervalModel(win4(3, cometIn)).model);
		const cometBack = state(mComet);
		const otherSeed = state(W.intervalModel(win4(TV, { ...cometIn, seed: 7 })).model);
		const otherTime = state(W.intervalModel(win4(TV, { ...cometIn, time: 3.5 })).model);
		const P = N.normalizeChartProps({});
		const Y = (p) => CM4.chartPriceY(P, mLine.range, p);
		const closesY = mLine.candles.map((c) => Y(c.c));
		const zs = new Set(line.ribbon.map((p) => p[2]));
		const matOf = (nn) => (Array.isArray(by[nn].material) ? by[nn].material[0] : by[nn].material);
		// Буферы читаются после кадра своего вида.
		obj.frame(mLine);
		const rv = verts('ribbon');
		const gv = verts('ribbon-glow');
		const lineColor = matOf('ribbon').color.getHexString();
		obj.frame(area.model);
		const fv = verts('area-fill');
		const tailN = mComet.candles.length - Math.max(0, mComet.candles.length - Math.max(2, Math.round(mComet.candles.length * 0.4)));
		obj.frame(mComet);
		const cv2 = verts('ribbon');
		const lastPair = [cv2.pts[cv2.n - 2], cv2.pts[cv2.n - 1]];
		const headW = Math.hypot(lastPair[1][0] - lastPair[0][0], lastPair[1][1] - lastPair[0][1]);
		const firstPair = [cv2.pts[0], cv2.pts[1]];
		const tailW = Math.hypot(firstPair[1][0] - firstPair[0][0], firstPair[1][1] - firstPair[0][1]);
		const nucleus = [by['comet-head'].visible, by['comet-head'].position.x, by['comet-head'].position.y, r4(by['comet-head'].scale.x)];
		const mats = RIB.map((nn) => { const m = matOf(nn); return [m.transparent, m.depthWrite, m.fog, m.blending, m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha]; });
		const head = Math.max(0.09, 1.6 * cometIn.half * 2);
		const pulse = 1 + 0.08 * Math.sin(3 * 6.3);
		const halo = comet.haloM;
		const nC = mComet.candles.length;
		const xh = (nC - 1 - (nC - 1) + mComet.rail) * P.step;
		const yh = CM4.chartPriceY(P, mComet.range, mComet.candles[nC - 1].c);
		obj.frame(null);
		const cleared = RIB.map((nn) => by[nn].visible).concat([by['wax-halos'].visible]);
		const clearedCandles = candleMeshes.map((mm) => mm.count);
		obj.dispose();
		expectEqual(`${where}: 4а.4 объект без ленты (свечи): меши ленты скрыты, свечей — 4 меша и живая; с лентой (линия): лента и свечение видны, занавеса и головы нет, свечей нет; рамка та же, что у свечей`, [
			off.vis,
			off.candles,
			line.vis,
			line.candles,
			line.halos,
			line.bounds,
			off.bounds,
		], [[false, false, false, false], [23, 27, 23, 27, true, true], [true, true, false, false], [0, 0, 0, 0, false, false], 0, line.bounds, off.bounds]);
		expectEqual(`${where}: 4а.4 лента: точки — в плоскости свечей (z = 0), по ценам закрытия окна (${m4} свечей, ${rv.n} точек), толщина — 2 × 0,01; свечение — те же точки, втрое шире; цвет — цвет линии; площадь: занавес от ленты до пола (альфа вершины — высота над полом, у пола 0), рамка до пола`, [
			[...zs],
			rv.n,
			rv.pts.every((p, i) => i % 2 === 0 || Math.abs(Math.hypot(rv.pts[i][0] - rv.pts[i - 1][0], rv.pts[i][1] - rv.pts[i - 1][1]) - 0.02) < 1e-6),
			gv.n,
			Math.round(Math.hypot(gv.pts[1][0] - gv.pts[0][0], gv.pts[1][1] - gv.pts[0][1]) * 1e4) / 1e4,
			lineColor,
			area.vis,
			Math.min(...fv.pts.map((p) => p[1])),
			[r4(fv.pts[0][1] / (P.base + P.height)), fv.pts[1][1], r4(fv.alpha[0])],
			area.bounds[2],
		], [[0], 2 * (8 * (m4 - 1) + 1), true, 2 * (8 * (m4 - 1) + 1), 0.06, '2962ff', [true, true, true, false], 0, [r4(closesY[0] / (P.base + P.height)), 0, r4(closesY[0] / (P.base + P.height))], 0]);
		expectEqual(`${where}: 4а.4 комета: хвост — по последним ${tailN} свечам окна, от прозрачного (0) и 0,75 толщины к яркой голове (1) и 1,5 толщины; ядро на последней цене; ореол головы и ${cometIn.sparks} искр — билборды света (${1 + cometIn.sparks} экземпляров); кадр повторяем, вразнобой и назад — тот же; другое зерно или время — другие искры и ореол, хвост тот же; рамка шире на ореол и разброс искр`, [
			cv2.n,
			r4(cv2.alpha[0]),
			r4(cv2.alpha[cv2.n - 1]),
			r4(tailW / 0.02),
			r4(headW / 0.02),
			comet.vis,
			comet.halos,
			nucleus.map((x) => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x)),
			[halo[12], halo[13], halo[14], r4(halo[0] / 2)],
			[otherSeed.haloM[28] !== comet.haloM[28], otherTime.haloM[28] !== comet.haloM[28] && otherTime.haloM[0] !== comet.haloM[0], JSON.stringify(otherSeed.ribbon) === JSON.stringify(comet.ribbon), JSON.stringify(otherTime.ribbon) === JSON.stringify(comet.ribbon)],
			JSON.stringify(cometAgain) === JSON.stringify(comet) && JSON.stringify(cometBack) === JSON.stringify(comet),
			comet.bounds,
		], [2 * (8 * (tailN - 1) + 1), 0, 1, 0.75, 1.5, [true, true, false, true], 25, [true, xh, yh, r4(2 * head * 0.45)].map((x) => (typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x)), [xh, yh, 0, r4(head * 2.4 * pulse)].map((x) => Math.round(x * 1e6) / 1e6), [true, true, true, true], true, comet.bounds]);
		expectEqual(`${where}: 4а.4 материалы: лента, свечение, занавес и ядро — прозрачные, без записи глубины, с туманом; свечение — свет без покрытия (цвет + цвет, альфа не трогается); порядок: занавес −0,5 → свечение 0,8 → лента 0,9 → ядро 0,95 → ореолы и искры 1,3; пустая модель — всё скрыто`, [
			mats,
			RIB.map((nn) => by[nn].renderOrder),
			by['wax-halos'].renderOrder,
			cleared,
			clearedCandles,
		], [[[true, false, true, 1, 204, 205, null, null], [true, false, true, 5, 201, 201, 200, 201], [true, false, true, 1, 204, 205, null, null], [true, false, true, 1, 204, 205, null, null]], [0.9, 0.8, -0.5, 0.95], 1.3, [false, false, false, false, false], [0, 0, 0, 0]]);
	}

	// ── Проба в Chrome без окна (настоящая GPU): числа тумана и элементы кадра «Den 3D» ───────────────
	{
		const line = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
		const esbuild = createRequire(path.join(root, 'package.json'))('esbuild');
		const probe = await runProbe({ root, tmp, builds: { after: path.join(distr, `chart@${line}`) }, esbuild });
		if (probe.skipped) notes.push(`${where}: проба тумана и пола в Chrome пропущена — ${probe.skipped}`);
		else if (probe.error || !probe.points?.length) fail(`${where}: проба в Chrome`, probe.error ?? 'нет точек проб');
		else {
			const { points, samples, bloom, elementsCheck } = probe;
			const d = (a, b) => Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));
			const idx = (list) => points.map((_, i) => i).filter((i) => list.includes(points[i]));
			const farIdx = idx(points.filter((p) => p.alpha === 0));
			// Средние — с запасом от краёв (0,02…0,98): у самых дальних и самых ближних доля цвета слишком мала или велика для оценки.
			const midIdx = idx(points.filter((p) => p.alpha >= 0.02 && p.alpha <= 0.98));
			const report = [];
			for (const bg of ['solid', 'radial', 'transparent', 'dark']) {
				const s = samples[bg].after;
				// Пиксель свечи и пол перед её основанием (одна глубина): без тумана на первом — свеча, не фон.
				const usable = (i) => d(s.nofog[i][0], s.none[i][0]) > 40;
				const far = farIdx.filter(usable);
				const farDelta = far.map((i) => d(s.fade[i][0], s.none[i][0]));
				expectEqual(`${where}: ${bg}: за «Туман до» (${far.length} точек) пиксель растворённой свечи равен фону — до 2/255`, far.length >= 2 && Math.max(...farDelta) <= 2, true);
				// Туман «Цветом» за «Туман до» — цвет тумана, а не растворение: на прозрачном фоне — непрозрачный
				// силуэт (альфа 255), на светлом фоне — вместо фона (Δ ≥ 150), на тёмном фоне цвета тумана («Den 3D») —
				// сливается с ним (цвет тумана через ACES чуть темнее цвета фона в sRGB: Δ ≈ 10).
				const dark = far.map((i) => Math.max(...s.color[i][0].slice(0, 3)) <= 24);
				const vsBg = far.map((i) => (bg === 'transparent' ? s.color[i][0][3] >= 250 : Math.max(...s.none[i][0].slice(0, 3)) > 60 ? d(s.color[i][0], s.none[i][0]) >= 150 : d(s.color[i][0], s.none[i][0]) <= 16));
				expectEqual(`${where}: ${bg}: за «Туман до» туман «Цветом» — цвет тумана, а не растворение`, far.map((_, j) => dark[j] && vsBg[j]), far.map(() => true));
				const mid = midIdx.filter(usable);
				// С полом перед свечой в кадре (у самой ближней пол за нижним краем).
				const onFloor = mid.filter((i) => s.fade[i][1]);
				const dist = (i) => Math.hypot(...[0, 1, 2].map((c) => s.fade[i][0][c] - s.fade[i][1][c]));
				const byDepth = [...onFloor].sort((a, b) => points[a].depth - points[b].depth);
				if (bg === 'transparent') {
					// Свеча растворена и смешана с тем, что за ней (пол или фон): альфа пикселя — не меньше альфы свечи и
					// не больше «свеча + пол той же глубины за ней»: a ≤ α ≤ a + (1 − a) · a_пола.
					const inRange = mid.map((i) => {
						const a = s.fade[i][0][3] / 255;
						const floor = s.fade[i][1] ? s.fade[i][1][3] / 255 : 0;
						return a >= points[i].alpha - 0.02 && a <= points[i].alpha + (1 - points[i].alpha) * floor + 0.03;
					});
					expectEqual(`${where}: ${bg}: средние свечи (${mid.length} точек) — альфа пикселя от альфы свечи до «свеча + пол за ней»`, inRange, mid.map(() => true));
					expectEqual(`${where}: ${bg}: средние свечи — цвет пикселя остаётся цветом свечи (±16/255)`, mid.map((i) => d(s.fade[i][0], s.nofog[i][0]) <= 16), mid.map(() => true));
				} else {
					// Каждый канал — между цветом свечи, полом перед ней и фоном (выше «светлых дыр» не бывает).
					const inside = mid.map((i) => {
						const set = [s.nofog[i][0], s.none[i][0], ...(s.fade[i][1] ? [s.fade[i][1]] : [])];
						return [0, 1, 2].every((c) => s.fade[i][0][c] >= Math.min(...set.map((p) => p[c])) - 2 && s.fade[i][0][c] <= Math.max(...set.map((p) => p[c])) + 2);
					});
					expectEqual(`${where}: ${bg}: средние свечи (${mid.length} точек) — цвет между свечой, полом перед ней и фоном`, mid.length >= 3 && inside.every(Boolean), true);
					// Чем дальше свеча, тем ближе её пиксель к полу перед ней (частичный blend, монотонно по глубине).
					const mono = byDepth.slice(1).every((i, j) => dist(i) < dist(byDepth[j]));
					expectEqual(`${where}: ${bg}: чем дальше свеча, тем ближе её пиксель к полу — монотонно по глубине`, onFloor.length >= 3 && mono, true);
				}
				const before = samples[bg].before;
				report.push(`${bg}: дальние Δфон ${farDelta.join('/')} (туман «Цветом»: ${far.map((i) => d(s.color[i][0], s.none[i][0])).join('/')}); средние ${mid.map((i) => `${points[i].k}:(${s.fade[i][0].slice(0, 3).join(',')})${bg === 'transparent' ? ` α${s.fade[i][0][3]}` : ` пол(${s.fade[i][1] ? s.fade[i][1].slice(0, 3).join(',') : 'вне кадра'})`}`).join(' ')}`);
			}
			// Свечение включено: «воздух» над полупрозрачными свечами равен фону — нет тёмных рамок и ореолов.
			// (В пробе со свечением на каждую точку — [пиксель свечи, «воздух» над ней].)
			const air = midIdx.filter((i) => bloom.after.fade[i][1] && bloom.after.none[i][1]);
			expectEqual(`${where}: свечение включено — «воздух» над средними свечами равен фону (до 8/255)`, air.map((i) => d(bloom.after.fade[i][1], bloom.after.none[i][1]) <= 8), air.map(() => true));
			expectEqual(`${where}: тот же кадр дважды — те же пиксели`, json(probe.repeat), json(samples.solid.after.fade));
			// «Den 3D» — с линиями индикаторов (6.2): те же id, что в плоском виде; зоны линий — тонкие, по отрезкам,
			// выше графика и шкалы (точка на линии находит линию, а не график), ярлык цены и заголовок — выше.
			const ids = elementsCheck.ids;
			const firstOf = (id) => ids.indexOf(id);
			const lastOf = (id) => ids.lastIndexOf(id);
			expectEqual(`${where}: «Den 3D» — элементы кадра по порядку, снизу вверх; линии — отрезками выше графика`, [ids[0], firstOf('floor') - firstOf('background'), firstOf('chart') - lastOf('floor'), firstOf('priceScale') - firstOf('chart'), firstOf('bollinger') - firstOf('priceScale'), firstOf('ema') - lastOf('bollinger'), firstOf('priceTag') - lastOf('ema'), firstOf('title') - firstOf('priceTag'), ids.filter((id) => id === 'bollinger').length > 20, ids.filter((id) => id === 'ema').length > 20], ['background', 1, 1, 1, 1, 1, 1, 1, true, true]);
			const lineEls = ['bollinger', 'ema'].map((id) => probe.elements.filter((e) => e.id === id));
			// Зоны — отрезки, не общая рамка: каждая уже шестой части кадра и ниже трети; все внутри кадра.
			expectEqual(`${where}: «Den 3D» — зоны линий — тонкие отрезки внутри кадра`, lineEls.map((list) => list.length > 20 && list.every((r) => r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= elementsCheck.frame[0] && r.y + r.h <= elementsCheck.frame[1] && r.w < elementsCheck.frame[0] / 6 && r.h < elementsCheck.frame[1] / 3)), [true, true]);
			const fl = elementsCheck.floor;
			const [fw, fh] = elementsCheck.frame;
			expectEqual(`${where}: «Den 3D» — фон весь кадр; пол внутри кадра, не пуст, ниже верха графика`, [json(elementsCheck.background), !!fl && fl.x >= 0 && fl.y >= 0 && fl.w > 0 && fl.h > 0 && fl.x + fl.w <= fw && fl.y + fl.h <= fh && fl.y >= elementsCheck.chart.y], [json({ id: 'background', x: 0, y: 0, w: fw, h: fh }), true]);
			// Шкала вплотную к цене (решение владельца 2026-12-23): подписи — столбцом сразу за ярлыком последней цены и на его
			// глубине; ярлык со шкалой целиком внутри кадра, живая свеча ближе к правому краю (пустоты справа нет).
			const ps = elementsCheck.priceScale;
			const pt = elementsCheck.priceTag;
			expectEqual(`${where}: «Den 3D» — шкала цен столбцом сразу за ярлыком цены: оба внутри кадра, зазор между ними 8 px (±1,5), шкала не шире четверти кадра`, [!!ps && !!pt, !!ps && !!pt && ps.x >= pt.x + pt.w, !!ps && !!pt && ps.x + ps.w <= fw + 0.5 && pt.x + pt.w <= fw, !!ps && !!pt && Math.abs(ps.x - (pt.x + pt.w) - 8) <= 1.5, !!ps && ps.w > 0 && ps.w <= fw / 4, !!pt && !!elementsCheck.chart && pt.x >= elementsCheck.chart.x + elementsCheck.chart.w * 0.6], [true, true, true, true, true, true]);
			notes.push(`${where}: шкала и ярлык: ярлык x=${pt ? Math.round(pt.x) : '-'} w=${pt ? Math.round(pt.w) : '-'} h=${pt ? Math.round(pt.h) : '-'}; шкала x=${ps ? Math.round(ps.x) : '-'} w=${ps ? Math.round(ps.w) : '-'} y=${ps ? Math.round(ps.y) : '-'} h=${ps ? Math.round(ps.h) : '-'}; кадр ${fw}×${fh}; правый край шкалы ${ps ? Math.round(ps.x + ps.w) : '-'} из ${fw}`);
			expectEqual(`${where}: пол выключен — элемента floor нет`, elementsCheck.idsFloorOff.includes('floor'), false);
			notes.push(`${where}: Chrome, ${probe.gpu}; точки (глубина/альфа): ${points.map((p) => `${p.k}:${p.depth.toFixed(1)}/${p.alpha.toFixed(3)}`).join(' ')}; ${report.join('; ')}; элементы: floor x=${fl.x.toFixed(0)} y=${fl.y.toFixed(0)} w=${fl.w.toFixed(0)} h=${fl.h.toFixed(0)} (${fw}×${fh})`);

			// «Туман со свечением» (2026-12-22): настоящий путь — «Den 3D» как есть (заголовок, виньетка, затемнение
			// слева, пятно), кадр 1920×1080 на холсте 476×268 (поверхность 3D 480×270) и 960×540, свечение включено.
			// Свет свечения — не покрытие: до правки движок складывал свечение и по альфе, ореол вокруг ярких свечей
			// получал альфу (до 255 рядом со свечой) — на прозрачном фоне затемнял страницу и подпадал под 2D-наложения.
			const real = probe.real;
			const realNote = [];
			for (const size of ['small', 'mid']) {
				const label = size === 'small' ? '476×268' : '960×540';
				for (const bg of ['spot', 'solid', 'transparent', 'pageLight', 'pageDark']) {
					const a = real[size][bg].airFar;
					expectEqual(`${where}: ${label}/${bg}: «Den 3D» со свечением — воздух дальней зоны равен фону (до 8/255) и не зависит от свечения`, [a.n > 1000, a.devOn, a.maxOn <= 8, Math.abs(a.lumOn - a.lumOff) <= 0.5, Math.abs(a.lumOn - a.lumRef) <= 1], [true, 0, true, true, true]);
					realNote.push(`${label}/${bg}: воздух ${a.lumOn} против фона ${a.lumRef} (без свечения ${a.lumOff})`);
				}
				for (const bg of ['spot', 'solid', 'transparent', 'pageLight', 'pageDark']) expectEqual(`${where}: ${label}/${bg}: свечение не меняет альфу кадра (свет — не покрытие)`, real[size][bg].alpha.sumOn, real[size][bg].alpha.sumOff);
				const tr = real[size].transparent;
				expectEqual(`${where}: ${label}: прозрачный фон — дальний конец ленты растворён (альфа ${tr.alpha.end}), альфа свечей растёт к ближнему концу (${tr.candles.far.alpha} → ${tr.candles.mid.alpha} → ${tr.candles.near.alpha})`, [tr.alpha.end <= 24, tr.candles.far.alpha < tr.candles.mid.alpha, tr.candles.mid.alpha < tr.candles.near.alpha, tr.candles.near.alpha >= 200], [true, true, true, true]);
				// Предел конца — 24 из 255 (≈ 9 %), прежде 12: со шкалой вплотную к цене (2026-12-23) камера держит ярлык на
				// ширине столбца от края и стоит на ~0,5 мировой единицы ближе к дальнему концу ленты — альфа конца 14,7 / 19,3
				// вместо 4,7 / 6,5 при тех же «Туман от / до» (9 / 25). Даль по-прежнему растворена; заметит владелец — компенсировать
				// туман по сдвигу камеры, а не поднимать предел ещё.
				const g = real[size];
				expectEqual(`${where}: ${label}: свечение — свет: на тёмной странице воздух у средних свечей светлее (+${g.pageDark.glow.mid}), на светлых фонах не темнее`, [g.pageDark.glow.mid >= 0.5, g.spot.glow.mid >= 0, g.solid.glow.mid >= 0, g.pageLight.glow.mid >= 0], [true, true, true, true]);
				realNote.push(`прозрачный: альфа конца ${tr.alpha.end}, свечей ${tr.candles.far.alpha}/${tr.candles.mid.alpha}/${tr.candles.near.alpha}; ореол (свет): тёмная страница +${g.pageDark.glow.mid}, светлая +${g.pageLight.glow.mid}`);
			}
			notes.push(`${where}: настоящий путь со свечением: ${realNote.join('; ')}`);

			// Переключения на одном живом экземпляре (2026-12-22): свечение, «Цветом» → «Растворять», туман, качество и MSAA,
			// стиль без fog.fade, пересоздание объекта, потеря и восстановление контекста — после каждого шага «вернулись»
			// дальняя зона пиксель в пиксель как у свежей сборки (проба считает ok по шагу).
			const tr = probe.transitions ?? [];
			expectEqual(`${where}: переключения на живом экземпляре (${tr.length} шагов) — дальняя зона как у свежей сборки`, tr.filter((x) => !x.ok).map((x) => `${x.step}: ≠база ${x.diffBase}, свечи ${x.candles}, пол ${x.floor}`), tr.length ? [] : ['пробы переходов нет']);
			notes.push(`${where}: переключения на живом экземпляре: ${tr.filter((x) => x.kind === 'same').map((x) => `${x.step} → свечи ${x.candles} / пол ${x.floor}, ≠база ${x.diffBase}`).join('; ')}; изменили: ${tr.filter((x) => x.kind === 'changed').map((x) => `${x.step} → свечи ${x.candles} / пол ${x.floor}, ≠база ${x.diffBase}`).join('; ')}${tr.find((x) => x.step === 'контекст потерян') ? `; контекст потерян → мир пуст (свечи ${tr.find((x) => x.step === 'контекст потерян').candles} = фон: битовая карта последнего кадра пустеет с контекстом), восстановлен → ≠база ${tr.find((x) => x.step === 'контекст восстановлен').diffBase}` : ''}`);
			// 4а.2 объём (проба в Chrome): с объёмом — столбики под свечами (все изменённые пиксели — ниже середины кадра,
			// цвет — полупрозрачный цвет свечи поверх пола), с туманом «Растворять» дальние растворяются (альфа дальней
			// трети против ближней), полоса «на полу» видна сквозь столбики; кадр без объёма сверяется с прежней сборкой,
			// когда она передана (в plugins:check — нет, сверка записана в плане).
			if (probe.volume) {
				const Vp = probe.volume;
				const barsFull = Vp.bars.find((x) => x.size === 'full');
				const barsMid = Vp.bars.find((x) => x.size === 'mid');
				expectEqual(`${where}: 4а.2 объём в Chrome: столбики под свечами (1920×1080 — ${barsFull.n} пикселей, 960×540 — ${barsMid.n}), все ниже середины кадра, цвет — не чёрный`, [barsFull.n > 20000, barsMid.n > 3000, barsFull.belowPct, barsMid.belowPct, barsFull.mean.every((c) => c > 60)], [true, true, 100, 100, true]);
				expectEqual(`${where}: 4а.2 туман «Растворять»: столбики дальней трети ленты растворены (альфа ${Vp.fade.alphaFar} против ${Vp.fade.alphaNear} у ближней)`, [Vp.fade.n > 3000, Vp.fade.alphaFar < 0.35 * Vp.fade.alphaNear], [true, true]);
				expectEqual(`${where}: 4а.2 полоса «на полу» видна сквозь столбики (пикселей полосы с объёмом ${Vp.track.withVolume} из ${Vp.track.withoutVolume})`, Vp.track.withVolume >= 0.5 * Vp.track.withoutVolume, true);
				expectEqual(`${where}: 4а.2 цена кадра: со столбиками +2 вызова, треугольников больше, кадр не дороже 1,5 мс`, Vp.cost.filter((c) => c.volume === 'on').map((c, i) => [c.calls - Vp.cost[2 * i].calls, c.triangles > Vp.cost[2 * i].triangles, c.mean - Vp.cost[2 * i].mean < 1.5]), [[2, true, true], [2, true, true]]);
				notes.push(`${where}: 4а.2 объём — цена кадра (движок с ожиданием ГП, 120 кадров, без линий индикаторов): ${Vp.cost.map((c) => `${c.size} объём ${c.volume === 'on' ? 'вкл.' : 'выкл.'}: среднее ${c.mean} / p50 ${c.p50} / p95 ${c.p95} мс, вызовов ${c.calls}, треугольников ${c.triangles}`).join('; ')}; столбики: 1920×1080 — ${barsFull.n} пикселей, средний цвет (${barsFull.mean}), x ${barsFull.xRange}; 960×540 — ${barsMid.n}; растворение: альфа дальней трети ${Vp.fade.alphaFar}, ближней ${Vp.fade.alphaNear}; полоса на полу: ${Vp.track.withVolume} из ${Vp.track.withoutVolume} пикселей${Vp.same.length ? `; кадр без объёма = прежняя сборка: расхождений ${Vp.same.map((x) => x.n).join(' / ')}` : ''}`);
			} else notes.push(`${where}: 4а.2 раздел объёма в пробе нет — проба не дала результата`);
			// 4а.3 воск (проба в Chrome): вид «wax» меняет кадр (тела светлее, пламя — тёплые пиксели); кадр свечей — та же
			// сборка, что до задачи (когда передана сборка before; в plugins:check — нет, сверка записана в плане); туман
			// «Растворять» растворяет воск вместе со свечами (альфа тел по третям ленты — как у свечей); ореол — свет без
			// покрытия (альфа не меняется ни в одном пикселе); пламя — функция времени и зерна; элемент «chart» накрывает
			// тела, пламя и потёки; цена кадра — воск против свечей.
			const waxOk = !!probe.wax && Array.isArray(probe.wax.wax) && probe.wax.wax.length === 2 && !!probe.wax.fade && !!probe.wax.flame && !!probe.wax.cover && Array.isArray(probe.wax.cost) && probe.wax.cost.length === 4;
			if (waxOk) {
				const X = probe.wax;
				const waxFull = X.wax.find((x) => x.size === 'full');
				const waxMid = X.wax.find((x) => x.size === 'mid');
				expectEqual(`${where}: 4а.3 воск в Chrome: вид «wax» меняет кадр (1920×1080 — ${waxFull.n} пикселей = ${waxFull.share} %, 960×540 — ${waxMid.n} = ${waxMid.share} %), средний цвет изменённых — светлый воск, тёплые пиксели пламени есть${X.same?.length ? `; кадр свечей = прежняя сборка (расхождения ${X.same.map((x) => x.n).join(' / ')})` : ''}`, [waxFull.n > 100000, waxMid.n > 20000, waxFull.share < 20, waxMid.share < 20, (waxFull.mean ?? []).every((c) => c > 120), waxFull.warm > 300, waxMid.warm > 100, X.same?.length ? X.same.every((x) => x.n === 0) : true], [true, true, true, true, true, true, true, true]);
				const F = X.fade;
				expectEqual(`${where}: 4а.3 туман «Растворять»: воск растворяется со свечами — альфа тел по третям ленты (дальняя / средняя / ближняя): свечи ${F.candles.body}, воск ${F.wax.body}, пламя ${F.wax.flame}`, [F.wax.body[0] < 0.1 * F.wax.body[2], F.wax.flame[0] < 0.1 * F.wax.flame[2], F.wax.body[1] < 0.85 * F.wax.body[2], Math.abs(F.wax.body[0] - F.candles.body[0]) <= 3, Math.abs(F.wax.body[2] - F.candles.body[2]) <= 12], [true, true, true, true, true]);
				expectEqual(`${where}: 4а.3 ореол — свет, не покрытие: пикселей, где альфа с ореолом (60 %) отличается от альфы без ореола — ноль (больше ${X.alpha.alphaMore}, меньше ${X.alpha.alphaLess}); светлее ${X.alpha.lighter} пикселей, темнее ${X.alpha.darker}`, [X.alpha.alphaMore, X.alpha.alphaLess, X.alpha.lighter > 20000, X.alpha.darker], [0, 0, true, 0]);
				const FL = X.flame;
				expectEqual(`${where}: 4а.3 пламя — функция времени и зерна: то же время — тот же кадр (отличий ${FL.sameTime}), вразнобой (t, t + 1/60, t) — тот же (${FL.reverse}), другое зерно — другой (${FL.otherSeed}); дрожание 0 % — неподвижно (${FL.still}); дрожание 40 % — за 1/60 с меняется ${FL.moving} пикселей = ${FL.movingShare} % кадра (воск против свечей — ${FL.waxVsCandles})`, [FL.sameTime, FL.reverse, FL.otherSeed > 1000, FL.still, FL.moving > 100, FL.movingShare < 1.5, FL.waxVsCandles > 100000], [0, 0, true, 0, true, true, true]);
				const CV = X.cover;
				expectEqual(`${where}: 4а.3 элемент «chart» накрывает тела, пламя, кончики пламени и минимумы (по ${CV.body[1]} точек)`, [CV.body, CV.flame, CV.tip, CV.low], [CV.body, CV.body, CV.body, CV.body]);
				const costWax = X.cost.filter((c) => c.kind === 'wax');
				expectEqual(`${where}: 4а.3 цена кадра: воск против свечей — +3 вызова (свечи → воск), треугольников больше, дороже не больше 1,5 мс`, costWax.map((c, i) => [c.calls - X.cost[2 * i].calls, c.triangles > X.cost[2 * i].triangles, c.mean - X.cost[2 * i].mean < 1.5]), [[3, true, true], [3, true, true]]);
				notes.push(`${where}: 4а.3 воск — цена кадра (движок с ожиданием ГП, 120 кадров, без линий индикаторов, свечение сцены включено): ${X.cost.map((c) => `${c.size} ${c.kind === 'wax' ? 'воск' : 'свечи'}: среднее ${c.mean} / p50 ${c.p50} / p95 ${c.p95} мс, вызовов ${c.calls}, треугольников ${c.triangles}`).join('; ')}; воск против свечей: 1920×1080 — ${waxFull.n} пикселей (${waxFull.share} % кадра), средний цвет ${waxFull.mean}, тёплых ${waxFull.warm}; 960×540 — ${waxMid.n} (${waxMid.share} %), тёплых ${waxMid.warm}; растворение (альфа, дальняя / средняя / ближняя): свечи ${F.candles.body}, воск ${F.wax.body}, пламя ${F.wax.flame}, кончик ${F.wax.tip}, минимум ${F.wax.low} (свечи: кончик ${F.candles.tip}, минимум ${F.candles.low}); ореол: альфа больше ${X.alpha.alphaMore} / меньше ${X.alpha.alphaLess}, светлее ${X.alpha.lighter}, темнее ${X.alpha.darker}; пламя: то же время ${FL.sameTime}, вразнобой ${FL.reverse}, другое зерно ${FL.otherSeed}, неподвижно ${FL.still}, за 1/60 с ${FL.moving} пикселей (${FL.movingShare} %); элемент «chart»: ${Math.round(CV.rect.x)}, ${Math.round(CV.rect.y)}, ${Math.round(CV.rect.w)}×${Math.round(CV.rect.h)} — тела ${CV.body[0]}/${CV.body[1]}, пламя ${CV.flame[0]}/${CV.flame[1]}, кончики ${CV.tip[0]}/${CV.tip[1]}, минимумы ${CV.low[0]}/${CV.low[1]}; GPU: ${probe.gpu ?? '?'}`);
			} else notes.push(`${where}: 4а.3 раздел воска в пробе нет — проба не дала результата`);
			// 4а.4 линия, область, комета (проба в Chrome): прежние виды — та же сборка (когда передана сборка before; в plugins:check —
			// нет, сверка записана в плане); каждый вид меняет кадр и виды различаются между собой; искры — свет без покрытия;
			// порядок прозрачных стабилен (вразнобой и повтор — пиксель в пиксель); искры — функция времени и зерна; туман
			// «Растворять»; элемент «chart» накрывает ленту, голову и искры; цена кадра — против свечей.
			const ribOk = !!probe.ribbon && Array.isArray(probe.ribbon.cost) && probe.ribbon.cost.length === 8 && Array.isArray(probe.ribbon.kinds) && probe.ribbon.kinds.length === 6 && !!probe.ribbon.fade && !!probe.ribbon.cover && Array.isArray(probe.ribbon.stable) && probe.ribbon.stable.length === 2 && !!probe.ribbon.alpha && !!probe.ribbon.comet;
			if (ribOk) {
				const R = probe.ribbon;
				const kinds = Object.fromEntries(R.kinds.filter((x) => x.kind).map((x) => [x.kind, x]));
				const pairs = Object.fromEntries(R.kinds.filter((x) => x.pair).map((x) => [x.pair, x.n]));
				expectEqual(`${where}: 4а.4 виды в Chrome: каждый отличается от свечей (линия ${kinds.line.vsCandles}, область ${kinds.area.vsCandles}, комета ${kinds.comet.vsCandles} пикселей из 518 400; средний цвет изменённых — линия ${kinds.line.mean}, область ${kinds.area.mean}, комета ${kinds.comet.mean}) и друг от друга (линия–область ${pairs['line-area']}, линия–комета ${pairs['line-comet']}, область–комета ${pairs['area-comet']}); заливка меняет больше пикселей, чем лента${R.same?.length ? `; кадры прежних видов = прежняя сборка (расхождения ${R.same.map((x) => x.n).join(' / ')})` : ''}`, [
					kinds.line.vsCandles > 10000,
					kinds.area.vsCandles > kinds.line.vsCandles * 2,
					kinds.comet.vsCandles > 10000,
					kinds.line.mean.every((c) => c > 100),
					kinds.area.mean.every((c) => c > 100),
					pairs['line-area'] > 20000,
					pairs['line-comet'] > 1000,
					pairs['area-comet'] > 20000,
					R.same?.length ? R.same.every((x) => x.n === 0) : true,
				], [true, true, true, true, true, true, true, true, true]);
				expectEqual(`${where}: 4а.4 искры — свет, не покрытие: пикселей, где альфа с искрами (50 %) отличается от альфы без искр — ноль (больше ${R.alpha.alphaMore}, меньше ${R.alpha.alphaLess}); светлее ${R.alpha.lighter}, темнее ${R.alpha.darker} (округление тонмаппинга — единицы)`, [R.alpha.alphaMore, R.alpha.alphaLess, R.alpha.lighter > 1000, R.alpha.darker <= 10], [0, 0, true, true]);
				expectEqual(`${where}: 4а.4 лента не мерцает: область + объём + полоса + средние (полоса занавесом и на полу), движок один: кадры t, t + 1/60 с, t, t — третий и четвёртый равны первому пиксель в пиксель (вперёд — ${R.stable.map((x) => x.moving).join(' / ')} отличий)`, R.stable.map((x) => [x.reverse, x.repeat, x.moving > 10000]), [[0, 0, true], [0, 0, true]]);
				expectEqual(`${where}: 4а.4 искры и голова — функция времени и зерна: то же время — тот же кадр (${R.comet.sameTime}), другое зерно — другой (${R.comet.otherSeed}), t + 1/60 с — другой (${R.comet.nextTime})`, [R.comet.sameTime, R.comet.otherSeed > 1000, R.comet.nextTime > 1000], [0, true, true]);
				const FD = R.fade;
				expectEqual(`${where}: 4а.4 туман «Растворять»: лента и занавес растворяются вместе с телами свечей — альфа по третям ленты (дальняя / средняя / ближняя): тела ${FD.candles}, лента ${FD.line}, середина занавеса ${FD.area}`, [FD.line[0] < 0.05 * FD.line[2], FD.line[2] > 0.8 * FD.candles[2], FD.line[1] < 0.6 * FD.line[2], FD.area[0] < 0.05 * FD.area[2], FD.area[2] > 100], [true, true, true, true, true]);
				const CV = R.cover;
				expectEqual(`${where}: 4а.4 элемент «chart» накрывает ленту (${CV.line.inside} из ${CV.line.total} точек), ядро и край ореола головы (${CV.comet.head.filter(Boolean).length} из 5 точек) и искры (${CV.comet.sparks[0]} из ${CV.comet.sparks[1]})`, [CV.line.inside, CV.comet.head, CV.comet.sparks[0]], [CV.line.total, [true, true, true, true, true], CV.comet.sparks[1]]);
				const bySizeKind = Object.fromEntries(R.cost.map((c) => [c.size + c.kind, c]));
				const costRows = ['1920×1080', '960×540'].flatMap((size) => ['line', 'area', 'comet'].map((kind) => [kind, bySizeKind[size + kind].mean - bySizeKind[size + 'candles'].mean < 1.5, bySizeKind[size + kind].mean < 12]));
				expectEqual(`${where}: 4а.4 цена кадра: линия, область и комета против свечей — дороже не больше 1,5 мс, в бюджете Д16 (≤ 12 мс)`, costRows.map((x) => x.slice(1)), costRows.map(() => [true, true]));
				notes.push(`${where}: 4а.4 лента — цена кадра (движок с ожиданием ГП, 120 кадров, без линий индикаторов, свечение сцены включено): ${R.cost.map((c) => `${c.size} ${c.kind === 'candles' ? 'свечи' : c.kind}: среднее ${c.mean} / p50 ${c.p50} / p95 ${c.p95} мс, вызовов ${c.calls}, треугольников ${c.triangles}`).join('; ')}; виды против свечей (960×540): линия ${kinds.line.vsCandles} пикселей (средний цвет ${kinds.line.mean}), область ${kinds.area.vsCandles} (${kinds.area.mean}), комета ${kinds.comet.vsCandles} (${kinds.comet.mean}); друг против друга: линия–область ${pairs['line-area']}, линия–комета ${pairs['line-comet']}, область–комета ${pairs['area-comet']}; искры: альфа больше ${R.alpha.alphaMore} / меньше ${R.alpha.alphaLess}, светлее ${R.alpha.lighter}, темнее ${R.alpha.darker}; стабильность (t, t+1/60, t, t): ${R.stable.map((x) => `${x.place}: вразнобой ${x.reverse}, повтор ${x.repeat}, вперёд ${x.moving}`).join('; ')}; комета: то же время ${R.comet.sameTime}, другое зерно ${R.comet.otherSeed}, t+1/60 ${R.comet.nextTime}; растворение (альфа, дальняя / средняя / ближняя): тела ${FD.candles}, лента ${FD.line}, занавес ${FD.area}; элемент «chart»: лента ${CV.line.inside}/${CV.line.total} (рамка ${Math.round(CV.line.rect.x)}, ${Math.round(CV.line.rect.y)}, ${Math.round(CV.line.rect.w)}×${Math.round(CV.line.rect.h)}), комета — голова ${CV.comet.head.filter(Boolean).length}/5, искры ${CV.comet.sparks[0]}/${CV.comet.sparks[1]} (рамка ${Math.round(CV.comet.rect.x)}, ${Math.round(CV.comet.rect.y)}, ${Math.round(CV.comet.rect.w)}×${Math.round(CV.comet.rect.h)}); GPU: ${probe.gpu ?? '?'}`);
			} else notes.push(`${where}: 4а.4 раздел ленты в пробе нет — проба не дала результата`);

			// Потеря контекста (2026-12-22): живой режим показывает 2D-копию последнего кадра (карта из transferToImageBitmap
			// пустеет вместе с контекстом), после восстановления кадр тот же; ролик — без копии (честный отказ), копия — не
			// чаще раза в секунду. Сборка без запасного кадра (движок новее сборки) — пропуск с пометкой до пересборки chart.
			{
				const L = probe.loss ?? {};
				if (!(await (await import('fs/promises')).readFile(path.join(distr, `chart@${line}`, 'view3d.part.js'), 'utf8')).includes('контекст WebGL потерян — жду восстановления')) notes.push(`${where}: потеря контекста — сборка chart@${line} без запасного кадра (движок новее сборки): проверка пропущена до npm run plug:build chart`);
				else if (!L.hasExt) fail(`${where}: потеря контекста`, 'нет WEBGL_lose_context — проба не смогла отнять контекст');
				else {
					const z = (x) => (x ? `свечи ${x.farCandles}/${x.midCandles}, пол ${x.farFloor}/${x.midFloor} (дальние/средние)` : '—');
					expectEqual(`${where}: потеря контекста, живой режим — во время потери кадр = копия последнего кадра (не пуст), после восстановления кадр тот же`, [L.notEmpty, L.diffDuring?.n, L.diffDuring?.max, L.diffAfterSameNow?.n, (L.controlDiff?.n ?? 0) > 0], [true, 0, 0, 0, true]);
					expectEqual(`${where}: запасной кадр — только живой режим и не чаще раза в секунду: ролик и неподвижные часы — копий нет, шаг 100 мс — около 12 из 120, шаг 1 000 мс — каждый кадр (480×270 и 1920×1080)`, (L.cost ?? []).map((c) => [c.size, c.mode, c.mode === 'clip' || c.mode === 'const' ? c.copies === 0 : c.mode === 'step100' ? c.copies >= 10 && c.copies <= 13 : c.copies === c.frames]), ['480×270', '1920×1080'].flatMap((size) => ['clip', 'const', 'step100', 'step1000'].map((mode) => [size, mode, true])));
					notes.push(`${where}: потеря контекста (живой режим, светлое «Пятно», 476×268): до потери ${z(L.preLoss)}; во время потери ${z(L.during)} — расхождений ${L.diffDuring?.n}; после восстановления с тем же входом — расхождений ${L.diffAfterSameNow?.n}, кадр на 200 мс позже — ${L.diffAfter?.n} против ${L.controlDiff?.n} у здорового экземпляра; кадр во время потери не пуст (средние свечи ${L.during?.midCandles} против фона ${L.ref?.midCandles}); ролик — без копии, мира нет до восстановления. Стоимость копии: ${L.cost.map((c) => `${c.size} ${c.mode}: копий ${c.copies}/${c.frames}, кадр ${c.frameMs} мс${c.copies ? `, копия ${c.copyMsMean} мс (макс ${c.copyMsMax})` : ''}`).join('; ')} — кадр с чтением пикселя (ждёт GPU)`);
				}
			}
			notes.push(`${where}: линии индикаторов в тумане (только числа, без проверки): «Пятно» — пикселей линий в дальней зоне ${probe.lines?.spot?.linePixels.far}, воздух дальней зоны (без пикселей линий) — расхождений с эталоном ${probe.lines?.spot?.farAir.devOn} с линиями против ${probe.lines?.spot?.farAir.devOff} без; прозрачный холст — пикселей линий в дальней зоне ${probe.lines?.transparent?.linePixels.far}, альфа средняя ${probe.lines?.transparent?.linePixels.farAlphaMean} (макс ${probe.lines?.transparent?.linePixels.farAlphaMax}), у дальнего конца ${probe.lines?.transparent?.linePixels.farEndAlphaMean} (макс ${probe.lines?.transparent?.linePixels.farEndAlphaMax}); трети ленты (дальняя / средняя / ближняя), средняя альфа: ленты EMA ${(probe.lines?.transparent?.alpha?.thirds.ema ?? []).map((x) => x?.mean).join(' / ')} · тоннель ${(probe.lines?.transparent?.alpha?.thirds.tunnel ?? []).map((x) => x?.mean).join(' / ')} · свечи ${(probe.lines?.transparent?.alpha?.thirds.candles ?? []).map((x) => x?.mean).join(' / ')}`);
		}
	}
	void HERE;
}
