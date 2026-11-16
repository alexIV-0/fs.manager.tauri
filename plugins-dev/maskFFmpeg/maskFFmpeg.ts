// maskFFmpeg — обрезка видео по ЧБ-маске в MOV ProRes 4444 с альфой.
// Кадр результата = кадр маски; оригинал и наложение «заполняют» его (cover) и режутся по центру.
// Длительность = оригинал; маска и наложение зациклены (-loop 1 для картинок, -stream_loop -1 для видео).

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';
import { createPathForFileByPattern } from '../../src/Utils/createPathForFileByPattern';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif']);

interface Preset {
	w: number;
	h: number;
	/** Источник маски для filter_complex (один кадр, дальше зацикливается). */
	source: string;
}

const PRESETS: Record<string, Preset> = {
	'Circle 1080x1080': {
		w: 1080,
		h: 1080,
		// Чёткий край: 255 внутри радиуса, 0 снаружи. geq считается один раз — кадр потом повторяет loop.
		source:
			"color=c=black:s=1080x1080:d=1,format=gray,geq=lum='if(lte(hypot(X-539.5\\,Y-539.5)\\,540)\\,255\\,0)'," +
			'trim=end_frame=1,loop=loop=-1:size=1:start=0,setpts=N/FRAME_RATE/TB',
	},
};
const DEFAULT_PRESET = 'Circle 1080x1080';

function loopArgs(file: string): string[] {
	return IMAGE_EXT.has(path.extname(file).toLowerCase()) ? ['-loop', '1'] : ['-stream_loop', '-1'];
}

/** cover + crop по центру под W×H. */
function fit(w: number, h: number): string {
	return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
}

function first(v: unknown): string {
	return (Array.isArray(v) ? v[0] : v) as string;
}

export async function maskFFmpegFunc(_item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, ffmpeg, sendToMW } = ctx;
	const label = `${_description.infoText}: [mask]`;
	const finalFiles: string[] = [];

	const videos: string[] = (_item.import?.inputVideo ?? []).filter(Boolean);
	const masks: string[] = (_item.import?.inputMask ?? []).filter(Boolean);
	const overlays: string[] = (_item.import?.inputOverlay ?? []).filter(Boolean);
	if (videos.length === 0) {
		sendToMW('statusbar', { text: `${label} no input video, skipping` });
		return finalFiles;
	}

	const presetName = first(_item.maskPreset) || DEFAULT_PRESET;
	const preset = PRESETS[presetName] ?? PRESETS[DEFAULT_PRESET];
	const keepAudio = _item.originalSound !== false;

	const curPath: string[] = (_item.targetPath?.length ?? 0) === 0 ? ['$clearName (mask $random(3))'] : [...(_item.targetPath ?? [])];
	if (_item.import?.targetPath?.length) curPath.unshift(..._item.import.targetPath);
	else curPath.unshift('$localFolder', '$mainFolderName', '$projectName', '$findTime');

	for (let i = 0; i < videos.length; i++) {
		const src = videos[i];
		const mask = masks.length ? masks[Math.min(i, masks.length - 1)] : undefined;
		const overlay = overlays.length ? overlays[Math.min(i, overlays.length - 1)] : undefined;
		sendToMW('statusbar', { text: `${label} ${i + 1}/${videos.length} analyze\n${path.basename(src)}` });

		const srcInfo = await ffmpeg.getInfo(src);
		const srcIsImage = IMAGE_EXT.has(path.extname(src).toLowerCase());
		const duration = srcIsImage ? 5 : srcInfo.durationInSeconds;
		const fps = srcInfo.fps > 0 ? srcInfo.fps : 25;

		let W = preset.w;
		let H = preset.h;
		if (mask) {
			const mInfo = await ffmpeg.getInfo(mask);
			W = mInfo.displayWidth || mInfo.width;
			H = mInfo.displayHeight || mInfo.height;
		}
		// ProRes/yuv требуют чётные стороны.
		W -= W % 2;
		H -= H % 2;

		const inputs: string[] = [...(srcIsImage ? ['-loop', '1'] : []), '-i', src];
		let maskLabel: string;
		const graph: string[] = [`[0:v]fps=${fps},${fit(W, H)},format=yuva444p10le[src]`];
		if (mask) {
			inputs.push(...loopArgs(mask), '-i', mask);
			graph.push(`[1:v]fps=${fps},${fit(W, H)},format=gray[m]`);
		} else {
			graph.push(`${preset.source.replace('color=', `color=r=${fps}:`)}[m]`);
		}
		maskLabel = '[m]';
		graph.push(`[src]${maskLabel}alphamerge[base]`);

		let outLabel = '[base]';
		if (overlay) {
			const idx = mask ? 2 : 1;
			inputs.push(...loopArgs(overlay), '-i', overlay);
			graph.push(`[${idx}:v]fps=${fps},${fit(W, H)},format=yuva444p10le[ov]`);
			graph.push('[base][ov]overlay=0:0:format=auto,format=yuva444p10le[v]');
			outLabel = '[v]';
		}

		const audioArgs = keepAudio && srcInfo.hasAudio && !srcIsImage ? ['-map', '0:a?', '-c:a', 'pcm_s16le'] : ['-an'];

		const basePath = createPathForFileByPattern(curPath, _description, src);
		const outFile = path.join(path.dirname(basePath), `${path.basename(basePath, path.extname(basePath))}.mov`);
		await fs.mkdir(path.dirname(outFile));

		sendToMW('log', {
			level: 'info',
			text:
				`[mask] ${path.basename(src)} ${srcInfo.displayWidth}×${srcInfo.displayHeight}` +
				(srcInfo.rotation ? ` (поворот ${srcInfo.rotation}°)` : '') +
				` → ${W}×${H}, маска: ${mask ? path.basename(mask) : presetName}` +
				(overlay ? `, наложение: ${path.basename(overlay)}` : ''),
		});

		sendToMW('statusbar', { text: `${label} render → ${path.basename(outFile)}` });
		await ffmpeg.run({
			text: `${label} ${path.basename(outFile)}`,
			duration: duration || 10,
			nodeId: _item.id,
			command: [
				'-y',
				...inputs,
				'-filter_complex',
				graph.join(';'),
				'-map',
				outLabel,
				...audioArgs,
				'-t',
				String(duration),
				'-c:v',
				'prores_ks',
				'-profile:v',
				'4444',
				'-pix_fmt',
				'yuva444p10le',
				'-alpha_bits',
				'16',
				'-vendor',
				'apl0',
				outFile,
			],
		});
		finalFiles.push(outFile);
	}

	sendToMW('log', { level: 'info', text: `Result:\n${finalFiles.join('\n')}` });
	return finalFiles;
}
