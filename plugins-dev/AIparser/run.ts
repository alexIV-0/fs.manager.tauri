// AIparser 0.3 — исполнение (формат v2, только машина). Отправляет файл на AI-сервис
// парсинга (upload → polling), результат — txt-файл или строка, с retry и стоимостью
// от сервиса (`node:siteCost`, costUnit fromSite — как у 0.2).
// HTTP — через http программы (`ctx.machine.http`), запись — через её fs.
// ensureServiceAlive/attemptsExhaustedError — kit/utils/onlineService (перенесено из
// src/Utils/onlineService.ts, там переэкспорт).
//
// Промпт — как у 0.2: связь «inputPrompt» важнее поля; пришёл путь существующего файла —
// читаем его, иначе строка как есть. Без связи — текст поля «inputPromptText».
// Путь результата — хозяин (`ctx.output`, расширение .txt): пустое «Куда сохранить» —
// «$clearName ($random(3))» в рабочей папке, как у 0.2.
//
// Отличия от 0.2 (сверяет scripts/plugin-cases/AIparser.mjs):
//   - строка статуса — `<infoText>: [AIparser] <имя>` одной строкой (у 0.2 — с переводом
//     строки перед именем);
//   - в сообщении о неудачной обработке файла нет `description.curItem` (в run v2 он не
//     приходит) — вместо него id ноды и имя файла;
//   - папку результата создаёт хозяин до запуска (у 0.2 — сама нода); временная папка шага —
//     тоже хозяин;
//   - вход «inputPrompt» принимает любой файл (тип file), у 0.2 — только text/string;
//   - пустая модель: умолчание поля (gemini-pro) подставляет хозяин — у 0.2 пустую строку
//     разбирал код и брал gemini-flash. Непустая модель — как 0.2.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { attemptsExhaustedError, ensureServiceAlive } from '../../kit/utils/onlineService';

const BASE_URL = 'https://ai-video-parse-xiprk.ondigitalocean.app';
const UPLOAD_URL = `${BASE_URL}/api/upload`;
const STATUS_URL_BASE = `${BASE_URL}/api/job_status/`;
const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 5000;

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, http } = ctx.machine;
	const finalFile: string[] = [];

	const inputFiles = inputs.inputFile ?? [];
	if (inputFiles.length === 0) throw new Error('inputFile is empty — подключи видео/аудио файл');

	// Сервис выключен — сразу ошибка этой ноды, до загрузки файлов.
	await ensureServiceAlive(http, 'AIparser', BASE_URL);

	// ── Промпт: linked > existing file > inline text ──────────────────────
	let prompt = '';
	const linkedPrompt = (inputs.inputPrompt ?? [])[0];
	if (linkedPrompt) {
		prompt = (await fs.existsFile(linkedPrompt)) ? await fs.read(linkedPrompt) : linkedPrompt;
	} else if (typeof params.inputPromptText === 'string') {
		prompt = params.inputPromptText;
	}
	if (!prompt.trim()) throw new Error('inputPrompt is empty — укажи промпт');

	const DEFAULT_MODEL = 'gemini-flash';
	const model: string = (typeof params.modelName === 'string' && params.modelName.trim()) || DEFAULT_MODEL;

	const saveAsFile = params.textOrString !== false;

	for (const videoFile of inputFiles) {
		ctx.signal.throwIfAborted();
		ctx.progress(baseName(videoFile));

		if (saveAsFile) {
			// Путь до попыток: папку создаёт хозяин, запись результата — в parseVideoWithRetry.
			const resultPath = await ctx.output({ ext: '.txt', from: videoFile });
			const saved = await parseVideoWithRetry({ videoFile, prompt, model, resultPath }, ctx);
			if (!saved) throw new Error(`AIparser — не удалось обработать: ${baseName(videoFile)}`);
			finalFile.push(saved);
		} else {
			const resultText = await parseVideoToStringWithRetry({ videoFile, prompt, model }, ctx);
			if (resultText === null) throw new Error(`AIparser — не удалось обработать: ${baseName(videoFile)}`);
			finalFile.push(resultText);
		}
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { result: finalFile };
});

async function uploadVideoAndPoll(
	videoFile: string,
	prompt: string,
	model: string,
	ctx: MachineContext,
): Promise<{ result: any; costUsd: number | null }> {
	const { http } = ctx.machine;
	ctx.log('info', `🌐 POST ${UPLOAD_URL}`);

	const res = await http.upload(UPLOAD_URL, {
		files: [{ field: 'video', path: videoFile, mime: 'video/mp4', filename: baseName(videoFile) }],
		fields: [
			{ field: 'model', value: model },
			{ field: 'prompt', value: prompt },
		],
	});

	if (!res.ok) throw new Error(`Upload error ${res.status}: ${res.body}`);

	let jobData: any;
	try {
		jobData = JSON.parse(res.body);
	} catch {
		throw new Error(`Invalid JSON from upload: ${res.body.slice(0, 200)}`);
	}

	if (!jobData.job_id) throw new Error(`No job_id in response: ${res.body}`);

	ctx.log('info', `📦 Job accepted: ${jobData.job_id}`);
	return await pollJobStatus(jobData.job_id, ctx);
}

