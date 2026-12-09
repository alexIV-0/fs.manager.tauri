// copyFile 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 3): upgrade; бандл 0.1 на
// harness.machineHost и 0.2 на harness.machineRun (настоящий runPluginV2 + MachineContext +
// движок масок) с одной fs в памяти — те же выходы, те же копирования и удаления, тот же
// журнал. Случайная часть имени — harness.maskRandom. Отличия 0.2 (шапка run.ts) называются
// явно: строка статуса, папка результата от ctx.output, тип выхода в NODE_WIN.

const ID = 'copyFile';
const where = 'copyFile 0.2 ↔ 0.1';

/** v1 и v2 пишут в console (пропуск копирования) — на время сверки тихо. */
async function quiet(fn) {
	const { log, warn } = console;
	console.log = () => {};
	console.warn = () => {};
	try {
		return await fn();
	} finally {
		console.log = log;
		console.warn = warn;
	}
}

const IN = '/gd/Main/Proj/IN';
const FILES = {
	[`${IN}/clip.mp4`]: 'v',
	[`${IN}/song [ru].mp3`]: 'a',
	// Папка с точкой в имени — вход бывает и папкой.
	[`${IN}/news 09.28/a.txt`]: 't',
};

/**
 * Подмена копирования из облака: запись вызова и исход (`copied` — файл появляется,
 * `missing` — «скопировано», а файла нет, `skippedExists` / `skippedUpToDate` — пропуск).
 * Удаление исходника падает при `removeFails` (временную папку шага не трогаем).
 */
function fsWith(rec, { action = 'copied', removeFails = false } = {}) {
	return {
		copyFromCloud: async function (from, to, overwrite) {
			rec.push(['copyFromCloud', from, to, overwrite]);
			if (action === 'copied') {
				await this.copy(from, to);
				return { action: 'copied', bytes: 1, hydrated: false };
			}
			if (action === 'missing') return { action: 'copied', bytes: 0, hydrated: false };
			return { action, bytes: 0, hydrated: false };
		},
		remove: async (p) => {
			if (p.startsWith('/tmp/')) return true;
			rec.push(['remove', p]);
			if (removeFails) throw new Error('EBUSY: файл занят');
			return true;
		},
	};
}

/** Случайная часть имён — прочь во всём, что сверяем (строки внутри списков и объектов). */
function mask(v, maskRandom) {
	if (typeof v === 'string') return maskRandom(v);
	if (Array.isArray(v)) return v.map((x) => mask(x, maskRandom));
	if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x, maskRandom)]));
	return v;
}

