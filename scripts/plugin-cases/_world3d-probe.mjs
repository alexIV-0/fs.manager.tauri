// Проба 3D-мира в настоящем браузере (openspec/changes/add-chart-3d, «Туман: растворять» и «Элементы 3D-кадра»):
// помощник случая `world3d.mjs`, не случай. «Den 3D» на поддельных свечах рендерится в Chrome без окна
// (WebGL2, настоящая GPU), страница читает пиксели числами — никаких картинок. Чистые модули мира и модели
// графика собираются в `kit.js` (esbuild) для страницы: точки проб считаются тем же кодом, что рисует слой.
//
//   runProbe({ root, tmp, builds: { после: папка, до: папка? }, esbuild }) → результат страницы:
//     points  — свечи k: центр тела в пикселях кадра, глубина тумана, коэффициент (1 − альфа);
//     samples — [фон][сборка][режим] → [пиксель свечи, пиксель пола перед её основанием] rgba точек:
//               nofog (без тумана — цвет свечи), fade («Растворять»),
//               color («Цветом»), none (всё растворено — только фон);
//     bloom   — то же со свечением: пиксель свечи и «воздух» над ней;
//     elementsCheck — элементы кадра «Den 3D» и те же с выключенным полом;
//     real     — настоящий путь: «Den 3D» как есть со свечением, кадр 1920×1080 на холсте 476×268 и 960×540,
//                пять фонов → дальняя зона против эталона (кадр без графика и пола), альфа, ореол;
//     transitions — переключения на одном живом экземпляре (update(), как на сайте): свечение, «Цветом» →
//                «Растворять», туман, качество и MSAA, стиль без fog.fade, пересоздание объекта, потеря контекста →
//                после каждого шага дальняя зона против эталона и кадра свежей сборки (ok по шагу);
//     loss     — потеря контекста: живой режим показывает 2D-копию последнего кадра (числа дальних и средних свечей
//                и пола до потери / во время / после восстановления), ролик — отказ; стоимость копии (мс) прямым вызовом
//                движка: ролик, живой с неподвижными часами, шаг 100 мс, шаг 1 000 мс; 480×270 и 1920×1080;
//     lines    — объёмные линии индикаторов в тумане (только числа): пресет с линиями против без линий — воздух
//                дальней зоны без пикселей линий против эталона; альфа пикселей лент EMA и тоннеля по третям ленты
//                против альфы свечей (прозрачный холст). Сборка без линий — linePixels 0.
// playwright — из кеша npx (как `scripts/chart3d-bench/run.mjs`); нет его или Chrome — { skipped }.
// Папки сборок копируются во временную папку проверки; сервер — на свободном порту 127.0.0.1.

import fs from 'fs/promises';
import http from 'http';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { execSync } from 'child_process';
import { pathToFileURL } from 'url';

export const PROBE_W = 960;
export const PROBE_H = 540;

