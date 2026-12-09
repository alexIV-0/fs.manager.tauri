// heygenLipsync 0.1 — исполнение: HeyGen-липсинк через хозяина (ctx.services,
// openspec/changes/add-plugin-service-calls, design Д8). Ключ плагин не видит: хозяин
// подставляет его по учётке (`params.account`) и пускает запрос только на адреса HeyGen.
//
// Ход работы — как у встроенной ноды сайта (innovation-hub lib/playground/heygen/adapter.ts,
// `heygenLipsync`):
//   1. сверка длин до отправки (HeyGen отклоняет пару с разницей больше 15 %);
//   2. видео и аудио — ассетами HeyGen (`POST https://upload.heygen.com/v1/asset`, тело — файл):
//      у машины нет ссылки на хранилище, а одна дорога на обоих хозяевах проще сверять;
//   3. `POST /v3/lipsyncs` — тело как у встроенной ноды, отличаются только адреса файлов;
//   4. ответ «в работе» с номером `lipsync:<id>`, дальше — `poll`: `GET /v3/lipsyncs/{id}`
//      `pending` → `running` → `completed` (ссылки на видео и SRT) | `failed`;
//   5. готовое — скачивание по ссылкам HeyGen (`ctx.services.download`), номер работы `job:<id>`
//      уходит в учёт (`ctx.services.billing`) с моделью и длительностью.

import type { RunInputs, RunOutputs, RunParams, RunResult, SiteContext } from '../../kit/plugin/contract';
import { defineRun, definePoll } from '../../kit/plugin/define';
import type node from './node';

/** HeyGen отклоняет пару с разницей длин больше 15 % (`duration_mismatch`), считая от видео. */
const LIPSYNC_TOLERANCE = 0.15;
/** Через сколько спрашивать HeyGen снова. Уведомление сервиса на сайте будит раньше. */
const POLL_AFTER_SEC = 15;

const first = (inputs: RunInputs, port: string): string | null => (inputs[port] ?? [])[0] ?? null;
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const mode = (params: RunParams) => (params.mode === 'precision' ? 'precision' : 'speed');
const lipsyncModel = (params: RunParams) => (mode(params) === 'precision' ? 'Lipsync · precision' : 'Lipsync · speed');
const account = (params: RunParams): string => {
	const value = typeof params.account === 'string' ? params.account.trim() : '';
	if (!value) throw new Error('Выберите учётку HeyGen');
	return value;
};

const MIME: Record<string, string> = {
	mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
	mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
};
const mimeOf = (p: string, fallback: string) => MIME[baseName(p).split('.').pop()?.toLowerCase() ?? ''] ?? fallback;

/** Текст ошибки HeyGen: `error.message`, `error`, `message` — что есть. */
function heygenError(status: number, body: unknown): string {
	if (status === 401) return 'HeyGen: ключ не принят';
	const b = (body ?? {}) as { error?: unknown; message?: unknown };
	const error = b.error as { message?: unknown } | string | undefined;
	const text = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : typeof b.message === 'string' ? b.message : '';
	return text || `HeyGen ${status}`;
}

