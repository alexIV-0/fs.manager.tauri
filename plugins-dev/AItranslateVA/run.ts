// AItranslateVA 0.3 — исполнение (формат v2, только машина). AI-дубляж видео/аудио:
// список языков сервиса → submit на каждый язык → polling → скачивание (видео или только
// звук — по ответу и входу), retry — как у 0.2. Список языков кэшируется на модуль (как 0.2).
// HTTP — http программы; ensureServiceAlive/attemptsExhaustedError — kit/utils/onlineService.
//
// Путь результата — хозяин: ctx.output({ ext, from, vars: { ISO: code, language: name } }).
// $ISO/$language раскрываются как временные алиасы пути (остальные токены — strict);
// если маски языка в частях «Куда сохранить» нет — к имени добавляется _<ISO>, как у 0.2.
// Строки статуса, журнал и тексты ошибок — прежние (infoText/curItem — в ctx.description).
//
// Отличия от 0.2 (сверяет scripts/plugin-cases/AItranslateVA.mjs):
//   - пустое «Куда сохранить»: запасное имя «$clearName ($random(3))» вместо
//     «$fileName ($random(3))» — базой становится чистое имя элемента, а не входа;
//   - $ISO/$language подставляются ДО остальных масок (алиасы хозяина), у 0.2 — после;
//     на обычных масках результат тот же;
//   - $ISO/$language ВОССТАНОВЛЕНЫ: у собранной 0.2 (strict в createPathForFileByPattern)
//     они падали с «нераскрытые маски $ISO…», 0.3 раскрывает их через vars;
//     сторонние незнакомые токены ($nope) — strict-ошибка у обеих линий;
//   - папку результата создаёт хозяин; временная папка шага — тоже он.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { attemptsExhaustedError, ensureServiceAlive } from '../../kit/utils/onlineService';

const BASE_URL = 'https://ai-video-parse-xiprk.ondigitalocean.app';
const SUBMIT_URL = `${BASE_URL}/api/dubbing/submit`;
const STATUS_URL_BASE = `${BASE_URL}/api/dubbing/status/`;
const DOWNLOAD_VIDEO_URL_BASE = `${BASE_URL}/api/dubbing/download/`;
const DOWNLOAD_AUDIO_URL_BASE = `${BASE_URL}/api/dubbing/download-audio/`;
const LANGUAGES_URL = `${BASE_URL}/api/dubbing/languages`;
const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 5000;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|aac|flac)$/i;

type LangMap = Record<string, string>;
let languagesCache: LangMap | null = null;

/** Тот же путь с другим именем файла (делитель сохраняется). */
function withName(p: string, name: string): string {
	return p.slice(0, p.length - baseName(p).length) + name;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { http, sendToMW } = ctx.machine;
	const description = ctx.description;
	const finalFile: string[] = [];

	const inputFiles = inputs.inputFile ?? [];
	if (inputFiles.length === 0) throw new Error('inputFile is empty — подключи видео/аудио файл');

	const targetLangNames: string[] = Array.isArray(params.translateLang)
		? params.translateLang.filter((l): l is string => typeof l === 'string')
		: [];
	if (targetLangNames.length === 0) throw new Error('translateLang is empty — выбери хотя бы один язык');

	const sourceLangRaw: string = typeof params.sourceLang === 'string' ? params.sourceLang : 'auto';
	const numSpeakers: number = typeof params.numSpeakers === 'number' && Number.isFinite(params.numSpeakers) ? Number(params.numSpeakers) : 0;
	const dropBg: boolean = params.dropBackgroundAudio === true;

	// Сервис выключен — сразу ошибка этой ноды, до загрузки файлов.
	await ensureServiceAlive(http, 'AItranslateVA', BASE_URL);

	const langMap = await getLanguagesMap(ctx);
	const targetLangs = targetLangNames.map((name) => {
		const code = langMap[name];
		if (!code) throw new Error(`Неизвестный язык: ${name}`);
		return { name, code };
	});
	const sourceLangCode = sourceLangRaw === 'auto' || !sourceLangRaw ? 'auto' : langMap[sourceLangRaw] || 'auto';

	const parts = Array.isArray(params.targetPath) ? params.targetPath.filter((s): s is string => typeof s === 'string') : [];
	const maskHasLangToken = parts.some((p) => /\$ISO|\$language/.test(p));

	for (const videoFile of inputFiles) {
		ctx.signal.throwIfAborted();
		const isAudioInput = AUDIO_EXT_RE.test(videoFile);
		const expectedExt = isAudioInput ? '.mp3' : '.mp4';

		for (const lang of targetLangs) {
			sendToMW('statusbar', {
				text: `${description.infoText}: [AItranslateVA → ${lang.name}]\n ${baseName(videoFile)}`,
			});

			// Маски языка — алиасами этого результата; остальное — strict, как у движка.
			let targetFilePath = await ctx.output({
				ext: expectedExt,
				from: videoFile,
				vars: { ISO: lang.code, language: lang.name },
			});
			if (!maskHasLangToken) {
				const ext = extName(targetFilePath);
				targetFilePath = withName(targetFilePath, `${baseName(targetFilePath, ext)}_${lang.code}${ext}`);
			}

			const ok = await dubWithRetry(
				{ videoFile, targetLangCode: lang.code, sourceLangCode, numSpeakers, dropBg, isAudioInput, targetFilePath },
				ctx,
			);

			if (!ok) {
				throw new Error(`${description.curItem} — не удалось перевести ${baseName(videoFile)} → ${lang.name}`);
			}
			finalFile.push(targetFilePath);
		}
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { translated: finalFile };
});