export const PROBE_PAGE = `<!doctype html><meta charset="utf-8"><title>world3d probe</title>
<script type="module">
const q = new URLSearchParams(location.search);
const builds = JSON.parse(q.get('builds'));
const W = Number(q.get('w') || 960), H = Number(q.get('h') || 540);
const chart = {};
let kit = null;
// Контекст 3D движка: перехват getContext (раздел переходов — потеря и восстановление контекста).
let lastGl = null;
{
  const origGet = OffscreenCanvas.prototype.getContext;
  OffscreenCanvas.prototype.getContext = function (type, attrs) { const c = origGet.call(this, type, attrs); if (type === 'webgl2') lastGl = c; return c; };
}
window.__probe = (async () => {
for (const [key, dir] of Object.entries(builds)) chart[key] = await import('/b/' + dir + '/layer.js');
kit = await import('/kit.js');
const MIN = 60000, T0 = Date.UTC(2026, 11, 20), T = 60, DURATION = 120;
// 120 минутных свечей: рост и падение чередуются, высота разная.
const candles = Array.from({ length: 120 }, (_, i) => {
  const base = 100 + i * 0.05 + Math.sin(i / 3) * 2;
  const up = i % 3 !== 1;
  const body = 0.4 + ((i * 7) % 5) * 0.25;
  const o = base, c = up ? base + body : base - body;
  return { t: T0 + i * MIN, o, c, h: Math.max(o, c) + 0.3, l: Math.min(o, c) - 0.3, v: 10 + (i % 9) };
});
const instrument = { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1m', title: 'BTC / USDT', tick: 0.01 };
const off = new OffscreenCanvas(W, H);
const ctx = off.getContext('2d');
const out = { log: [] };
const envOf = (dir) => ({
  host: 'site', live: false, signal: new AbortController().signal,
  log: (l, t) => out.log.push(l + ': ' + t),
  fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
  loadPart: (part) => import('/b/' + dir + '/' + part + '.part.js'),
});
const px = (x, y) => { const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
const denOf = (key) => chart[key].presets.find((p) => p.id === 'den3d').style;
// Стиль «Den 3D» без подписей, заголовка, линий цен, свечения пола, виньетки, затемнения и настроения;
// качание камеры выключено (поза не зависит от времени). Параметры — фон, туман, свечение (bloom).
const styleOf = (key, { background, fog, bloom = false, floorVisible = true }) => {
  const den = denOf(key);
  const w = den.world;
  const floor = { ...w.floor, glow: 0, visible: floorVisible };
  const objects = [{ ...w.objects[0], props: { ...w.objects[0].props, gridLines: false, priceLine: false } }];
  // Сырой стиль: слой нормализует его один раз — так «mood: undefined» (выключено) не возвращается умолчанием.
  return { ...den, showTitle: false, showCaption: false, showLastPrice: false, showPriceScale: false,
    world: { ...w, floor, objects, environment: { ...w.environment, background }, fog: { ...w.fog, ...fog },
      camera: { ...w.camera, sway: { ...w.camera.sway, amount: 0 } },
      post: { ...w.post, bloom: { ...w.post.bloom, enabled: bloom }, vignette: 0, leftShade: 0, mood: undefined } } };
};
const render = async (key, style, t = T) => {
  const inst = await chart[key].default.create({ instrument, mode: 'interval', candles, from: candles[0].t, to: candles[candles.length - 1].t + MIN, duration: DURATION, style, measure: true }, envOf(builds[key]));
  ctx.clearRect(0, 0, W, H);
  inst.draw(ctx, { t, now: 0, width: W, height: H, pixelRatio: 1 });
  return { els: inst.elements(), project: (id, p) => (inst.project3d ? inst.project3d(id, p) : null), dispose: () => inst.dispose() };
};
const readAll = (pts) => pts.map((p) => [px(p.x, p.y), p.front ? px(p.front[0], p.front[1]) : null]);
const smooth = (near, far, d) => { const t = Math.min(1, Math.max(0, (d - near) / (far - near))); return t * t * (3 - 2 * t); };

const backgrounds = {
  solid: { kind: 'color', colors: ['#E9E9E9', '#E9E9E9'] },
  radial: { kind: 'radial', colors: ['#D8DEE6', '#FFFFFF'] },
  transparent: { kind: 'transparent', colors: ['#000000', '#000000'] },
  // Фон образца «Den 3D» (цвет тумана совпадает с фоном): вид не должен меняться.
  dark: { kind: 'color', colors: ['#05070B', '#101724'] },
};
const fogs = {
  nofog: { visible: false },
  fade: { visible: true, fade: 'transparent' },
  color: { visible: true, fade: 'color' },
  none: { visible: true, fade: 'transparent', near: 0, far: 0.1 },
};
  const g = document.createElement('canvas').getContext('webgl2');
  const info = g?.getExtension('WEBGL_debug_renderer_info');
  out.gpu = g ? String(info ? g.getParameter(info.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)) : 'none';
  const keys = Object.keys(chart);
  const probeKey = keys.includes('after') ? 'after' : keys[0];
  const den = denOf(probeKey);
  // Точки проб: центр тела свечи k → пиксели кадра; глубина тумана — из нормированной z (камера: near 0,1, far 200).
  const props = kit.normalizeChartProps(den.world.objects[0].props);
  const model = kit.intervalModel({ data: candles, duration: DURATION, t: T, windowSize: den.windowSize, lead: 0, intervalMs: MIN, tick: 0.01, props, up: den.upColor, down: den.downColor, moodSec: den.world.post.mood?.sec ?? 2.5 }).model;
  const n = model.candles.length;
  const ks = [0, 4, 12, 22, 32, 42, 52, 60].filter((k) => k < n);
  const near = 0.1, far = 200;
  const points = [];
  {
    const r = await render(probeKey, styleOf(probeKey, { background: backgrounds.solid, fog: fogs.fade }));
    for (const k of ks) {
      const c = model.candles[k];
      const x = (k - (n - 1) + model.rail) * props.step;
      const p = r.project('chart', [x, kit.chartPriceY(props, model.range, (c.o + c.c) / 2), 0]);
      if (!p || !(p.x >= 0 && p.y >= 0 && p.x < W && p.y < H)) continue;
      const depth = -((2 * far * near) / (p.z * (far - near) - (far + near)));
      const factor = smooth(den.world.fog.near, den.world.fog.far, depth);
      // «Воздух» над свечой: на 1,2 мировой единицы выше её вершины — здесь только фон (нет ни свечей, ни пола).
      // «Воздух» над свечой и «пол» перед её основанием (на 0,9 единицы к камере): что должно быть видно сквозь
      // полупрозрачную свечу — пол, а не фон.
      const top = r.project('chart', [x, kit.chartPriceY(props, model.range, c.h) + 1.2, 0]);
      const front = r.project('chart', [x, 0, 0.9]);
      points.push({ k, x: p.x, y: p.y, depth, factor, alpha: 1 - factor, air: top && top.x >= 0 && top.y >= 0 && top.x < W && top.y < H ? [top.x, top.y] : null, front: front && front.x >= 0 && front.y >= 0 && front.x < W && front.y < H ? [front.x, front.y] : null });
    }
    r.dispose();
  }
  out.points = points;
  out.samples = {};
  for (const [bgName, background] of Object.entries(backgrounds)) {
    out.samples[bgName] = {};
    for (const key of keys) {
      out.samples[bgName][key] = {};
      for (const [mode, fog] of Object.entries(fogs)) {
        if (mode === 'none' && key !== probeKey) continue;
        const r = await render(key, styleOf(key, { background, fog }));
        out.samples[bgName][key][mode] = readAll(points);
        r.dispose();
      }
    }
  }
  // Тот же кадр ещё раз: пиксели те же (кадр — функция входа).
  {
    const again = await render(probeKey, styleOf(probeKey, { background: backgrounds.solid, fog: fogs.fade }));
    out.repeat = readAll(points);
    again.dispose();
  }
  // Свечение (bloom) включено, фон — пятно: пиксель свечи и «воздух» над ней — вокруг полупрозрачных свечей нет
  // ни тёмных рамок, ни ореолов от невидимых свечей: воздух совпадает с фоном.
  out.bloom = {};
  for (const key of keys) {
    out.bloom[key] = {};
    for (const mode of ['nofog', 'fade', 'none']) {
      const r = await render(key, styleOf(key, { background: backgrounds.radial, fog: fogs[mode], bloom: true }));
      out.bloom[key][mode] = points.map((p) => [px(p.x, p.y), p.air ? px(p.air[0], p.air[1]) : null]);
      r.dispose();
    }
  }
  // Элементы кадра «Den 3D» (умолчания пресета): пол, фон; пол скрыт — элемента нет.
  {
    const r = await render(probeKey, { ...denOf(probeKey), titleShowChange: false });
    out.elements = r.els;
    const byId = Object.fromEntries(r.els.map((e) => [e.id, e]));
    out.elementsCheck = { frame: [W, H], floor: byId.floor ?? null, background: byId.background ?? null, chart: byId.chart ?? null, priceScale: byId.priceScale ?? null, priceTag: byId.priceTag ?? null, ids: r.els.map((e) => e.id) };
    r.dispose();
    const offFloor = await render(probeKey, { ...denOf(probeKey), titleShowChange: false, world: { ...denOf(probeKey).world, floor: { ...denOf(probeKey).world.floor, visible: false } } });
    out.elementsCheck.idsFloorOff = offFloor.els.map((e) => e.id);
    offFloor.dispose();
  }
  // Настоящий путь (2026-12-22, «туман со свечением»): «Den 3D» как есть — заголовок, виньетка, затемнение
  // слева, настроение, пятно под живой свечой; логика кадра 1920×1080 рисуется на холст меньше (как превью
  // сайта: setTransform), поверхность 3D — 480×270 и 960×540; свечение включено (умолчание пресета). Эталон —
  // тот же кадр без графика и пола (тот же фон и те же 2D-наложения). Дальняя зона — левая четверть под
  // заголовком; «воздух» — её пиксели без свечей и пола (маска — кадр без тумана). Числа — на основной сборке пробы (after).
  // Помощники настоящего пути: экземпляр «Den 3D» с заданным миром, кадр на холсте меньше, числа пикселей (общие
  // для разделов real и transitions).
  const denR = denOf(probeKey);
  const makeReal = (style) => chart[probeKey].default.create({ instrument, mode: 'interval', candles, from: candles[0].t, to: candles[candles.length - 1].t + MIN, duration: DURATION, style, measure: true }, envOf(builds[probeKey]));
  /** Кадры экземпляра на холсте size (логика 1920×1080 через setTransform, как превью сайта) — пиксели последнего. */
  /** Экземпляр с другим входом и средой (живой режим с поддельной лентой). */
  // Стиль «Den 3D» без линий индикаторов (emaShow: false, bbShow: false): с объёмными линиями пресета (add-chart-3d 6.2)
  // маски, эталоны и измеряемые кадры разделов тумана рисуются одним стилем — только свечи и пол.
  const linesOff = (style) => ({ ...style, emaShow: false, bbShow: false });
  const makeRealWith = (props, env) => chart[probeKey].default.create({ measure: true, ...props }, env);
  const paintReal = async (inst, size, page, frames = 1, now = 0) => {
    const canvas = document.createElement('canvas');
    canvas.width = size.bw;
    canvas.height = size.bh;
    const c = canvas.getContext('2d');
    let data;
    for (let i = 0; i < frames; i++) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, size.bw, size.bh);
      if (page) { c.fillStyle = page; c.fillRect(0, 0, size.bw, size.bh); }
      c.setTransform(size.bw / size.w, 0, 0, size.bh / size.h, 0, 0);
      inst.draw(c, { t: T, now, width: size.w, height: size.h, pixelRatio: 1 });
      data = c.getImageData(0, 0, size.bw, size.bh).data;
    }
    return data;
  };
  const drawReal = async (size, background, bloom, hide, fogOff = false) => {
    let world = { ...denR.world, environment: { ...denR.world.environment, background }, post: { ...denR.world.post, bloom: { ...denR.world.post.bloom, enabled: bloom } } };
    const noChart = denR.world.objects.map((o) => ({ ...o, visible: false }));
    if (hide === 'all') world = { ...world, floor: { ...world.floor, visible: false }, objects: noChart };
    // Маска свечей — без сетки и линии цены (они полупрозрачны и не про туман).
    if (hide === 'floor') world = { ...world, floor: { ...world.floor, visible: false }, objects: denR.world.objects.map((o) => ({ ...o, props: { ...o.props, gridLines: false, priceLine: false } })) };
    if (hide === 'chart') world = { ...world, objects: noChart };
    if (fogOff) world.fog = { ...world.fog, visible: false };
    const inst = await makeReal(linesOff({ ...denR, titleShowChange: false, world }));
    const data = await paintReal(inst, size, background.page);
    inst.dispose();
    return data;
  };
  const lumOf = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  const chD = (a, b, i) => Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
  const mean = (arr) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null);
  const round = (x) => (x === null ? null : Math.round(x * 100) / 100);
  out.real = {};
  {
    const sizes = { small: { w: 1920, h: 1080, bw: 476, bh: 268 }, mid: { w: 1920, h: 1080, bw: 960, bh: 540 } };
    const realBackgrounds = {
      spot: { kind: 'radial', colors: ['#D8DEE6', '#FFFFFF'] },
      solid: { kind: 'color', colors: ['#E9E9E9', '#E9E9E9'] },
      // Прозрачный холст: видна только альфа кадра; страницы — тот же прозрачный мир поверх цвета страницы.
      transparent: { kind: 'transparent', colors: ['#D8DEE6', '#FFFFFF'] },
      pageLight: { kind: 'transparent', colors: ['#D8DEE6', '#FFFFFF'], page: '#EEF1F5' },
      pageDark: { kind: 'transparent', colors: ['#05070B', '#101724'], page: '#0B0F14' },
    };
    for (const [sizeName, size] of Object.entries(sizes)) {
      out.real[sizeName] = {};
      for (const [bgName, bg] of Object.entries(realBackgrounds)) {
        const on = await drawReal(size, bg, true, 'none');
        const off = await drawReal(size, bg, false, 'none');
        const refOn = await drawReal(size, bg, true, 'all');
        const refOff = await drawReal(size, bg, false, 'all');
        const nofogC = await drawReal(size, bg, false, 'floor', true);
        const nofogF = await drawReal(size, bg, false, 'chart', true);
        const { bw, bh } = size;
        const y0 = Math.floor(bh * 0.22);
        const candle = new Uint8Array(bw * bh), floorM = new Uint8Array(bw * bh);
        let x0 = Infinity, x1 = -Infinity;
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const i = (y * bw + x) * 4; if (chD(nofogC, refOff, i) > 24) { candle[y * bw + x] = 1; if (y >= y0) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); } } if (chD(nofogF, refOff, i) > 24) floorM[y * bw + x] = 1; }
        // Дальняя зона — левая четверть под заголовком; лента свечей — третями от дальнего конца к ближнему.
        const xFar = Math.floor(bw * 0.25), len = Math.max(1, x1 - x0), xMid = Math.floor(bw * 0.5), xNear = Math.floor(bw * 0.75);
        const tape = (x) => (x >= x0 + (2 * len) / 3 ? 'near' : x >= x0 + len / 3 ? 'mid' : 'far');
        const acc = { far: { on: [], off: [], ref: [] }, airFar: { dOn: [], dOff: [] }, candles: { far: [], mid: [], near: [], end: [] }, air: { midOn: [], midOff: [], nearOn: [], nearOff: [] } };
        let alphaSumOn = 0, alphaSumOff = 0;
        for (let k = 0; k < bw * bh; k++) { alphaSumOn += on[k * 4 + 3]; alphaSumOff += off[k * 4 + 3]; }
        for (let y = y0; y < bh; y++) for (let x = 0; x < bw; x++) {
          const k = y * bw + x, i = k * 4;
          const region = x < xFar ? 'far' : x < xMid ? 'mid' : x >= xNear ? 'near' : null;
          if (candle[k]) {
            const p = [on[i + 3], lumOf(on, i), lumOf(refOn, i)];
            acc.candles[tape(x)].push(p);
            if (x < x0 + 0.1 * len) acc.candles.end.push(p[0]);
            continue;
          }
          if (!region || floorM[k]) continue;
          let edge = false;
          for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < bh && xx >= 0 && xx < bw && (candle[yy * bw + xx] || floorM[yy * bw + xx])) { edge = true; break; } }
          if (edge || chD(off, refOff, i) > 2) continue;
          if (region === 'far') { acc.far.on.push(lumOf(on, i)); acc.far.off.push(lumOf(off, i)); acc.far.ref.push(lumOf(refOn, i)); acc.airFar.dOn.push(chD(on, refOn, i)); acc.airFar.dOff.push(chD(off, refOff, i)); }
          else { acc.air[region + 'On'].push(lumOf(on, i)); acc.air[region + 'Off'].push(lumOf(off, i)); }
        }
        const candles = {};
        for (const r of ['far', 'mid', 'near']) { const l = acc.candles[r]; candles[r] = { n: l.length, alpha: round(mean(l.map((p) => p[0]))), lum: round(mean(l.map((p) => p[1]))), ref: round(mean(l.map((p) => p[2]))), abs: round(mean(l.map((p) => Math.abs(p[1] - p[2])))) }; }
        out.real[sizeName][bgName] = {
          airFar: { n: acc.airFar.dOn.length, devOn: acc.airFar.dOn.filter((d) => d > 8).length, maxOn: Math.max(0, ...acc.airFar.dOn), devOff: acc.airFar.dOff.filter((d) => d > 8).length, maxOff: Math.max(0, ...acc.airFar.dOff), lumOn: round(mean(acc.far.on)), lumOff: round(mean(acc.far.off)), lumRef: round(mean(acc.far.ref)) },
          candles,
          alpha: { sumOn: alphaSumOn, sumOff: alphaSumOff, end: round(mean(acc.candles.end)), endN: acc.candles.end.length },
          glow: { mid: round(mean(acc.air.midOn) - mean(acc.air.midOff)), near: round(mean(acc.air.nearOn) - mean(acc.air.nearOff)) },
        };
      }
    }
  }
  // Переходы на одном живом экземпляре (2026-12-22, «туман со свечением»): поля включают и выключают через update(),
  // как на сайте; после каждого шага — дальняя зона (свечи, пол, воздух против эталона) и число пикселей дальней зоны,
  // отличающихся от кадра свежей сборки с теми же итоговыми настройками. Шаг «вернулись» (same) обязан совпасть с ней
  // пиксель в пиксель; «близко» (near) — те же числа в пределах 1; «изменили» (changed) — отличаться (переключение
  // подействовало); skip — только число. Фон — светлое «Пятно», свечение включено, холст 476×268 от кадра 1920×1080.
  out.transitions = [];
  {
    const size = { w: 1920, h: 1080, bw: 476, bh: 268 };
    const bg = { kind: 'radial', colors: ['#D8DEE6', '#FFFFFF'] };
    const denT = denOf(probeKey);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    // Стиль пресета с правкой мира (качание — как в пресете: поза в ролике зависит только от t); без ключа fog.fade —
    // стиль, сохранённый до поля. Пустой список объектов нормализация превращает обратно в график — объект
    // пересоздают сменой id (новый объект — новые материалы).
    const styleT = (patch = {}, extra = {}) => {
      const fog = extra.dropFogFade ? (({ fade, ...rest }) => rest)(denT.world.fog) : { ...denT.world.fog, ...(patch.fog ?? {}) };
      return linesOff({ ...denT, titleShowChange: false, world: { ...denT.world, environment: { ...denT.world.environment, background: bg }, post: { ...denT.world.post, ...(patch.post ?? {}), bloom: { ...denT.world.post.bloom, ...(patch.post?.bloom ?? {}) } }, fog, quality: patch.quality ?? denT.world.quality, ...(patch.objects ? { objects: patch.objects } : {}) } });
    };
    const ON = { bloom: { enabled: true } }, OFF = { bloom: { enabled: false } };
    const LOW = { quality: 'low', post: { ...ON, msaa: 0 } }, HIGH = { quality: 'high', post: { ...ON, msaa: 4 } };
    const FADE = { visible: true, fade: 'transparent' }, COLOR = { visible: true, fade: 'color' }, NOFOG = { visible: false, fade: 'transparent' };
    const basePatch = { post: ON, fog: FADE };
    const base = await drawReal(size, bg, true, 'none');
    const refOn = await drawReal(size, bg, true, 'all');
    const refOff = await drawReal(size, bg, false, 'all');
    const nofogC = await drawReal(size, bg, false, 'floor', true);
    const nofogF = await drawReal(size, bg, false, 'chart', true);
    const { bw, bh } = size;
    const xFar = Math.floor(bw * 0.25), y0 = Math.floor(bh * 0.22);
    const isCandle = (i) => chD(nofogC, refOff, i) > 24, isFloor = (i) => chD(nofogF, refOff, i) > 24;
    const measure = (data) => {
      let c = 0, cs = 0, f = 0, fs = 0, airDev = 0, airMax = 0, diff = 0;
      for (let y = y0; y < bh; y++) for (let x = 0; x < xFar; x++) {
        const i = (y * bw + x) * 4;
        if (chD(data, base, i) > 8) diff++;
        if (isCandle(i)) { c++; cs += lumOf(data, i); continue; }
        if (isFloor(i)) { f++; fs += lumOf(data, i); continue; }
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < bh && xx >= 0 && xx < bw && (isCandle((yy * bw + xx) * 4) || isFloor((yy * bw + xx) * 4))) { edge = true; break; } }
        if (edge) continue;
        const d = chD(data, refOn, i);
        if (d > 8) airDev++;
        if (d > airMax) airMax = d;
      }
      return { candles: Math.round((cs / c) * 100) / 100, floor: Math.round((fs / f) * 100) / 100, airDev, airMax, diffBase: diff };
    };
    const baseM = await measure(base);
    const live = await makeReal(styleT(basePatch));
    const steps = [];
    const run = async (step, patch, kind, extra) => {
      if (patch) await live.update({ style: styleT(patch, extra) });
      const m = measure(await paintReal(live, size, null, 5));
      const ok = kind === 'same' ? m.diffBase === 0 && m.airDev <= baseM.airDev + 10 : kind === 'near' ? Math.abs(m.candles - baseM.candles) <= 1 && Math.abs(m.floor - baseM.floor) <= 1 && m.airDev <= baseM.airDev + 10 : kind === 'changed' ? m.diffBase > 0 : true;
      steps.push({ step, kind, ...m, ok });
    };
    await run('старт: «Растворять», свечение вкл.', null, 'same');
    await run('свечение выкл.', { ...basePatch, post: OFF }, 'near');
    await run('свечение вкл.', basePatch, 'same');
    await run('«Цветом», свечение вкл.', { ...basePatch, fog: COLOR }, 'changed');
    await run('«Растворять», свечение вкл.', basePatch, 'same');
    await run('туман выкл.', { ...basePatch, fog: NOFOG }, 'changed');
    await run('туман вкл. («Растворять», свечение вкл.)', basePatch, 'same');
    await run('качество low, MSAA 0', { ...basePatch, ...LOW }, 'changed');
    await run('качество high, MSAA 4', { ...basePatch, ...HIGH }, 'same');
    await run('MSAA 0 (high)', { ...basePatch, post: { ...ON, msaa: 0 } }, 'changed');
    await run('MSAA 4 (high)', basePatch, 'same');
    await run('стиль без ключа fog.fade, свечение вкл.', basePatch, 'same', { dropFogFade: true });
    await run('туман выкл. + low + MSAA 0', { ...LOW, fog: NOFOG }, 'changed');
    await run('туман вкл. + high + MSAA 4 (одним шагом)', { ...basePatch, ...HIGH }, 'same');
    await run('«Цветом» + low + MSAA 0', { ...LOW, fog: COLOR }, 'changed');
    await run('«Растворять» + high + MSAA 4', { ...basePatch, ...HIGH }, 'same');
    await run('график пересоздан (другой id)', { ...basePatch, objects: denT.world.objects.map((o) => ({ ...o, id: o.id + '2' })) }, 'changed');
    await run('график пересоздан обратно (новые материалы)', basePatch, 'same');
    const ext = lastGl && lastGl.getExtension('WEBGL_lose_context');
    if (!ext) steps.push({ step: 'контекст: нет WEBGL_lose_context — потеря контекста не проверена', kind: 'skip', ok: true, note: true });
    else {
      ext.loseContext();
      await wait(300);
      await run('контекст потерян (ролик: без запасного кадра — мира нет)', null, 'skip');
      ext.restoreContext();
      await wait(600);
      await run('контекст восстановлен', null, 'same');
    }
    live.dispose();
    out.transitions = steps;
  }
  // Потеря контекста (2026-12-22): карта из transferToImageBitmap() пустеет вместе с контекстом, поэтому движок держит
  // 2D-копию последнего кадра (только живой режим, не чаще раза в секунду) и отдаёт её, пока контекст потерян; в ролике
  // замороженный кадр чужого t был бы неверным кадром фильма — там отказ честный (мира нет до восстановления).
  // Живой режим — поддельная история у «сейчас»; качание выключено (кадр зависит только от ленты).
  out.loss = {};
  {
    const size = { w: 1920, h: 1080, bw: 476, bh: 268 };
    const bg = { kind: 'radial', colors: ['#D8DEE6', '#FFFFFF'] };
    const denL = denOf(probeKey);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const noChartL = denL.world.objects.map((o) => ({ ...o, visible: false }));
    const still = (world) => linesOff({ ...denL, titleShowChange: false, world: { ...world, camera: { ...denL.world.camera, sway: { ...denL.world.camera.sway, amount: 0 } }, environment: { ...denL.world.environment, background: bg } } });
    const freshStill = async (world) => { const inst = await makeReal(still(world)); const data = await paintReal(inst, size, null); inst.dispose(); return data; };
    const refL = await freshStill({ ...denL.world, floor: { ...denL.world.floor, visible: false }, objects: noChartL });
    const nofogCL = await freshStill({ ...denL.world, fog: { ...denL.world.fog, visible: false }, floor: { ...denL.world.floor, visible: false }, objects: denL.world.objects.map((o) => ({ ...o, props: { ...o.props, gridLines: false, priceLine: false } })) });
    const nofogFL = await freshStill({ ...denL.world, fog: { ...denL.world.fog, visible: false }, objects: noChartL });
    const { bw, bh } = size;
    const xFar = Math.floor(bw * 0.25), xMid = Math.floor(bw * 0.5), y0 = Math.floor(bh * 0.22);
    const zone = (data) => {
      const acc = { farC: [], farF: [], midC: [], midF: [] };
      for (let y = y0; y < bh; y++) for (let x = 0; x < xMid; x++) {
        const i = (y * bw + x) * 4;
        const far = x < xFar ? 'far' : 'mid';
        if (chD(nofogCL, refL, i) > 24) acc[far + 'C'].push(lumOf(data, i));
        else if (chD(nofogFL, refL, i) > 24) acc[far + 'F'].push(lumOf(data, i));
      }
      const m = (a) => round(mean(a));
      return { farCandles: m(acc.farC), farFloor: m(acc.farF), midCandles: m(acc.midC), midFloor: m(acc.midF) };
    };
    // Расхождения двух кадров: весь холст и график без ярлыка цены и подписей справа (отсчёт на ярлыке тикает по часам
    // живого кадра — в сравнении копии он не участвует).
    const diff = (a, b, whole = true) => { let n = 0, max = 0; for (let y = 0; y < bh; y++) for (let x = 0; x < (whole ? bw : Math.floor(bw * 0.6)); x++) { const i = (y * bw + x) * 4; const d = chD(a, b, i); if (d > 2) n++; if (d > max) max = d; } return { n, max }; };
    const liveBase = Math.floor(Date.now() / MIN) * MIN - 400 * MIN;
    const lc = (i) => ({ ...candles[((i % 120) + 120) % 120], t: liveBase + i * MIN });
    const kline = (c) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), c.t + MIN - 1];
    const envLive = { host: 'site', live: true, signal: new AbortController().signal, log: (l, t) => out.log.push('live ' + l + ': ' + t), openSocket: () => ({ send() {}, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null }), fetch: async (url) => { const q = new URL(url).searchParams; const end = Number(q.get('endTime') ?? Date.now()); const start = Number(q.get('startTime') ?? end - 400 * MIN); const last = Math.min(Math.floor((Date.now() - liveBase) / MIN), Math.floor((end - 1 - liveBase) / MIN)); const rows = []; for (let i = Math.max(0, Math.ceil((start - liveBase) / MIN)); i <= last; i++) rows.push(kline(lc(i))); return { ok: true, status: 200, text: async () => JSON.stringify(rows) }; }, loadPart: (part) => import('/b/' + builds[probeKey] + '/' + part + '.part.js') };
    const live = await makeRealWith({ instrument, mode: 'live', style: still(denL.world), measure: true }, envLive);
    await wait(80);
    const now = Date.now();
    const sequence = async (inst) => {
      await paintReal(inst, size, null, 3, now);
      await paintReal(inst, size, null, 2, now + 100);
      // Кадр накануне потери — позже секунды с прошлой копии: он и есть запасная копия.
      return paintReal(inst, size, null, 2, now + 1_200);
    };
    const preLoss = await sequence(live);
    const ext = lastGl && lastGl.getExtension('WEBGL_lose_context');
    let during = null;
    let after = null;
    let afterSameNow = null;
    if (ext) {
      ext.loseContext();
      await wait(300);
      // Кадр во время потери — с тем же входом, что и кадр до потери: копия обязана совпасть пиксель в пиксель.
      during = await paintReal(live, size, null, 2, now + 1_200);
      ext.restoreContext();
      await wait(600);
      // Тот же вход, что у кадра до потери, — кадр обязан совпасть; затем кадр на 200 мс позже — как у здорового экземпляра.
      afterSameNow = await paintReal(live, size, null, 3, now + 1_200);
      after = await paintReal(live, size, null, 2, now + 1_400);
    }
    live.dispose();
    // Контроль без потери: тот же ряд кадров здорового экземпляра — насколько кадр через 200 мс отличается сам по себе.
    const ctl = await makeRealWith({ instrument, mode: 'live', style: still(denL.world), measure: true }, envLive);
    await wait(80);
    const ctlPre = await sequence(ctl);
    const ctlLater = await paintReal(ctl, size, null, 2, now + 1_400);
    ctl.dispose();
    const z = zone(preLoss);
    const zRef = zone(refL);
    const dz = during ? zone(during) : null;
    const za = after ? zone(after) : null;
    // «Не пуст»: кадр накануне потери несёт график (средние свечи ярче фона на 20 и больше), а кадр во время потери —
    // тот же пиксель в пиксель. После восстановления кадр с тем же входом — тот же пиксель в пиксель; кадр на 200 мс
    // позже отличается ровно настолько, насколько два таких кадра отличаются у здорового экземпляра (камера в живом
    // режиме плавно догоняет цель, отсчёт на ярлыке тикает).
    out.loss = { hasExt: !!ext, preLoss: z, during: dz, after: za, ref: zRef, diffDuring: during ? diff(preLoss, during, false) : null, diffDuringWhole: during ? diff(preLoss, during) : null, diffAfter: after ? diff(preLoss, after) : null, diffAfterHalf: after ? diff(preLoss, after, false) : null, diffAfterSameNow: afterSameNow ? diff(preLoss, afterSameNow, false) : null, diffAfterSameNowWhole: afterSameNow ? diff(preLoss, afterSameNow) : null, controlDiff: diff(ctlPre, ctlLater), notEmpty: !!dz && Math.abs(z.midCandles - zRef.midCandles) > 20, logs: out.log.filter((l) => l.includes('контекст')).slice(-2) };
    // Стоимость копии — прямым вызовом движка части: ролик (now = 0), живой с неподвижными часами, шаг 100 мс, шаг 1 000 мс;
    // после каждого кадра он рисуется в 2D и читается пиксель (ждёт GPU), чтобы время было настоящим.
    const part = await import('/b/' + builds[probeKey] + '/view3d.part.js');
    const worldN = kit.normalizeWorld(denL.world).world;
    const timeRun = async (mode, w, h) => {
      const engine = part.createWorld3d({ log: () => {} });
      const base = 1_700_000_000_000;
      const input = (i) => ({ world: worldN, models: { chart: model }, time: 10 + i * 0.05, now: mode === 'clip' ? 0 : mode === 'const' ? base : mode === 'step100' ? base + i * 100 : base + i * 1000, width: w, height: h });
      for (let i = 0; i < 10; i++) engine.render(input(i));
      const sink = document.createElement('canvas');
      sink.width = w;
      sink.height = h;
      const sctx = sink.getContext('2d', { willReadFrequently: true });
      const K = 120;
      let total = 0;
      const copies = [];
      for (let i = 0; i < K; i++) {
        const t0 = performance.now();
        const r = engine.render(input(i));
        sctx.drawImage(r.image, 0, 0);
        sctx.getImageData(0, 0, 1, 1);
        total += performance.now() - t0;
        if (r.copyMs !== undefined) copies.push(r.copyMs);
      }
      engine.dispose();
      return { mode, size: w + '×' + h, frames: K, copies: copies.length, copyMsMean: copies.length ? round(mean(copies)) : 0, copyMsMax: copies.length ? round(Math.max(...copies)) : 0, frameMs: round(total / K) };
    };
    out.loss.cost = [];
    for (const [w, h] of [[480, 270], [1920, 1080]]) for (const mode of ['clip', 'const', 'step100', 'step1000']) out.loss.cost.push(await timeRun(mode, w, h));
  }
  // Объёмные линии индикаторов в тумане (2026-12-22, add-chart-3d 6.2; только числа, без проверки): пресет как есть
  // (линии включены) против того же стиля без линий; маски свечей и пола — от кадров без линий. Светлое «Пятно»: воздух
  // дальней зоны (без пикселей линий) против эталона — того же кадра без графика и пола. Прозрачный холст: альфа пикселей
  // лент EMA и тоннеля по третям ленты — против альфы свечей в тех же третях: растворяются ли линии в тумане, как свечи.
  out.lines = {};
  {
    const size = { w: 1920, h: 1080, bw: 476, bh: 268 };
    const denX = denOf(probeKey);
    const noChartX = denX.world.objects.map((o) => ({ ...o, visible: false }));
    const hideFloor = { ...denX.world.floor, visible: false };
    const linesOffChart = denX.world.objects.map((o) => ({ ...o, props: { ...o.props, gridLines: false, priceLine: false } }));
    // Стиль пресета с линиями (или без — flags) и правкой мира; качание выключено, «Растворять», свечение включено.
    const styleX = (background, flags = {}, world2 = {}) => ({ ...denX, titleShowChange: false, ...flags, world: { ...denX.world, ...world2, camera: { ...denX.world.camera, sway: { ...denX.world.camera.sway, amount: 0 } }, environment: { ...denX.world.environment, background }, post: { ...denX.world.post, bloom: { enabled: true } } } });
    const snap = async (style) => { const inst = await makeReal(style); const data = await paintReal(inst, size, null); inst.dispose(); return data; };
    const NONE = { emaShow: false, bbShow: false }, EMA = { emaShow: true, bbShow: false }, BB = { emaShow: false, bbShow: true }, BOTH = { emaShow: true, bbShow: true };
    const { bw, bh } = size;
    const xFar = Math.floor(bw * 0.25), y0 = Math.floor(bh * 0.22);
    for (const [bgName, background] of [['spot', { kind: 'radial', colors: ['#D8DEE6', '#FFFFFF'] }], ['transparent', { kind: 'transparent', colors: ['#D8DEE6', '#FFFFFF'] }]]) {
      const off = await snap(styleX(background, NONE));
      const on = await snap(styleX(background, BOTH));
      const ref = await snap(styleX(background, NONE, { floor: hideFloor, objects: noChartX }));
      const nofogC = await snap(styleX(background, NONE, { fog: { ...denX.world.fog, visible: false }, floor: hideFloor, objects: linesOffChart }));
      const nofogF = await snap(styleX(background, NONE, { fog: { ...denX.world.fog, visible: false }, objects: noChartX }));
      const isCandle = (k) => chD(nofogC, ref, k * 4) > 24, isFloor = (k) => chD(nofogF, ref, k * 4) > 24;
      const line = (a, b, k) => chD(a, b, k * 4) > 8;
      // Пиксели линий в дальней зоне: всё, что есть с линиями и нет без линий.
      let lineFar = 0, lineAll = 0, x0 = Infinity, x1 = -Infinity, farAlphaSum = 0, farAlphaMax = 0, endN = 0, endAlphaSum = 0, endAlphaMax = 0;
      const xEnd = Math.floor(bw * 0.125);
      for (let k = 0; k < bw * bh; k++) if (line(on, off, k)) { lineAll++; const x = k % bw; if (x < x0) x0 = x; if (x > x1) x1 = x; if (x < xFar && Math.floor(k / bw) >= y0) { lineFar++; const a = on[k * 4 + 3]; farAlphaSum += a; if (a > farAlphaMax) farAlphaMax = a; if (x < xEnd) { endN++; endAlphaSum += a; if (a > endAlphaMax) endAlphaMax = a; } } }
      // Воздух дальней зоны — без свечей, пола (с запасом в пиксель) и пикселей линий.
      let airN = 0, airDev = 0, airMax = 0, airL = 0, refL = 0, offDev = 0, offMax = 0, offL = 0;
      for (let y = y0; y < bh; y++) for (let x = 0; x < xFar; x++) {
        const k = y * bw + x;
        if (isCandle(k) || isFloor(k) || line(on, off, k)) continue;
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < bh && xx >= 0 && xx < bw && (isCandle(yy * bw + xx) || isFloor(yy * bw + xx))) { edge = true; break; } }
        if (edge) continue;
        airN++;
        const d = chD(on, ref, k * 4);
        if (d > 8) airDev++;
        if (d > airMax) airMax = d;
        airL += lumOf(on, k * 4);
        refL += lumOf(ref, k * 4);
        const dOff = chD(off, ref, k * 4);
        if (dOff > 8) offDev++;
        if (dOff > offMax) offMax = dOff;
        offL += lumOf(off, k * 4);
      }
      const res = { linePixels: { all: lineAll, far: lineFar, farAlphaMean: lineFar ? round(farAlphaSum / lineFar) : null, farAlphaMax: lineFar ? farAlphaMax : null, farEndN: endN, farEndAlphaMean: endN ? round(endAlphaSum / endN) : null, farEndAlphaMax: endN ? endAlphaMax : null }, farAir: { n: airN, devOn: airDev, maxOn: airMax, lumOn: round(airL / Math.max(1, airN)), devOff: offDev, maxOff: offMax, lumOff: round(offL / Math.max(1, airN)), ref: round(refL / Math.max(1, airN)) } };
      // Альфа по третям ленты линий (прозрачный холст): ленты EMA и тоннель — отдельно, свечи — в тех же третях.
      if (bgName === 'transparent' && lineAll) {
        const ema = await snap(styleX(background, EMA));
        const bb = await snap(styleX(background, BB));
        const len = Math.max(1, x1 - x0);
        const third = (x) => (x >= x0 + (2 * len) / 3 ? 2 : x >= x0 + len / 3 ? 1 : 0);
        const acc = { ema: [[], [], []], bb: [[], [], []], candle: [[], [], []] };
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          const k = y * bw + x, a = on[k * 4 + 3];
          const t = third(x);
          if (line(ema, off, k)) acc.ema[t].push(a);
          else if (line(bb, off, k)) acc.bb[t].push(a);
          else if (isCandle(k)) acc.candle[t].push(a);
        }
        const st = (list) => list.map((l) => (l.length ? { n: l.length, mean: round(mean(l)), max: Math.max(...l) } : null));
        res.alpha = { tapeX: [x0, x1], thirds: { ema: st(acc.ema), tunnel: st(acc.bb), candles: st(acc.candle) } };
        // Профиль по 12 столбцам ленты (слева — дальний конец): средняя альфа пикселей лент, тоннеля и свечей.
        const BINS = 12;
        const bins = { ema: Array.from({ length: BINS }, () => []), tunnel: Array.from({ length: BINS }, () => []), candles: Array.from({ length: BINS }, () => []) };
        const binOf = (x) => Math.min(BINS - 1, Math.max(0, Math.floor(((x - x0) / len) * BINS)));
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          const k = y * bw + x, a = on[k * 4 + 3], b = binOf(x);
          if (line(ema, off, k)) bins.ema[b].push(a);
          else if (line(bb, off, k)) bins.tunnel[b].push(a);
          else if (isCandle(k) && x >= x0 && x <= x1) bins.candles[b].push(a);
        }
        res.alpha.bins = Object.fromEntries(Object.entries(bins).map(([key, list]) => [key, list.map((l) => (l.length ? Math.round(mean(l)) : null))]));
      }
      out.lines[bgName] = res;
    }
  }
  // Общие помощники проб объёма (4а.2) и воска (4а.3): размеры кадров, фоны, стиль пресета и рисование слоя в пиксели,
  // расхождение двух кадров. Качание выключено (поза не зависит от времени).
  const V_SIZES = { full: { w: 1920, h: 1080, bw: 1920, bh: 1080 }, mid: { w: 1920, h: 1080, bw: 960, bh: 540 } };
  const SPOT = { kind: 'radial', colors: ['#D8DEE6', '#FFFFFF'] };
  const CLEAR = { kind: 'transparent', colors: ['#D8DEE6', '#FFFFFF'] };
  const styleV = (key, background, over = {}) => {
    const d = denOf(key);
    return { ...d, titleShowChange: false, ...over.style, world: { ...d.world, environment: { ...d.world.environment, background }, camera: { ...d.world.camera, sway: { ...d.world.camera.sway, amount: 0 } } } };
  };
  const paintWith = async (key, style, size, page, t = T) => {
    const inst = await chart[key].default.create({ instrument, mode: 'interval', candles, from: candles[0].t, to: candles[candles.length - 1].t + MIN, duration: DURATION, style, measure: true }, envOf(builds[key]));
    const canvas = document.createElement('canvas');
    canvas.width = size.bw;
    canvas.height = size.bh;
    const c = canvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, size.bw, size.bh);
    if (page) { c.fillStyle = page; c.fillRect(0, 0, size.bw, size.bh); }
    c.setTransform(size.bw / size.w, 0, 0, size.bh / size.h, 0, 0);
    inst.draw(c, { t, now: 0, width: size.w, height: size.h, pixelRatio: 1 });
    const data = c.getImageData(0, 0, size.bw, size.bh).data;
    inst.dispose();
    return data;
  };
  /** Расхождение двух кадров: пиксели, где какой-нибудь канал отличается больше tol; их альфа и положение. */
  const diffOf = (a, b, size, tol) => {
    let n = 0;
    let max = 0;
    let below = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    const alphaAt = [];
    const xs = [];
    for (let y = 0; y < size.bh; y++) for (let x = 0; x < size.bw; x++) {
      const i = (y * size.bw + x) * 4;
      const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
      if (d <= tol) continue;
      n++;
      if (d > max) max = d;
      if (y > size.bh / 2) below++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      alphaAt.push(a[i + 3]);
      xs.push(x);
    }
    // Альфа по третям ширины изменённых пикселей (левая третья — дальний конец ленты).
    const third = maxX > minX ? (maxX - minX + 1) / 3 : 1;
    const sums = [0, 0, 0];
    const counts = [0, 0, 0];
    for (let k = 0; k < xs.length; k++) { const t = Math.min(2, Math.floor((xs[k] - minX) / third)); sums[t] += alphaAt[k]; counts[t]++; }
    const mean = (j) => (counts[j] ? Math.round((sums[j] / counts[j]) * 100) / 100 : null);
    return { n, max, belowPct: n ? Math.round((below / n) * 1000) / 10 : null, xRange: n ? [minX, maxX] : null, alphaFar: mean(0), alphaNear: mean(2), counts: counts.slice() };
  };
  // Объём в 3D (задача 4а.2): столбики на полу под свечами.
  //   same  — кадр пресета без объёма против сборки before (когда передана): пиксели обязаны совпасть;
  //   bars  — с объёмом против без: сколько пикселей изменилось, где они (под свечами), цвет; прозрачный холст,
  //           туман «Растворять»: альфа изменённых пикселей дальней трети ленты против ближней — растворяются, как свечи;
  //   track — полоса «на полу» видна сквозь столбики: пикселей полосы с объёмом не меньше половины пикселей без объёма;
  //   cost  — движок с ожиданием ГП: мс на кадр (среднее / p50 / p95), вызовы и треугольники, 1920×1080 и 960×540,
  //           объём выкл. / вкл. (без линий индикаторов — сравнивается только объём).
  out.volume = {};
  {
    const VOL = { showVolume: true };
    // (1) Без объёма — кадр той же сборки, что до задачи.
    out.volume.same = [];
    if (!builds.before) out.volume.sameNote = 'сборка before не передана — кадр без объёма с прежней сборкой не сверялся';
    else for (const [sizeName, size] of Object.entries(V_SIZES)) for (const [bgName, bg] of Object.entries({ spot: SPOT, clear: CLEAR })) out.volume.same.push({ size: sizeName, bg: bgName, ...diffOf(await paintWith('before', styleV('before', bg), size, null), await paintWith('after', styleV('after', bg), size, null), size, 0) });
    // (2) Столбики: светлое «Пятно» (обе поверхности) и прозрачный холст с туманом «Растворять».
    out.volume.bars = [];
    for (const [sizeName, size] of Object.entries(V_SIZES)) {
      const off = await paintWith('after', styleV('after', SPOT), size, null);
      const on = await paintWith('after', styleV('after', SPOT, { style: VOL }), size, null);
      const d = diffOf(off, on, size, 8);
      // Цвет изменённых пикселей: столбик — полупрозрачный цвет свечи поверх пола; не чёрный.
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < on.length; i += 4) { const dd = Math.max(Math.abs(on[i] - off[i]), Math.abs(on[i + 1] - off[i + 1]), Math.abs(on[i + 2] - off[i + 2])); if (dd > 8) { r += on[i]; g += on[i + 1]; b += on[i + 2]; } }
      out.volume.bars.push({ size: sizeName, ...d, mean: d.n ? [Math.round(r / d.n), Math.round(g / d.n), Math.round(b / d.n)] : null });
    }
    {
      const size = V_SIZES.mid;
      const off = await paintWith('after', styleV('after', CLEAR), size, null);
      const on = await paintWith('after', styleV('after', CLEAR, { style: VOL }), size, null);
      out.volume.fade = diffOf(off, on, size, 8);
    }
    // (3) Полоса «на полу» сквозь столбики (960×540, светлое «Пятно»).
    {
      const size = V_SIZES.mid;
      const FLOOR_BAND = { bbShow: true, bbPlace3d: 'floor' };
      const p0 = await paintWith('after', styleV('after', SPOT), size, null);
      const v = await paintWith('after', styleV('after', SPOT, { style: VOL }), size, null);
      const band = await paintWith('after', styleV('after', SPOT, { style: FLOOR_BAND }), size, null);
      const bandVol = await paintWith('after', styleV('after', SPOT, { style: { ...FLOOR_BAND, ...VOL } }), size, null);
      out.volume.track = { withoutVolume: diffOf(p0, band, size, 8).n, withVolume: diffOf(v, bandVol, size, 8).n };
    }
    // (4) Цена кадра: движок части с ожиданием ГП, 120 кадров, объём выкл. / вкл.
    const part = await import('/b/' + builds.after + '/view3d.part.js');
    const worldV = kit.normalizeWorld(denOf('after').world).world;
    const baseInput = { data: candles, duration: DURATION, t: T, windowSize: 64, lead: 0, intervalMs: MIN, tick: 0.01, props: kit.normalizeChartProps({}), up: '#22E3A1', down: '#FF4D61', moodSec: 2.5 };
    out.volume.cost = [];
    for (const [w, h] of [[1920, 1080], [960, 540]]) for (const volume of [null, { intensity: 0.5, height: 0.2 }]) {
      const engine = part.createWorld3d({ log: () => {} });
      const modelV = { ...kit.intervalModel({ ...baseInput, volume }).model, lines: null };
      const input = (i) => ({ world: worldV, models: { chart: { ...modelV, storm: 0 } }, time: 10 + i * 0.05, now: 1_700_000_000_000 + i * 33, width: w, height: h });
      for (let i = 0; i < 10; i++) engine.render(input(i));
      const sink = document.createElement('canvas');
      sink.width = w;
      sink.height = h;
      const sctx = sink.getContext('2d', { willReadFrequently: true });
      const K = 120;
      const times = [];
      let calls = 0;
      let triangles = 0;
      for (let i = 0; i < K; i++) {
        const t0 = performance.now();
        const r = engine.render(input(i));
        sctx.drawImage(r.image, 0, 0);
        sctx.getImageData(0, 0, 1, 1);
        times.push(performance.now() - t0);
        calls = r.calls;
        triangles = r.triangles;
      }
      engine.dispose();
      times.sort((a, b) => a - b);
      const mean = times.reduce((x, y) => x + y, 0) / K;
      out.volume.cost.push({ size: w + '×' + h, volume: volume ? 'on' : 'off', mean: Math.round(mean * 100) / 100, p50: Math.round(times[Math.floor(K / 2)] * 100) / 100, p95: Math.round(times[Math.floor(K * 0.95)] * 100) / 100, calls, triangles });
    }
  }
  // Восковые свечи (задача 4а.3): тело, пламя, ореол, потёки. Качание выключено (поза не зависит от времени).
  //   same   — кадр пресета (свечи) против сборки before (когда передана): пиксели обязаны совпасть, оба размера, «Пятно» и прозрачный;
  //   wax    — вид «wax» против свечей: сколько пикселей изменилось, где (тела и пламя над ними), цвет;
  //   alpha  — ореол — свет, не покрытие: прозрачный холст, ореол 60 % и 0 % — пикселей с другой альфой ноль, светлее — много;
  //   flame  — пламя как функция времени и зерна (движок, одна и та же свеча, меняется только время пламени): то же время дважды — те же
  //            пиксели; вразнобой (t, t + 1/60, t) — третий кадр равен первому; другое зерно — другой кадр; дрожание 0 % — кадры в t и
  //            t + 1/60 одинаковы (тела и потёки от времени не зависят); дрожание 40 % — меняется лишь пламя (доля пикселей кадра);
  //   cover  — элемент «chart» накрывает тела, пламя и потёки: проекции центров тел, середин и кончиков пламени и минимумов каждой второй свечи —
  //            внутри рамки;
  //   fade   — туман «Растворять» (прозрачный холст): альфа в тех же точках у воска против свечи — по третям ленты: воск растворяется со свечами;
  //   cost   — движок с ожиданием ГП: мс на кадр (среднее / p50 / p95), вызовы и треугольники, 1920×1080 и 960×540, свечи / воск.
  out.wax = {};
  {
    const WAX = { kind: 'wax' };
    // (1) Свечи — кадр той же сборки, что до задачи.
    out.wax.same = [];
    if (!builds.before) out.wax.sameNote = 'сборка before не передана — кадр свечей с прежней сборкой не сверялся';
    else for (const [sizeName, size] of Object.entries(V_SIZES)) for (const [bgName, bg] of Object.entries({ spot: SPOT, clear: CLEAR })) out.wax.same.push({ size: sizeName, bg: bgName, ...diffOf(await paintWith('before', styleV('before', bg), size, null), await paintWith('after', styleV('after', bg), size, null), size, 0) });
    // (2) Воск против свечей: светлое «Пятно» (оба размера) и прозрачный холст с туманом «Растворять» (960×540).
    out.wax.wax = [];
    for (const [sizeName, size] of Object.entries(V_SIZES)) {
      const off = await paintWith('after', styleV('after', SPOT), size, null);
      const on = await paintWith('after', styleV('after', SPOT, { style: WAX }), size, null);
      const d = diffOf(off, on, size, 8);
      let r = 0, g = 0, b = 0, warm = 0;
      for (let i = 0; i < on.length; i += 4) {
        const dd = Math.max(Math.abs(on[i] - off[i]), Math.abs(on[i + 1] - off[i + 1]), Math.abs(on[i + 2] - off[i + 2]));
        if (dd <= 8) continue;
        r += on[i]; g += on[i + 1]; b += on[i + 2];
        // Тёплые (пламя и ореол: цвет пламени по умолчанию #ffb547).
        if (on[i] > 200 && on[i + 1] > 120 && on[i + 1] < 215 && on[i + 2] < 150) warm++;
      }
      out.wax.wax.push({ size: sizeName, ...d, mean: d.n ? [Math.round(r / d.n), Math.round(g / d.n), Math.round(b / d.n)] : null, warm, share: Math.round((d.n / (size.bw * size.bh)) * 1000) / 10 });
    }
    // (3) Ореол не добавляет альфу: прозрачный холст, ореол 60 % против 0 %.
    {
      const size = V_SIZES.mid;
      const off = await paintWith('after', styleV('after', CLEAR, { style: { ...WAX, flameGlow: 0 } }), size, null);
      const on = await paintWith('after', styleV('after', CLEAR, { style: { ...WAX, flameGlow: 60 } }), size, null);
      let alphaMore = 0, alphaLess = 0, lighter = 0, darker = 0;
      for (let i = 0; i < on.length; i += 4) {
        if (on[i + 3] > off[i + 3]) alphaMore++;
        else if (on[i + 3] < off[i + 3]) alphaLess++;
        const dd = Math.max(Math.abs(on[i] - off[i]), Math.abs(on[i + 1] - off[i + 1]), Math.abs(on[i + 2] - off[i + 2]));
        if (dd > 2) { if (on[i] + on[i + 1] + on[i + 2] > off[i] + off[i + 1] + off[i + 2]) lighter++; else darker++; }
      }
      out.wax.alpha = { alphaMore, alphaLess, lighter, darker };
    }
    const part = await import('/b/' + builds.after + '/view3d.part.js');
    const worldW = kit.normalizeWorld(denOf('after').world).world;
    const baseW = { data: candles, duration: DURATION, t: T, windowSize: 64, lead: 0, intervalMs: MIN, tick: 0.01, props: kit.normalizeChartProps({}), up: '#22E3A1', down: '#FF4D61', moodSec: 2.5 };
    const waxOf = (time, seed = 104885913, flicker = 0.4) => ({ tone: 0.2975, flameColor: '#ffb547', glow: 0.6, flicker, drips: true, time, seed, forming: false });
    // (4) Пламя — функция времени и зерна: одна модель свечей, меняется только время пламени (960×540).
    {
      const SZ = { w: 960, h: 540, bw: 960, bh: 540 };
      const engine = part.createWorld3d({ log: () => {} });
      const sink = document.createElement('canvas');
      sink.width = SZ.bw;
      sink.height = SZ.bh;
      const sctx = sink.getContext('2d', { willReadFrequently: true });
      const shot = (wax) => {
        const model = { ...kit.intervalModel({ ...baseW, wax }).model, lines: null, storm: 0 };
        const r = engine.render({ world: worldW, models: { chart: model }, time: 10, now: 0, width: SZ.w, height: SZ.h });
        sctx.clearRect(0, 0, SZ.bw, SZ.bh);
        sctx.drawImage(r.image, 0, 0);
        return sctx.getImageData(0, 0, SZ.bw, SZ.bh).data;
      };
      const f0 = shot(waxOf(10)), f0b = shot(waxOf(10)), f1 = shot(waxOf(10 + 1 / 60)), f0c = shot(waxOf(10));
      const fs = shot(waxOf(10, 999)), s0 = shot(waxOf(10, 104885913, 0)), s1 = shot(waxOf(10 + 1 / 60, 104885913, 0));
      const c0 = shot(null);
      const moving = diffOf(f0, f1, SZ, 0);
      out.wax.flame = { sameTime: diffOf(f0, f0b, SZ, 0).n, reverse: diffOf(f0, f0c, SZ, 0).n, otherSeed: diffOf(f0, fs, SZ, 0).n, still: diffOf(s0, s1, SZ, 0).n, moving: moving.n, movingShare: Math.round((moving.n / (SZ.bw * SZ.bh)) * 1000) / 10, movingMax: moving.max, waxVsCandles: diffOf(c0, f0, SZ, 0).n, pixels: SZ.bw * SZ.bh };
      engine.dispose();
    }
    // (5) Растворение и накрытие — по одним точкам (каждая вторая свеча): центр тела, середина пламени, кончик пламени (верхняя
    //     тень), минимум (низ потёка). Накрытие: элемент «chart» (светлое «Пятно») содержит проекции всех точек. Растворение
    //     (прозрачный холст, туман «Растворять»): альфа 3×3 вокруг проекции в кадре воска против кадра свечей — по третям ленты.
    {
      const size = V_SIZES.mid;
      const den = denOf('after');
      const propsW = kit.normalizeChartProps(den.world.objects[0].props);
      const modelW = kit.intervalModel({ data: candles, duration: DURATION, t: T, windowSize: den.windowSize, lead: 0, intervalMs: MIN, tick: 0.01, props: propsW, up: den.upColor, down: den.downColor, moodSec: 2.5 }).model;
      const m = modelW.candles.length;
      const pts = [];
      const kinds = [];
      const slots = [];
      for (let k = 0; k < m; k += 2) {
        const c = modelW.candles[k];
        const x = (k - (m - 1) + modelW.rail) * propsW.step;
        const top = kit.chartPriceY(propsW, modelW.range, Math.max(c.o, c.c));
        const yh = kit.chartPriceY(propsW, modelW.range, c.h);
        pts.push([x, kit.chartPriceY(propsW, modelW.range, (c.o + c.c) / 2), 0], [x, (top + yh) / 2, 0], [x, yh, 0], [x, kit.chartPriceY(propsW, modelW.range, c.l), 0]);
        kinds.push('body', 'flame', 'tip', 'low');
        slots.push(k, k, k, k);
      }
      const paintProjected = async (style) => {
        const inst = await chart.after.default.create({ instrument, mode: 'interval', candles, from: candles[0].t, to: candles[candles.length - 1].t + MIN, duration: DURATION, style, measure: true }, envOf(builds.after));
        const canvas = document.createElement('canvas');
        canvas.width = size.bw;
        canvas.height = size.bh;
        const c = canvas.getContext('2d', { willReadFrequently: true });
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, size.bw, size.bh);
        c.setTransform(size.bw / size.w, 0, 0, size.bh / size.h, 0, 0);
        inst.draw(c, { t: T, now: 0, width: size.w, height: size.h, pixelRatio: 1 });
        const els = inst.elements();
        const projected = pts.map((p) => (inst.project3d ? inst.project3d('chart', p) : null));
        const data = c.getImageData(0, 0, size.bw, size.bh).data;
        inst.dispose();
        return { els, projected, data };
      };
      const spot = await paintProjected(styleV('after', SPOT, { style: WAX }));
      const rect = spot.els.find((e) => e.id === 'chart');
      const inside = (p) => !!rect && !!p && p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
      const tally = (kind) => { let n = 0, inn = 0; kinds.forEach((k, i) => { if (k !== kind) return; n++; if (inside(spot.projected[i])) inn++; }); return [inn, n]; };
      out.wax.cover = { rect, body: tally('body'), flame: tally('flame'), tip: tally('tip'), low: tally('low'), elements: [...new Set(spot.els.map((e) => e.id))] };
      const candlesF = await paintProjected(styleV('after', CLEAR));
      const waxF = await paintProjected(styleV('after', CLEAR, { style: WAX }));
      const alphaAt = (f, p) => {
        if (!p) return null;
        let sum = 0;
        let n = 0;
        const cx = Math.round((p.x * size.bw) / size.w);
        const cy = Math.round((p.y * size.bh) / size.h);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= size.bw || y >= size.bh) continue;
          sum += f.data[(y * size.bw + x) * 4 + 3];
          n++;
        }
        return n ? sum / n : null;
      };
      // Трети ленты — по слоту свечи (первые свечи окна — дальние).
      const thirdOf = (k) => Math.min(2, Math.floor((k / m) * 3));
      const means = (f, kind) => {
        const sums = [0, 0, 0];
        const counts = [0, 0, 0];
        kinds.forEach((k, i) => {
          if (k !== kind) return;
          const a = alphaAt(f, f.projected[i]);
          if (a === null) return;
          const t = thirdOf(slots[i]);
          sums[t] += a;
          counts[t]++;
        });
        return [0, 1, 2].map((t) => (counts[t] ? Math.round((sums[t] / counts[t]) * 100) / 100 : null));
      };
      out.wax.fade = { candles: { body: means(candlesF, 'body'), tip: means(candlesF, 'tip'), low: means(candlesF, 'low') }, wax: { body: means(waxF, 'body'), flame: means(waxF, 'flame'), tip: means(waxF, 'tip'), low: means(waxF, 'low') } };
      out.wax.fadeAll = diffOf(waxF.data, candlesF.data, size, 8);
    }
    // (6) Цена кадра: движок с ожиданием ГП, 120 кадров, свечи / воск (время пламени идёт).
    out.wax.cost = [];
    for (const [w, h] of [[1920, 1080], [960, 540]]) for (const wax of [null, waxOf(10)]) {
      const engine = part.createWorld3d({ log: () => {} });
      const modelW = { ...kit.intervalModel({ ...baseW, wax }).model, lines: null, storm: 0 };
      const input = (i) => ({ world: worldW, models: { chart: { ...modelW, wax: modelW.wax ? { ...modelW.wax, time: 10 + i * 0.05 } : null } }, time: 10 + i * 0.05, now: 1_700_000_000_000 + i * 33, width: w, height: h });
      for (let i = 0; i < 10; i++) engine.render(input(i));
      const sink = document.createElement('canvas');
      sink.width = w;
      sink.height = h;
      const sctx = sink.getContext('2d', { willReadFrequently: true });
      const K = 120;
      const times = [];
      let calls = 0;
      let triangles = 0;
      for (let i = 0; i < K; i++) {
        const t0 = performance.now();
        const r = engine.render(input(i));
        sctx.drawImage(r.image, 0, 0);
        sctx.getImageData(0, 0, 1, 1);
        times.push(performance.now() - t0);
        calls = r.calls;
        triangles = r.triangles;
      }
      engine.dispose();
      times.sort((a, b) => a - b);
      const mean = times.reduce((x, y) => x + y, 0) / K;
      out.wax.cost.push({ size: w + '×' + h, kind: wax ? 'wax' : 'candles', mean: Math.round(mean * 100) / 100, p50: Math.round(times[Math.floor(K / 2)] * 100) / 100, p95: Math.round(times[Math.floor(K * 0.95)] * 100) / 100, calls, triangles });
    }
  }
  // Линия, область, комета (задача 4а.4). Качание выключено (поза не зависит от времени).
  //   same   — кадры свечей (без объёма и с объёмом) и воска против сборки before (когда передана): пиксели обязаны совпасть;
  //   kinds  — каждый вид против свечей и друг против друга (960×540, светлое «Пятно»): сколько пикселей изменилось, цвет изменённых;
  //   alpha  — искры и ореол — свет, не покрытие: комета с искрами (50 %) и без (0 %) на прозрачном холсте — пикселей с другой альфой ноль;
  //   stable — лента не мерцает (порядок прозрачных не меняется): движок, область + объём + полоса занавесом + EMA, кадры
  //            t, t + 1/60, t, t — третий равен первому и четвёртый первому, пиксель в пиксель; то же с полосой на полу;
  //   fade   — туман «Растворять» (прозрачный холст): альфа 3×3 вокруг проекций по третям ленты — лента (линия, толщина 8),
  //            середина занавеса (область), ядро головы (комета) — против альфы тел свечей;
  //   cover  — элемент «chart» накрывает ленту (точка на каждой второй свече), ядро и край ореола головы, искры (те же формулы);
  //   cost   — движок с ожиданием ГП: мс на кадр (среднее / p50 / p95), вызовы и треугольники, 1920×1080 и 960×540, свечи / линия / область / комета.
  out.ribbon = {};
  {
    const KIND = { line: { kind: 'line' }, area: { kind: 'area' }, comet: { kind: 'comet' } };
    // (1) Прежние виды — кадр той же сборки, что до задачи: свечи (светлое «Пятно» и прозрачный, оба размера), свечи с объёмом, воск.
    out.ribbon.same = [];
    if (!builds.before) out.ribbon.sameNote = 'сборка before не передана — кадры прежних видов с прежней сборкой не сверялись';
    else {
      const cases = [['candles-spot', SPOT, {}], ['candles-clear', CLEAR, {}], ['volume-spot', SPOT, { style: { showVolume: true } }], ['wax-spot', SPOT, { style: { kind: 'wax' } }]];
      for (const [sizeName, size] of Object.entries(V_SIZES)) for (const [name, bg, over] of cases) out.ribbon.same.push({ size: sizeName, case: name, ...diffOf(await paintWith('before', styleV('before', bg, over), size, null), await paintWith('after', styleV('after', bg, over), size, null), size, 0) });
    }
    // (2) Виды против свечей и друг против друга.
    out.ribbon.kinds = [];
    {
      const size = V_SIZES.mid;
      const candlesF = await paintWith('after', styleV('after', SPOT), size, null);
      const frames = {};
      for (const [name, over] of Object.entries(KIND)) frames[name] = await paintWith('after', styleV('after', SPOT, { style: over }), size, null);
      const meanOf = (a, b) => { let r = 0, g = 0, bl = 0, n = 0; for (let i = 0; i < a.length; i += 4) { if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) <= 8) continue; r += a[i]; g += a[i + 1]; bl += a[i + 2]; n++; } return n ? [Math.round(r / n), Math.round(g / n), Math.round(bl / n)] : null; };
      for (const [name, f] of Object.entries(frames)) out.ribbon.kinds.push({ kind: name, vsCandles: diffOf(candlesF, f, size, 8).n, mean: meanOf(f, candlesF) });
      out.ribbon.kinds.push({ pair: 'line-area', n: diffOf(frames.line, frames.area, size, 8).n }, { pair: 'line-comet', n: diffOf(frames.line, frames.comet, size, 8).n }, { pair: 'area-comet', n: diffOf(frames.area, frames.comet, size, 8).n });
    }
    // (3) Искры — свет: прозрачный холст, комета с искрами и без.
    {
      const size = V_SIZES.mid;
      const off = await paintWith('after', styleV('after', CLEAR, { style: { ...KIND.comet, particles: 0 } }), size, null);
      const on = await paintWith('after', styleV('after', CLEAR, { style: { ...KIND.comet, particles: 50 } }), size, null);
      let alphaMore = 0, alphaLess = 0, lighter = 0, darker = 0;
      for (let i = 0; i < on.length; i += 4) {
        if (on[i + 3] > off[i + 3]) alphaMore++;
        else if (on[i + 3] < off[i + 3]) alphaLess++;
        const dd = Math.max(Math.abs(on[i] - off[i]), Math.abs(on[i + 1] - off[i + 1]), Math.abs(on[i + 2] - off[i + 2]));
        if (dd > 2) { if (on[i] + on[i + 1] + on[i + 2] > off[i] + off[i + 1] + off[i + 2]) lighter++; else darker++; }
      }
      out.ribbon.alpha = { alphaMore, alphaLess, lighter, darker };
    }
    const part = await import('/b/' + builds.after + '/view3d.part.js');
    const worldR = kit.normalizeWorld(denOf('after').world).world;
    const baseR = { data: candles, duration: DURATION, t: T, windowSize: 64, lead: 0, intervalMs: MIN, tick: 0.01, props: kit.normalizeChartProps({}), up: '#22E3A1', down: '#FF4D61', moodSec: 2.5 };
    const ribbonOf = (kind, time = 10, seed = 104885913) => ({ kind, color: kind === 'comet' ? '#ffd166' : '#2962ff', half: 0.01, fill: kind === 'area' ? 0.3 : 0, tail: kind === 'comet' ? 1 : 0, sparks: kind === 'comet' ? 12 : 0, time, seed });
    const closes = candles.map((c) => c.c);
    const linesOf = (place) => ({ fast: closes, slow: closes.map((c) => c - 0.2), upper: closes.map((c) => c + 0.6), lower: closes.map((c) => c - 0.6), fastColor: '#ffb020', slowColor: '#a78bfa', bandColor: '#448aff', squeeze: false, pulse: 0, ribbonHalf: 0.0075, edgeHalf: 0.005, fillOpacity: 0.07, ema: true, band: true, place });
    const SZ = { w: 960, h: 540, bw: 960, bh: 540 };
    const sink = document.createElement('canvas');
    sink.width = SZ.bw;
    sink.height = SZ.bh;
    const sctx = sink.getContext('2d', { willReadFrequently: true });
    const shoot = (engine, model) => { const r = engine.render({ world: worldR, models: { chart: { ...model, storm: 0 } }, time: 10, now: 0, width: SZ.w, height: SZ.h }); sctx.clearRect(0, 0, SZ.bw, SZ.bh); sctx.drawImage(r.image, 0, 0); return sctx.getImageData(0, 0, SZ.bw, SZ.bh).data; };
    // (4) Стабильность порядка прозрачных: всё прозрачное сразу, время идёт и возвращается.
    out.ribbon.stable = [];
    for (const place of ['curtain', 'floor']) {
      const engine = part.createWorld3d({ log: () => {} });
      const mk = (tt) => kit.intervalModel({ ...baseR, t: tt, lines: linesOf(place), volume: { intensity: 0.5, height: 0.2 }, ribbon: ribbonOf('area', tt) }).model;
      const a = mk(T), b = mk(T + 1 / 60);
      const f1 = shoot(engine, a), f2 = shoot(engine, b), f3 = shoot(engine, a), f4 = shoot(engine, a);
      out.ribbon.stable.push({ place, reverse: diffOf(f1, f3, SZ, 0).n, repeat: diffOf(f1, f4, SZ, 0).n, moving: diffOf(f1, f2, SZ, 0).n });
      engine.dispose();
    }
    {
      const engine = part.createWorld3d({ log: () => {} });
      const shot = (wax) => shoot(engine, kit.intervalModel({ ...baseR, ribbon: wax }).model);
      const c0 = shot(null), l0 = shot(ribbonOf('line')), c1 = shot(ribbonOf('comet'));
      const c1b = shot(ribbonOf('comet')), c1s = shot(ribbonOf('comet', 10, 999)), c1t = shot(ribbonOf('comet', 10 + 1 / 60));
      out.ribbon.comet = { sameTime: diffOf(c1, c1b, SZ, 0).n, otherSeed: diffOf(c1, c1s, SZ, 0).n, nextTime: diffOf(c1, c1t, SZ, 0).n, line: diffOf(c0, l0, SZ, 0).n, comet: diffOf(c0, c1, SZ, 0).n };
      engine.dispose();
    }
    // (5) Растворение и (6) накрытие — по одним точкам: прозрачный холст для альфы, светлое «Пятно» для элемента.
    {
      const size = V_SIZES.mid;
      const den = denOf('after');
      const propsR = kit.normalizeChartProps(den.world.objects[0].props);
      const modelR = kit.intervalModel({ data: candles, duration: DURATION, t: T, windowSize: den.windowSize, lead: 0, intervalMs: MIN, tick: 0.01, props: propsR, up: den.upColor, down: den.downColor, moodSec: 2.5 }).model;
      const m = modelR.candles.length;
      const Y = (p) => kit.chartPriceY(propsR, modelR.range, p);
      const xs = modelR.candles.map((c, i) => (i - (m - 1) + modelR.rail) * propsR.step);
      const paintProjected = async (style, pts) => {
        const inst = await chart.after.default.create({ instrument, mode: 'interval', candles, from: candles[0].t, to: candles[candles.length - 1].t + MIN, duration: DURATION, style, measure: true }, envOf(builds.after));
        const canvas = document.createElement('canvas');
        canvas.width = size.bw;
        canvas.height = size.bh;
        const c = canvas.getContext('2d', { willReadFrequently: true });
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, size.bw, size.bh);
        c.setTransform(size.bw / size.w, 0, 0, size.bh / size.h, 0, 0);
        inst.draw(c, { t: T, now: 0, width: size.w, height: size.h, pixelRatio: 1 });
        const els = inst.elements();
        const projected = pts.map((p) => (inst.project3d ? inst.project3d('chart', p) : null));
        const data = c.getImageData(0, 0, size.bw, size.bh).data;
        inst.dispose();
        return { els, projected, data };
      };
      const alphaAt = (f, p) => {
        if (!p) return null;
        let sum = 0;
        let n = 0;
        const cx = Math.round((p.x * size.bw) / size.w);
        const cy = Math.round((p.y * size.bh) / size.h);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= size.bw || y >= size.bh) continue;
          sum += f.data[(y * size.bw + x) * 4 + 3];
          n++;
        }
        return n ? sum / n : null;
      };
      const thirdOf = (k) => Math.min(2, Math.floor((k / m) * 3));
      const means = (f, items) => {
        const sums = [0, 0, 0];
        const counts = [0, 0, 0];
        for (const it of items) { const a = alphaAt(f, f.projected[it.index]); if (a === null) continue; const t = thirdOf(it.k); sums[t] += a; counts[t]++; }
        return [0, 1, 2].map((t) => (counts[t] ? Math.round((sums[t] / counts[t]) * 100) / 100 : null));
      };
      // Точки: центр тела свечи, цена закрытия (лента), середина занавеса.
      const bodyPts = [], closePts = [], midPts = [];
      const pts = [];
      for (let k = 0; k < m; k += 2) {
        const c = modelR.candles[k];
        const yc = Y(c.c);
        bodyPts.push({ k, index: pts.length }); pts.push([xs[k], Y((c.o + c.c) / 2), 0]);
        closePts.push({ k, index: pts.length }); pts.push([xs[k], yc, 0]);
        midPts.push({ k, index: pts.length }); pts.push([xs[k], yc / 2, 0]);
      }
      const candlesF = await paintProjected(styleV('after', CLEAR), pts);
      const lineF = await paintProjected(styleV('after', CLEAR, { style: { ...KIND.line, lineWidth: 8 } }), pts);
      const areaF = await paintProjected(styleV('after', CLEAR, { style: { ...KIND.area, lineWidth: 8 } }), pts);
      out.ribbon.fade = { candles: means(candlesF, bodyPts), line: means(lineF, closePts), lineMid: means(lineF, midPts), area: means(areaF, midPts) };
      // Накрытие: лента (линия) — те же точки цены закрытия; комета — ядро, край ореола, искры (формулы движка).
      const lineS = await paintProjected(styleV('after', SPOT, { style: KIND.line }), pts);
      const rectOf = (f) => f.els.find((e) => e.id === 'chart');
      const inside = (rect, p) => !!rect && !!p && p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
      const rectL = rectOf(lineS);
      let ribbonIn = 0;
      for (const it of closePts) if (inside(rectL, lineS.projected[it.index])) ribbonIn++;
      // Комета: голова на последней цене, назад — к предыдущей; зерно и время — как в движке (ribbonOf).
      const last = modelR.candles[m - 1];
      const headX = xs[m - 1], headY = Y(last.c);
      let dx = xs[m - 2] - headX, dy = Y(modelR.candles[m - 2].c) - headY;
      const dl = Math.hypot(dx, dy) || 1;
      dx /= dl; dy /= dl;
      const head = Math.max(0.09, 1.6 * 0.01 * 2);
      const haloR = head * 2.4 * (1 + 0.08 * Math.sin(T * 6.3));
      const cpts = [[headX, headY, 0], [headX + haloR, headY, 0], [headX, headY + haloR, 0], [headX - haloR, headY, 0], [headX, headY - haloR, 0]];
      const line = 0.02;
      const reach = 6 * propsR.step;
      for (let k = 0; k < 12; k++) {
        const sp = kit.chartSparkAt(104885913, T, k);
        const fade = 1 - sp.phase;
        cpts.push([headX + dx * reach * sp.phase - dy * line * sp.sideY, headY + dy * reach * sp.phase + dx * line * sp.sideY, line * sp.sideZ]);
      }
      const cometS = await paintProjected(styleV('after', SPOT, { style: KIND.comet }), cpts);
      const rectC = rectOf(cometS);
      const cin = cometS.projected.map((p) => inside(rectC, p));
      out.ribbon.cover = { line: { rect: rectL, inside: ribbonIn, total: closePts.length }, comet: { rect: rectC, head: cin.slice(0, 5), sparks: [cin.slice(5).filter(Boolean).length, cin.length - 5] } };
    }
    // (7) Цена кадра: движок с ожиданием ГП, 120 кадров, свечи / линия / область / комета (время кометы идёт), без линий индикаторов.
    out.ribbon.cost = [];
    for (const [w, h] of [[1920, 1080], [960, 540]]) for (const kind of ['candles', 'line', 'area', 'comet']) {
      const engine = part.createWorld3d({ log: () => {} });
      const modelR = { ...kit.intervalModel({ ...baseR, ribbon: kind === 'candles' ? null : ribbonOf(kind) }).model, lines: null, storm: 0 };
      const input = (i) => ({ world: worldR, models: { chart: { ...modelR, ribbon: modelR.ribbon ? { ...modelR.ribbon, time: 10 + i * 0.05 } : null } }, time: 10 + i * 0.05, now: 1_700_000_000_000 + i * 33, width: w, height: h });
      for (let i = 0; i < 10; i++) engine.render(input(i));
      const big = document.createElement('canvas');
      big.width = w;
      big.height = h;
      const bctx = big.getContext('2d', { willReadFrequently: true });
      const K = 120;
      const times = [];
      let calls = 0;
      let triangles = 0;
      for (let i = 0; i < K; i++) {
        const t0 = performance.now();
        const r = engine.render(input(i));
        bctx.drawImage(r.image, 0, 0);
        bctx.getImageData(0, 0, 1, 1);
        times.push(performance.now() - t0);
        calls = r.calls;
        triangles = r.triangles;
      }
      engine.dispose();
      times.sort((a, b) => a - b);
      const mean = times.reduce((x, y) => x + y, 0) / K;
      out.ribbon.cost.push({ size: w + '×' + h, kind, mean: Math.round(mean * 100) / 100, p50: Math.round(times[Math.floor(K / 2)] * 100) / 100, p95: Math.round(times[Math.floor(K * 0.95)] * 100) / 100, calls, triangles });
    }
  }
  out.n = n;
  out.rail = model.rail;
  return out;
})().catch((e) => ({ error: String(e?.stack ?? e) }));
</script>`;

