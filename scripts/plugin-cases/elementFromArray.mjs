// elementFromArray 0.3 (openspec/changes/plugin-list-by-reference): одна нода вместо «Отбора» сайта
// и «Выбора из списка» 0.2.
//
//   upgrade 0.1 → 0.3 и 0.2 → 0.3; цепочка 0.1 → 0.2 → 0.3 (node.js сборки 0.2) = прямой перевод;
//   0.3 против 0.2 на машине (harness.machineRun, run.js обеих сборок на одном подменённом ctx) —
//     режимы без случая: выходы, ошибки, журнал;
//   режимы: «Random» с count — без повторов, «Shuffle» — все по разу, «count» скрыт без «Random»;
//   связь в поле «textInFName» (`fromFile: 'name'`): файл — имя без расширения, текст — как есть;
//   подпись (`ctx.files.label`) на SiteContext; плагин не читает файлы (ctx, у которого
//     readText/kind/probe/ffmpeg бросают, — и на сайте, и на машине);
//   NODE_WIN: переходник (вход поля принимает файлы, число в строке «Что взять», подпись по числу),
//     кнопка «Обновить» 0.2 → 0.3 — связь со входа «textInFName» переходит на поле с тем же id.
//
// Отличия от 0.2 (шапка plugins-dev/elementFromArray/run.ts): вход по ссылке; текст — строка в
// одном поле со связью; сравнивается и подпись; «Random» — count без повторов; новый «Shuffle».
// «Файл или текст» в связи решает хозяин: на машине абсолютный путь — файл, даже если его нет на
// диске (у 0.2 такой путь был текстом).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

/** Файлы, которые «есть» в подменённой fs: у 0.2 со связи «текст в имени» тогда ищется их имя. */
const FILES = { '/m/ref/promo.txt': 'x', '/m/ref/Song.wav': '' };

/** Ключи по алфавиту: сверка настроек без зависимости от порядка ключей. */
const sorted = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))) : o);

