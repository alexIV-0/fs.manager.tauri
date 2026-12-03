// elementFromArray 0.2 против 0.1 (move-plugins-to-v2, волна 1): upgrade 0.1 → 0.2; бандл 0.1 и
// run.js 0.2 на одном подменённом ctx программы (harness.machineHost / machineRun) — выходы,
// ошибки и журнал; тот же run.js на SiteContext. Случайный выбор — с одним и тем же Math.random.
//
// Отличия от 0.1 (шапка plugins-dev/elementFromArray/run.ts): чипы — в поле «nameText»
// (переводит upgrade, вход «textInFName» остался); режим не из списка — «All» (у 0.1 пусто).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

/** Файлы, которые «есть» в подменённой fs: со связи «текст в имени» тогда ищется их имя. */
const FILES = { '/m/ref/promo.txt': 'x', '/m/ref/Song.wav': '' };

export default async function elementFromArrayCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1');

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	expectEqual(
		`${where}: upgrade как есть`,
		v2.upgrade({ fileType: ['video'], textInFName: ['promo', 'final'], excludeText: true, ddm: 'Last' }, '0.1'),
		{ fileType: 'video', excludeText: true, ddm: 'Last', nameText: ['promo', 'final'] },
	);
	expectEqual(
		`${where}: upgrade старого поиска`,
		v2.upgrade({ fileType: [], textInFName: 'promo, final', excludeText: true, ddm: 'Text In fName' }, '0.1'),
		{ fileType: '', excludeText: false, ddm: 'All', nameText: ['promo, final'] },
	);
	expectEqual(`${where}: upgrade старого поиска «кроме»`, v2.upgrade({ ddm: 'Exept text in fName' }, '0.1'), { ddm: 'All', fileType: '', nameText: [], excludeText: true });
	expectEqual(`${where}: upgrade незнакомого режима`, v2.upgrade({ ddm: 'Middle' }, '0.1'), { ddm: 'All', fileType: '', nameText: [], excludeText: false });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ ddm: 'x' }, '0.2'), { ddm: 'x' });

	// ── v2 против бандла v1 на одном ctx программы ─────────────────────────────
	const list = ['/m/promo clip.mp4', '/m/Promo_final.MOV', '/m/song.mp3', '/m/cover.png', '/m/notes.txt', '/m/clip.mp4', '/m/noext', 'C:\\Видео\\Клип promo.mkv'];
	const inputs = [undefined, [], list];
	const fileTypes = ['', 'video', 'audio', 'nosuchkind'];
	// [чипы 0.1, связь «текст в имени»]
	const texts = [
		[[], undefined],
		[['promo'], undefined],
		[['Promo, clip', '  '], undefined],
		['final', undefined], // старый формат — строка
		[['song'], ['/m/ref/promo.txt']], // связь — файл: ищется его имя
		[[], ['song, cover', '/m/ref/Song.wav']],
		[['promo'], []], // связь без значений — чипы
	];
	const modes = ['All', 'First', 'Last', 'Except First', 'Except Last', 'Random', 'Text In fName', 'Exept text in fName'];

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		const ownLog = (calls) => calls.log.filter(([, text]) => /^(Filter|Result):/.test(String(text)));
		const random = Math.random;
		let pairs = 0;
		try {
			for (const input of inputs) {
				for (const fileType of fileTypes) {
					for (const [chips, link] of texts) {
						for (const excludeText of [false, true]) {
							for (const ddm of modes) {
								const imported = {};
								if (input !== undefined) imported.inputFile = input;
								if (link !== undefined) imported.textInFName = link;
								const settings = { fileType: fileType ? [fileType] : [], textInFName: chips, excludeText, ddm };
								const label = `${input ? input.length : String(input)} файлов, вид «${fileType}», текст ${JSON.stringify(chips)} / связь ${JSON.stringify(link)}, кроме ${excludeText}, ${ddm}`;

								Math.random = () => 0.42;
								const old = harness.machineHost({ files: FILES });
								let want;
								try {
									want = await v1({ ...settings, import: imported }, harness.machineDescription(), old.pluginCtx);
								} catch (e) {
									want = `ошибка: ${e.message}`;
								}
								Math.random = () => 0.42;
								const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...v2.upgrade(settings, '0.1'), import: imported }, files: FILES });
								expectEqual(`${where}: как 0.1 на ${label}`, got.error ? `ошибка: ${got.error}` : got.output, want);
								if (!got.error) expectEqual(`${where}: журнал как 0.1 на ${label}`, ownLog(got.calls), ownLog(old.calls));
								pairs++;
							}
						}
					}
				}
			}
		} finally {
			Math.random = random;
		}
		notes.push(`${where}: сверено с 0.1 — ${pairs} пар (входы × вид × текст × «кроме» × режим)`);
	}

	// ── Тот же run.js на SiteContext ────────────────────────────────────────────
	{
		const { ctx, dir, calls } = await harness.siteCtx(t);
		const ref = path.join(dir, 'promo.txt');
		await fs.writeFile(ref, 'x', 'utf8');
		const files = ['/s/promo clip.mp4', '/s/song.mp3', '/s/Promo.png'];
		const out = await v2.run({ inputs: { inputFile: files, textInFName: [ref] }, params: { fileType: '', nameText: [], excludeText: false, ddm: 'All' } }, ctx);
		expectEqual(`${where}: сайт, имя файла со связи`, [out, calls.progress], [{ files: ['/s/promo clip.mp4', '/s/Promo.png'] }, ['All']]);
	}
	{
		const { ctx } = await harness.siteCtx(t);
		// Как у сервера сайта: путь вне временной папки — ошибка ctx.files, значит это текст.
		ctx.files.kind = async (p) => {
			if (p.startsWith('/')) throw new Error(`ctx.files.kind: путь вне временной папки: ${p}`);
			return null;
		};
		const out = await v2.run({ inputs: { inputFile: ['/s/a song.mp3', '/s/b.mp4'], textInFName: ['/x/song'] }, params: { fileType: 'audio', ddm: 'All' } }, ctx);
		expectEqual(`${where}: сайт, путь вне папки — текст`, out, { files: [] });
		const own = await v2.run({ inputs: { inputFile: ['/s/a song.mp3', '/s/b.mp4', '/s/c.wav'] }, params: { fileType: 'audio', nameText: ['song'], excludeText: true, ddm: 'Last' } }, ctx);
		expectEqual(`${where}: сайт, вид и «кроме»`, own, { files: ['/s/c.wav'] });
	}
}
