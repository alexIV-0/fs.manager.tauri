// saveFileOnGD 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.1).
//
// Нода только машинная: v1 — бандл distr-plugins/saveFileOnGD@0.1 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun; isTerminal приходит из execObj.isTerminal, как у
// processItem). fs в памяти; copyFromCloud записывает вызовы (и исходы skippedExists /
// «файл не появился»); ffmpeg для штампа метаданных подменён (probe/pickVideo/exec).
// Масок в harness нет — локальный помощник: настоящий formatNameByPattern с description
// случая, как pluginMasks программы (тот же движок у v1 внутри createPathForFileByPattern).
//
// Сверяются выходы (включая GD-OUT префикс, связь вместо префикса, подъём ../, коллизии _N),
// копирования, аргументы ffmpeg с метаданными, журнал DIAG и статус — строки прежние.
// Отличие 0.2: пустой вход — пустой выход (0.1 разбирал первый вход без проверки).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const OUT = '/gd/Main/Proj/OUT';
const DEFAULT_PARTS = ['$MM $curMonthStr', '$findTime_$clearName'];

/** Сервис масок с description шага — как pluginMasks в src/PluginAPI/host.ts. */
async function masksFor(t, description) {
	const { formatNameByPattern } = await t.loadTs('src/Utils/formatNameByPattern.ts', `${ID}-masks`);
	return { format: ({ string, file, strict }) => formatNameByPattern({ string, description, file, strict }) };
}

