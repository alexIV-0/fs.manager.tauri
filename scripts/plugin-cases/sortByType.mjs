// sortByType 0.2 против 0.1 (move-plugins-to-v2, волна 1): upgrade 0.1 → 0.2; бандл 0.1 и run.js
// 0.2 на одном подменённом ctx программы (harness.machineHost / machineRun) — порядок файлов. Нода
// только машинная (дата файла — ctx.machine.fs.stat), поэтому без SiteContext.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

/** Время изменения файлов; файла нет в списке — stat падает (у 0.1 и 0.2 тогда ключ 0). */
const MTIME = {
	'/m/10 b.mp4': 3000,
	'/m/2 a.mp4': 1000,
	'/m/1 C.mov': 5000,
	'/m/clip_3.mp4': 2000,
	'/m/clip_12.mp4': 2000,
	'/m/Ёлка.png': 4000,
	'C:\\Видео\\05 тест.mkv': 500,
	'/m/noext': 6000,
};

const statFs = {
	stat: async (p) => {
		if (!(p in MTIME)) throw new Error(`нет такого пути: ${p}`);
		return { size: 1, mtimeMs: MTIME[p], atimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: true, isDir: false, isSymlink: false };
	},
};

export default async function sortByTypeCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1');
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	expectEqual(`${where}: upgrade как есть`, v2.upgrade({ sortBy: 'Date', sortDirection: false }, '0.1'), { sortBy: 'Date', sortDirection: false });
	expectEqual(`${where}: upgrade способа списком`, v2.upgrade({ sortBy: ['EndNumber'], sortDirection: true }, '0.1'), { sortBy: 'EndNumber', sortDirection: true });
	expectEqual(`${where}: upgrade незнакомого`, v2.upgrade({ sortBy: 'Size', sortDirection: 'нет' }, '0.1'), { sortBy: 'Name', sortDirection: true });
	expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { sortBy: 'Name' });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ sortBy: 'x' }, '0.2'), { sortBy: 'x' });

	// ── v2 против бандла v1 на одном ctx программы ─────────────────────────────
	const all = [...Object.keys(MTIME), '/m/missing 7.mp4'];
	const inputs = [
		undefined,
		[],
		['/m/2 a.mp4'],
		all,
		[...all].reverse(),
		['/m/a1.mp4', '/m/A1.mp4', '/m/a1.mp4', '/m/b'],
		['/m/x 10.mp4', '/m/x 9.mp4', '/m/x 100.mp4', '/m/x.mp4', '/m/007 x.mp4'],
	];
	const methods = ['StartNumber', 'EndNumber', 'Name', 'Date'];
	const directions = [true, false, undefined];

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'sortByType');
	if (!v1) notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		let pairs = 0;
		for (const input of inputs) {
			for (const sortBy of methods) {
				for (const sortDirection of directions) {
					const imported = input === undefined ? {} : { inputFile: input };
					const settings = sortDirection === undefined ? { sortBy } : { sortBy, sortDirection };
					const label = `${JSON.stringify(input)} ${sortBy} ${String(sortDirection)}`;
					const old = harness.machineHost({ fs: statFs });
					let want;
					try {
						want = await v1({ ...settings, import: imported }, harness.machineDescription(), old.pluginCtx);
					} catch (e) {
						want = `ошибка: ${e.message}`;
					}
					const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...v2.upgrade(settings, '0.1'), import: imported }, fs: statFs });
					expectEqual(`${where}: как 0.1 на ${label}`, got.error ?? got.output, want);
					pairs++;
				}
			}
		}
		notes.push(`${where}: сверено с 0.1 — ${pairs} пар (входы × способ × направление)`);
	}

	// ── Машина: строка статуса и умолчания (StartNumber, по возрастанию) ─────────
	{
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { import: { inputFile: ['/m/10 b.mp4', '/m/2 a.mp4'] } }, fs: statFs });
		expectEqual(`${where}: машина, умолчания и строка статуса`, [got.output, got.calls.statusbar], [['/m/2 a.mp4', '/m/10 b.mp4'], ['Main / Proj: [sortByType] sorting StartNumber ↑']]);
	}
}