/** `data` ответа HeyGen; не 2xx — ошибка с текстом сервиса. */
async function heygen(ctx: SiteContext, acc: string, req: Parameters<SiteContext['services']['request']>[1]): Promise<Record<string, unknown>> {
	const res = await ctx.services.request(acc, req);
	if (res.status < 200 || res.status >= 300) throw new Error(heygenError(res.status, res.json));
	const data = (res.json as { data?: unknown } | null)?.data;
	return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

/** Сверка длин до HeyGen (как `checkLipsyncLengths`); длины не узнали — решает HeyGen. */
async function checkLengths(ctx: SiteContext, video: string, audio: string): Promise<void> {
	const [v, a] = await Promise.all([ctx.ffmpeg.probe(video).catch(() => null), ctx.ffmpeg.probe(audio).catch(() => null)]);
	const videoSec = v?.durationSec ?? 0;
	const audioSec = a?.durationSec ?? 0;
	if (!videoSec || !audioSec || Math.abs(videoSec - audioSec) <= videoSec * LIPSYNC_TOLERANCE) return;
	const lengths = `Видео ${videoSec.toFixed(1)} с, аудио ${audioSec.toFixed(1)} с — HeyGen принимает разницу не больше 15 %.`;
	throw new Error(
		audioSec > videoSec
			? `${lengths} Нужно видео длиннее или аудио короче.`
			: `${lengths} Вырежьте из видео сегмент длиной в аудио нодой «Вырезать сегмент».`,
	);
}

/** Файл → ассет HeyGen. Ссылка ассета — тем же видом, что у встроенной ноды (`type: url`). */
async function asset(ctx: SiteContext, acc: string, file: string, fallbackMime: string): Promise<Record<string, unknown>> {
	const data = await heygen(ctx, acc, {
		method: 'POST',
		path: 'https://upload.heygen.com/v1/asset',
		bodyFile: { path: file, contentType: mimeOf(file, fallbackMime) },
	});
	if (typeof data.url === 'string' && data.url) return { type: 'url', url: data.url };
	if (typeof data.id === 'string' && data.id) return { type: 'asset', asset_id: data.id };
	throw new Error(`HeyGen не принял файл «${baseName(file)}»`);
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx): Promise<RunResult> => {
	const acc = account(params);
	const video = first(inputs, 'video');
	const audio = first(inputs, 'audio');
	if (!video) throw new Error('Нужно видео');
	if (!audio) throw new Error('Нужно аудио');
	await checkLengths(ctx, video, audio);
	ctx.progress('загрузка файлов в HeyGen');
	const [videoRef, audioRef] = [await asset(ctx, acc, video, 'video/mp4'), await asset(ctx, acc, audio, 'audio/mpeg')];
	const name = baseName(video);
	const body: Record<string, unknown> = {
		video: videoRef,
		audio: audioRef,
		mode: mode(params),
		enable_dynamic_duration: params.duration !== 'video',
		...(name ? { title: name.slice(0, 100) } : {}),
		...(ctx.services.callbackUrl ? { callback_url: ctx.services.callbackUrl } : {}),
	};
	const data = await heygen(ctx, acc, { method: 'POST', path: '/v3/lipsyncs', json: body });
	if (typeof data.lipsync_id !== 'string' || !data.lipsync_id) throw new Error('HeyGen не вернул id липсинка');
	ctx.log('info', `HeyGen: липсинк ${data.lipsync_id} (${body.mode})`);
	return { pending: { job: `lipsync:${data.lipsync_id}`, afterSec: POLL_AFTER_SEC, stage: 'queued' } };
});

export const poll = definePoll<typeof node>(async ({ job, inputs, params }, ctx): Promise<RunResult> => {
	const acc = account(params);
	const id = job.startsWith('lipsync:') ? job.slice('lipsync:'.length) : '';
	if (!id) throw new Error('HeyGen: неизвестная задача липсинка');
	const data = await heygen(ctx, acc, { path: `/v3/lipsyncs/${encodeURIComponent(id)}` });
	const status = String(data.status ?? '');
	if (status === 'failed') {
		ctx.services.billing(acc, [{ job: `job:${id}`, model: lipsyncModel(params) }]);
		throw new Error(String(data.failure_message ?? data.failure_code ?? 'HeyGen: липсинк не удался'));
	}
	if (status !== 'completed' || typeof data.video_url !== 'string') {
		return { pending: { job, afterSec: POLL_AFTER_SEC, stage: status === 'running' ? 'processing' : 'queued' } };
	}
	const stem = (baseName(first(inputs, 'video') ?? 'lipsync').replace(/\.[^.]+$/, '') || 'lipsync').slice(0, 80);
	const outputs: RunOutputs = { video: [await ctx.services.download(data.video_url, `${stem} (lipsync).mp4`)] };
	if (typeof data.caption_url === 'string' && data.caption_url) {
		outputs.subtitles = [await ctx.services.download(data.caption_url, `${stem} (lipsync).srt`)];
	}
	const seconds = typeof data.duration === 'number' && data.duration > 0 ? data.duration : undefined;
	ctx.services.billing(acc, [{ job: `job:${id}`, model: lipsyncModel(params), ...(seconds !== undefined ? { amount: seconds, unit: 'second' } : {}) }]);
	if (seconds !== undefined) ctx.log('info', `HeyGen: липсинк готов, ${seconds.toFixed(1)} с`);
	return outputs;
});
