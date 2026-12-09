// AIrevoicer 0.3 — исполнение (формат v2, только машина). AI-озвучка текста (TTS):
// список голосов → voice_id по имени, POST /revoice → polling → скачивание mp3.
// Построчно — по галочке или когда текст длиннее 9000 символов (как 0.2).
// HTTP — http программы, файлы — её fs; ensureServiceAlive/attemptsExhaustedError — из
// kit/utils/onlineService (перенесено из src/Utils/onlineService.ts).
//
// Путь результата — хозяин (`ctx.output`): базовый путь считается ОДИН раз на вход (как
// 0.2), у построчных файлов к имени добавляется префикс 0001-…, расширение — из имени
// файла ответа сервиса. Для строкового входа маски файла считаются от «revoice.txt»
// (у 0.2 — от `$localFolder/revoice.txt`: на маски имени/расширения это одно и то же).
//
// Отличия от 0.2 (сверяет scripts/plugin-cases/AIrevoicer.mjs):
//   - строка статуса — `<infoText>: [AIrevoicer] <имя файла>|текст` (у 0.2 — без текста);
//   - в сообщениях о неудаче нет description.curItem (в run v2 не приходит);
//   - папку результата создаёт хозяин; временная папка шага — тоже он.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { attemptsExhaustedError, ensureServiceAlive } from '../../kit/utils/onlineService';

const BASE_URL = 'https://ai-video-parse-xiprk.ondigitalocean.app/api';
const REVOICE_URL = `${BASE_URL}/revoice`;
const STATUS_URL_BASE = `${BASE_URL}/revoice/status/`;
const DOWNLOAD_URL_BASE = `${BASE_URL}/download_audio/`;
const VOICES_URL = `${BASE_URL}/voices`;
const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 5000;

/** Тот же путь с другим именем файла (делитель сохраняется). */
function withName(p: string, name: string): string {
	return p.slice(0, p.length - baseName(p).length) + name;
}

/** Число ползунка с умолчанием (как `??` у 0.2, но и для нечисловых значений). */
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, http } = ctx.machine;
	const finalFile: string[] = [];

	const inputValues = inputs.inputFile ?? [];
	if (inputValues.length === 0) throw new Error('inputFile is empty — подключи текст или файл');

	const voiceName = typeof params.voiseId === 'string' ? params.voiseId : '';
	if (!voiceName.trim()) throw new Error('voiseId is empty — укажи имя голоса');

	// Сервис выключен — сразу ошибка этой ноды, до загрузки файлов.
	await ensureServiceAlive(http, 'AIrevoicer', BASE_URL);

	ctx.log('info', `🎙 Получаем voice_id для "${voiceName}"...`);
	const voiceId = await getVoiceIdByName(voiceName, ctx);

	const voiceOpt = {
		voice_id: voiceId,
		convert_timestamps: params.convertTimeStamp === true,
		stability: num(params.stability, 0.5),
		speed: num(params.speed, 1.0),
		style: num(params.style, 0.0),
		use_speaker_boost: params.useSpeakerBoost === true,
		timing_mode: 'ffmpeg',
		tts_model: params.voiceModel,
	};

	ctx.log('info', `🔎 inputValues: count=${inputValues.length}, splitByLines raw=${JSON.stringify(params.splitByLines ?? false)}`);

	for (const inputValue of inputValues) {
		ctx.signal.throwIfAborted();

		const isFile = inputValue.length > 0 && (await fs.existsFile(inputValue));
		const textContent = isFile ? await fs.read(inputValue) : inputValue;
		ctx.progress(isFile ? baseName(inputValue) : 'текст');

		ctx.log('info', `📥 inputValue (isFile=${isFile}, len=${textContent.length})`);

		const sourceRef = isFile ? inputValue : 'revoice.txt';

		// Базовый путь — один раз на вход: у построчных результатов общие папка и имя.
		const baseOut = await ctx.output({ ext: '.mp3', from: sourceRef });
		const targetDir = withName(baseOut, '');
		const targetBaseName = baseName(baseOut, extName(baseOut));

		const splitByLines = params.splitByLines === true || textContent.length > 9000;
		ctx.log('info', `⚙️ splitByLines resolved=${splitByLines} (flag=${params.splitByLines === true}, len>9000=${textContent.length > 9000})`);

		if (splitByLines) {
			const rawLines = textContent.split(/\n/);
			const cleanLines = rawLines.filter((l: string) => l.trim().length > 0);

			ctx.log('info', `✂️ split: rawLines=${rawLines.length}, cleanLines=${cleanLines.length}`);

			for (let i = 0; i < cleanLines.length; i++) {
				const line = cleanLines[i];
				const prefix = ('000' + (i + 1)).slice(-4) + '-';
				ctx.log('info', `📝 Строка ${i + 1}/${cleanLines.length} (len=${line.length})`);

				const resultPath = await revoiceWithRetry({ text: line, targetDir, targetBaseName: prefix + targetBaseName, voiceOpt }, ctx);
				if (!resultPath) throw new Error(`AIrevoicer — не удалось обработать строку ${i + 1}`);
				finalFile.push(resultPath);
			}
		} else {
			ctx.log('info', `📤 Отправка одним куском (len=${textContent.length})`);

			const resultPath = await revoiceWithRetry({ text: textContent, targetDir, targetBaseName, voiceOpt }, ctx);
			if (!resultPath) throw new Error('AIrevoicer — не удалось обработать');
			finalFile.push(resultPath);
		}
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { audio: finalFile };
});

