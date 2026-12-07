// autoPostVK 0.2 против 0.1: upgrade, NODE_WIN-переходник и одинаковые графы на
// бандле 0.1 / полном machineRun 0.2. VK API, группы, файлы, часы и журнал/cooldown
// подменены; внешних вызовов нет. Отличие пустой связи description названо отдельно.

const ID = 'autoPostVK';
const where = 'autoPostVK 0.2 ↔ 0.1';
const IN = '/gd/Main/Proj/IN';
const PROJECT = '/gd/Main/Proj';
const POST_DIR = `${PROJECT}/options/_post`;
const NOW = '2026-12-03T12:00:00';
const MEDIA = {
	'a.mp4': { size: 1000, hasVideo: true },
	'b.mp4': { size: 2000, hasVideo: true },
	'mute.mp4': { size: 1000, hasVideo: false },
	'huge.mp4': { size: 2 * 1024 ** 3 + 1, hasVideo: true },
};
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

function fakeVk(store, behavior = {}) {
	const calls = { fetch: [], upload: [], token: [], groups: [], fileInvoke: [] };
	return {
		calls,
		accounts: {
			getToken: async (main, platform, account) => {
				calls.token.push([main, platform, account]);
				if (behavior.tokenFails) throw new Error('нет токена');
				return 'TOKEN';
			},
		},
		invoke: async (command, args = {}) => {
			if (command === 'vk_groups_get') {
				calls.groups.push(clone(args));
				if (behavior.groupsFail) throw new Error('groups.get unavailable');
				return behavior.groups ?? [{ id: 77, name: 'Group' }];
			}
			if (command === 'check_file_path') return store[args.path] !== undefined;
			if (command === 'write_file_atomic') {
				calls.fileInvoke.push([command, args.filePath]);
				store[args.filePath] = args.content;
				return true;
			}
			throw new Error(`invoke ${command} не подменён`);
		},
		http: {
			fetch: async (url, opts) => {
				calls.fetch.push({ url, opts: clone(opts) });
				const method = url.split('/').pop();
				if (method === 'video.save' && behavior.saveError) {
					const error = { error_code: behavior.saveError, error_msg: `VK error ${behavior.saveError}`, ...(behavior.saveError === 14 ? { captcha_sid: 'captcha-1' } : {}) };
					return { status: 200, body: JSON.stringify({ error }) };
				}
				if (method === 'video.save') {
					const body = new URLSearchParams(opts.body);
					const groupId = Number(body.get('group_id'));
					return { status: 200, body: JSON.stringify({ response: { owner_id: groupId ? -groupId : 123, video_id: 456, upload_url: 'https://upload.local/vk' } }) };
				}
				if (method === 'wall.post') return { status: 200, body: JSON.stringify({ response: { post_id: 789 } }) };
				throw new Error(`VK ${method} не подменён`);
			},
			upload: async (url, opts) => {
				calls.upload.push({ url, opts: clone(opts) });
				if (behavior.uploadFails) return { status: 500, ok: false, body: 'no' };
				return { status: 200, ok: true, body: '{}' };
			},
		},
	};
}

/** postLog 0.1 вызывает команды из своего бандла через глобал Tauri. */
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

const baseSettings = (over = {}) => ({ account: 'user', target: 'Profile', description: 'field text', afterPost: ['Keep in folder'], ...over });
const makeExec = (files, over = {}) => ({
	id: 'n1', ...baseSettings(over),
	import: { inputFile: files.map((f) => `${IN}/${f}`), ...(over.linked !== undefined ? { description: [over.linked] } : {}) },
});

