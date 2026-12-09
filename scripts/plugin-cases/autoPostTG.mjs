// autoPostTG 0.2 против 0.1: upgrade и одинаковые графы на бандле 0.1 / полном
// machineRun 0.2. Файлы, аккаунты, часы, Telegram Bot API и JSONL-журнал подменены;
// внешних вызовов нет. Сверяются выход, ошибки, HTTP, журнал, лог и статус.

const ID = 'autoPostTG';
const where = 'autoPostTG 0.2 ↔ 0.1';
const IN = '/gd/Main/Proj/IN';
const PROJECT = '/gd/Main/Proj';
const LOG_DIR = `${PROJECT}/options/_post`;
const LOG_FILE = `${LOG_DIR}/12.2026.jsonl`;
const NOW = '2026-12-03T12:00:00';
const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MEDIA = {
	'a.mp4': { size: 1000, mtimeMs: 30, hasVideo: true },
	'b.mp4': { size: 2000, mtimeMs: 10, hasVideo: true },
	'c.mp4': { size: 3000, mtimeMs: 20, hasVideo: true },
	'mute.mp4': { size: 100, mtimeMs: 1, hasVideo: false },
	'huge.mp4': { size: 51 * 1024 * 1024, mtimeMs: 1, hasVideo: true },
};
const CATALOG = [{
	name: 'bot',
	channels: [
		{ id: -1001, username: 'public', title: 'News', topics: [{ name: 'General', threadId: 1 }, { name: 'Talk', threadId: 7 }] },
		{ id: -1002, title: 'Private' },
	],
}];

const clone = (v) => structuredClone(v);
const logText = (records, broken = false) => `${broken ? '{broken}\n' : ''}${records.map((r) => JSON.stringify(r)).join('\n')}${records.length ? '\n' : ''}`;
const oldRecord = (file = 'a.mp4', over = {}) => ({
	ts: 1000, publishedAt: 1000, project: 'Proj', platform: 'telegram', account: 'bot', file,
	mode: 'video', chatId: '@public', permalink: 'https://t.me/public/1', status: 'published', ...over,
});

/** Сервис масок настоящий, IPC-модули host.ts заменены пустышками. */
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

async function withRandom(seed, fn) {
	const real = Math.random;
	let s = seed >>> 0;
	Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
	try { return await fn(); } finally { Math.random = real; }
}

async function quiet(fn) {
	const { warn } = console;
	console.warn = () => {};
	try { return await fn(); } finally { console.warn = warn; }
}

/** Одинаковые ответы Bot API, только массивы вызовов разные у двух линий. */
function fakePlatform(over = {}) {
	const calls = { upload: [], fetch: [], token: [], accounts: [] };
	let messageId = 100;
	const answer = (method, chatId, via) => {
		if ((over.fail ?? []).includes(chatId)) return { status: 400, body: JSON.stringify({ ok: false, description: `denied ${chatId}` }) };
		const username = chatId.startsWith('@') ? chatId.slice(1) : undefined;
		const id = chatId === '@public' ? -1001 : chatId === '-1002' ? -1002 : -100999;
		const result = {
			message_id: ++messageId,
			chat: { id, ...(username ? { username } : { title: chatId }) },
			...(method === 'sendDocument' ? { document: { file_id: 'FILE_ID' } } : { video: { file_id: 'FILE_ID' } }),
		};
		return { status: 200, body: JSON.stringify({ ok: true, result }) };
	};
	return {
		calls,
		accounts: {
			getToken: async (main, platform, name) => {
				calls.token.push([main, platform, name]);
				if (over.tokenFails) throw new Error('нет токена');
				return 'TOKEN';
			},
			list: async (main, platform) => {
				calls.accounts.push([main, platform]);
				if (over.catalogFails) throw new Error('каталог недоступен');
				return clone(CATALOG);
			},
		},
		telegram: { baseUrl: async () => 'https://tg.local/' },
		http: {
			upload: async (url, opts) => {
				const method = url.split('/').pop();
				const chatId = opts.fields.find((f) => f.field === 'chat_id')?.value ?? '';
				calls.upload.push({ url, opts: clone(opts) });
				return answer(method, chatId, 'upload');
			},
			fetch: async (url, opts) => {
				const method = url.split('/').pop();
				const body = new URLSearchParams(opts.body);
				const chatId = body.get('chat_id') ?? '';
				calls.fetch.push({ url, opts: clone(opts) });
				return answer(method, chatId, 'fetch');
			},
		},
	};
}

