// timecodeOperation 0.2 против 0.1 (move-plugins-to-v2, волна 1): upgrade 0.1 → 0.2; бандл 0.1
// и run.js 0.2 на одном подменённом ctx программы (harness.machineHost / machineRun) — выходы и
// журнал; тот же run.js на SiteContext.
//
// Отличия от 0.1 (шапка plugins-dev/timecodeOperation/run.ts): таймкод на выходе — строкой;
// «2,5» со связи — 2.5 (у 0.1 NaN).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

export default async function timecodeOperationCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1');

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	expectEqual(`${where}: upgrade как есть`, v2.upgrade({ operation: '÷ Divide', slider: 3 }, '0.1'), { operation: '÷ Divide', slider: 3 });
	expectEqual(`${where}: upgrade незнакомой операции`, v2.upgrade({ operation: 'Power' }, '0.1'), { operation: '＋ Summ' });
	expectEqual(`${where}: upgrade операции списком и числа строкой`, v2.upgrade({ operation: ['✕ Multiply'], slider: '2' }, '0.1'), { operation: '✕ Multiply', slider: 2 });
	expectEqual(`${where}: upgrade не числа`, v2.upgrade({ operation: '－ Substract', slider: 'abc' }, '0.1'), { operation: '－ Substract', slider: 0 });
	expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { operation: '＋ Summ' });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ operation: 'x' }, '0.2'), { operation: 'x' });

	// ── v2 против бандла v1 на одном ctx программы ─────────────────────────────
	const mains = [undefined, [], ['12.48'], ['0'], ['90.5', '3'], [7.25], ['abc'], ['00:01:30'], ['-4']];
	const operations = ['＋ Summ', '－ Substract', '✕ Multiply', '÷ Divide'];
	const sliders = [0, 2, 0.5, 10];
	const linked = [undefined, [], ['5'], ['1.25'], [3]];

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		const ownLog = (calls) => calls.log.filter(([, text]) => String(text).startsWith('timecodeOperation'));
		let pairs = 0;
		for (const main of mains) {
			for (const operation of operations) {
				for (const slider of sliders) {
					for (const link of linked) {
						const imported = {};
						if (main !== undefined) imported.inputFile = main;
						if (link !== undefined) imported.slider = link;
						const label = `${JSON.stringify(main)} ${operation} ${slider} (связь ${JSON.stringify(link)})`;
						const old = harness.machineHost();
						let want;
						try {
							want = (await v1({ operation, slider, import: imported }, harness.machineDescription(), old.pluginCtx)).map(String);
						} catch (e) {
							want = `ошибка: ${e.message}`;
						}
						const execObj = { ...v2.upgrade({ operation, slider }, '0.1'), import: imported };
						const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj });
						expectEqual(`${where}: как 0.1 на ${label}`, got.error ?? got.output, want);
						expectEqual(`${where}: журнал как 0.1 на ${label}`, ownLog(got.calls), ownLog(old.calls));
						pairs++;
					}
				}
			}
		}
		notes.push(`${where}: сверено с 0.1 — ${pairs} пар (таймкод × действие × число × связь)`);

		// Известное отличие: «2,5» со связи хозяин v2 читает как 2.5.
		const old = harness.machineHost();
		const want = await v1({ operation: '✕ Multiply', slider: 0, import: { inputFile: ['10'], slider: ['2,5'] } }, harness.machineDescription(), old.pluginCtx);
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { operation: '✕ Multiply', slider: 0, import: { inputFile: ['10'], slider: ['2,5'] } } });
		expectEqual(`${where}: «2,5» со связи`, [String(want[0]), got.output], ['NaN', ['25']]);
		notes.push(`${where}: отличие от 0.1 — «2,5» со связи: 0.1 → NaN, 0.2 → 25 (10 × 2.5); выход — строкой`);
	}

	// ── Тот же run.js на SiteContext ────────────────────────────────────────────
	{
		const { ctx, calls } = await harness.siteCtx(t);
		const out = await v2.run({ inputs: { inputFile: ['10'] }, params: { operation: '÷ Divide', slider: 4 } }, ctx);
		expectEqual(`${where}: сайт, деление`, [out, calls.progress], [{ timecode: ['2.5'] }, ['÷ Divide']]);
	}
	{
		const { ctx, calls } = await harness.siteCtx(t);
		const out = await v2.run({ inputs: { inputFile: ['10'] }, params: { operation: '÷ Divide', slider: 0 } }, ctx);
		expectEqual(`${where}: сайт, деление на ноль`, [out, calls.log.map(([level]) => level)], [{ timecode: [] }, ['error']]);
	}
	{
		const { ctx } = await harness.siteCtx(t);
		expectEqual(`${where}: сайт, без входа`, await v2.run({ inputs: {}, params: { operation: '＋ Summ', slider: 1 } }, ctx), { timecode: [] });
	}
}