export default async function autoPostVKCase(t) {
	const { fail, notes, expectEqual, harness } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: id входа и полей`, [v2.node.inputs.map((p) => p.id), v2.node.fields.map((f) => f.id)], [['inputFile'], ['description', 'account', 'target', 'afterPost']]);
	if (!v2.upgrade) fail(where, 'нет upgrade');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { description: '', account: '', target: 'Profile', afterPost: ['Keep in folder'] });
		expectEqual(`${where}: upgrade`, v2.upgrade({ description: ['linked'], account: ['user'], target: ['Group'], afterPost: 'Delete after' }, '0.1'), { description: 'linked', account: 'user', target: 'Group', afterPost: ['Delete after'] });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ target: 'x' }, '0.2'), { target: 'x' });
	}

	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: выход как у 0.1`, ui.data.output?.sourceProperty, 'inputFile');
	expectEqual(`${where}: description — поле со связью`, [props.get('description')?.controlType, props.get('description')?.isInput], ['textedit', true]);
	expectEqual(`${where}: словарь аккаунтов`, [props.get('account')?.controlType, props.get('account')?.controlProps.options], ['ddm', ['#vkAccounts', '---', 'Add New Account', 'Вставить токен вручную']]);
	expectEqual(`${where}: группы зависят от account`, [props.get('target')?.controlType, props.get('target')?.controlProps.options], ['ddm', ['#vkGroups', 'Profile', '---']]);
	expectEqual(`${where}: afterPost — folders и свой путь`, [props.get('afterPost')?.controlType, props.get('afterPost')?.controlProps.options[0], props.get('afterPost')?.controlProps.optionsOnly], ['autocomplete', '#folders', false]);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'autoPostVKFunc');
	if (!v1) return fail(where, 'нет старой сборки autoPostVK@0.1');
	const pluginMasks = await loadPluginMasks(t);
	const description = harness.machineDescription();
	let activeOldStore = {};
	const restoreIpc = installOldIpc(() => activeOldStore);
	let compared = 0;
	try {
		const variants = [
			['profile, keep', ['a.mp4'], {}, {}],
			['group, описание со связи', ['b.mp4'], { target: 'Group', linked: 'linked text' }, {}],
			['delete', ['a.mp4'], { afterPost: ['Delete after'] }, {}],
			['move', ['a.mp4'], { afterPost: ['vk_out'] }, {}],
			['move absolute', ['a.mp4'], { afterPost: ['/abs/out'] }, {}],
			['move к соседнему проекту', ['a.mp4'], { afterPost: ['../', 'Other'] }, {}],
			['../ без проекта', ['a.mp4'], { afterPost: ['../'] }, {}],
			['слишком высоко', ['a.mp4'], { afterPost: ['../../', 'Other'] }, {}],
			['маска пути', ['a.mp4'], { afterPost: ['$YYYY'] }, {}],
			['нераскрытая маска', ['a.mp4'], { afterPost: ['$nope'] }, {}],
			['move failed', ['a.mp4'], { afterPost: ['vk_out'] }, { moveFails: true }],
			['delete failed', ['a.mp4'], { afterPost: ['Delete after'] }, { removeFails: true }],
			['нет входа', [], {}, {}],
			['нет аккаунта', ['a.mp4'], { account: '' }, {}],
			['нет видеопотока', ['mute.mp4'], {}, {}],
			['больше 2 ГБ', ['huge.mp4'], {}, {}],
			['токен не получен', ['a.mp4'], {}, { tokenFails: true }],
			['группа не найдена', ['a.mp4'], { target: 'Missing' }, {}],
			['groups.get failed', ['a.mp4'], { target: 'Group' }, { groupsFail: true }],
			['капча и cooldown', ['a.mp4'], {}, { saveError: 14 }],
			['ошибка без cooldown', ['a.mp4'], {}, { saveError: 100 }],
			['upload failed', ['a.mp4'], {}, { uploadFails: true }],
			['текст из поля', ['a.mp4'], { description: '  field only  ' }, {}],
			['пустое описание', ['a.mp4'], { description: '' }, {}],
		];

		for (const [name, files, fields, behavior] of variants) {
			const oldStore = {};
			const newStore = {};
			activeOldStore = oldStore;
			const oldVk = fakeVk(oldStore, behavior);
			const newVk = fakeVk(newStore, behavior);
			const initialFiles = {
				...Object.fromEntries(Object.keys(MEDIA).map((name) => [`${IN}/${name}`, 'video'])),
				...oldStore,
			};
			const newFiles = { ...initialFiles, ...newStore };
			const probe = async (p) => {
				const m = MEDIA[p.slice(IN.length + 1)];
				if (!m) throw new Error(`нет ${p}`);
				return { hasVideo: m.hasVideo, durationInSeconds: 10, width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080 };
			};
			const fsBehavior = {
				stat: async (p) => {
					const m = MEDIA[p.slice(IN.length + 1)];
					if (m) return { size: m.size, mtimeMs: 0, isFile: true, isDir: false };
					return { size: 0, mtimeMs: 0, isFile: true, isDir: false };
				},
				...(behavior.moveFails ? { move: async () => { throw new Error('move denied'); } } : {}),
				...(behavior.removeFails ? { remove: async (p) => { if (p.startsWith('/tmp/')) return true; throw new Error('remove denied'); } } : {}),
			};
			const input = makeExec(files, fields);
			let old;
			let want = null;
			let err1 = null;
			await withNow(async () => {
				old = harness.machineHost({ files: initialFiles, probe, fs: fsBehavior, machine: oldVk });
				try { want = await v1(clone(input), description, old.pluginCtx); } catch (e) { err1 = e.message; }
			});
			const got = await withNow(() => harness.machineRun(t, {
				node: v2.node, run: v2.run, execObj: clone(input), description, probe, files: newFiles,
				fs: fsBehavior, machine: { ...newVk, masks: pluginMasks(description) },
			}));
			const prefix = 'Main / Proj: [autoPostVK] ';
			const finalNewStore = { ...Object.fromEntries(got.files), ...newStore };
			const postStore = (obj) => Object.fromEntries(Object.entries(obj).filter(([p]) => p.startsWith(POST_DIR)));
			const oldView = {
				output: want, error: err1, fetch: oldVk.calls.fetch, upload: oldVk.calls.upload,
				token: oldVk.calls.token, groups: oldVk.calls.groups, log: old.calls.log,
				status: old.calls.statusbar.map((s) => prefix + s), copy: old.calls.copy,
				remove: old.calls.remove, store: postStore(oldStore),
			};
			const newView = {
				output: got.output, error: got.error, fetch: newVk.calls.fetch, upload: newVk.calls.upload,
				token: newVk.calls.token, groups: newVk.calls.groups, log: got.calls.log,
				status: got.calls.statusbar, copy: got.calls.copy,
				remove: got.calls.remove.filter((p) => !p.startsWith('/tmp/')), store: postStore(finalNewStore),
			};
			expectEqual(`${where}: ${name}`, newView, oldView);
			compared++;
		}

		// Отличие v2: пустая ПОДКЛЮЧЁННАЯ строка перекрывает поле; 0.1 возвращался к полю.
		const linkedBlank = makeExec(['a.mp4'], { description: 'field fallback', linked: '' });
		const oldVk = fakeVk({}, {});
		activeOldStore = {};
		const old = harness.machineHost({ files: { [`${IN}/a.mp4`]: 'video' }, probe: async () => ({ hasVideo: true }), machine: oldVk });
		await withNow(() => v1(clone(linkedBlank), description, old.pluginCtx));
		const newVk = fakeVk({}, {});
		const got = await withNow(() => harness.machineRun(t, {
			node: v2.node, run: v2.run, execObj: clone(linkedBlank), description, files: { [`${IN}/a.mp4`]: 'video' },
			probe: async () => ({ hasVideo: true }), machine: { ...newVk, masks: pluginMasks(description) },
		}));
		const descriptionOf = (calls) => new URLSearchParams(calls.fetch[0].opts.body).get('description');
		expectEqual(`${where}: пустая связь description — 0.1`, descriptionOf(oldVk.calls), 'field fallback');
		expectEqual(`${where}: пустая связь description — 0.2`, descriptionOf(newVk.calls), null);
		expectEqual(`${where}: отличие не мешает посту`, got.error, null);
	} finally {
		restoreIpc();
	}

	expectEqual(`${where}: узкий случай — число пар`, compared, 24);
	notes.push(`${where}: сверено ${compared} пары; профиль/группа, описание, afterPost, ошибки VK/cooldown, журнал и выходы`);
	notes.push(`${where}: отличие 0.2 — пустая подключённая description перекрывает поле (0.1 брал поле); статус получает приставку [autoPostVK]`);
}
