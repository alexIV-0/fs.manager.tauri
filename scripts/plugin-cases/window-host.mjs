// Переносимый host окна на моках: без React, Tauri, настоящей fs, команд ОС и медиа.
// Чистая фабрика — src/NODE_WIN/nodes/properties/pluginWindowHost.ts.

import path from 'path';

const where = 'оконный host v2 на машине';
const ok = (data) => ({ status: 'ok', data });
const error = (text) => ({ status: 'error', error: text });

function mockNode(over = {}) {
	const data = new Map(Object.entries(over.data ?? {}));
	const existing = new Set([...data.keys(), ...(over.existing ?? [])]);
	const calls = {
		pick: [], directory: [], ensure: [], check: [], read: [], write: [], writeAtomic: [], remove: [], url: [],
		audio: [], fontLoad: [], projectFonts: [], ensureFont: [], stash: [],
	};
	const node = {
		preview: {
			renderAudio: async (spec) => {
				calls.audio.push(spec);
				return over.audioError ? error('audio mock') : ok({ path: '/cache/region.wav', cached: false });
			},
		},
		files: {
			pick: async (options) => {
				calls.pick.push(options);
				return over.pickError ? error('cancelled') : ok(over.picked ?? []);
			},
			check: async (filePath) => {
				calls.check.push(filePath);
				return ok(existing.has(filePath) ? filePath : '');
			},
			read: async (filePath) => {
				calls.read.push(filePath);
				return data.has(filePath) ? ok(data.get(filePath)) : error('нет файла');
			},
			write: async () => {
				calls.write.push(true);
				throw new Error('общий write не должен вызываться');
			},
			writeAtomic: async (filePath, content) => {
				calls.writeAtomic.push([filePath, content]);
				if (over.writeError) return error('write mock');
				data.set(filePath, content);
				existing.add(filePath);
				return ok({ success: true });
			},
			remove: async (filePath) => {
				calls.remove.push(filePath);
				const had = data.delete(filePath);
				existing.delete(filePath);
				return ok(had);
			},
			tmpDir: async () => '/tmp',
			ensureLocal: async (filePath) => {
				calls.ensure.push(filePath);
				return over.local?.[filePath] ?? filePath;
			},
			url: (filePath) => {
				calls.url.push(filePath);
				return `asset:${filePath}`;
			},
			presetsDir: async (kind) => `/presets/${kind}`,
		},
		fonts: {
			load: async (fontPath) => {
				calls.fontLoad.push(fontPath);
				return ok(over.fontData === undefined ? 'data:font/truetype;base64,bW9jaw==' : over.fontData);
			},
			systemList: async () => over.systemError ? error('fonts mock') : ok(over.systemFonts ?? []),
			projectList: async (projectPath) => {
				calls.projectFonts.push(projectPath);
				return over.projectFonts ?? [];
			},
			ensureInProject: async (projectPath, name) => {
				calls.ensureFont.push([projectPath, name]);
				return over.ensureFont ? over.ensureFont(projectPath, name) : null;
			},
			stashInProject: async (projectPath, names) => {
				calls.stash.push([projectPath, names]);
				if (over.stashError) throw new Error('stash mock');
			},
		},
	};
	return { node, data, existing, calls };
}

