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

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export default async function world3dCase(t) {
	const { root, distr, fail, expectEqual, exists, loadTs } = t;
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
				const values = { ...den, view, kind, volumeKind, showGrid: b, showVolume: b, showAxisLines: b, showPriceScale: b, showLastPrice: b, bgKind: b ? 'gradient' : 'color', lastPriceColorBy: b ? 'custom' : 'candle' };
				for (const f of fields) if (vis(f, values)) out.add(f.id);
			}
			return out;
		};
		const flat = shown('2d');
		const deep = shown('3d');
		const hidden = fields.map((f) => f.id).filter((id) => flat.has(id) && !deep.has(id));
		const expected = ['bgKind', 'bgColor', 'bgColor2', 'bgAngle', 'showGrid', 'gridColor', 'gridOpacity', 'gridStyle', 'priceScaleSide', 'showTimeScale', 'showAxisLines', 'axisColor', 'lastPriceLine', 'kind', 'candleWidth', 'lineColor', 'lineWidth', 'areaOpacity', 'waxTone', 'flameColorBy', 'flameColor', 'flameGlow', 'flicker', 'drips', 'mountainColor', 'mountainShade', 'ridgeLineColorBy', 'ridgeLineColor', 'ridgeLineWidth', 'ridges', 'snow', 'snowColor', 'fog', 'fogColor', 'climber', 'climberColor', 'climberSize', 'cometColorBy', 'cometColor', 'tailLength', 'particles', 'showVolume', 'volumeKind', 'volumeIntensity', 'volumeHeight', 'heatHeight'];
		expectEqual(`${where}: в 3D скрыты поля, которых 3D не читает`, hidden.sort(), [...expected].sort());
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
	void HERE;
}