function fsPart(store) {
	return {
		stat: async (p) => {
			const name = p.slice(IN.length + 1);
			if (MEDIA[name]) return { size: MEDIA[name].size, mtimeMs: MEDIA[name].mtimeMs, isDir: false, isFile: true };
			if (store[p] !== undefined) return { size: String(store[p]).length, mtimeMs: 0, isDir: false, isFile: true };
			throw new Error(`нет ${p}`);
		},
		someFromFolder: async (dir, search) => {
			const names = Object.keys(store).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1));
			if (!names.length) throw new Error('нет папки журнала');
			const out = {};
			for (const s of search ?? []) out[s.type] = names.filter((n) => !s.ext?.length || s.ext.includes(n.split('.').pop()));
			return out;
		},
	};
}

/** Глобал старого бандла: postLog 0.1 вызывает команды через __TAURI_INTERNALS__. */
function installOldIpc(getStore) {
	const previous = globalThis.window;
	globalThis.window = {
		__TAURI_INTERNALS__: {
			invoke: async (cmd, args = {}) => {
				const store = getStore();
				if (cmd === 'storage_status') return { mirrorRoot: '' };
				if (cmd === 'get_some_from_folder') {
					const dir = args.path;
					const names = Object.keys(store).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1));
					if (!names.length) throw new Error('нет папки журнала');
					return { jsonl: names.filter((n) => n.endsWith('.jsonl')) };
				}
				if (cmd === 'read_file_sync') {
					if (store[args.filePath] === undefined) throw new Error('нет файла');
					return store[args.filePath];
				}
				if (cmd === 'append_file') {
					store[args.filePath] = (store[args.filePath] ?? '') + args.content;
					return true;
				}
				throw new Error(`IPC ${cmd} не подменён`);
			},
		},
	};
	return () => { globalThis.window = previous; };
}

const settings = (over = {}) => ({
	account: 'bot', channels: ['News', 'Talk'], sendAs: 'Video', interval: 0,
	daysOfWeek: [...ALL_DAYS], window: [0, 86400], order: 'by Time', ...over,
});
const execObj = (files, over = {}) => ({
	id: 'n1', ...settings(over), import: { inputFile: files.map((f) => `${IN}/${f}`), ...(over.captionInput ? { caption: [over.captionInput] } : {}) },
});