async function dubWithRetry(
	opts: {
		videoFile: string;
		targetLangCode: string;
		sourceLangCode: string;
		numSpeakers: number;
		dropBg: boolean;
		isAudioInput: boolean;
		targetFilePath: string;
	},
	ctx: MachineContext,
): Promise<boolean> {
	const { http } = ctx.machine;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		try {
			ctx.log('info', `🚀 Dubbing attempt ${attempt}/${MAX_ATTEMPTS}: ${baseName(opts.videoFile)} → ${opts.targetLangCode}`);

			const mime = opts.isAudioInput ? 'audio/mpeg' : 'video/mp4';
			ctx.log('info', `🌐 POST ${SUBMIT_URL}`);

			const res = await http.upload(SUBMIT_URL, {
				files: [{ field: 'video', path: opts.videoFile, mime, filename: baseName(opts.videoFile) }],
				fields: [
					{ field: 'target_language', value: opts.targetLangCode },
					{ field: 'source_language', value: opts.sourceLangCode },
					{ field: 'num_speakers', value: String(opts.numSpeakers) },
					{ field: 'drop_background_audio', value: String(opts.dropBg) },
				],
			});

			if (!res.ok) throw new Error(`Submit error ${res.status}: ${res.body}`);

			let jobData: any;
			try {
				jobData = JSON.parse(res.body);
			} catch {
				throw new Error(`Invalid JSON from submit: ${res.body.slice(0, 200)}`);
			}

			if (!jobData.job_id) throw new Error(`No job_id in response: ${res.body}`);

			const jobId: number = jobData.job_id;
			ctx.log('info', `📦 Job accepted: ${jobId} (rq=${jobData.rq_job_id})`);

			const finalStatus = await pollDubbingStatus(jobId, ctx);

			const isAudioOnly = finalStatus.is_audio_only === true || opts.isAudioInput;
			const downloadUrl = (isAudioOnly ? DOWNLOAD_AUDIO_URL_BASE : DOWNLOAD_VIDEO_URL_BASE) + jobId;

			ctx.log('info', `⬇️ GET ${downloadUrl}`);
			await http.download(downloadUrl, opts.targetFilePath);

			ctx.log('info', `✅ Saved: ${opts.targetFilePath}`);
			return true;
		} catch (err: any) {
			ctx.log('info', `❌ Attempt ${attempt} failed: ${err.message}`);
			// Не return null: иначе настоящая причина (сервис упал) теряется в «не удалось обработать».
			if (attempt >= MAX_ATTEMPTS) throw attemptsExhaustedError('AItranslateVA', MAX_ATTEMPTS, err);
			ctx.log('info', '🔁 Retrying...');
			await new Promise((r) => setTimeout(r, 3000));
		}
	}
	return false;
}

async function pollDubbingStatus(jobId: number, ctx: MachineContext): Promise<{ is_audio_only?: boolean; status?: string }> {
	const { http } = ctx.machine;
	const statusUrl = `${STATUS_URL_BASE}${jobId}`;
	let lastStatus = '';
	while (true) {
		ctx.signal.throwIfAborted();
		await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

		const res = await http.fetch(statusUrl, { headers: [['Accept', 'application/json']] });

		let statusData: any;
		try {
			statusData = JSON.parse(res.body);
		} catch {
			ctx.log('info', '⚠️ Failed to parse status response, retrying...');
			continue;
		}

		const status: string = (statusData.status || '').toLowerCase();
		if (status !== lastStatus) {
			ctx.log('info', `🔄 Job [${jobId}] status: ${status || 'unknown'}`);
			lastStatus = status;
		}

		if (status === 'success' || status === 'completed' || status === 'done' || status === 'finished') {
			return statusData;
		}
		if (status === 'failure' || status === 'failed' || status === 'error') {
			throw new Error(`Job failed: ${statusData.error_message || statusData.error || 'Unknown error'}`);
		}
	}
}

async function getLanguagesMap(ctx: MachineContext): Promise<LangMap> {
	const { http } = ctx.machine;
	if (languagesCache) return languagesCache;

	const res = await http.fetch(LANGUAGES_URL, { headers: [['Accept', 'application/json']] });
	if (!res.ok) throw new Error(`Languages fetch error ${res.status}`);

	let data: any;
	try {
		data = JSON.parse(res.body);
	} catch {
		throw new Error(`Invalid JSON from languages: ${res.body.slice(0, 200)}`);
	}

	const map: LangMap = {};
	for (const item of data.languages ?? []) {
		if (item?.name && item?.code) map[item.name] = item.code;
	}
	if (Object.keys(map).length === 0) throw new Error('Languages list is empty');
	languagesCache = map;
	return map;
}
