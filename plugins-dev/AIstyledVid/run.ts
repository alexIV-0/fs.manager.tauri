// AIstyledVid 0.3 — исполнение (формат v2, только машина). AI-стилизация видео через
// api.video-transformer.tsp.ai: upload → polling (неизвестные статусы ждём, сетевые сбои
// опроса — тоже) → скачивание самого свежего файла по дате в URL. Retry — как у 0.2.
// HTTP — http программы; ensureServiceAlive/attemptsExhaustedError — kit/utils/onlineService.
//
// Папка результата — хозяин (`ctx.output`; имя из маски не используется, как и у 0.2):
// файл всегда «AI_<имя исходника><расширение из URL или исходника>». Стороны кадра —
// ctx.ffmpeg.probe (с учётом поворота, как displayWidth/displayHeight у 0.2).
//
// Отличия от 0.2 (сверяет scripts/plugin-cases/AIstyledVid.mjs):
//   - длительность со СВЯЗИ теперь учитывается: хозяин разбирает таймкод в секунды
//     (у 0.2 связь в import.finalDuration код не читал — работала только своя);
//     строка «00:00:10» — 10 секунд, у 0.2 такое значение игнорировалось;
//   - строка статуса — `<infoText>: [AIstyledVid] <имя>` одной строкой;
//   - в тексте неудачи нет description.curItem (в run v2 не приходит);
//   - папку результата создаёт хозяин; временная папка шага — тоже он.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { attemptsExhaustedError, ensureServiceAlive } from '../../kit/utils/onlineService';

const BASE_URL = 'https://api.video-transformer.tsp.ai';
const UPLOAD_URL = `${BASE_URL}/api/job/add`;
const STATUS_URL_BASE = `${BASE_URL}/api/job/`;
const POLL_INTERVAL_MS = 5000;
const TARGET_FPS = 16;
const MAX_ATTEMPTS = 3;

// Сервер шлёт: queued / в очереди / started / finish (+ страховочные синонимы).
const DONE_STATUSES = new Set(['finish', 'finished', 'completed', 'complete', 'done', 'success', 'succeeded']);
const FAIL_STATUSES = new Set(['failed', 'failure', 'error', 'errored', 'cancelled', 'canceled']);
const PROGRESS_STATUSES = new Set([
	'queued',
	'pending',
	'waiting',
	'в очереди',
	'started',
	'starting',
	'running',
	'processing',
	'in_progress',
	'in-progress',
	'progress',
]);

const FORMAT_RESOLUTION: Record<string, string> = {
	vertical: '480x832',
	horizontal: '832x480',
	square: '512x512',
};

function getFormatType(width: number, height: number): string {
	if (width > height) return 'horizontal';
	if (height > width) return 'vertical';
	return 'square';
}

function getLatestUrl(urls: string[]): string | null {
	if (!Array.isArray(urls) || urls.length === 0) return null;
	let latestUrl: string | null = null;
	let latestTime = 0;
	for (const url of urls) {
		const match = url.match(/(\d{4}-\d{2}-\d{2}-\d{2}h\d{2}m\d{2}s)/);
		if (!match) continue;
		const iso = match[1].replace(/(\d{4})-(\d{2})-(\d{2})-(\d{2})h(\d{2})m(\d{2})s/, '$1-$2-$3T$4:$5:$6');
		const time = new Date(iso).getTime();
		if (time > latestTime) {
			latestTime = time;
			latestUrl = url;
		}
	}
	return latestUrl;
}

/** Тот же путь с другим именем файла (делитель сохраняется). */
function withName(p: string, name: string): string {
	return p.slice(0, p.length - baseName(p).length) + name;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { http } = ctx.machine;
	const finalFile: string[] = [];

	const inputFiles = inputs.inputFile ?? [];
	if (inputFiles.length === 0) throw new Error('inputFile is empty — подключи видео файл');

	const configName: string = (typeof params.modelName === 'string' && params.modelName.trim()) || 'default_video_generation_config';

	// Сервис выключен — сразу ошибка этой ноды, до загрузки файлов.
	await ensureServiceAlive(http, 'AIstyledVid', BASE_URL);

	for (const videoFile of inputFiles) {
		ctx.signal.throwIfAborted();
		ctx.progress(baseName(videoFile));

		const info = await ctx.ffmpeg.probe(videoFile);
		// Стороны кадра с учётом поворота — probe договора их уже развернул.
		const formatType = getFormatType(info.width, info.height);
		const resolution = FORMAT_RESOLUTION[formatType];

		const durationSec = typeof params.finalDuration === 'number' && params.finalDuration > 0 ? params.finalDuration : info.durationSec;
		const videoLength = Math.round(durationSec * TARGET_FPS) + 1;

		ctx.log('info', `📐 Format: ${formatType} → ${resolution}, duration: ${durationSec.toFixed(2)}s → ${videoLength} frames`);

		// Имя из маски не используется (как 0.2) — нужна только папка; её создаёт хозяин.
		const targetDir = withName(await ctx.output({ ext: '.mp4', from: videoFile }), '');

		const resultPath = await styleVideo({ videoFile, configName, resolution, videoLength, targetDir }, ctx);

		if (!resultPath) throw new Error(`AIstyledVid — не удалось обработать: ${baseName(videoFile)}`);
		finalFile.push(resultPath);
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { video: finalFile };
});