async function parseVideoWithRetry(
	opts: { videoFile: string; prompt: string; model: string; resultPath: string },
	ctx: MachineContext,
): Promise<string | null> {
	const { fs } = ctx.machine;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		try {
			ctx.log('info', `🚀 AIparser attempt ${attempt}/${MAX_ATTEMPTS}: ${baseName(opts.videoFile)}`);
			const { result: jobResult, costUsd } = await uploadVideoAndPoll(opts.videoFile, opts.prompt, opts.model, ctx);

			const resultStr = typeof jobResult === 'string' ? jobResult : JSON.stringify(jobResult);
			if (resultStr.trimStart().startsWith('<HttpError') || resultStr.trimStart().startsWith('"<HttpError')) {
				throw new Error(`Server returned HttpError: ${resultStr.slice(0, 200)}`);
			}

			await fs.write(opts.resultPath, JSON.stringify(jobResult, null, 2));
			ctx.log('info', `✅ Saved: ${opts.resultPath}`);

			if (costUsd !== null) {
				ctx.machine.sendToMW('node:siteCost', { cost: costUsd } as any);
				ctx.log('info', `💰 Cost: $${costUsd}`);
			}
			return opts.resultPath;
		} catch (err: any) {
			ctx.log('info', `❌ Attempt ${attempt} failed: ${err.message}`);
			// Не return null: иначе настоящая причина (сервис упал) теряется в «не удалось обработать».
			if (attempt >= MAX_ATTEMPTS) throw attemptsExhaustedError('AIparser', MAX_ATTEMPTS, err);
			ctx.log('info', '🔁 Retrying...');
			await new Promise((r) => setTimeout(r, 3000));
		}
	}
	return null;
}

async function parseVideoToStringWithRetry(opts: { videoFile: string; prompt: string; model: string }, ctx: MachineContext): Promise<string | null> {
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		try {
			ctx.log('info', `🚀 AIparser attempt ${attempt}/${MAX_ATTEMPTS}: ${baseName(opts.videoFile)}`);
			const { result: jobResult, costUsd } = await uploadVideoAndPoll(opts.videoFile, opts.prompt, opts.model, ctx);

			const resultStr = typeof jobResult === 'string' ? jobResult : JSON.stringify(jobResult, null, 2);
			if (resultStr.trimStart().startsWith('<HttpError') || resultStr.trimStart().startsWith('"<HttpError')) {
				throw new Error(`Server returned HttpError: ${resultStr.slice(0, 200)}`);
			}

			if (costUsd !== null) {
				ctx.machine.sendToMW('node:siteCost', { cost: costUsd } as any);
				ctx.log('info', `💰 Cost: $${costUsd}`);
			}
			ctx.log('info', '✅ Result ready (string mode)');
			return resultStr;
		} catch (err: any) {
			ctx.log('info', `❌ Attempt ${attempt} failed: ${err.message}`);
			if (attempt >= MAX_ATTEMPTS) throw attemptsExhaustedError('AIparser', MAX_ATTEMPTS, err);
			ctx.log('info', '🔁 Retrying...');
			await new Promise((r) => setTimeout(r, 3000));
		}
	}
	return null;
}

interface JobStatusResult {
	result: any;
	costUsd: number | null;
}

async function pollJobStatus(jobId: string, ctx: MachineContext): Promise<JobStatusResult> {
	const { http } = ctx.machine;
	const statusUrl = `${STATUS_URL_BASE}${jobId}`;
	let lastStatus = '';
	while (true) {
		ctx.signal.throwIfAborted();
		await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

		const res = await http.fetch(statusUrl, { headers: [['Accept', 'application/json']] });

		let statusData: { status: string; result?: any; error_info?: string; cost_usd?: number | null };
		try {
			statusData = JSON.parse(res.body);
		} catch {
			ctx.log('info', '⚠️ Failed to parse status response, retrying...');
			continue;
		}

		const status = statusData.status?.toLowerCase();
		if (status !== lastStatus) {
			ctx.log('info', `🔄 Job [${jobId}] status: ${status}`);
			lastStatus = status;
		}

		if (status === 'completed' || status === 'done' || status === 'success' || status === 'finished') {
			if (!statusData.result) throw new Error('Result is empty after job completion');
			const costUsd = typeof statusData.cost_usd === 'number' ? statusData.cost_usd : null;
			return { result: statusData.result, costUsd };
		}
		if (status === 'failed' || status === 'error') {
			throw new Error(`Job failed: ${statusData.error_info || 'Unknown error'}`);
		}
	}
}
