// Чистые алгоритмы splitFile 0.2: выбор границ частей и команда одного сегмента.
// Ни Node, ни программы, ни React; этим же модулем можно построить команду для превью.

import type { RunParams } from '../../kit/plugin/contract';
import { buildEncodeArgs, encodeExt } from '../../kit/media/ffmpegCaps';
import type { HwCaps } from '../../kit/media/hwEncode';
import { normalizeSplitEncode } from './settings';

export interface SplitSpan {
	stTime: number;
	sceneDuration: number;
}

export interface SplitPlan {
	durationSec: number;
	splitBy: [number, number];
	sceneDetection: boolean;
	blackFrames: boolean;
	sceneTimes: number[];
	blackFrameTimes: number[];
}

function getRandomInRange(min: number, max: number): number {
	if (min === max) return min;
	return min + Math.random() * (max - min);
}

/**
 * Границы сегментов — перенос алгоритма 0.1 без «исправлений» его краев:
 * нулевой диапазон означает сцены, стыки черных кадров и сцен объединяются,
 * накопленные кусочки не пересекают выбранную длительность, а в обычном режиме
 * длительность каждого следующего отрезка выбирается заново.
 */
export function buildSplitSpans(plan: SplitPlan): SplitSpan[] {
	const [splitByMin, splitByMax] = plan.splitBy;
	const finalArrTimeStamp: SplitSpan[] = [];
	const isSceneMode = splitByMin === 0 && splitByMax === 0;

	if (plan.sceneDetection || plan.blackFrames || isSceneMode) {
		const combined = [...plan.blackFrameTimes, ...plan.sceneTimes];
		const timeStamp = [...new Set(combined)].sort((a, b) => a - b);
		timeStamp.push(+plan.durationSec);

		let i = 0;
		let startSceneTime = timeStamp[i];
		let accumulatedDuration = 0;

		while (i < timeStamp.length - 1) {
			const nextTime = timeStamp[i + 1];
			let curStTimeScene = timeStamp[i];
			if (timeStamp[i] < startSceneTime) curStTimeScene = startSceneTime;
			const curSceneLength = Math.round((nextTime - curStTimeScene) * 1000) / 1000;
			const targetDuration = !isSceneMode ? getRandomInRange(splitByMin, splitByMax) : 0;

			if (!isSceneMode && curSceneLength >= targetDuration && targetDuration > 0) {
				if (accumulatedDuration > 0) {
					finalArrTimeStamp.push({ stTime: startSceneTime, sceneDuration: accumulatedDuration });
					accumulatedDuration = 0;
				}
				finalArrTimeStamp.push({ stTime: curStTimeScene, sceneDuration: targetDuration });
				startSceneTime = curStTimeScene + targetDuration;
			} else if (accumulatedDuration === 0) {
				if (timeStamp[i] > startSceneTime) startSceneTime = timeStamp[i];
				accumulatedDuration = curSceneLength;
				i++;
			} else {
				const maxAccum = !isSceneMode ? targetDuration : Infinity;
				if (accumulatedDuration + curSceneLength <= maxAccum) {
					accumulatedDuration += curSceneLength;
					i++;
				} else {
					finalArrTimeStamp.push({ stTime: startSceneTime, sceneDuration: accumulatedDuration });
					accumulatedDuration = 0;
				}
			}
		}
		if (accumulatedDuration > 0) finalArrTimeStamp.push({ stTime: startSceneTime, sceneDuration: accumulatedDuration });
		return finalArrTimeStamp;
	}

	let stTime = 0;
	while (stTime < plan.durationSec) {
		const duration = getRandomInRange(splitByMin, splitByMax);
		finalArrTimeStamp.push({ stTime, sceneDuration: duration });
		stTime += duration;
	}
	return finalArrTimeStamp;
}

/** Расширение результата: original — как у источника, иначе выбранный контейнер. */
export function encodeExtension(raw: unknown, sourcePath: string): string {
	return `.${encodeExt(normalizeSplitEncode(raw), sourcePath)}`;
}

export interface SplitGraphMedia {
	inputFile: string;
	outputFile: string;
	span: SplitSpan;
}

/** Общая точка graph.js: аргументы ffmpeg одного сегмента, как у 0.1. */
export function buildGraph(params: RunParams, media: SplitGraphMedia, hwCaps: HwCaps | null = null): string[] {
	return [
		'-y',
		'-ss',
		String(media.span.stTime),
		'-i',
		media.inputFile,
		...buildEncodeArgs(normalizeSplitEncode(params.encode), hwCaps),
		'-c:a',
		'aac',
		'-t',
		String(media.span.sceneDuration),
		media.outputFile,
	];
}