async function styleVideo(
	opts: { videoFile: string; configName: string; resolution: string; videoLength: number; targetDir: string },
	ctx: MachineContext,
): Promise<string | null> {
	const { http } = ctx.machine;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		ctx.log('info', `🚀 AIstyledVid attempt ${attempt}/${MAX_ATTEMPTS}: ${baseName(opts.videoFile)}`);
		ctx.log('info', `🌐 POST ${UPLOAD_URL}`);

		let jobId: string;
		try {
			const res = await http.upload(UPLOAD_URL, {
				files: [{ field: 'video_file', path: opts.videoFile, mime: 'video/mp4', filename: baseName(opts.videoFile) }],
				fields: [
					{ field: 'config_name', value: opts.configName },
					{ field: 'config_overrides', value: JSON.stringify({ resolution: opts.resolution, video_length: opts.videoLength }) },
				],
			});

			if (!res.ok) throw new Error(`Upload error ${res.status}: ${res.body.slice(0, 500)}`);

			let jobData: any;
			try {
				jobData = JSON.parse(res.body);
			} catch {
				throw new Error(`Invalid JSON from upload: ${res.body.slice(0, 500)}`);
			}

			const extractedId = jobData?.job_id ?? jobData?.jobId ?? jobData?.id ?? jobData?.task_id ?? jobData?.taskId;
			if (!extractedId) throw new Error(`No job_id in response: ${res.body.slice(0, 500)}`);
			jobId = String(extractedId);
			ctx.log('info', `📦 Job accepted: ${jobId}`);
		} catch (err: any) {
			ctx.log('info', `❌ Upload failed: ${err.message}`);
			if (attempt < MAX_ATTEMPTS) {
				ctx.log('info', '🔁 Retrying upload...');
				continue;
			}
			// Не return null: иначе настоящая причина (сервис упал) теряется в «не удалось обработать».
			throw attemptsExhaustedError('AIstyledVid', MAX_ATTEMPTS, err);
		}

		try {
			const resultUrls = await pollJobStatus(jobId, ctx);
			const latestUrl = getLatestUrl(resultUrls);
			if (!latestUrl) throw new Error('Result file URL not found in job result');

			const urlPath = (() => {
				try {
					return new URL(latestUrl).pathname;
				} catch {
					return latestUrl;
				}
			})();
			const ext = extName(urlPath) || extName(opts.videoFile) || '.mp4';
			const finalName = `AI_${baseName(opts.videoFile, extName(opts.videoFile))}${ext}`;
			const finalPath = `${opts.targetDir}${finalName}`;

			ctx.log('info', `⬇️ Downloading: ${latestUrl}`);
			await http.download(latestUrl, finalPath);
			ctx.log('info', `✅ Saved: ${finalPath}`);
			return finalPath;
		} catch (err: any) {
			ctx.log('info', `❌ Job [${jobId}] failed: ${err.message}`);
			if (attempt < MAX_ATTEMPTS) {
				ctx.log('info', `🔁 Re-uploading for retry ${attempt + 1}/${MAX_ATTEMPTS}...`);
				continue;
			}
			throw attemptsExhaustedError('AIstyledVid', MAX_ATTEMPTS, err);
		}
	}

	return null;
}

async function pollJobStatus(jobId: string, ctx: MachineContext): Promise<string[]> {
	const { http } = ctx.machine;
	const statusUrl = `${STATUS_URL_BASE}${jobId}/status`;
	let lastStatus = '';

	while (true) {
		ctx.signal.throwIfAborted();
		await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

		let res: Awaited<ReturnType<typeof http.fetch>>;
		try {
			res = await http.fetch(statusUrl, { headers: [['Accept', 'application/json']] });
		} catch (err: any) {
			// Transient network error — keep polling, do not abort the job.
			ctx.log('info', `⚠️ Network error polling [${jobId}]: ${err.message}, retrying...`);
			continue;
		}

		// 5xx и временные 4xx (например, 404 пока задача ещё не зарегистрирована) — продолжаем опрос.
		if (!res.ok) {
			ctx.log('info', `⚠️ Status HTTP ${res.status} for [${jobId}], retrying... body: ${res.body.slice(0, 200)}`);
			continue;
		}

		let statusData: any;
		try {
			statusData = JSON.parse(res.body);
		} catch {
			ctx.log('info', `⚠️ Failed to parse status response, retrying... body: ${res.body.slice(0, 200)}`);
			continue;
		}

		const rawStatus: string | undefined = statusData?.status ?? statusData?.state ?? statusData?.job_status;
		const status = (rawStatus ?? '').toString().trim().toLowerCase();

		if (status !== lastStatus) {
			ctx.log('info', `🔄 Job [${jobId}] status: ${status || '(empty)'}`);
			lastStatus = status;
		}

		if (DONE_STATUSES.has(status)) {
			const result = statusData?.result ?? statusData?.results ?? statusData?.urls ?? statusData?.output;
			if (!result) throw new Error(`Result is empty after job completion. Body: ${res.body.slice(0, 500)}`);
			return Array.isArray(result) ? result : [result];
		}
		if (FAIL_STATUSES.has(status)) {
			throw new Error(`Job failed: ${statusData?.error || statusData?.message || res.body.slice(0, 300)}`);
		}
		if (!status || (!PROGRESS_STATUSES.has(status) && !DONE_STATUSES.has(status))) {
			// Незнакомый статус — не падаем, просто продолжаем ждать (вдруг сервер добавил новое состояние).
			ctx.log('info', `ℹ️ Unknown status "${status}" for [${jobId}], keep polling...`);
		}
	}
}
