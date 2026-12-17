// numberValue 0.1 (openspec/changes/add-number-pick-plugins): «Число» — конкретное или случайное.
//
//   описание: id полей, которые пишут шаблоны сайта (mode, value, range), вход «set» по ссылке,
//     выход «number» — текст; «От — до» — диапазон, только при «Случайном»;
//   номера с 0, как «Конкретный» у «Выбора из списка»;
//   конкретное: значение как есть, проверка по набору, мусор и минус — ошибка;
//   случайное: «От — до» (перевёрнутые — местами), с набором — 0…длина-1; пустой набор = набора
//     нет (хозяева дают неподключённый вход пустым списком);
//   плагин не читает файлы набора — ни на сайте, ни на машине;
//   NODE_WIN: переходник строит свойства.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

export default async function numberValueCase(t) {
	const { root, fail, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── Описание ────────────────────────────────────────────────────────────────
	{
		const field = (id) => v2.node.fields.find((f) => f.id === id);
		const set = v2.node.inputs.find((p) => p.id === 'set');
		expectEqual(`${where}: хозяева`, v2.node.hosts, ['machine', 'site']);
		expectEqual(`${where}: поля (их пишет сайт)`, v2.node.fields.map((f) => f.id), ['mode', 'value', 'range']);
		expectEqual(`${where}: режимы`, field('mode')?.options.map((o) => o.value), ['fixed', 'random']);
		expectEqual(`${where}: «Значение» только при «Конкретном», с 0`, [field('value')?.showIf, field('value')?.format, field('value')?.min, field('value')?.default], [{ param: 'mode', in: ['fixed'] }, 'integer', 0, 0]);
		expectEqual(`${where}: «От — до» — диапазон только при «Случайном»`, [field('range')?.kind, field('range')?.showIf, field('range')?.default, field('range')?.format], ['range', { param: 'mode', in: ['random'] }, [0, 10], 'integer']);
		expectEqual(`${where}: вход «Набор» по ссылке, не обязательный`, [set?.ref, set?.list, set?.type, Boolean(set?.required)], [true, true, 'file', false]);
		expectEqual(`${where}: выход — текст`, v2.node.outputs.map((o) => `${o.id}:${o.type}`), ['number:text']);
	}

	const { ctx, calls } = await harness.siteCtx(t);
	// Как на хозяине: неподключённый вход — пустой список.
	const run = (params, set = []) => v2.run({ inputs: { set }, params: { mode: 'fixed', value: 0, range: [0, 10], ...params } }, ctx);
	const error = async (params, set) => {
		try {
			await run(params, set);
			return 'без ошибки';
		} catch (e) {
			return e.message;
		}
	};
	const tenFiles = Array.from({ length: 10 }, (_, i) => `/s/ref/set/${i}/bg${i}.png`);

	// ── Конкретное ──────────────────────────────────────────────────────────────
	expectEqual(`${where}: конкретное 3`, await run({ value: 3 }), { number: ['3'] });
	expectEqual(`${where}: конкретное 0`, await run({ value: 0 }), { number: ['0'] });
	expectEqual(`${where}: конкретное строкой «4»`, await run({ value: '4' }), { number: ['4'] });
	expectEqual(`${where}: конкретное — последний номер набора`, await run({ value: 9 }, tenFiles), { number: ['9'] });
	expectEqual(`${where}: конкретное за концом набора`, await error({ value: 10 }, tenFiles), '[numberValue] Номер 10 вне набора (номера с 0 по 9)');
	expectEqual(`${where}: конкретное −1`, await error({ value: -1 }), '[numberValue] Значение должно быть целым числом от 0');
	expectEqual(`${where}: конкретное мусор`, await error({ value: 'abc' }), '[numberValue] Значение должно быть целым числом от 0');
	expectEqual(`${where}: без набора «От — до» конкретному не мешает`, await run({ value: 50, range: [0, 10] }), { number: ['50'] });

	// ── Случайное ───────────────────────────────────────────────────────────────
	const random = Math.random;
	try {
		const seen = (outs) => [...new Set(outs.map((o) => Number(o.number[0])))].sort((a, b) => a - b);
		const sweep = async (params, set) => {
			const outs = [];
			for (const r of [0, 0.05, 0.15, 0.25, 0.35, 0.45, 0.5, 0.55, 0.65, 0.75, 0.85, 0.95, 0.9999]) {
				Math.random = () => r;
				outs.push(await run({ mode: 'random', ...params }, set));
			}
			return seen(outs);
		};
		expectEqual(`${where}: случайное 0…10 без набора`, await sweep({}), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
		expectEqual(`${where}: случайное 3…5`, await sweep({ range: [3, 5] }), [3, 4, 5]);
		expectEqual(`${where}: случайное, пределы наоборот`, await sweep({ range: [5, 3] }), [3, 4, 5]);
		expectEqual(`${where}: случайное, пределы равны`, await sweep({ range: [7, 7] }), [7]);
		expectEqual(`${where}: случайное, пределы мусором — умолчание 0…10`, await sweep({ range: 'abc' }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
		expectEqual(`${where}: случайное из набора 4 — номера 0…3, «От — до» не действует`, await sweep({ range: [50, 60] }, tenFiles.slice(0, 4)), [0, 1, 2, 3]);
		expectEqual(`${where}: пустой набор = набора нет`, await sweep({ range: [2, 3] }, []), [2, 3]);
		expectEqual(`${where}: случайное не смотрит на «Значение»`, await sweep({ value: 'abc', range: [1, 2] }), [1, 2]);
	} finally {
		Math.random = random;
	}
	expectEqual(`${where}: журнал`, calls.log.at(-1)?.[0], 'info');

	// ── Плагин не читает файлы: ни на сайте, ни на машине ─────────────────────────
	{
		const deny = (what) => async (p) => {
			throw new Error(`${what}: файл по ссылке читать нельзя (${p})`);
		};
		const { ctx: strict } = await harness.siteCtx(t);
		strict.files.readText = deny('readText');
		strict.files.kind = deny('kind');
		strict.ffmpeg.probe = deny('probe');
		strict.output = deny('output');
		const got = await v2.run({ inputs: { set: tenFiles }, params: { mode: 'random', range: [0, 10] } }, strict);
		expectEqual(`${where}: сайт — файлы не читаются`, Number(got.number[0]) >= 0 && Number(got.number[0]) <= 9, true);

		const denyMachine = { exists: deny('fs.exists'), existsFile: deny('fs.existsFile'), existsFolder: deny('fs.existsFolder'), stat: deny('fs.stat'), read: deny('fs.read'), copy: deny('fs.copy') };
		const m = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { mode: 'fixed', value: 2, range: [0, 10], import: { set: ['/m/a.png', '/m/b.png', '/m/c.png'] } },
			fs: denyMachine,
			probe: deny('probe'),
		});
		expectEqual(`${where}: машина — конкретное 2 из набора 3, файлы не читаются`, [m.error, m.output, m.calls.getInfo], [null, ['2'], []]);
		const over = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { mode: 'fixed', value: 3, import: { set: ['/m/a.png', '/m/b.png', '/m/c.png'] } } });
		expectEqual(`${where}: машина — за концом набора`, over.error, '[numberValue] Номер 3 вне набора (номера с 0 по 2)');
		const free = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { mode: 'random', range: [5, 5], import: {} } });
		expectEqual(`${where}: машина — без связи в «Набор», диапазон`, [free.error, free.output], [null, ['5']]);
	}

	// ── NODE_WIN: переходник ────────────────────────────────────────────────────
	{
		const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-pluginNodeV2`);
		const ui = adapter.uiNodeFromDescription(v2.node);
		expectEqual(`${where}: NODE_WIN — свойства`, ui.data.properties.map((p) => `${p.id}:${p.controlType}`), ['set:link', 'mode:ddm', 'value:slider', 'range:valueRange']);
	}
}