async function revoiceWithRetry(
	opts: { text: string; targetDir: string; targetBaseName: string; voiceOpt: Record<string, any> },
	ctx: MachineContext,
): Promise<string | null> {
	const { http } = ctx.machine;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		try {
			ctx.log('info', `🚀 Revoice attempt ${attempt}/${MAX_ATTEMPTS}`);

			const res = await http.fetch(REVOICE_URL, {
				method: 'POST',
				headers: [
					['Content-Type', 'application/json'],
					['Accept', 'application/json'],
				],
				body: JSON.stringify({ text: opts.text, ...opts.voiceOpt }),
			});

			if (!res.ok) throw new Error(`Upload error ${res.status}: ${res.body}`);

			let jobData: any;
			try {
				jobData = JSON.parse(res.body);
			} catch {
				throw new Error(`Invalid JSON from revoice: ${res.body.slice(0, 200)}`);
			}

			if (!jobData.job_id) throw new Error(`No job_id in response: ${res.body}`);

			const jobId: string = jobData.job_id;
			ctx.log('info', `📦 Job accepted: ${jobId}`);

			const outputFilename = await pollRevoiceStatus(jobId, ctx);
			const resultPath = `${opts.targetDir}${opts.targetBaseName}${extName(outputFilename)}`;

			ctx.log('info', `⬇️ Скачиваем: ${outputFilename}`);
			await http.download(`${DOWNLOAD_URL_BASE}${outputFilename}`, resultPath);

			ctx.log('info', `✅ Saved: ${resultPath}`);
			return resultPath;
		} catch (err: any) {
			ctx.log('info', `❌ Attempt ${attempt} failed: ${err.message}`);
			// Не return null: иначе настоящая причина (сервис упал) теряется в «не удалось обработать».
			if (attempt >= MAX_ATTEMPTS) throw attemptsExhaustedError('AIrevoicer', MAX_ATTEMPTS, err);
			ctx.log('info', '🔁 Retrying...');
			await new Promise((r) => setTimeout(r, 3000));
		}
	}
	return null;
}

async function pollRevoiceStatus(jobId: string, ctx: MachineContext): Promise<string> {
	const { http } = ctx.machine;
	const statusUrl = `${STATUS_URL_BASE}${jobId}`;
	while (true) {
		ctx.signal.throwIfAborted();
		await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

		const res = await http.fetch(statusUrl, { headers: [['Accept', 'application/json']] });

		let statusData: { status: string; output_filename?: string; error?: string };
		try {
			statusData = JSON.parse(res.body);
		} catch {
			ctx.log('info', '⚠️ Failed to parse status response, retrying...');
			continue;
		}

		const status = statusData.status?.toLowerCase();
		ctx.log('info', `🔄 Job [${jobId}] status: ${status}`);

		if (status === 'success' || status === 'completed' || status === 'done' || status === 'finished') {
			if (!statusData.output_filename) throw new Error('output_filename is missing after job completion');
			return statusData.output_filename;
		}
		if (status === 'failed' || status === 'error' || status === 'failure') {
			throw new Error(`Job failed: ${statusData.error || 'Unknown error'}`);
		}
	}
}

async function getVoiceIdByName(name: string, ctx: MachineContext): Promise<string> {
	const { http } = ctx.machine;
	const res = await http.fetch(VOICES_URL, {
		method: 'GET',
		headers: [['Accept', 'application/json']],
	});
	if (!res.ok) throw new Error(`Voices fetch error ${res.status}`);

	let data: any;
	try {
		data = JSON.parse(res.body);
	} catch {
		throw new Error(`Invalid JSON from voices: ${res.body.slice(0, 200)}`);
	}

	const voice = data.voices?.find((v: any) => v.name === name);
	if (!voice) throw new Error(`Голос с именем "${name}" не найден`);
	ctx.log('info', `🎤 Voice "${name}" → id: ${voice.voice_id}`);
	return voice.voice_id;
}