/** playwright из кеша npx (как стенд chart3d-bench); нет — null. */
export async function findPlaywright(home) {
	try {
		const dirs = execSync(`find ${home}/.npm/_npx -maxdepth 4 -name playwright -type d`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
		for (const d of dirs) {
			try {
				const pw = createRequire(path.join(d, '..', '/'))('playwright');
				if (pw?.chromium) return pw;
			} catch {
				// следующий
			}
		}
	} catch {
		// нет кеша
	}
	return null;
}

/**
 * Проба: собирает `kit.js` (чистые модули мира и модели графика), раскладывает сборки в `tmp/b/<имя>/`,
 * отдаёт страницу и ждёт `window.__probe`.
 * @param root корень программы; builds — { key: папка сборки }; esbuild — модуль esbuild программы.
 */
export async function runProbe({ root, tmp, builds, esbuild, home = process.env.HOME }) {
	const work = path.join(tmp, 'world3d-probe');
	await fs.mkdir(path.join(work, 'b'), { recursive: true });
	for (const [key, dir] of Object.entries(builds)) await fs.cp(dir, path.join(work, 'b', key), { recursive: true });
	const entry = path.join(work, 'kit-entry.mjs');
	await fs.writeFile(
		entry,
		[
			`export * from ${JSON.stringify(path.join(root, 'plugins-dev/chart/world.ts'))};`,
			`export { chartPriceY, chartSparkAt } from ${JSON.stringify(path.join(root, 'kit/world3d/chart-model.ts'))};`,
			`export { normalizeChartProps, normalizeWorld } from ${JSON.stringify(path.join(root, 'kit/world3d/normalize.ts'))};`,
			'',
		].join('\n'),
	);
	await esbuild.build({ entryPoints: [entry], outfile: path.join(work, 'kit.js'), bundle: true, format: 'esm', platform: 'browser', target: 'es2020', logLevel: 'silent' });
	await fs.writeFile(path.join(work, 'index.html'), PROBE_PAGE);
	const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json' };
	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', 'http://x');
		const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
		const file = path.resolve(work, rel);
		if (!file.startsWith(work + path.sep) || !(await fs.stat(file).catch(() => null))?.isFile()) {
			res.writeHead(404);
			res.end();
			return;
		}
		res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
		fs.readFile(file).then((body) => res.end(body));
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	const playwright = await findPlaywright(home);
	if (!playwright) {
		server.close();
		return { skipped: 'playwright не найден в кеше npx' };
	}
	let browser;
	try {
		browser = await playwright.chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
		const page = await browser.newPage({ viewport: { width: PROBE_W, height: PROBE_H } });
		page.on('pageerror', (e) => console.log(`ошибка страницы: ${e.message}`));
		// Странице — имена папок под /b/ (те же ключы).
		await page.goto(`http://127.0.0.1:${port}/?builds=${encodeURIComponent(JSON.stringify(Object.fromEntries(Object.keys(builds).map((k) => [k, k]))))}&w=${PROBE_W}&h=${PROBE_H}`);
		const result = await page.evaluate(() => window.__probe);
		return result ?? { error: 'страница не дала результата (см. ошибку страницы)' };
	} finally {
		await browser?.close();
		server.close();
	}
}
