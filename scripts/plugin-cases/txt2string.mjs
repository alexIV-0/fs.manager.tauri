// txt2string 0.2 против 0.1 (move-plugins-to-v2, волна 1): upgrade 0.1 → 0.2; бандл 0.1 и
// run.js 0.2 на одном подменённом ctx программы (harness.machineHost / machineRun) — выходы и
// строка статуса; тот же run.js на SiteContext.
//
// Отличие от 0.1 (шапка plugins-dev/txt2string/run.ts): свой текст — в поле «text», а не в
// «textedit» (переводит upgrade, вход «textedit» остался); на сайте строка, похожая на путь
// вне временной папки, — строка.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

export default async function txt2stringCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1');

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	expectEqual(`${where}: upgrade textedit → text`, v2.upgrade({ textedit: 'Привет' }, '0.1'), { text: 'Привет' });
	expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { text: '' });
	expectEqual(`${where}: upgrade не строки`, v2.upgrade({ textedit: ['x'] }, '0.1'), { text: '' });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ text: 'a' }, '0.2'), { text: 'a' });

	// ── v2 против бандла v1 на одном ctx программы ─────────────────────────────
	const files = { '/m/a.txt': 'Привет\nмир', '/m/empty.txt': '', '/m/Папка с пробелом/b.json': '{"a":1}', '/m/dir/inner.txt': 'x' };
	// Входы (import.textedit) × свой текст в ноде.
	const imports = [
		undefined,
		[],
		['/m/a.txt'],
		['/m/a.txt', 'просто строка', '/m/missing.txt', ''],
		['/m/empty.txt', '/m/Папка с пробелом/b.json'],
		['/m/dir'], // папка — не файл: проходит строкой
		['многострочный\nтекст 🎬'],
	];
	const ownTexts = ['', '   ', 'Свой текст', 'строка\nвторая'];

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		let pairs = 0;
		for (const imp of imports) {
			for (const own of ownTexts) {
				const v1Exec = { textedit: own, import: imp === undefined ? {} : { textedit: imp } };
				const label = `${JSON.stringify(imp)} × ${JSON.stringify(own)}`;
				const old = harness.machineHost({ files });
				let want;
				try {
					want = await v1(v1Exec, harness.machineDescription(), old.pluginCtx);
				} catch (e) {
					want = `ошибка: ${e.message}`;
				}
				// Настройки 0.1 → 0.2 тем же upgrade, что у кнопки «Обновить».
				const { import: imported, ...settings } = v1Exec;
				const execObj = { ...v2.upgrade(settings, '0.1'), import: imported };
				const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, files });
				expectEqual(`${where}: как 0.1 на ${label}`, got.error ?? got.output, want);
				expectEqual(`${where}: строка статуса как 0.1 на ${label}`, got.calls.statusbar, old.calls.statusbar);
				pairs++;
			}
		}
		notes.push(`${where}: сверено с 0.1 — ${pairs} пар (вход × свой текст)`);
	}

	// ── Тот же run.js на SiteContext ────────────────────────────────────────────
	{
		const { ctx, dir } = await harness.siteCtx(t);
		const file = path.join(dir, 'in.txt');
		await fs.writeFile(file, 'текст файла', 'utf8');
		const out = await v2.run({ inputs: { textedit: [file, 'строка'] }, params: { text: 'не нужен' } }, ctx);
		expectEqual(`${where}: сайт, файл и строка`, out, { text: ['текст файла', 'строка'] });
	}
	{
		const { ctx, calls } = await harness.siteCtx(t);
		// Как у сервера сайта: путь вне временной папки — ошибка ctx.files, значит это строка.
		ctx.files.kind = async (p) => {
			if (p.startsWith('/')) throw new Error(`ctx.files.kind: путь вне временной папки: ${p}`);
			return null;
		};
		const out = await v2.run({ inputs: { textedit: ['/etc/hosts', 'слово'] }, params: {} }, ctx);
		expectEqual(`${where}: сайт, путь вне папки — строка`, [out, calls.progress], [{ text: ['/etc/hosts', 'слово'] }, ['/etc/hosts', 'слово']]);
	}
	{
		const { ctx } = await harness.siteCtx(t);
		expectEqual(`${where}: сайт, свой текст`, await v2.run({ inputs: {}, params: { text: 'Свой' } }, ctx), { text: ['Свой'] });
		expectEqual(`${where}: сайт, пусто`, await v2.run({ inputs: { textedit: [] }, params: { text: '  ' } }, ctx), { text: [] });
	}
}
