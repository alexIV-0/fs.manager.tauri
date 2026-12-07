// autoPostYT 0.2 против 0.1: upgrade, NODE_WIN и одинаковые графы на бандле 0.1 /
// полном machineRun 0.2. YouTube access/upload/thumbnail, файлы, часы и журнал/cooldown
// подменены; внешних вызовов нет. Отличия пустых связей и относительной обложки названы.

const ID = 'autoPostYT';
const where = 'autoPostYT 0.2 ↔ 0.1';
const IN = '/gd/Main/Proj/IN';
const PROJECT = '/gd/Main/Proj';
const POST_DIR = `${PROJECT}/options/_post`;
const NOW = '2026-12-03T12:00:00';
const FILE = `${IN}/my.clip.mp4`;
const clone = (v) => structuredClone(v);

async function loadPluginMasks(t) {
	const stub = {
		name: 'host-ipc-stub',
		setup(b) {
			b.onResolve({ filter: /Utils\/(tauri-api|storageSeam|projectFonts)$/ }, (a) => ({ path: a.path, namespace: 'host-ipc-stub' }));
			b.onLoad({ filter: /.*/, namespace: 'host-ipc-stub' }, () => ({
				contents: 'export const tauriAPI = {}; export const listFolder = () => {}; export const ensureLocal = async (p) => p; export const ensureProjectFont = () => {};' +
					' export const normalizeFontName = (s) => s; export const projectFontsDir = () => "";',
				loader: 'js',
			}));
		},
	};
	return (await t.loadTs('src/PluginAPI/host.ts', `${ID}-case-host`, [stub])).pluginMasks;
}

async function withNow(fn) {
	const RealDate = Date;
	const at = RealDate.parse(NOW);
	class FixedDate extends RealDate {
		constructor(...args) { super(...(args.length ? args : [at])); }
		static now() { return at; }
	}
	globalThis.Date = FixedDate;
	try { return await fn(); } finally { globalThis.Date = RealDate; }
}

function fakeYoutube(store, behavior = {}) {
	const calls = { token: [], upload: [], thumbnail: [], fileInvoke: [] };
	return {
		calls,
		invoke: async (command, args = {}) => {
			if (command === 'youtube_get_access_token') {
				calls.token.push(clone(args));
				if (behavior.tokenFails) throw new Error('нет токена');
				return 'ACCESS';
			}
			if (command === 'youtube_upload_video') {
				calls.upload.push(clone(args));
				if (behavior.uploadError) throw new Error(behavior.uploadError);
				return behavior.noVideoId ? { url: '' } : { videoId: 'VID', url: 'https://youtu.be/VID' };
			}
			if (command === 'youtube_set_thumbnail') {
				calls.thumbnail.push(clone(args));
				if (behavior.thumbnailFails) throw new Error('телефон не подтверждён');
				return true;
			}
			if (command === 'check_file_path') return store[args.path] !== undefined;
			if (command === 'write_file_atomic') {
				calls.fileInvoke.push([command, args.filePath]);
				store[args.filePath] = args.content;
				return true;
			}
			throw new Error(`invoke ${command} не подменён`);
		},
	};
}

function installOldIpc(getStore) {
	const previous = globalThis.window;
	globalThis.window = {
		__TAURI_INTERNALS__: {
			invoke: async (cmd, args = {}) => {
				const store = getStore();
				if (cmd === 'append_file') {
					store[args.filePath] = (store[args.filePath] ?? '') + args.content;
					return true;
				}
				if (cmd === 'check_file_path') return store[args.path] !== undefined;
				if (cmd === 'read_file_sync') {
					if (store[args.filePath] === undefined) throw new Error('нет файла');
					return store[args.filePath];
				}
				if (cmd === 'write_file_atomic') {
					store[args.filePath] = args.content;
					return true;
				}
				throw new Error(`IPC ${cmd} не подменён`);
			},
		},
	};
	return () => { globalThis.window = previous; };
}

