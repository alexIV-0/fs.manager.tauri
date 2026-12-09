// JSONnormalizeTranscribe 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 5, 10.1).
//
// Нода только машинная: v1 — бандл distr-plugins/JSONnormalizeTranscribe@0.1 на
// harness.machineHost, v2 — шаг целиком (harness.machineRun). fs в памяти у обеих линий:
// сверяются выходы, СОДЕРЖИМОЕ записанных JSON, журнал и ошибки. Пропуски (не json, битый,
// без слов) и запасной путь рядом с исходником (нераскрытая маска) — тоже пары.
//
// Отличие 0.2 (шапка run.ts): пустое «Куда сохранить» даёт имя со случайной частью
// «(normalized XXX)» — эти пары сверяются по отдельным ожиданиям для каждой линии,
// содержимое файлов при этом то же.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

const full = (words) =>
	JSON.stringify({
		params: { language: 'ru' },
		transcription: words.map(([from, to, text]) => ({ offsets: { from, to }, text })),
	});
const SAMPLE = full([[0, 400, ' Привет'], [400, 900, ' мир.'], [1000, 1400, ' Это'], [1400, 1900, ' тест'], [1900, 2400, ' ноды'], [2400, 2900, ' нормализации']]);
const SAMPLE2 = full([[0, 300, ' Второй'], [300, 800, ' файл.']]);
const DISK = {
	[`${IN}/a.json`]: SAMPLE,
	[`${IN}/b.json`]: SAMPLE2,
	[`${IN}/bad.json`]: '{oops',
	[`${IN}/empty.json`]: full([]),
	[`${IN}/notes.txt`]: 'x',
};

export default async function normalizeCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;
	const mask = (v) => (Array.isArray(v) ? v.map(mask) : typeof v === 'string' ? maskRandom(v) : v);
	// Нераскрытая маска $nope ругается в console.warn из движка масок — на время сверки тихо.
	async function quiet(fn) {
		const { warn } = console;
		console.warn = () => {};
		try {
			return await fn();
		} finally {
			console.warn = warn;
		}
	}

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.1 → 0.2 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(
			`${where}: upgrade как есть`,
			v2.upgrade({ targetPath: ['x'], words: false, maxLineLength: 32, maxLine: 3 }, '0.1'),
			{ targetPath: ['x'], words: false, maxLineLength: 32, maxLine: 3 },
		);
		expectEqual(`${where}: upgrade «false» строкой`, v2.upgrade({ words: 'false' }, '0.1').words, false);
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], words: true, maxLineLength: 0, maxLine: 2 });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ words: false }, '0.2'), { words: false });
	}

	// ── 2. Нода в NODE_WIN ──────────────────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.1`, ui.data.properties.map((p) => p.id), ['inputFile', 'targetPath', 'words', 'maxLineLength', 'maxLine']);
	expectEqual(`${where}: выход — тип по входу`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	// ── 3. v2 против v1 ─────────────────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'transcriptJSONnormalizeFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ files, link, ...fields }) {
		const imports = { inputFile: files.map((f) => `${IN}/${f}`), ...(link ? { targetPath: [link] } : {}) };
		const exec = { targetPath: [], words: true, maxLineLength: 0, maxLine: 2, ...fields, import: imports };
		const old = harness.machineHost({ files: DISK });
		let out1 = null;
		let err1 = null;
		await quiet(async () => {
			try {
				out1 = await v1(structuredClone(exec), description, old.pluginCtx);
			} catch (e) {
				err1 = e instanceof Error ? e.message : String(e);
			}
		});
		const r = await quiet(() => harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(exec), description, files: DISK }));
		return {
			v1: { output: mask(out1), error: err1, log: mask(old.calls.log), contents: (out1 ?? []).map((p) => old.files.get(p)) },
			v2: { output: mask(r.output), error: r.error, log: mask(r.calls.log), contents: (r.output ?? []).map((p) => r.files.get(p)) },
		};
	}

	let compared = 0;
	/** Пара с одинаковыми путями (заданные части «Куда сохранить»). */
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};
	/** Пара с пустым «Куда сохранить»: у 0.2 в имени случайная часть — пути по ожиданиям. */
	const checkDefaultPath = async (name, opts, want1, want2) => {
		const r = await both(opts);
		expectEqual(`${where}: путь 0.1 ${name}`, r.v1.output, want1);
		expectEqual(`${where}: путь 0.2 ${name}`, r.v2.output, want2);
		// Журнал содержит путь: у 0.1 он без случайной части — приводим к виду 0.2.
		const log1 = r.v1.log.map(([l, s]) => [l, typeof s === 'string' ? s.replaceAll(' (normalized)', ' (normalized ***)') : s]);
		expectEqual(`${where}: кроме пути ${name}`, { error: r.v2.error, log: r.v2.log, contents: r.v2.contents }, { error: r.v1.error, log: log1, contents: r.v1.contents });
		compared++;
	};

	await check('путь: части', { files: ['a.json'], targetPath: ['out', '$clearName'] });
	await check('переносы строк', { files: ['a.json'], targetPath: ['out', '$clearName'], maxLineLength: 10, maxLine: 2 });
	await check('без words', { files: ['a.json'], targetPath: ['out', '$clearName'], words: false });
	await check('путь: части со связью', { files: ['a.json'], targetPath: ['out', '$clearName'], link: '/links/dir' });
	await check('несколько входов', { files: ['a.json', 'b.json'], targetPath: ['out', '$clearName'] });
	await check('пропуски: не json, битый, без слов', { files: ['notes.txt', 'bad.json', 'empty.json', 'a.json'], targetPath: ['out', '$clearName'] });
	await check('запасной путь рядом с исходником ($nope)', { files: ['a.json'], targetPath: ['$nope'] });
	await check('пустой вход', { files: [] });

	await checkDefaultPath('пустой путь', { files: ['a.json'] }, [`${WORK}/clip (normalized).json`], [`${WORK}/clip (normalized ***).json`]);
	await checkDefaultPath(
		'пустой путь, несколько входов',
		{ files: ['a.json', 'b.json'] },
		[`${WORK}/clip (normalized)_1.json`, `${WORK}/clip (normalized)_2.json`],
		[`${WORK}/clip (normalized ***)_1.json`, `${WORK}/clip (normalized ***)_2.json`],
	);
	await checkDefaultPath('пустой путь со связью', { files: ['a.json'], link: '/links/dir' }, ['/links/dir/clip (normalized).json'], ['/links/dir/clip (normalized ***).json']);

	// Содержимое действительно осмысленное: слова и предложения из входа.
	{
		const r = await both({ files: ['a.json'], targetPath: ['out', '$clearName'] });
		const doc = JSON.parse(r.v2.contents[0]);
		expectEqual(`${where}: опорное содержимое`, [doc.lang, doc.dur, doc.words.length, doc.sentences.map((s) => s.t)], ['ru', 2900, 6, ['Привет мир.', 'Это тест ноды нормализации']]);
	}
	notes.push(`${where}: сверено с 0.1 — ${compared} пар (входы × слой words × переносы × пути), включая пропуски и запасной путь`);
	notes.push(`${where}: отличие от 0.1 — пустое «Куда сохранить»: имя со случайной частью «(normalized XXX)», повторный запуск не перезаписывает файл`);
}
