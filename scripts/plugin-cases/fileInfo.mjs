// Пилот fileInfo: 0.2 против 0.1 на пробных входах с подменённым ffprobe — путь машины
// целиком (runPluginV2 + MachineContext); upgrade 0.1 → 0.2; тот же run.js на SiteContext.

import fs from 'fs/promises';
import path from 'path';
import { pathToFileURL } from 'url';
import { PLUGIN_FILES } from '../../plugins-dev/_packScripts/v2-format.js';

export default async function fileInfoCase({ root, distr, fail, ok, notes, expectEqual, loadTs, exists }) {
	const where = 'fileInfo 0.2 ↔ 0.1';
	const v2dir = path.join(distr, 'fileInfo@0.2');
	const v1file = path.join(distr, 'fileInfo@0.1', 'fileInfo.js');
	if (!(await exists(path.join(v2dir, PLUGIN_FILES.run)))) {
		fail(where, 'нет сборки fileInfo@0.2 — npm run plug:build fileInfo');
	} else {
		const node = JSON.parse(await fs.readFile(path.join(v2dir, PLUGIN_FILES.node), 'utf8'));
		const run = (await import(pathToFileURL(path.join(v2dir, PLUGIN_FILES.run)).href)).default;
		const { upgrade } = await import(pathToFileURL(path.join(v2dir, PLUGIN_FILES.upgrade)).href);
		const machine = await loadTs('src/PROCESSING/runPluginV2.ts', 'runPluginV2');

		// upgrade 0.1 → 0.2
		expectEqual(`${where}: upgrade getInfo → extract`, upgrade({ getInfo: 'width', inputFile: 'x' }, '0.1'), { inputFile: 'x', extract: 'width' });
		expectEqual(`${where}: upgrade разделителя`, upgrade({ getInfo: '--- file name' }, '0.1'), { extract: 'frameFormat' });
		expectEqual(`${where}: upgrade пустых настроек`, upgrade({}, '0.1'), { extract: 'frameFormat' });
		expectEqual(`${where}: upgrade уже новых`, upgrade({ extract: 'height' }, '0.2'), { extract: 'height' });

		// Подменённый ffprobe: то, что вернул бы ffmpeg.getInfo программы (VideoFileInfo).
		const media = {
			'/m/clip.mp4': { width: 1920, height: 1080, rotation: 0, fps: 25, durationInSeconds: 12.48, hasVideo: true, hasAudio: true },
			'/m/phone [ru] (take 2).MOV': { width: 1920, height: 1080, rotation: 90, fps: 29.97, durationInSeconds: 7.2, hasVideo: true, hasAudio: true },
			'/m/still.png': { width: 800, height: 800, rotation: 0, fps: 25, durationInSeconds: 0.04, hasVideo: true, hasAudio: false },
			'/m/song.mp3': { width: 0, height: 0, rotation: 0, fps: 0, durationInSeconds: 181.3, hasVideo: false, hasAudio: true },
			'C:\\Видео\\Клип 🎬 [promo] (v1).mkv': { width: 1080, height: 1920, rotation: 0, fps: 0, durationInSeconds: 3661.5, hasVideo: true, hasAudio: true },
			'/m/doc.txt': null,
			'/m/noext': null,
		};
		const info = (p) => {
			const m = media[p];
			if (!m) throw new Error(`No video/audio streams found in file: ${p}`);
			const swapped = Math.abs(m.rotation) % 180 === 90;
			return {
				...m,
				displayWidth: swapped ? m.height : m.width,
				displayHeight: swapped ? m.width : m.height,
				durationInTimcode: '',
				codec_name: 'h264',
			};
		};
		const inputs = [...Object.keys(media), 'Просто текст [тег] (заметка) 🎬', 'clip.mp4'];
		const options = node.fields.find((f) => f.id === 'extract').options.map((o) => o.value);

		// 0.1 — собранный бандл как есть, но с полифилом path программы вместо node:path.
		let v1 = null;
		if (await exists(v1file)) {
			const polyPath = path.join(root, 'src/PluginAPI/path.ts');
			v1 = (
				await loadTs(path.relative(root, v1file), 'fileInfo01', [
					{
						name: 'path-polyfill',
						setup(b) {
							b.onResolve({ filter: /^(node:)?path$/ }, () => ({ path: polyPath }));
						},
					},
				])
			).fileInfoFunc;
		} else {
			notes.push(`${where}: нет distr-plugins/fileInfo@0.1 — сверка с 0.1 пропущена (её исходник — в истории git, plugins-dev/fileInfo/fileInfo.ts)`);
		}
		const typeOfFile = { video: ['avi', 'mov', 'mp4', 'mpeg', 'mpg', 'm2v', 'm4v', 'ts', 'mxf', 'mkv'], audio: ['mp3', 'wav'], image: ['jpg', 'jpeg', 'png', 'tiff', 'tga', 'pdf', 'gif', 'pgf'], text: ['txt', 'json'], title: ['lrc', 'srt'], xlsx: ['tsv', 'csv'], aep: ['aep'], moho: ['moho'], scripts: ['js', 'jsx', 'lua'] };

		// Машина целиком: execObj графа → runPluginV2 (callArgsV2, MachineContext) → выход ноды.
		const tmpCalls = [];
		const pluginCtx = {
			stepId: 'n1',
			signal: new AbortController().signal,
			log: () => {},
			fs: { mkdir: async (p) => tmpCalls.push(['mkdir', p]), remove: async (p) => (tmpCalls.push(['remove', p]), true) },
			paths: { tmpdir: async () => '/tmp' },
			ffmpeg: { getInfo: async (p) => info(p), run: async () => ({ exit_code: 0, stdout: '', stderr: '', killed: false }) },
		};

		let compared = 0;
		for (const input of inputs) {
			for (const option of options) {
				const execObj = { extract: option, import: { inputFile: [input] }, pluginId: 'fileInfo', pluginVersion: '0.2' };
				let got;
				try {
					got = await machine.runPluginV2({ execObj, node, run, pluginCtx, runId: 'processing' });
				} catch (e) {
					got = `ошибка: ${e.message}`;
				}
				if (v1) {
					let want;
					try {
						const r = await v1({ getInfo: option, import: { inputFile: [input] } }, { infoText: '', typeOfFile }, { ffmpeg: { getInfo: async (p) => info(p) }, sendToMW: () => {} });
						want = Array.isArray(r) ? r : [r];
					} catch (e) {
						want = `ошибка: ${e.message}`;
					}
					expectEqual(`${where}: «${option}» на ${JSON.stringify(input)}`, got, want);
					compared++;
				}
			}
		}
		// Пустой вход — пустая строка, как у 0.1.
		expectEqual(`${where}: без входа`, await machine.runPluginV2({ execObj: { extract: 'width', import: {} }, node, run, pluginCtx, runId: 'processing' }), ['']);
		// Каждая временная папка шага создана и убрана.
		const made = tmpCalls.filter(([k]) => k === 'mkdir').length;
		const removed = tmpCalls.filter(([k]) => k === 'remove').length;
		expectEqual(`${where}: временные папки шагов убраны`, removed, made);
		if (v1) notes.push(`${where}: сверено ${compared} пар (вход × вариант)`);

		// Тот же run.js с голым SiteContext (как его даст сервер сайта): без machine.
		const site = await run(
			{ inputs: { inputFile: ['/m/phone [ru] (take 2).MOV'] }, params: { extract: 'frameFormat' } },
			{ host: 'site', tmp: { dir: '/tmp/x', file: (n) => `/tmp/x/${n}` }, ffmpeg: { run: async () => {}, probe: async () => ({ hasVideo: true, hasAudio: true, width: 1080, height: 1920, durationSec: 7.2, fps: 29.97 }) }, log: () => {}, signal: new AbortController().signal },
		);
		expectEqual(`${where}: run.js на SiteContext`, site, { text: ['vertical'] });
	}
}