const settings = (over = {}) => ({
	account: 'channel', title: '', description: '', tags: '', thumbnail: '',
	categoryId: '22 — People & Blogs', madeForKids: false, ...over,
});
const makeExec = (files, over = {}) => ({
	id: 'n1', ...settings(over),
	import: { inputFile: files, ...(over.linked ? Object.fromEntries(Object.entries(over.linked).map(([k, v]) => [k, [v]])) : {}) },
});
const postStore = (obj) => Object.fromEntries(Object.entries(obj).filter(([p]) => p.startsWith(POST_DIR)));

export default async function autoPostYTCase(t) {
	const { fail, notes, expectEqual, harness } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: id входа и полей`, [v2.node.inputs.map((p) => p.id), v2.node.fields.map((f) => f.id)], [['inputFile'], ['title', 'description', 'tags', 'thumbnail', 'account', 'categoryId', 'madeForKids']]);
	if (!v2.upgrade) fail(where, 'нет upgrade');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { title: '', description: '', tags: '', thumbnail: '', account: '', categoryId: '22 — People & Blogs', madeForKids: false });
		expectEqual(`${where}: upgrade`, v2.upgrade({ title: ['T'], description: ['D'], tags: ['a,b'], thumbnail: ['/a.png'], account: ['channel'], categoryId: 'bad', madeForKids: 1 }, '0.1'), {
			title: 'T', description: 'D', tags: 'a,b', thumbnail: '/a.png', account: 'channel', categoryId: '22 — People & Blogs', madeForKids: true,
		});
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ title: 'x' }, '0.2'), { title: 'x' });
	}

	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: выход как у 0.1`, ui.data.output?.sourceProperty, 'inputFile');
	expectEqual(`${where}: канал — прежний DDM`, [props.get('account')?.controlType, props.get('account')?.controlProps.options], ['ddm', ['#youtubeAccounts', '---', 'Добавить канал']]);
	expectEqual(`${where}: обложка принимает image и путь`, [props.get('thumbnail')?.controlType, props.get('thumbnail')?.isInput, props.get('thumbnail')?.acceptedTypes.includes('image')], ['pathNavigator', true, true]);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'autoPostYTFunc');
	if (!v1) return fail(where, 'нет старой сборки autoPostYT@0.1');
	const pluginMasks = await loadPluginMasks(t);
	let activeOldStore = {};
	const restoreIpc = installOldIpc(() => activeOldStore);
	let compared = 0;
	try {
		const variants = [
			['умолчания', [FILE], {}, {}],
			['маски в полях', [FILE], { title: '$clearName $projectName', description: '$fileName $findTime', tags: ' one, two ,,three ' }, {}],
			['связи главнее полей', [FILE], { title: 'field', description: 'field', tags: 'field', linked: { title: 'linked $clearName', description: 'linked description', tags: 'x, y' } }, {}],
			['длина title/description', [FILE], { title: 'x'.repeat(120), description: 'y'.repeat(5010) }, {}],
			['категория и kids', [FILE], { categoryId: '10 — Music', madeForKids: true }, {}],
			['обложка вручную', [FILE], { thumbnail: '/covers/a.png' }, {}],
			['обложка со связи', [FILE], { linked: { thumbnail: '/covers/linked.png' } }, {}],
			['обложка не фатальна', [FILE], { thumbnail: '/covers/a.png' }, { thumbnailFails: true }],
			['нет входа', [], {}, {}],
			['нет канала', [FILE], { account: '' }, {}],
			['токен не получен', [FILE], {}, { tokenFails: true }],
			['upload failed', [FILE], {}, { uploadError: 'disk error' }],
			['quota cooldown', [FILE], {}, { uploadError: 'quota exceeded' }],
			['403 cooldown', [FILE], {}, { uploadError: 'HTTP 403 rate limit' }],
			['без projectPath', [FILE], {}, { emptyProject: true }],
			['без videoId обложка пропущена', [FILE], { thumbnail: '/covers/a.png' }, { noVideoId: true }],
		];

		for (const [name, files, fields, behavior] of variants) {
			const oldStore = {};
			const newStore = {};
			activeOldStore = oldStore;
			const oldYt = fakeYoutube(oldStore, behavior);
			const newYt = fakeYoutube(newStore, behavior);
			const description = harness.machineDescription(behavior.emptyProject ? { projectPathGD: '' } : {});
			const input = makeExec(files, fields);
			let old;
			let want = null;
			let err1 = null;
			await withNow(async () => {
				old = harness.machineHost({ files: Object.fromEntries(files.map((f) => [f, 'video'])), machine: oldYt });
				try { want = await v1(clone(input), description, old.pluginCtx); } catch (e) { err1 = e.message; }
			});
			const got = await withNow(() => harness.machineRun(t, {
				node: v2.node, run: v2.run, execObj: clone(input), description,
				files: Object.fromEntries(files.map((f) => [f, 'video'])),
				machine: { ...newYt, masks: pluginMasks(description) },
			}));
			const prefix = 'Main / Proj: [autoPostYT] ';
			const finalNewStore = { ...Object.fromEntries(got.files), ...newStore };
			expectEqual(`${where}: ${name}`,
				{ output: got.output, error: got.error, token: newYt.calls.token, upload: newYt.calls.upload, thumbnail: newYt.calls.thumbnail, log: got.calls.log, status: got.calls.statusbar, store: postStore(finalNewStore) },
				{ output: want, error: err1, token: oldYt.calls.token, upload: oldYt.calls.upload, thumbnail: oldYt.calls.thumbnail, log: old.calls.log, status: old.calls.statusbar.map((s) => prefix + s), store: postStore(oldStore) });
			compared++;
		}

		// Пустые связи: 0.1 возвращался к полям, 0.2 — подключённое пустое значение главнее.
		const blank = makeExec([FILE], { title: 'field title', description: 'field description', tags: 'field,tags', thumbnail: '/field.png', linked: { title: '', description: '', tags: '', thumbnail: '' } });
		const oldYt = fakeYoutube({}, {});
		activeOldStore = {};
		const old = harness.machineHost({ machine: oldYt });
		await withNow(() => v1(clone(blank), harness.machineDescription(), old.pluginCtx));
		const newYt = fakeYoutube({}, {});
		const got = await withNow(() => harness.machineRun(t, {
			node: v2.node, run: v2.run, execObj: clone(blank), description: harness.machineDescription(),
			machine: { ...newYt, masks: pluginMasks(harness.machineDescription()) },
		}));
		expectEqual(`${where}: пустые связи — метаданные 0.1`, oldYt.calls.upload[0].meta, { title: 'field title', description: 'field description', tags: ['field', 'tags'], categoryId: '22', privacyStatus: 'public', madeForKids: false });
		expectEqual(`${where}: пустые связи — метаданные 0.2`, newYt.calls.upload[0].meta, { title: 'my.clip', description: '', tags: [], categoryId: '22', privacyStatus: 'public', madeForKids: false });
		expectEqual(`${where}: пустая связь thumbnail 0.1`, oldYt.calls.thumbnail.length, 1);
		expectEqual(`${where}: пустая связь thumbnail 0.2`, newYt.calls.thumbnail.length, 0);
		expectEqual(`${where}: отличие не мешает посту`, got.error, null);

		// Относительный путь обложки v2 разворачивается хозяином от projectPathGD.
		const relative = makeExec([FILE], { thumbnail: 'cover.png' });
		const oldRel = fakeYoutube({}, {});
		activeOldStore = {};
		const oldHost = harness.machineHost({ machine: oldRel });
		await withNow(() => v1(clone(relative), harness.machineDescription(), oldHost.pluginCtx));
		const newRel = fakeYoutube({}, {});
		await withNow(() => harness.machineRun(t, {
			node: v2.node, run: v2.run, execObj: clone(relative), description: harness.machineDescription(),
			machine: { ...newRel, masks: pluginMasks(harness.machineDescription()) },
		}));
		expectEqual(`${where}: относительная обложка 0.1`, oldRel.calls.thumbnail[0].imagePath, 'cover.png');
		expectEqual(`${where}: относительная обложка 0.2`, newRel.calls.thumbnail[0].imagePath, `${PROJECT}/cover.png`);
	} finally {
		restoreIpc();
	}

	expectEqual(`${where}: узкий случай — число пар`, compared, 16);
	notes.push(`${where}: сверено ${compared} пар; поля/связи/маски, длина, теги, обложка, ошибки/cooldown и журнал`);
	notes.push(`${where}: отличия 0.2 — пустые связи не откатываются к полям; относительная обложка идёт от projectPathGD; статус с [autoPostYT]`);
}
