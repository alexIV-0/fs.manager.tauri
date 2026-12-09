// heygenLipsync: один run.js на сайте и машине, подставной HeyGen (сети и ключей нет).
// Сверка тела POST /v3/lipsyncs с встроенной нодой сайта, pending → poll, выходы,
// billing, failed, разница длин; машинный хост — jobs и «Стоп» во время паузы.

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'path';

const ID = 'heygenLipsync';
const mediaInfo = (durationSec, hasVideo) => ({ hasVideo, hasAudio: true, width: hasVideo ? 1920 : 0, height: hasVideo ? 1080 : 0, durationSec, fps: hasVideo ? 25 : 0 });
const hostInfo = (durationInSeconds, hasVideo) => ({ hasVideo, hasAudio: true, width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, durationInSeconds, fps: 25 });

async function instant(fn) {
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (resolve) => (resolve(), 0);
	try { return await fn(); } finally { globalThis.setTimeout = real; }
}

function response(data, status = 200) {
	return { status, json: { data }, text: null, headers: {} };
}

export default async function heygenCase(t) {
	const { root, fail, expectEqual, harness } = t;
	const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const v2 = await harness.loadV2(t, ID, manifest.version);
	if (!v2) return fail(ID, `нет сборки — npm run plug:build ${ID}`);
	assert.equal(typeof v2.run, 'function');
	assert.equal(typeof v2.poll, 'function');
	expectEqual(`${ID}: hosts и сервис`, [v2.node.hosts, v2.node.fields[0].optionsFrom], [['site', 'machine'], 'services:heygen']);

	const video = path.join(t.tmp, 'clip.mp4');
	const audio = path.join(t.tmp, 'speech.mp3');
	await fs.writeFile(video, 'video');
	await fs.writeFile(audio, 'audio');
	const inputs = { video: [video], audio: [audio] };

	async function siteHost({ failJob = false } = {}) {
		const host = await harness.siteCtx(t, { probe: async (p) => mediaInfo(p === video ? 10 : 9, p === video) });
		const requests = [];
		const downloads = [];
		const billing = [];
		let polls = 0;
		host.ctx.services = {
			callbackUrl: 'https://site.test/callback/step1',
			request: async (account, req) => {
				requests.push({ account, req: structuredClone(req) });
				if (req.path === 'https://upload.heygen.com/v1/asset') {
					return response(req.bodyFile.path === video ? { url: 'https://cdn.heygen.test/video-asset' } : { id: 'audio-asset' });
				}
				if (req.path === '/v3/lipsyncs') return response({ lipsync_id: 'lip-1' });
				if (req.path === '/v3/lipsyncs/lip-1') {
					polls++;
					if (failJob) return response({ status: 'failed', failure_message: 'Не удалось' });
					if (polls === 1) return response({ status: 'pending' });
					if (polls === 2) return response({ status: 'running' });
					return response({ status: 'completed', video_url: 'https://cdn.heygen.test/result.mp4', caption_url: 'https://cdn.heygen.test/result.srt', duration: 9.5 });
				}
				throw new Error(`неожиданный запрос ${req.path}`);
			},
			download: async (url, name) => {
				downloads.push([url, name]);
				const file = host.ctx.tmp.file(name);
				await fs.writeFile(file, url);
				return file;
			},
			billing: (account, entries) => billing.push({ account, entries }),
		};
		return { ...host, requests, downloads, billing, polls: () => polls };
	}

	// Тело отправки совпадает со встроенной нодой: отличаются только ссылки на ассеты.
	{
		const h = await siteHost();
		const params = { account: 'main', mode: 'precision', duration: 'video' };
		const started = await v2.run({ inputs, params }, h.ctx);
		expectEqual(`${ID}: run → pending`, started, { pending: { job: 'lipsync:lip-1', afterSec: 15, stage: 'queued' } });
		const submit = h.requests.at(-1).req.json;
		assert.deepEqual(submit, {
			video: { type: 'url', url: 'https://cdn.heygen.test/video-asset' },
			audio: { type: 'asset', asset_id: 'audio-asset' },
			mode: 'precision', enable_dynamic_duration: false, title: 'clip.mp4', callback_url: 'https://site.test/callback/step1',
		});
		assert.equal((await v2.poll({ job: started.pending.job, inputs, params }, h.ctx)).pending.stage, 'queued');
		assert.equal((await v2.poll({ job: started.pending.job, inputs, params }, h.ctx)).pending.stage, 'processing');
		const done = await v2.poll({ job: started.pending.job, inputs, params }, h.ctx);
		assert.equal(done.video.length, 1);
		assert.equal(done.subtitles.length, 1);
		assert.equal(h.downloads.length, 2);
		assert.deepEqual(h.billing.at(-1), { account: 'main', entries: [{ job: 'job:lip-1', model: 'Lipsync · precision', amount: 9.5, unit: 'second' }] });
		assert.ok(!JSON.stringify(h.requests).includes('X-Api-Key'));
		assert.ok(!JSON.stringify(h.requests).includes('secret'));
		t.ok();
	}

	// Ошибка сервиса тоже сообщает номер работы: сумму сайт может дозапросить.
	{
		const h = await siteHost({ failJob: true });
		const params = { account: 'main', mode: 'speed', duration: 'audio' };
		const started = await v2.run({ inputs, params }, h.ctx);
		await assert.rejects(v2.poll({ job: started.pending.job, inputs, params }, h.ctx), /Не удалось/);
		assert.deepEqual(h.billing.at(-1).entries, [{ job: 'job:lip-1', model: 'Lipsync · speed' }]);
		t.ok();
	}

	// 40 с против 6,75 с: до отправки не доходит, текст зовёт «Вырезать сегмент».
	{
		const h = await siteHost();
		h.ctx.ffmpeg.probe = async (p) => mediaInfo(p === video ? 40 : 6.75, p === video);
		await assert.rejects(v2.run({ inputs, params: { account: 'main', mode: 'speed', duration: 'audio' } }, h.ctx), (e) => {
			assert.match(e.message, /40\.0/); assert.match(e.message, /6\.8/); assert.match(e.message, /Вырезать сегмент/); return true;
		});
		assert.equal(h.requests.length, 0);
		t.ok();
	}

	// Машина целиком: два pending, poll из run.js, externalOnly при скачивании и jobs после шага.
	{
		const reports = [];
		const calls = [];
		let polls = 0;
		const invoke = async (command, args) => {
			if (command === 'vault_report_usage') { reports.push(args); return { recorded: 1, duplicate: 0, unknown: [], unpriced: [], noRate: [] }; }
			assert.equal(command, 'vault_service_request');
			calls.push(args);
			assert.equal(args.taskId, null);
			assert.equal(args.slug, 'heygen');
			assert.equal(args.label, 'main');
			if (args.path === 'https://upload.heygen.com/v1/asset') return response({ id: args.bodyFile.path.includes('clip') ? 'v1' : 'a1' });
			if (args.path === '/v3/lipsyncs') return response({ lipsync_id: 'machine-1' });
			polls++;
			return response(polls < 3 ? { status: polls === 1 ? 'pending' : 'running' } : { status: 'completed', video_url: 'https://cdn.heygen.test/m.mp4', caption_url: 'https://cdn.heygen.test/m.srt', duration: 9 });
		};
		const downloads = [];
		const result = await instant(() => harness.machineRun(t, {
			node: v2.node, run: v2.run, poll: v2.poll,
			execObj: { account: 'main', mode: 'speed', duration: 'audio', import: inputs },
			probe: async (p) => hostInfo(p.includes('clip') ? 10 : 9, p.includes('clip')),
			machine: {
				invoke,
				http: { download: async (url, dest, opts) => { downloads.push([url, dest, opts.externalOnly]); return 1; } },
			},
		}));
		expectEqual(`${ID}: машина, ошибка`, result.error, null);
		assert.equal(polls, 3);
		assert.equal(result.output.length, 1);
		assert.deepEqual(downloads.map((d) => d[2]), [true, true]);
		assert.equal(reports.length, 1);
		assert.equal(reports[0].jobs[0].job, 'job:machine-1');
		assert.match(reports[0].runId, /^plugin:/);
		assert.equal(reports[0].taskId, null);
		assert.ok(!JSON.stringify([...calls, ...reports]).includes('X-Api-Key'));
		t.ok();
	}

	// «Стоп» во время паузы не ждёт 15 секунд и не зовёт poll.
	{
		const controller = new AbortController();
		let pollCalls = 0;
		const invoke = async (_command, args) => {
			if (args.path === 'https://upload.heygen.com/v1/asset') return response({ id: 'a' });
			return response({ lipsync_id: 'stop-1' });
		};
		const running = harness.machineRun(t, {
			node: v2.node, run: v2.run, poll: async () => { pollCalls++; return { text: [] }; },
			execObj: { account: 'main', mode: 'speed', duration: 'audio', import: inputs },
			probe: async (p) => hostInfo(p.includes('clip') ? 10 : 9, p.includes('clip')),
			machine: { signal: controller.signal, invoke, http: { download: async () => 1 } },
		});
		setTimeout(() => controller.abort(), 20);
		const result = await running;
		assert.match(result.error ?? '', /Остановлено/);
		assert.equal(pollCalls, 0);
		t.ok();
	}

	// Гейт задачи с сайта читает сырой node.json v2 (data.node), а не только ui.json v1.
	{
		const gate = await t.loadTs('src/PROCESSING/utils/vendorAccountsGate.ts', 'heygen-gate');
		const oldWindow = globalThis.window;
		globalThis.window = {
				tauriAPI: { invoke: async () => [{ plugin_id: ID, plugin_version: manifest.version, data: { apiVersion: 2, node: v2.node } }] },
				__TAURI_INTERNALS__: { invoke: async (command) => command === 'vault_list' ? [] : { issued: [], fresh: [], unavailable: [], revoked: [], services: [] } },
			};
		try {
			const required = await gate.collectRequiredAccountsFromPayload({ processingQueue: ['main', 'n1'], n1: { pluginId: ID, pluginVersion: manifest.version, account: '  main  ', nodeLabel: 'Липсинк' } });
			expectEqual(`${ID}: гейт v2`, required, [{ slug: 'heygen', label: 'main', node: 'Липсинк' }]);
			const empty = await gate.collectRequiredAccountsFromPayload({ processingQueue: ['main', 'n1'], n1: { pluginId: ID, pluginVersion: manifest.version, account: '', nodeLabel: 'Липсинк' } });
			const problems = await gate.checkRequiredAccounts(empty, 'task-gate');
			assert.equal(problems[0]?.reason, 'not-selected');
			assert.match(gate.describeProblem(problems[0]), /Липсинк.*heygen/);
		} finally {
			if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
		}
	}

	// Под задачей хозяин передаёт taskId и в запрос, и в отчёт; локальный runId не подмешивается.
	{
		const seen = [];
		const reports = [];
		const result = await instant(() => harness.machineRun(t, {
			node: v2.node, run: v2.run, poll: v2.poll,
			execObj: { account: 'main', mode: 'speed', duration: 'audio', import: inputs },
			description: harness.machineDescription({ dbItemId: 'task-vault' }),
			probe: async (p) => hostInfo(p.includes('clip') ? 10 : 9, p.includes('clip')),
			machine: {
				invoke: async (command, args) => {
					if (command === 'vault_report_usage') { reports.push(args); return { recorded: 1, duplicate: 0, unknown: [], unpriced: [], noRate: [] }; }
					seen.push(args);
					if (args.path === 'https://upload.heygen.com/v1/asset') return response({ id: 'asset' });
					if (args.path === '/v3/lipsyncs') return response({ lipsync_id: 'task-job' });
					return response({ status: 'completed', video_url: 'https://cdn.heygen.test/task.mp4', duration: 9 });
				},
				http: { download: async () => 1 },
			},
		}));
		assert.equal(result.error, null);
		assert.ok(seen.length > 0 && seen.every((args) => args.taskId === 'task-vault'));
		assert.equal(reports[0].taskId, 'task-vault');
		assert.equal(reports[0].runId, null);
		t.ok();
	}

	// Настоящий runTask: даже ранняя ошибка проходит внешний finally и стирает копии задачи.
	{
		const oldWindow = globalThis.window;
		const ipc = [];
		globalThis.window = {
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: 'test' }, currentWebview: { label: 'test' } },
				invoke: async (command, args) => {
					ipc.push([command, args]);
					if (command === 'vault_forget_task') return 1;
					throw new Error(`неожиданный IPC ${command}`);
				},
				transformCallback: () => 1,
				unregisterCallback: () => {},
			},
			tauriAPI: { invoke: async () => [] },
			addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true,
		};
		try {
			const worker = await t.loadTs('src/PROCESSING/remoteWorker/runTask.ts', 'heygen-runTask');
			const outcome = await worker.runTask(
				{ taskId: 'task-vault', projectId: 'p', payload: { kind: 'unknown' } },
				{ progress: async () => {} }, new AbortController().signal, () => {},
			);
			assert.equal(outcome.status, 'error');
			assert.deepEqual(ipc, [['vault_forget_task', { taskId: 'task-vault' }]]);
			t.ok();
		} finally {
			if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
		}
	}

}