export default async function saveCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;
	const mask = (v) => {
		if (typeof v === 'string') return maskRandom(v);
		if (Array.isArray(v)) return v.map(mask);
		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x)]));
		return v;
	};

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.1 → 0.2 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade частей пути`, v2.upgrade({ path: ['a', 'b'] }, '0.1'), { pathParts: ['a', 'b'] });
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { pathParts: [] });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ pathParts: ['x'] }, '0.2'), { pathParts: ['x'] });
	}

	// ── 2. Нода в NODE_WIN ──────────────────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.1 + pathParts`, ui.data.properties.map((p) => p.id), ['inputFile', 'path', 'pathParts']);
	expectEqual(`${where}: «path» остался входом`, props.get('path')?.acceptedTypes, ['path']);
	expectEqual(`${where}: выход — тип по входу`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: новая нода — финальная по умолчанию`, ui.data.isFinal, true);
	expectEqual(`${where}: умолчание остальных нод`, adapter.uiNodeFromDescription({ ...v2.node, isFinal: undefined }).data.isFinal, false);
	// Умолчание относится только к новой ноде: у старого графа флаг не переписывается.
	const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgrade-final`);
	const def = { id: `${ID}@${LINE}`, type: ui.type, data: ui.data, pluginId: ID, pluginVersion: LINE };
	for (const oldFlag of [false, true, undefined]) {
		const oldData = { ...structuredClone(ui.data), pluginId: ID, pluginVersion: '0.1' };
		if (oldFlag === undefined) delete oldData.isFinal;
		else oldData.isFinal = oldFlag;
		const oldNode = { id: 'n1', type: ID, position: { x: 0, y: 0 }, data: oldData };
		const next = upg.buildUpgradedNode(oldNode, def, {}, { oldDefaultLabel: ui.data.label });
		expectEqual(`${where}: upgrade сохраняет isFinal=${oldFlag}`, Object.prototype.hasOwnProperty.call(next.data, 'isFinal') ? next.data.isFinal : 'нет', oldFlag === undefined ? 'нет' : oldFlag);
	}

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'saveFileOnGDFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}

	/** ffmpeg с записью: метаданные/аргументы/подпись; ffmpegFail — ненулевой код. */
	function ffmpegFake(rec, ffmpegFail = false) {
		return {
			probe: async (p) => {
				rec.probe.push(p);
				return { streams: [{ codec_type: 'video', duration: '5.0' }] };
			},
			pickVideo: (streams) => streams.streams.find((s) => s.codec_type === 'video'),
			exec: async (args, opts) => {
				rec.exec.push([args, opts]);
				return { exit_code: ffmpegFail ? 1 : 0, stdout: '', stderr: ffmpegFail ? 'ff bad' : '' };
			},
		};
	}

	async function both({ files = ['clip.mp4'], parts = DEFAULT_PARTS, link, isTerminal = false, action = 'copied', ffmpegFail = false, extraDisk = {} }) {
		const description = harness.machineDescription({ automationType: 'auto', contact: 'Alex' });
		const DISK = {
			[`${IN}/clip.mp4`]: 'v',
			[`${IN}/clip2.mp4`]: 'v2',
			[`${IN}/song.mp3`]: 'a',
			...extraDisk,
		};
		const imports = { inputFile: files.map((f) => `${IN}/${f}`), ...(link ? { path: [link] } : {}) };
		const exec1 = { id: 'n1', path: parts, isTerminal, import: imports };
		const exec2 = { id: 'n1', pathParts: parts, isTerminal, import: imports };

		const rec1 = { copy: [], exec: [], probe: [] };
		const old = harness.machineHost({
			files: DISK,
			fs: {
				copyFromCloud: async function (from, to, overwrite) {
					rec1.copy.push([from, to, overwrite]);
					if (action === 'copied') await this.copy(from, to);
					return { action: action === 'copied' ? 'copied' : action, bytes: 0, hydrated: false };
				},
			},
			machine: { ffmpeg: ffmpegFake(rec1, ffmpegFail) },
		});
		let out1 = null;
		let err1 = null;
		try {
			out1 = await v1(exec1, description, old.pluginCtx);
		} catch (e) {
			err1 = e instanceof Error ? e.message : String(e);
		}

		const rec2 = { copy: [], exec: [], probe: [] };
		const masks = await masksFor(t, description);
		const r = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: exec2,
			description,
			files: DISK,
			fs: {
				copyFromCloud: async function (from, to, overwrite) {
					rec2.copy.push([from, to, overwrite]);
					if (action === 'copied') await this.copy(from, to);
					return { action: action === 'copied' ? 'copied' : action, bytes: 0, hydrated: false };
				},
			},
			machine: { ffmpeg: ffmpegFake(rec2, ffmpegFail), masks },
		});
		return {
			v1: mask({ output: out1, error: err1, copy: rec1.copy, ffmpeg: rec1.exec, log: old.calls.log, status: old.calls.statusbar }),
			v2: mask({ output: r.output, error: r.error, copy: rec2.copy, ffmpeg: rec2.exec, log: r.calls.log, status: r.calls.statusbar }),
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	// Папка по умолчанию — OUT на GD (дата в частях одна на прогон обеих линий).
	const r1 = await check('видео не финальное — обычная копия в OUT', {});
	expectEqual(`${where}: результат в OUT на GD`, r1.v2.output[0].startsWith(`${OUT}/`), true);
	expectEqual(`${where}: копия с overwrite=false, без ffmpeg`, [r1.v2.copy.length, r1.v2.ffmpeg.length], [1, 0]);
	expectEqual(`${where}: overwrite — всегда false (у 0.1 свойства не было)`, r1.v2.copy[0][2], false);

	const r2 = await check('видео финальное — ffmpeg с метаданными', { isTerminal: true });
	expectEqual(`${where}: без copyFromCloud`, r2.v2.copy.length, 0);
	expectEqual(`${where}: метаданные как 0.1`, r2.v2.ffmpeg[0][0], [
		'-y',
		'-i',
		`${IN}/clip.mp4`,
		'-metadata',
		'description={"department":"inovationHub","modification":"auto","project":"Proj","contact":"Alex"}',
		'-c',
		'copy',
		r2.v1.output[0],
	]);
	await check('звук финальный — без метаданных', { files: ['song.mp3'], isTerminal: true });
	await check('путь: свои части', { parts: ['out', '$clearName'] });
	await check('путь: пустые части — запасное имя [$id]…', { parts: [] });
	await check('путь: связь замещает префикс OUT', { link: '/links/dir' });
	await check('путь: связь + свои части', { parts: ['sub', '$clearName'], link: '/links/dir' });
	const chain = await check('цепочка проектов ../../srtEdit/IN', { parts: ['../../srtEdit/IN', '$clearName'] });
	expectEqual(`${where}: опорный путь цепочки`, chain.v2.output, ['/gd/Main/srtEdit/IN/clip.mp4']);
	await check('выше главной папки — ошибка', { parts: ['../../../evil', '$clearName'] });
	await check('коллизия — суффикс _2', {
		parts: ['out', '$clearName'],
		extraDisk: { [`${OUT}/out/clip.mp4`]: 'old', [`${OUT}/out/clip_1.mp4`]: 'old1' },
	});
	await check('два одинаковых входа — второй с _1', { files: ['clip.mp4', 'clip.mp4'], parts: ['out', '$clearName'] });
	await check('цель существует и перезапись запрещена — ошибка', { action: 'skippedExists', parts: ['out', '$clearName'] });
	await check('копия не появилась — Copy failed', { action: 'noCopy', parts: ['out', '$clearName'] });
	await check('ffmpeg метаданных упал — ошибка', { isTerminal: true, ffmpegFail: true });

	// Пустой вход: 0.1 разбирал первый вход без проверки (extname undefined), 0.2 — пустой выход.
	{
		const r = await both({ files: [] });
		expectEqual(`${where}: пустой вход 0.2 — пустой выход`, [r.v2.output, r.v2.error], [[], null]);
		notes.push(`${where}: отличие от 0.1 — пустой вход: 0.1 → ${r.v1.error ?? 'пустой выход'}; 0.2 → пустой выход без разбора первого входа`);
	}

	notes.push(`${where}: сверено с 0.1 — ${compared} пар (вид/финальность × путь: OUT/связь/../коллизии × сбои копии и ffmpeg)`);
	notes.push(`${where}: путь собирается masks.format(strict) + normalizePath (= createPathForFileByPattern 0.1), НЕ ctx.output: префикс OUT на GD и его замещение связью ctx.output не выражает`);
}