export default async function copyFileCase(t) {
	const { expectEqual, harness, notes, fail, loadTs } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade`, v2.upgrade({ targetPath: ['out', '$clearName'], overwriteOldest: true, deleteAfter: false }, '0.1'), {
			targetPath: ['out', '$clearName'],
			overwriteOldest: true,
			deleteAfter: false,
		});
		expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { targetPath: [], overwriteOldest: false, deleteAfter: false });
		expectEqual(`${where}: upgrade строки пути`, v2.upgrade({ targetPath: '/abs/dir', deleteAfter: 1 }, '0.1'), { targetPath: ['/abs/dir'], overwriteOldest: false, deleteAfter: true });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ targetPath: ['a'], deleteAfter: true }, '0.2'), { targetPath: ['a'], deleteAfter: true });
	}

	// ── Нода в NODE_WIN: связи 0.1 на месте ────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	// Выход — от входа и тип по входу (`accepted`), как у 0.1.
	expectEqual(`${where}: выход — как у 0.1`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: входы 0.1 — входы 0.2`, ['inputFile', 'targetPath'].map((id) => props.get(id)?.isInput === true), [true, true]);
	// Типа «папка» у портов v2 нет: вход больше не принимает `folders` (шапка run.ts).
	const v1Types = ['video', 'audio', 'image', 'text', 'aep', 'moho', 'files', 'folders'];
	expectEqual(`${where}: типы входа, которых нет у 0.2`, v1Types.filter((x) => !props.get('inputFile')?.acceptedTypes?.includes(x)), ['folders']);

	// ── 0.2 против 0.1 на одних входах ─────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'copyFileFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена`);
		return;
	}
	const description = harness.machineDescription();
	const { maskRandom } = harness;

	const inputsList = [[`${IN}/clip.mp4`], [`${IN}/clip.mp4`, `${IN}/song [ru].mp3`], [`${IN}/news 09.28`]];
	const targets = [
		{ parts: [], links: [] },
		{ parts: ['out', '$clearName'], links: [] },
		{ parts: ['out', '$clearName'], links: ['/links/dir'] },
		{ parts: [], links: ['/links/dir'] },
		{ parts: ['/abs/dir'], links: [] },
		{ parts: ['/abs/dir', '$fileName'], links: ['/links/dir'] },
		{ parts: ['../renders'], links: [] },
		{ parts: ['./sub', '$projectName $clearName'], links: [] },
		{ parts: ['$mainFolderName', '$YYYY', '$fileName ($random(3))'], links: ['/links'] },
		{ parts: ['$nope'], links: [] }, // нераскрытая маска — ошибка у обеих
	];
	const variants = [
		{ overwriteOldest: false, deleteAfter: false },
		{ overwriteOldest: true, deleteAfter: true },
		{ overwriteOldest: false, deleteAfter: true, action: 'skippedExists' },
		{ overwriteOldest: true, deleteAfter: true, action: 'skippedUpToDate' },
		{ overwriteOldest: false, deleteAfter: false, action: 'missing' },
		{ overwriteOldest: false, deleteAfter: true, removeFails: true },
	];

	let compared = 0;
	let failedBoth = 0;
	for (const inputs of inputsList) {
		for (const { parts, links } of targets) {
			for (const v of variants) {
				// Сочетаний много — пропуски и отказы гоняем только на двух путях.
				if (v.action || v.removeFails) {
					if (!(parts.length === 0 && links.length === 0) && parts[0] !== 'out') continue;
				}
				const settings = { targetPath: parts, overwriteOldest: v.overwriteOldest, deleteAfter: v.deleteAfter };
				const imports = { inputFile: inputs, ...(links.length ? { targetPath: links } : {}) };

				const rec1 = [];
				const host = harness.machineHost({ files: FILES, fs: fsWith(rec1, v) });
				let out1 = null;
				let err1 = null;
				await quiet(async () => {
					try {
						out1 = await v1({ ...settings, import: imports }, description, host.pluginCtx);
					} catch (e) {
						err1 = e instanceof Error ? e.message : String(e);
					}
				});

				const rec2 = [];
				const r = await quiet(() =>
					harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...settings, import: imports }, description, files: FILES, fs: fsWith(rec2, v) }),
				);

				const label = `${where}: ${JSON.stringify({ inputs: inputs.map((p) => p.slice(IN.length + 1)), parts, links, ...v })}`;
				// Строка статуса: у 0.2 приставка — id плагина (шапка run.ts).
				const status1 = host.calls.statusbar.map((s) => s.replace('[copy file]', '[copyFile]'));
				expectEqual(
					label,
					mask({ output: r.output, error: r.error, fs: rec2, log: r.calls.log, status: r.calls.statusbar }, maskRandom),
					mask({ output: out1, error: err1, fs: rec1, log: host.calls.log, status: status1 }, maskRandom),
				);
				// Папку результата создаёт хозяин (ctx.output) — у 0.1 её создавало копирование; первая — папка шага.
				if (!r.error) {
					const dirs = (r.output ?? []).map((p) => p.slice(0, p.lastIndexOf('/')));
					expectEqual(`${label}: папки результата`, r.calls.mkdir.slice(1), dirs);
				}
				compared++;
				if (err1) failedBoth++;
			}
		}
	}
	notes.push(`${where}: сверено ${compared} пар (вход × «Куда сохранить» × настройки/исход копирования), из них ${failedBoth} — с одинаковой ошибкой`);
}
