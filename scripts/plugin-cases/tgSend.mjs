// tgSend 0.2 против 0.1: upgrade, NODE_WIN и одинаковые графы на бандле 0.1 /
// полном machineRun 0.2. Telegram Bot API и аккаунты полностью подменены; сети нет.
// Сверяются метод/поле/mime, file_id для следующих целей, темы, выход, лог и статус.

const ID = 'tgSend';
const where = 'tgSend 0.2 ↔ 0.1';
const IN = '/gd/Main/Proj/IN';
const clone = (v) => structuredClone(v);
const CATALOG = [{
	name: 'bot',
	channels: [{
		id: -1001, username: 'public', title: 'News',
		topics: [{ name: 'General', threadId: 1 }, { name: 'Talk', threadId: 7 }],
	}, { id: -1002, title: 'Private' }],
}];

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

function fakeTelegram(behavior = {}) {
	const calls = { upload: [], fetch: [], token: [], accounts: [] };
	let messageId = 200;
	const answer = (method, chatId) => {
		if ((behavior.fail ?? []).includes(chatId)) return { status: 400, body: JSON.stringify({ ok: false, description: `denied ${chatId}` }) };
		const username = chatId.startsWith('@') ? chatId.slice(1) : undefined;
		const id = chatId === '@public' ? -1001 : chatId === '-1002' ? -1002 : -100999;
		const media = method === 'sendPhoto'
			? { photo: [{ file_id: 'small' }, { file_id: 'FILE_ID' }] }
			: method === 'sendAudio' ? { audio: { file_id: 'FILE_ID' } }
			: method === 'sendDocument' ? { document: { file_id: 'FILE_ID' } }
			: { video: { file_id: 'FILE_ID' } };
		return { status: 200, body: JSON.stringify({ ok: true, result: { message_id: ++messageId, chat: { id, ...(username ? { username } : { title: chatId }) }, ...media } }) };
	};
	return {
		calls,
		accounts: {
			getToken: async (main, platform, account) => {
				calls.token.push([main, platform, account]);
				if (behavior.tokenFails) throw new Error('нет токена');
				return 'TOKEN';
			},
			list: async (main, platform) => {
				calls.accounts.push([main, platform]);
				if (behavior.catalogFails) throw new Error('каталог недоступен');
				return clone(CATALOG);
			},
		},
		telegram: { baseUrl: async () => 'https://tg.local/' },
		http: {
			upload: async (url, opts) => {
				const method = url.split('/').pop();
				const chatId = opts.fields.find((f) => f.field === 'chat_id')?.value ?? '';
				calls.upload.push({ url, opts: clone(opts) });
				return answer(method, chatId);
			},
			fetch: async (url, opts) => {
				const method = url.split('/').pop();
				const chatId = new URLSearchParams(opts.body).get('chat_id') ?? '';
				calls.fetch.push({ url, opts: clone(opts) });
				return answer(method, chatId);
			},
		},
	};
}

const settings = (over = {}) => ({ account: 'bot', channels: ['News', 'Talk'], sendAs: 'Video', ...over });
const makeExec = (files, over = {}) => ({
	id: 'n1', ...settings(over),
	import: { inputFile: files.map((f) => `${IN}/${f}`), ...(over.captionInput !== undefined ? { caption: [over.captionInput] } : {}) },
});

export default async function tgSendCase(t) {
	const { fail, notes, expectEqual, harness } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: id входов и полей`, [v2.node.inputs.map((p) => p.id), v2.node.fields.map((f) => f.id)], [['inputFile', 'caption'], ['account', 'channels', 'sendAs']]);
	if (!v2.upgrade) fail(where, 'нет upgrade');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { account: '', channels: [], sendAs: 'Video' });
		expectEqual(`${where}: upgrade`, v2.upgrade({ account: ['bot'], channels: 'News', sendAs: 'bad' }, '0.1'), { account: 'bot', channels: ['News'], sendAs: 'Video' });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ sendAs: 'Document' }, '0.2'), { sendAs: 'Document' });
	}

	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: выход принимает тип входа`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: типы входа`, props.get('inputFile')?.acceptedTypes, ['video', 'audio', 'image']);
	expectEqual(`${where}: аккаунт и каналы`, [props.get('account')?.controlProps.options, props.get('channels')?.controlProps.options], [['#tgAccounts', '---', 'Add Bot'], ['#tgChannels']]);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'tgSendFunc');
	if (!v1) return fail(where, 'нет старой сборки tgSend@0.1');
	const description = harness.machineDescription();
	const pluginMasks = await loadPluginMasks(t);
	const variants = [
		['видео в канал и тему', ['a.mp4'], {}, {}],
		['видео документом', ['a.mov'], { sendAs: 'Document' }, {}],
		['фото игнорирует sendAs', ['a.jpg'], { sendAs: 'Document' }, {}],
		['аудио игнорирует sendAs', ['a.mp3'], { sendAs: 'Document' }, {}],
		['неизвестный тип — document', ['a.txt'], {}, {}],
		['gif — photo и file_id из массива', ['a.gif'], {}, {}],
		['несколько файлов', ['a.mp4', 'b.jpg', 'c.wav'], { channels: ['News'] }, {}],
		['частичный отказ первой цели', ['a.mp4'], {}, { fail: ['@public'] }],
		['все цели отказали', ['a.mp4'], { channels: ['Private'] }, { fail: ['-1002'] }],
		['caption trim', ['a.mp4'], { channels: ['News'], captionInput: '  привет  ' }, {}],
		['caption 1024', ['a.mp4'], { channels: ['News'], captionInput: 'x'.repeat(1100) }, {}],
		['General без thread id', ['a.mp4'], { channels: ['General', 'Talk'] }, {}],
		['каталог недоступен — сырые chat id', ['a.mp4'], { channels: ['@manual'] }, { catalogFails: true }],
		['токен не получен', ['a.mp4'], {}, { tokenFails: true }],
		['нет бота', ['a.mp4'], { account: '' }, {}],
		['нет целей', ['a.mp4'], { channels: [] }, {}],
		['пустой вход', [], {}, {}],
	];

	let compared = 0;
	for (const [name, files, fields, behavior] of variants) {
		const oldTg = fakeTelegram(behavior);
		const newTg = fakeTelegram(behavior);
		const input = makeExec(files, fields);
		const old = harness.machineHost({ machine: oldTg });
		let want = null;
		let err1 = null;
		try { want = await v1(clone(input), description, old.pluginCtx); } catch (e) { err1 = e.message; }
		const got = await harness.machineRun(t, {
			node: v2.node, run: v2.run, execObj: clone(input), description,
			machine: { ...newTg, masks: pluginMasks(description) },
		});
		const prefix = 'Main / Proj: [tgSend] ';
		expectEqual(`${where}: ${name}`,
			{ output: got.output, error: got.error, upload: newTg.calls.upload, fetch: newTg.calls.fetch, token: newTg.calls.token, accounts: newTg.calls.accounts, log: got.calls.log, status: got.calls.statusbar },
			{ output: want, error: err1, upload: oldTg.calls.upload, fetch: oldTg.calls.fetch, token: oldTg.calls.token, accounts: oldTg.calls.accounts, log: old.calls.log, status: old.calls.statusbar.map((s) => prefix + s) });
		compared++;
	}

	expectEqual(`${where}: узкий случай — число пар`, compared, 17);
	notes.push(`${where}: сверено ${compared} пар; video/document/photo/audio, темы, file_id, caption, ошибки и несколько файлов`);
	notes.push(`${where}: отличие 0.2 — статус через ctx.progress с приставкой [tgSend]; временная папка шага у хозяина`);
}