export default async function elementFromArrayCase(t) {
	const { root, distr, fail, notes, expectEqual, loadTs, exists, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v3 = await harness.loadV2(t, ID, LINE);
	if (!v3) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v3.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1 и 0.2');
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) notes.push(`${where}: нет distr-plugins/${ID}@0.2 — сверка с 0.2 пропущена (исходник — в истории git)`);

	// ── Описание ────────────────────────────────────────────────────────────────
	{
		const input = v3.node.inputs.find((p) => p.id === 'inputFile');
		const text = v3.node.fields.find((f) => f.id === 'textInFName');
		const count = v3.node.fields.find((f) => f.id === 'count');
		const ddm = v3.node.fields.find((f) => f.id === 'ddm');
		expectEqual(`${where}: вход по ссылке`, [input?.ref, input?.list, input?.type], [true, true, 'file']);
		expectEqual(`${where}: текст — поле со связью и именем файла`, [text?.kind, text?.input, text?.fromFile], ['text', true, 'name']);
		expectEqual(`${where}: число перед «Случайными»`, [count?.inlineBefore, count?.showIf, count?.min, count?.max, count?.default], ['ddm', { param: 'ddm', in: ['Random'] }, 1, 100, 1]);
		expectEqual(`${where}: режимы`, ddm?.options.map((o) => o.value), ['All', 'First', 'Last', 'Except First', 'Except Last', 'Random', 'Shuffle', 'Index']);
		const index = v3.node.fields.find((f) => f.id === 'index');
		expectEqual(`${where}: номер «Конкретного» — со связью, с 0, в строке «Что взять»`, [index?.kind, index?.input, index?.min, index?.default, index?.format, index?.inlineBefore, index?.showIf], ['number', true, 0, 0, 'integer', 'ddm', { param: 'ddm', in: ['Index'] }]);
		expectEqual(`${where}: подпись по числу`, ddm?.options.find((o) => o.value === 'Random')?.countLabel, { one: { ru: 'Случайный', en: 'Random' }, many: { ru: 'Случайных', en: 'Random' } });
		expectEqual(`${where}: нет прежних «nameText» и входа «textInFName»`, [v3.node.fields.some((f) => f.id === 'nameText'), v3.node.inputs.map((p) => p.id)], [false, ['inputFile']]);
	}

	// ── upgrade ─────────────────────────────────────────────────────────────────
	const up = (params, from) => sorted(v3.upgrade(structuredClone(params), from));
	expectEqual(
		`${where}: upgrade 0.2 — чипы в строку`,
		up({ fileType: 'video', nameText: ['promo', ' final ', ''], excludeText: true, ddm: 'Last' }, '0.2'),
		sorted({ fileType: 'video', textInFName: 'promo, final', excludeText: true, ddm: 'Last', count: 1 }),
	);
	expectEqual(`${where}: upgrade 0.2 — без чипов`, up({ fileType: '', nameText: [], excludeText: false, ddm: 'Random' }, '0.2'), sorted({ fileType: '', textInFName: '', excludeText: false, ddm: 'Random', count: 1 }));
	expectEqual(`${where}: upgrade 0.2 — незнакомый режим и вид списком`, up({ fileType: ['audio'], ddm: 'Middle' }, '0.2'), sorted({ fileType: 'audio', textInFName: '', excludeText: false, ddm: 'All', count: 1 }));
	expectEqual(
		`${where}: upgrade 0.1 — как 0.2, затем 0.3`,
		up({ fileType: ['video'], textInFName: ['promo', 'final'], excludeText: true, ddm: 'Last' }, '0.1'),
		sorted({ fileType: 'video', textInFName: 'promo, final', excludeText: true, ddm: 'Last', count: 1 }),
	);
	expectEqual(`${where}: upgrade 0.1 — старый поиск`, up({ textInFName: 'promo, final', excludeText: true, ddm: 'Text In fName' }, '0.1'), sorted({ fileType: '', textInFName: 'promo, final', excludeText: false, ddm: 'All', count: 1 }));
	expectEqual(`${where}: upgrade 0.1 — старый поиск «кроме»`, up({ ddm: 'Exept text in fName' }, '0.1'), sorted({ fileType: '', textInFName: '', excludeText: true, ddm: 'All', count: 1 }));
	expectEqual(`${where}: upgrade уже новых`, up({ ddm: 'Shuffle', textInFName: 'a', count: 3 }, '0.3'), sorted({ ddm: 'Shuffle', textInFName: 'a', count: 3 }));
	if (v2?.upgrade) {
		const olds = [
			{ fileType: ['video'], textInFName: ['promo', 'final'], excludeText: true, ddm: 'Last' },
			{ fileType: [], textInFName: 'promo, final', excludeText: true, ddm: 'Text In fName' },
			{ ddm: 'Exept text in fName' },
			{ ddm: 'Random', textInFName: [] },
			{ ddm: 'Middle' },
		];
		for (const old of olds) {
			const chain = v3.upgrade(v2.upgrade(structuredClone(old), '0.1'), '0.2');
			expectEqual(`${where}: цепочка 0.1 → 0.2 → 0.3 = прямой перевод (${JSON.stringify(old)})`, sorted(chain), up(old, '0.1'));
		}
	}

	// ── 0.3 против 0.2 на машине: режимы без случая ─────────────────────────────
	const list = ['/m/promo clip.mp4', '/m/Promo_final.MOV', '/m/song.mp3', '/m/cover.png', '/m/notes.txt', '/m/clip.mp4', '/m/noext', 'C:\\Видео\\Клип promo.mkv'];
	if (v2) {
		const inputs = [undefined, [], list];
		const fileTypes = ['', 'video', 'audio', 'nosuchkind'];
		// [чипы 0.2, связь «текст в имени»]
		const texts = [
			[[], undefined],
			[['promo'], undefined],
			[['Promo, clip', '  '], undefined],
			['final', undefined], // старый формат — строка
			[['song'], ['/m/ref/promo.txt']], // связь — файл: ищется его имя
			[[], ['song, cover', '/m/ref/Song.wav']],
			[['promo'], []], // связь без значений — чипы
		];
		const modes = ['All', 'First', 'Last', 'Except First', 'Except Last'];
		const ownLog = (calls) => calls.log.filter(([, text]) => /^(Filter|Result):/.test(String(text)));
		let pairs = 0;
		for (const input of inputs) {
			for (const fileType of fileTypes) {
				for (const [chips, link] of texts) {
					for (const excludeText of [false, true]) {
						for (const ddm of modes) {
							const imported = {};
							if (input !== undefined) imported.inputFile = input;
							if (link !== undefined) imported.textInFName = link;
							const settings = { fileType, nameText: chips, excludeText, ddm };
							const label = `${input ? input.length : String(input)} файлов, вид «${fileType}», текст ${JSON.stringify(chips)} / связь ${JSON.stringify(link)}, кроме ${excludeText}, ${ddm}`;
							const old = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...settings, import: imported }, files: FILES });
							const got = await harness.machineRun(t, { node: v3.node, run: v3.run, execObj: { ...v3.upgrade(structuredClone(settings), '0.2'), import: imported }, files: FILES });
							const want = old.error ? `ошибка: ${old.error}` : old.output;
							expectEqual(`${where}: как 0.2 на ${label}`, got.error ? `ошибка: ${got.error}` : got.output, want);
							if (!got.error) expectEqual(`${where}: журнал как 0.2 на ${label}`, ownLog(got.calls), ownLog(old.calls));
							pairs++;
						}
					}
				}
			}
		}
		notes.push(`${where}: сверено с 0.2 — ${pairs} пар (входы × вид × текст × «кроме» × режим без случая)`);
	}

	// ── Режимы со случаем: без повторов, count, Shuffle ───────────────────────────
	{
		const run3 = async (params, imported = { inputFile: list }) =>
			harness.machineRun(t, { node: v3.node, run: v3.run, execObj: { fileType: '', textInFName: '', excludeText: false, ddm: 'All', count: 1, ...params, import: imported }, files: FILES });
		const random = Math.random;
		try {
			const seeds = [0, 0.13, 0.42, 0.77, 0.999];
			for (const seed of seeds) {
				for (const n of [1, 3, 8, 50]) {
					let k = 0;
					Math.random = () => (seed + 0.31 * k++) % 1;
					const { output, error } = await run3({ ddm: 'Random', count: n });
					const ok = !error && Array.isArray(output) && output.length === Math.min(n, list.length) && new Set(output).size === output.length && output.every((f) => list.includes(f));
					expectEqual(`${where}: «${n} Random» (seed ${seed}) — ${Math.min(n, list.length)} разных из списка`, ok ? 'да' : JSON.stringify({ output, error }), 'да');
				}
				let k = 0;
				Math.random = () => (seed + 0.37 * k++) % 1;
				const { output } = await run3({ ddm: 'Shuffle', count: 2 });
				expectEqual(`${where}: «Shuffle» (seed ${seed}) — все по разу`, [...(output ?? [])].sort(), [...list].sort());
			}
			// Перемешивание действительно меняет порядок (Math.random = 0 — каждый раз берём первый).
			Math.random = () => 0;
			expectEqual(`${where}: «Shuffle» — порядок меняется`, (await run3({ ddm: 'Shuffle' })).output, [...list.slice(1), list[0]]);
			expectEqual(`${where}: «1 Random» при Math.random = 0`, (await run3({ ddm: 'Random', count: 1 })).output, [list[1]]);
		} finally {
			Math.random = random;
		}
		// count виден только при «Random»: при другом режиме не мешает; мусор — 1; больше 100 — 100.
		expectEqual(`${where}: count без «Random» не мешает`, (await run3({ ddm: 'First', count: 5 })).output, [list[0]]);
		expectEqual(`${where}: count мусор — один`, (await run3({ ddm: 'Random', count: 'много' })).output?.length, 1);
		expectEqual(`${where}: count 0 — один`, (await run3({ ddm: 'Random', count: 0 })).output?.length, 1);
		expectEqual(`${where}: Random из пустого`, (await run3({ ddm: 'Random', count: 3 }, { inputFile: [] })).output, []);
		expectEqual(`${where}: журнал «Random 3»`, (await run3({ ddm: 'Random', count: 3 }, { inputFile: ['/m/a.mp4'] })).calls.statusbar.some((s) => s.endsWith('Random 3')), true);
	}

	// ── Связь в поле: файл — имя без расширения, текст — как есть ──────────────────
	{
		const host = await loadTs('src/PROCESSING/runPluginV2.ts', `${ID}-runPluginV2`);
		const params = (link) => host.callArgsV2({ textInFName: 'своё', ddm: 'All', import: link === undefined ? {} : { textInFName: link } }, v3.node, {}).params.textInFName;
		expectEqual(`${where}: связь — файл intro_v2.mp4`, params(['/m/clips/intro_v2.mp4']), 'intro_v2');
		expectEqual(`${where}: связь — файл Windows`, params(['C:\\Видео\\Клип promo.mkv']), 'Клип promo');
		expectEqual(`${where}: связь — текст`, params(['song, cover']), 'song, cover');
		expectEqual(`${where}: связь — список файлов и текст`, params(['/m/a.mp4', 'b c', '\\\\srv\\share\\x.y.wav']), 'a, b c, x.y');
		expectEqual(`${where}: связь — относительное «a/b» — текст`, params(['a/b']), 'a/b');
		expectEqual(`${where}: связь пустая — своё значение`, params([]), 'своё');
		expectEqual(`${where}: связи нет — своё значение`, params(undefined), 'своё');
		const got = await harness.machineRun(t, {
			node: v3.node,
			run: v3.run,
			execObj: { textInFName: '', ddm: 'All', import: { inputFile: ['/m/intro_v2 final.mp4', '/m/intro.mp4', '/m/outro_v2.mp4'], textInFName: ['/cloud/ref/intro_v2.mov'] } },
		});
		expectEqual(`${where}: машина — фильтр по имени файла со связи (файла нет на диске)`, got.output, ['/m/intro_v2 final.mp4']);
	}

	// ── Подпись — ctx.files.label (сайт) ──────────────────────────────────────────
	{
		const labels = { '/s/a.mp4': 'Обложка весна', '/s/b.mp4': null, '/s/cover.png': 'Логотип' };
		const { ctx } = await harness.siteCtx(t, { label: (p) => labels[p] ?? null });
		const files = ['/s/a.mp4', '/s/b.mp4', '/s/cover.png'];
		const run = (params) => v3.run({ inputs: { inputFile: files }, params: { fileType: '', excludeText: false, ddm: 'All', ...params } }, ctx);
		expectEqual(`${where}: сайт — по подписи`, await run({ textInFName: 'ОБЛОЖКА' }), { files: ['/s/a.mp4'] });
		expectEqual(`${where}: сайт — подпись или имя, любое слово`, await run({ textInFName: 'весна, cover' }), { files: ['/s/a.mp4', '/s/cover.png'] });
		expectEqual(`${where}: сайт — «Наоборот»`, await run({ textInFName: 'логотип', excludeText: true }), { files: ['/s/a.mp4', '/s/b.mp4'] });
		expectEqual(`${where}: сайт — имя без расширения (mp4 не совпадает)`, await run({ textInFName: 'mp4' }), { files: [] });
		expectEqual(`${where}: сайт — вид и «Последний»`, await run({ fileType: 'video', ddm: 'Last' }), { files: ['/s/b.mp4'] });
	}

	// ── Плагин не читает файлы: ни на сайте, ни на машине ─────────────────────────
	{
		const { ctx } = await harness.siteCtx(t);
		const deny = (what) => async (p) => {
			throw new Error(`${what}: файл по ссылке читать нельзя (${p})`);
		};
		ctx.files.readText = deny('readText');
		ctx.files.writeText = deny('writeText');
		ctx.files.kind = deny('kind');
		ctx.ffmpeg.probe = deny('probe');
		ctx.ffmpeg.run = deny('ffmpeg');
		ctx.output = deny('output');
		const modes = ['All', 'First', 'Last', 'Except First', 'Except Last', 'Random', 'Shuffle'];
		const problems = [];
		for (const ddm of modes) {
			for (const textInFName of ['', 'promo', 'promo, song']) {
				try {
					await v3.run({ inputs: { inputFile: list }, params: { fileType: 'video', textInFName, excludeText: false, ddm, count: 2 } }, ctx);
				} catch (e) {
					problems.push(`${ddm}/${textInFName}: ${e.message}`);
				}
			}
		}
		expectEqual(`${where}: сайт — файлы не читаются`, problems, []);
		const denyMachine = { exists: deny('fs.exists'), existsFile: deny('fs.existsFile'), existsFolder: deny('fs.existsFolder'), stat: deny('fs.stat'), read: deny('fs.read'), copy: deny('fs.copy') };
		const got = await harness.machineRun(t, {
			node: v3.node,
			run: v3.run,
			execObj: { fileType: 'video', textInFName: 'promo', ddm: 'Random', count: 2, import: { inputFile: list, textInFName: ['/m/ref/promo.txt'] } },
			fs: denyMachine,
			probe: deny('probe'),
		});
		expectEqual(`${where}: машина — файлы не читаются`, [got.error, got.output?.length, got.calls.getInfo, got.calls.ffmpeg], [null, 2, [], []]);
	}

	// ── «Конкретный»: номер с 0, связью от «Числа» (add-number-pick-plugins) ─────────
	{
		const files = ['/m/bg0.png', '/m/bg1.png', '/m/bg2.png', '/m/bg3.png', '/m/bg4.png'];
		const pick = (index, imported = {}) =>
			harness.machineRun(t, { node: v3.node, run: v3.run, execObj: { fileType: '', textInFName: '', excludeText: false, ddm: 'Index', index, import: { inputFile: files, ...imported } } });
		expectEqual(`${where}: «Конкретный» 0 — первый`, (await pick(0)).output, ['/m/bg0.png']);
		expectEqual(`${where}: «Конкретный» 4 — последний`, (await pick(4)).output, ['/m/bg4.png']);
		expectEqual(`${where}: «Конкретный» — связь «3» перекрывает поле`, (await pick(0, { index: ['3'] })).output, ['/m/bg3.png']);
		expectEqual(`${where}: «Конкретный» — связь «abc»`, (await pick(0, { index: ['abc'] })).error, '[elementFromArray] Номер должен быть целым числом от 0');
		expectEqual(`${where}: «Конкретный» — за концом`, (await pick(5)).error, '[elementFromArray] Номер 5, а в списке 5 (номера с 0 по 4)');
		expectEqual(`${where}: «Конкретный» — после фильтра по виду`, (await harness.machineRun(t, { node: v3.node, run: v3.run, execObj: { fileType: 'video', ddm: 'Index', index: 1, import: { inputFile: list } } })).output, ['/m/Promo_final.MOV']);
		const number = await harness.loadV2(t, 'numberValue', '0.1');
		if (!number) fail(where, 'нет сборки numberValue@0.1 — цепочка «Число» → «Конкретный» не проверена');
		else {
			const n = await harness.machineRun(t, { node: number.node, run: number.run, execObj: { mode: 'fixed', value: 2, import: { set: files } } });
			expectEqual(`${where}: «Число» 2 → «Конкретный» → третий`, [n.output, (await pick(0, { index: n.output })).output], [['2'], ['/m/bg2.png']]);
		}
		const { ctx } = await harness.siteCtx(t, { label: (p) => (p === '/s/b.png' ? 'Город' : null) });
		expectEqual(`${where}: сайт — «Конкретный» тем же путём-ссылкой`, await v3.run({ inputs: { inputFile: ['/s/a.png', '/s/b.png'] }, params: { fileType: '', textInFName: '', excludeText: false, ddm: 'Index', index: 1 } }, ctx), { files: ['/s/b.png'] });
	}

	// ── NODE_WIN: переходник и кнопка «Обновить» ─────────────────────────────────
	{
		const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-pluginNodeV2`);
		const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgradeNode`);
		const { getNeededPropsFromNode } = await loadTs('src/PROCESSING/utils/getNeededPropsFromNode.ts', `${ID}-neededProps`);
		const ui3 = adapter.uiNodeFromDescription(v3.node);
		const props = Object.fromEntries(ui3.data.properties.map((p) => [p.id, p]));
		expectEqual(`${where}: NODE_WIN — свойства`, ui3.data.properties.map((p) => `${p.id}:${p.controlType}`), [
			'inputFile:link',
			'fileType:autocomplete',
			'textInFName:textedit',
			'excludeText:checkbox',
			'ddm:ddm',
			'count:slider',
			'index:slider',
		]);
		const accepted = props.textInFName.acceptedTypes ?? [];
		expectEqual(`${where}: NODE_WIN — поле текста принимает текст и файлы`, [props.textInFName.isInput, ['string', 'video', 'audio', 'image', 'files'].every((x) => accepted.includes(x))], [true, true]);
		expectEqual(`${where}: NODE_WIN — число в строке «Что взять»`, [props.count.inlineBefore, props.count.showIf, props.count.controlProps.format, props.count.controlProps.minValue, props.count.controlProps.maxValue], [
			'ddm',
			{ param: 'ddm', in: ['Random'] },
			'integer',
			1,
			100,
		]);
		expectEqual(`${where}: NODE_WIN — подпись «Random» по числу`, props.ddm.controlProps.optionCountLabels, { Random: { one: 'Random', many: 'Random' } });
		const layout = adapter.inlineLayout(ui3.data.properties);
		expectEqual(`${where}: NODE_WIN — раскладка строк`, [layout.rows.map((p) => p.id), [...layout.inlineOf].map(([k, v]) => [k, v.map((p) => p.id)])], [
			// Номер со связью — своей строкой: в программе у поля в строке выбора нет ручки.
			['inputFile', 'fileType', 'textInFName', 'excludeText', 'ddm', 'index'],
			[['ddm', ['count']]],
		]);
		const ru = { one: 'Случайный', many: 'Случайных' };
		expectEqual(`${where}: подпись по числу (ru)`, [1, 2, 5, 11, 12, 21, 22, 101, 111, 0].map((n) => `${n} ${adapter.countLabelFor(ru, n)}`), [
			'1 Случайный',
			'2 Случайных',
			'5 Случайных',
			'11 Случайных',
			'12 Случайных',
			'21 Случайный',
			'22 Случайных',
			'101 Случайный',
			'111 Случайных',
			'0 Случайных',
		]);
		// Сломанная раскладка не прячет поле: цели нет — своей строкой.
		const lone = adapter.inlineLayout([{ id: 'a', controlType: 'slider', inlineBefore: 'nope' }, { id: 'b', controlType: 'slider', inlineBefore: 'a' }]);
		expectEqual(`${where}: NODE_WIN — без цели своей строкой`, lone.rows.map((p) => p.id), ['a', 'b']);

		// «Обновить» 0.2 → 0.3: настройки и связи; шаг на машине переведённой ноды.
		if (v2) {
			const ui2 = adapter.uiNodeFromDescription(v2.node);
			const def = { id: `${ID}@${LINE}`, type: ui3.type, width: ui3.width, height: ui3.height, data: ui3.data, pluginId: ID, pluginVersion: LINE };
			const oldNode = (values) => {
				const properties = structuredClone(ui2.data.properties).map((p) => (p.id in values ? { ...p, controlProps: { ...p.controlProps, value: values[p.id] } } : p));
				return { id: 'n1', type: ui2.type, position: { x: 10, y: 20 }, data: { ...structuredClone(ui2.data), properties, pluginId: ID, pluginVersion: '0.2' } };
			};
			const old = oldNode({ fileType: ['video'], nameText: ['promo', 'clip'], excludeText: true, ddm: 'Random' });
			const next = upg.buildUpgradedNode(old, def, v3.upgrade(upg.paramsOfNode(old), '0.2'), { oldDefaultLabel: ui2.data.label });
			const value = (id) => next.data.properties.find((p) => p.id === id)?.controlProps.value;
			expectEqual(`${where}: «Обновить» — настройки`, [value('fileType'), value('textInFName'), value('excludeText'), value('ddm'), value('count'), next.data.pluginVersion], [
				['video'],
				'promo, clip',
				true,
				'Random',
				1,
				LINE,
			]);
			const edges = [
				{ id: 'e1', source: 'txt', sourceHandle: 'out', target: 'n1', targetHandle: 'textInFName' },
				{ id: 'e2', source: 'ref', sourceHandle: 'out', target: 'n1', targetHandle: 'textInFName' },
				{ id: 'e3', source: 'src', sourceHandle: 'out', target: 'n1', targetHandle: 'inputFile' },
				{ id: 'e4', source: 'n1', sourceHandle: old.data.output.sourceProperty, target: 'down', targetHandle: 'in' },
				{ id: 'e5', source: 'dir', sourceHandle: 'out', target: 'n1', targetHandle: 'textInFName' },
			];
			const types = { e1: 'string', e2: 'video', e3: 'video', e5: 'folders' };
			const { edges: kept, dropped } = upg.transferEdges(old, next, edges, (e) => types[e.id]);
			expectEqual(
				`${where}: «Обновить» — связь со входа «textInFName» на поле с тем же id`,
				[kept.map((e) => `${e.id}:${e.sourceHandle}→${e.targetHandle}`), dropped.map((d) => `${d.edge.id}:${d.reason}:${d.sourceType ?? ''}`)],
				[['e1:out→textInFName', 'e2:out→textInFName', 'e3:out→inputFile', `e4:${next.data.output.sourceProperty}→in`], ['e5:type:folders']],
			);
			// Шаг: execObj переведённой ноды против 0.2 на старом — режим без случая.
			const imported = { inputFile: list, textInFName: ['/m/ref/promo.txt'] };
			for (const ddm of ['All', 'Except Last']) {
				const o = oldNode({ fileType: ['video'], nameText: ['song'], excludeText: false, ddm });
				const n = upg.buildUpgradedNode(o, def, v3.upgrade(upg.paramsOfNode(o), '0.2'), {});
				const want = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...getNeededPropsFromNode(o), import: imported }, files: FILES });
				const got = await harness.machineRun(t, { node: v3.node, run: v3.run, execObj: { ...getNeededPropsFromNode(n), import: imported }, files: FILES });
				expectEqual(`${where}: «Обновить» → шаг как у 0.2 (${ddm})`, [got.error, got.output], [want.error, want.output]);
			}
		}

		// «Обновить» 0.1 → 0.3 (нода из ui.json сборки 0.1): связь в «textInFName» остаётся на поле.
		const ui1File = path.join(distr, `${ID}@0.1`, 'ui.json');
		if (await exists(ui1File)) {
			const ui1 = JSON.parse(await fs.readFile(ui1File, 'utf8'));
			const props1 = structuredClone(ui1.data.properties).map((p) => (p.id === 'textInFName' ? { ...p, controlProps: { ...p.controlProps, value: ['promo', 'final'] } } : p));
			const old = { id: 'n1', type: ui1.type, position: { x: 0, y: 0 }, data: { ...structuredClone(ui1.data), properties: props1, pluginId: ID, pluginVersion: '0.1' } };
			const def = { id: `${ID}@${LINE}`, type: ui3.type, data: ui3.data, pluginId: ID, pluginVersion: LINE };
			const next = upg.buildUpgradedNode(old, def, v3.upgrade(upg.paramsOfNode(old), '0.1'));
			const { edges: kept } = upg.transferEdges(old, next, [{ id: 'e1', source: 'ref', sourceHandle: 'out', target: 'n1', targetHandle: 'textInFName' }], () => 'video');
			expectEqual(`${where}: «Обновить» 0.1 → 0.3`, [next.data.properties.find((p) => p.id === 'textInFName')?.controlProps.value, kept.map((e) => e.targetHandle)], ['promo, final', ['textInFName']]);
		} else {
			notes.push(`${where}: нет distr-plugins/${ID}@0.1 — «Обновить» 0.1 → 0.3 пропущено`);
		}
	}
}