export default async function windowHostCase(t) {
	const { expectEqual, loadTs } = t;
	const { createMachineWindowHost } = await loadTs('src/NODE_WIN/nodes/properties/pluginWindowHost.ts', 'window-host-adapter');

	const makeHost = (mock, over = {}) => createMachineWindowHost({
		node: mock.node,
		getProjectPath: () => over.projectPath ?? '/project',
		getFileTypes: () => over.fileTypes ?? [],
		getInputPath: (port) => over.inputPaths?.[port] ?? null,
		loadHardware: over.loadHardware ?? (async () => null),
		pickDirectory: async (options) => {
			mock.calls.directory.push(options);
			return ok(over.directories ?? []);
		},
	});

	// ── media.pick / resolve / url / audio / input ─────────────────────────────
	{
		const mock = mockNode({
			picked: ['/media/a.mp4', '/media/missing.mp4'],
			existing: ['/local/a.mp4', '/local/project/clips/a.mp4', '/local/project/sound/a.wav', '/local/project/in/clip.mp4'],
			local: {
				'/media/a.mp4': '/local/a.mp4',
				'/project/clips/a.mp4': '/local/project/clips/a.mp4',
				'/project/sound/a.wav': '/local/project/sound/a.wav',
			},
		});
		const instance = makeHost(mock, { inputPaths: { inputFG: '/local/project/in/clip.mp4' } });
		const host = instance.host;
		const picked = await host.media.pick({ multiple: true, extensions: ['.MP4', ' mov '] });
		expectEqual(`${where}: pick передаёт multiSelect/filters`, mock.calls.pick, [{
			multiSelect: true,
			filters: [{ name: 'Файлы', extensions: ['mp4', 'mov'] }],
		}]);
		// Файл вне проекта сохраняется абсолютным путём — storedPath совпадает с path.
		expectEqual(`${where}: pick возвращает только найденные локальные файлы`, picked, [
			{ path: '/local/a.mp4', name: 'a.mp4', url: 'asset:/local/a.mp4', storedPath: '/media/a.mp4' },
		]);
		expectEqual(`${where}: pick разрешает выбранный путь через ensureLocal`, mock.calls.ensure[0], '/media/a.mp4');

		const absolute = await host.media.resolve('/media/a.mp4');
		expectEqual(`${where}: resolve absolute`, absolute, { path: '/local/a.mp4', name: 'a.mp4', url: 'asset:/local/a.mp4', storedPath: '/media/a.mp4' });
		// Файл внутри проекта сохраняется относительным путём, как прежние ручные превью 0.1.
		const relative = await host.media.resolve('clips/a.mp4');
		expectEqual(`${where}: resolve project-relative + ensureLocal + storedPath`, relative, {
			path: '/local/project/clips/a.mp4', name: 'a.mp4', url: 'asset:/local/project/clips/a.mp4', storedPath: 'clips/a.mp4',
		});
		expectEqual(`${where}: resolve отсутствующего файла`, await host.media.resolve('missing.mp4'), null);
		expectEqual(`${where}: media.url`, await host.media.url('/local/a.mp4'), 'asset:/local/a.mp4');

		// Подключённый вход: исходный файл (без постера), тот же storedPath.
		expectEqual(`${where}: media.input — исходный файл подключённого входа`, await host.media.input('inputFG'), {
			path: '/local/project/in/clip.mp4', name: 'clip.mp4', url: 'asset:/local/project/in/clip.mp4', storedPath: '/local/project/in/clip.mp4',
		});
		expectEqual(`${where}: media.input неподключённого порта`, await host.media.input('inputBG'), null);

		const audio = await host.media.audio({ path: 'sound/a.wav', start: 2.5, duration: 3.25 });
		expectEqual(`${where}: media.audio использует previewRenderAudio и URL результата`, [audio, mock.calls.audio.at(-1)], [
			'asset:/cache/region.wav',
			{ path: '/local/project/sound/a.wav', start: 2.5, duration: 3.25, filter: '' },
		]);
		await host.media.audio({ path: 'sound/a.wav', start: 0, duration: 1, filter: 'volume=0.5' });
		expectEqual(`${where}: media.audio передаёт filter`, mock.calls.audio.at(-1).filter, 'volume=0.5');

		const directory = makeHost(mock, { directories: ['/media/folder'] });
		const beforeEnsure = mock.calls.ensure.length;
		expectEqual(`${where}: directory pick использует существующий selectFolders`, await directory.host.media.pick({ directory: true, multiple: true }), [
			{ path: '/media/folder', name: 'folder', url: null },
		]);
		expectEqual(`${where}: directory options`, mock.calls.directory, [{ multiSelect: true }]);
		expectEqual(`${where}: directory не гидрирует папку как файл`, mock.calls.ensure.length, beforeEnsure);
		await instance.dispose();
		await directory.dispose();
	}

	// ── fileKinds / hardware ────────────────────────────────────────────────────
	{
		const mock = mockNode();
		const hardware = {
			encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }],
			decode_backend: 'cuda', cached: true,
		};
		const instance = makeHost(mock, {
			fileTypes: [
				{ id: 'video', name: 'video', path: ['MP4', '.mov', 'mov', ' '] },
				{ id: 'audio', name: 'audio', path: ['.MP3'] },
				{ id: 'files', name: 'files', path: [] },
			],
			loadHardware: async () => hardware,
		});
		expectEqual(`${where}: fileKinds из typeOfFile_store`, await instance.host.fileKinds(), {
			video: ['mp4', 'mov'], audio: ['mp3'], files: [],
		});
		// Дополнительные поля HwCaps сохраняются: тип договора структурно совместим с ним.
		expectEqual(`${where}: hardware — прежняя проба HwCaps`, await instance.host.hardware(), hardware);
		await instance.dispose();
	}

	// ── fonts / fontFiles ───────────────────────────────────────────────────────
	{
		const projectFont = { name: 'Project Font', path: '/project/options/fonts/Project Font.ttf', loadable: true };
		const ensured = { name: 'Ensured', path: '/project/options/fonts/Ensured.ttf', loadable: true };
		const mock = mockNode({
			projectFonts: [projectFont],
			systemFonts: [
				{ name: 'project-font', path: '/system/duplicate.ttf', loadable: true },
				{ name: 'System Font', path: '/system/System Font.ttf', loadable: true },
			],
			local: { '/cloud/MyFont.ttf': '/local/MyFont.ttf' },
			ensureFont: async (projectPath, name) => projectPath === '/project' && name === 'Ensured' ? ensured : null,
		});
		const instance = makeHost(mock);
		const host = instance.host;
		expectEqual(`${where}: fonts — проектные первыми, системные без дублей и с path`, await host.fonts(), [
			{ family: 'Project Font', name: 'Project Font', path: projectFont.path },
			{ family: 'System Font', name: 'System Font', path: '/system/System Font.ttf' },
		]);
		expectEqual(`${where}: fontFiles.load — ensureLocal + data URL + family`, await host.fontFiles.load('/cloud/MyFont.ttf'), {
			family: 'MyFont', url: 'data:font/truetype;base64,bW9jaw==',
		});
		expectEqual(`${where}: fontFiles.load получил локальный файл`, mock.calls.fontLoad, ['/local/MyFont.ttf']);
		expectEqual(`${where}: fontFiles.ensureInProject`, await host.fontFiles.ensureInProject('Ensured'), {
			family: 'Ensured', name: 'Ensured', path: ensured.path,
		});
		expectEqual(`${where}: fontFiles.ensure использует projectPath`, mock.calls.ensureFont, [['/project', 'Ensured']]);
		expectEqual(`${where}: fontFiles.stashInProject`, await host.fontFiles.stashInProject(['Project Font', 'System Font']), true);
		expectEqual(`${where}: stash получает имена и projectPath`, mock.calls.stash, [['/project', ['Project Font', 'System Font']]]);
		await instance.dispose();

		const failed = makeHost(mockNode({ stashError: true, fontData: null }));
		expectEqual(`${where}: ошибка stash — false`, await failed.host.fontFiles.stashInProject(['X']), false);
		expectEqual(`${where}: неподдерживаемый шрифт — null`, await failed.host.fontFiles.load('/font/X.ttc'), null);
		await failed.dispose();
	}

	// ── temp: успех, finally, close, чужой путь, traversal ─────────────────────
	{
		const mock = mockNode({ data: { '/tmp/foreign.ass': 'не трогать' } });
		const instance = makeHost(mock);
		const host = instance.host;
		const own = await host.temp.writeText('frame.ass', '[Script Info]');
		expectEqual(`${where}: temp.writeText создал собственный basename`, [path.basename(own), mock.data.get(own)], ['frame.ass', '[Script Info]']);
		expectEqual(`${where}: temp использует отдельный каталог экземпляра`, path.basename(path.dirname(own)).startsWith('ffw-window-'), true);
		expectEqual(`${where}: temp пишет атомарно`, mock.calls.writeAtomic[0], [own, '[Script Info]']);
		await host.temp.remove(own);
		expectEqual(`${where}: temp.remove удалил собственный файл`, mock.data.has(own), false);
		await host.temp.remove(own);
		expectEqual(`${where}: повторный temp.remove безопасен`, mock.calls.remove.filter((p) => p === own).length, 1);

		const inFinally = await host.temp.writeText('finally.ass', 'ASS');
		try {
			throw new Error('моковый сбой рендера');
		} catch {
			// Ожидаемый сбой: удаление обязано остаться в finally у окна.
		} finally {
			await host.temp.remove(inFinally);
		}
		expectEqual(`${where}: temp удалён в finally после сбоя`, mock.data.has(inFinally), false);

		await host.temp.remove('/tmp/foreign.ass');
		expectEqual(`${where}: чужой temp-путь не удаляется`, [mock.data.get('/tmp/foreign.ass'), mock.calls.remove.includes('/tmp/foreign.ass')], ['не трогать', false]);
		const writesBefore = mock.calls.writeAtomic.length;
		for (const bad of ['../escape.ass', '..', '/abs.ass', 'dir/a.ass', 'dir\\a.ass', 'C:\\a.ass', '', 'a\0b.ass']) {
			expectEqual(`${where}: temp traversal ${JSON.stringify(bad)}`, await host.temp.writeText(bad, 'bad'), null);
		}
		expectEqual(`${where}: опасные temp-имена не доходят до записи`, mock.calls.writeAtomic.length, writesBefore);

		const first = await host.temp.writeText('close.ass', 'first');
		const other = makeHost(mock);
		const second = await other.host.temp.writeText('close.ass', 'second');
		expectEqual(`${where}: одинаковые имена разных экземпляров не пересекаются`, first === second, false);
		await instance.dispose();
		expectEqual(`${where}: close очищает только temp своего экземпляра`, [mock.data.has(first), mock.data.get(second)], [false, 'second']);
		expectEqual(`${where}: закрытый экземпляр не создаёт temp`, await host.temp.writeText('late.ass', 'late'), null);
		await instance.dispose();
		expectEqual(`${where}: повторный close не удаляет повторно`, mock.calls.remove.filter((p) => p === first).length, 1);
		await other.dispose();
		expectEqual(`${where}: close второго экземпляра очищает его temp`, mock.data.has(second), false);
	}

	// ── presets: list / read / write / remove / index / traversal ───────────────
	{
		const titleIndex = [{ id: 'one', name: 'One' }];
		const textIndex = [{ id: 'plain', name: 'Plain' }];
		const mock = mockNode({ data: {
			'/presets/titlePresets/index.json': JSON.stringify(titleIndex),
			'/presets/titlePresets/one.json': '{"font":"Arial"}',
			'/presets/textPresets/index.json': JSON.stringify(textIndex),
			'/presets/textPresets/plain.txt': 'текст',
		} });
		const instance = makeHost(mock);
		const host = instance.host;
		expectEqual(`${where}: presets.list читает прежний index.json`, await host.presets.list('titlePresets'), titleIndex);
		expectEqual(`${where}: presets.read title`, await host.presets.read('titlePresets', 'one'), '{"font":"Arial"}');
		expectEqual(`${where}: presets.read text`, await host.presets.read('textPresets', 'plain'), 'текст');
		expectEqual(`${where}: index — специальный index.json и для textPresets`, await host.presets.read('textPresets', 'index'), JSON.stringify(textIndex));
		expectEqual(`${where}: presets.read отсутствующего`, await host.presets.read('titlePresets', 'missing'), null);

		expectEqual(`${where}: presets.write title`, await host.presets.write('titlePresets', 'new_1', '{"font":"Inter"}'), true);
		expectEqual(`${where}: presets.write атомарна`, mock.calls.writeAtomic.at(-1), ['/presets/titlePresets/new_1.json', '{"font":"Inter"}']);
		const nextIndex = [...titleIndex, { id: 'new_1', name: 'New' }];
		expectEqual(`${where}: presets.write index`, await host.presets.write('titlePresets', 'index', JSON.stringify(nextIndex)), true);
		expectEqual(`${where}: presets.list видит атомарно записанный index`, await host.presets.list('titlePresets'), nextIndex);
		expectEqual(`${where}: presets.remove`, await host.presets.remove('titlePresets', 'new_1'), true);
		expectEqual(`${where}: повторный presets.remove — false`, await host.presets.remove('titlePresets', 'new_1'), false);

		const beforeWrites = mock.calls.writeAtomic.length;
		const beforeRemoves = mock.calls.remove.length;
		for (const bad of ['../index', 'a/b', 'a\\b', 'index.json', '.hidden', '', '/abs']) {
			expectEqual(`${where}: preset read traversal ${JSON.stringify(bad)}`, await host.presets.read('titlePresets', bad), null);
			expectEqual(`${where}: preset write traversal ${JSON.stringify(bad)}`, await host.presets.write('textPresets', bad, 'bad'), false);
			expectEqual(`${where}: preset remove traversal ${JSON.stringify(bad)}`, await host.presets.remove('titlePresets', bad), false);
		}
		for (const kind of ['other', 'titlePresets/../escape', '../titlePresets']) {
			expectEqual(`${where}: preset kind ${kind} list`, await host.presets.list(kind), []);
			expectEqual(`${where}: preset kind ${kind} write`, await host.presets.write(kind, 'one', 'bad'), false);
		}
		expectEqual(`${where}: опасные preset-пути не вызывают write/remove`, [mock.calls.writeAtomic.length, mock.calls.remove.length], [beforeWrites, beforeRemoves]);
		expectEqual(`${where}: общий files.write не используется`, mock.calls.write.length, 0);
		expectEqual(`${where}: remove index тоже ограничен прежним index.json`, await host.presets.remove('textPresets', 'index'), true);
		expectEqual(`${where}: испорченный index — пустой список`, await host.presets.list('textPresets'), []);
		await instance.dispose();
	}
}