export default async function autoPostTGCase(t) {
	const { fail, notes, expectEqual, harness } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: id входов`, v2.node.inputs.map((p) => p.id), ['inputFile', 'caption']);
	expectEqual(`${where}: id полей`, v2.node.fields.map((f) => f.id), ['account', 'channels', 'sendAs', 'interval', 'daysOfWeek', 'window', 'order']);
	if (!v2.upgrade) fail(where, 'нет upgrade');
	else {
		expectEqual(`${where}: upgrade`, v2.upgrade(settings(), '0.1'), settings());
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), settings({ account: '', channels: [], interval: 60 }));
		expectEqual(`${where}: upgrade значений`, v2.upgrade({ account: ['bot'], channels: 'News', interval: '00:01:30', daysOfWeek: ['Mon', 'Bad'], window: ['00:00:10', '00:01:00'], order: 'Random' }, '0.1'), {
			account: 'bot', channels: ['News'], interval: 90, daysOfWeek: ['Mon'], window: [10, 60], order: 'Random', sendAs: 'Video',
		});
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ order: 'x' }, '0.2'), { order: 'x' });
	}

	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: выход как у 0.1`, ui.data.output?.sourceProperty, 'inputFile');
	expectEqual(`${where}: словарь аккаунтов`, [props.get('account')?.controlType, props.get('account')?.controlProps.options], ['ddm', ['#tgAccounts', '---', 'Add Bot']]);
	expectEqual(`${where}: словарь каналов и связь с account`, [props.get('channels')?.controlType, props.get('channels')?.controlProps.options, props.get('channels')?.controlProps.multiSelect], ['autocomplete', ['#tgChannels'], true]);
	expectEqual(`${where}: timecode/range`, [props.get('interval')?.controlType, props.get('window')?.controlType, props.get('window')?.controlProps.format], ['timecode', 'valueRange', 'timecode']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'autoPostTGFunc');
	if (!v1) return fail(where, 'нет старой сборки autoPostTG@0.1');
	const description = harness.machineDescription();
	const pluginMasks = await loadPluginMasks(t);
	let activeOldStore = {};
	const restoreIpc = installOldIpc(() => activeOldStore);
	let compared = 0;
	try {
		const variants = [
			['два канала, тема', ['a.mp4'], {}, {}],
			['document, приватный и ручной канал, caption', ['b.mp4'], { channels: ['Private', '@manual'], sendAs: 'Document', captionInput: '  привет  ' }, {}],
			['частичный отказ', ['a.mp4'], {}, { fail: ['@public'] }],
			['все каналы отказали', ['a.mp4'], { channels: ['Private'] }, { fail: ['-1002'] }],
			['нет аудио у первого', ['mute.mp4', 'b.mp4'], {}, {}],
			['слишком большой первый', ['huge.mp4', 'b.mp4'], {}, {}],
			['дедуп', ['a.mp4'], {}, { records: [oldRecord('a.mp4')] }],
			['интервал', ['a.mp4'], { interval: 60 }, { records: [oldRecord('a.mp4', { publishedAt: Math.floor(Date.parse(NOW) / 1000) - 1 })] }],
			['день не тот', ['a.mp4'], { daysOfWeek: ['Mon'] }, {}],
			['вне окна', ['a.mp4'], { window: [0, 3600] }, {}],
			['вырожденное окно', ['a.mp4'], { window: [100, 100] }, {}],
			['по имени', ['c.mp4', 'a.mp4', 'b.mp4'], { channels: ['News'], order: 'by Name' }, {}],
			['по времени', ['c.mp4', 'a.mp4', 'b.mp4'], { channels: ['News'], order: 'by Time' }, {}],
			['случайно', ['c.mp4', 'a.mp4', 'b.mp4'], { channels: ['News'], order: 'Random' }, {}],
			['без бота', ['a.mp4'], { account: '' }, {}],
			['без каналов', ['a.mp4'], { channels: [] }, {}],
			['токен не получен', ['a.mp4'], {}, { tokenFails: true }],
			['каталог не прочитан', ['a.mp4'], {}, { catalogFails: true }],
			['битая строка журнала', ['b.mp4'], { channels: ['News'] }, { records: [oldRecord('a.mp4')], broken: true }],
			['пустой вход', [], {}, {}],
		];

		for (const [name, files, fields, behavior] of variants) {
			const makeStore = () => behavior.records || behavior.broken ? { [LOG_FILE]: logText(behavior.records ?? [], behavior.broken) } : {};
			const oldStore = makeStore();
			const newStore = makeStore();
			activeOldStore = oldStore;
			const oldPlatform = fakePlatform(behavior);
			const newPlatform = fakePlatform(behavior);
			const probe = async (p) => {
				const m = MEDIA[p.slice(IN.length + 1)];
				if (!m) throw new Error(`нет файла ${p}`);
				return { hasVideo: m.hasVideo };
			};
			const input = execObj(files, fields);
			let want = null;
			let err1 = null;
			let oldCalls = null;
			await quiet(() => withNow(() => withRandom(17, async () => {
				const old = harness.machineHost({ probe, fs: fsPart(oldStore), machine: oldPlatform });
				try { want = await v1(clone(input), description, old.pluginCtx); } catch (e) { err1 = e.message; }
				oldCalls = old.calls;
			})));
			let got;
			await quiet(() => withNow(() => withRandom(17, async () => {
				got = await harness.machineRun(t, {
					node: v2.node, run: v2.run, execObj: clone(input), description, probe, files: newStore,
					fs: fsPart(newStore), machine: { ...newPlatform, masks: pluginMasks(description) },
				});
			})));
			const prefix = 'Main / Proj: [autoPostTG] ';
			const oldView = { output: want, error: err1, upload: oldPlatform.calls.upload, fetch: oldPlatform.calls.fetch, log: oldCalls.log, status: oldCalls.statusbar.map((s) => prefix + s), store: oldStore };
			const newView = { output: got.output, error: got.error, upload: newPlatform.calls.upload, fetch: newPlatform.calls.fetch, log: got.calls.log, status: got.calls.statusbar, store: Object.fromEntries(got.files) };
			expectEqual(`${where}: ${name}`, newView, oldView);
			compared++;
		}
	} finally {
		restoreIpc();
	}

	// Опорные проверки: сверка не проходит на двух пустых прогонах, а отличия названы.
	expectEqual(`${where}: узкий случай — число пар`, compared, 20);
	notes.push(`${where}: сверено ${compared} пар; успех/частичный и полный отказ, дедуп, расписание, порядок, каналы/темы, caption, журнал`);
	notes.push(`${where}: отличие 0.2 — статус через ctx.progress с приставкой «Main / Proj: [autoPostTG]»; временная папка шага у хозяина`);
}
