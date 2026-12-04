// Подготовка ASS превью и одного точного кадра. Чистая часть экспортируется для
// моковых проверок; React-хук только debounce/защита от устаревших настроек.

import { useEffect, useRef, useState } from 'react';
import type { PluginWindowHost, WindowFont } from '../../kit/plugin/contract';
import { dirname } from '../../kit/utils/path';
import {
	buildAssFile,
	buildPreviewLines,
	buildPreviewPhrase,
	createMeasurer,
	resolveAssFontName,
	scaleSettingsToVideo,
	type TitleFormatSettings,
} from '../../kit/media/titleAss';
import { buildTitleAssFilter } from './graph';

export interface PreparedTitleAss {
	content: string;
	fontName: string;
	fontPath: string | null;
	fontsDir: string;
	graphKey: string;
}

export interface TitleAssPreviewState extends PreparedTitleAss {
	ready: boolean;
	error: string | null;
}

const EMPTY: TitleAssPreviewState = { content: '', fontName: '', fontPath: null, fontsDir: '', graphKey: '', ready: false, error: null };
const fontLists = new WeakMap<PluginWindowHost, Promise<WindowFont[]>>();

function systemFonts(host: PluginWindowHost): Promise<WindowFont[]> {
	let result = fontLists.get(host);
	if (!result) {
		result = host.fonts().catch(() => [] as WindowFont[]);
		fontLists.set(host, result);
	}
	return result;
}

function normalizeFontName(name: string): string {
	return name.toLowerCase().replace(/[-_ ]/g, '');
}

function hash(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

/** Тот же порядок шрифта и ASS, что у прежнего useTitleAssPreview и run 0.1/0.2. */
export async function prepareTitleAssPreview(
	host: PluginWindowHost,
	settings: TitleFormatSettings,
	text: string,
	frameWidth: number,
	frameHeight: number,
): Promise<PreparedTitleAss> {
	const scaled = scaleSettingsToVideo(settings, frameWidth, frameHeight);
	const ensured = await host.fontFiles.ensureInProject(scaled.text.font);
	const listed = (await systemFonts(host)).find((font) => normalizeFontName(font.name) === normalizeFontName(scaled.text.font));
	const font = ensured?.path ? ensured : listed ?? ensured;

	let fontName = scaled.text.font;
	let fontUrl: string | null = null;
	if (font?.path) {
		const loaded = await host.fontFiles.load(font.path);
		fontUrl = loaded?.url ?? null;
		if (fontUrl) {
			const { info } = await resolveAssFontName(font.path, font.name, () => fontUrl!);
			if (info) fontName = info.name;
		}
	}
	const fontsDir = font?.path ? dirname(font.path) : '';
	const toUrl = () => fontUrl ?? '';
	const measurer = await createMeasurer(
		font?.path && fontUrl ? font.path : null,
		fontName,
		scaled.text.size,
		scaled.text.bold,
		scaled.text.italic,
		toUrl,
	);
	const maxWidthPx = scaled.videoWidth * (scaled.text.wrapWidth / 100);
	const lines = buildPreviewLines(text, maxWidthPx, scaled.text.maxLines, measurer.width);
	const content = buildAssFile([buildPreviewPhrase(lines)], scaled, fontName, measurer);
	return { content, fontName, fontPath: font?.path ?? null, fontsDir, graphKey: hash(content) };
}

/** ASS существует только на время host.frame; success/error/cancel всегда удаляют temp. */
export async function renderTitleAssFrame(
	host: PluginWindowHost,
	prepared: PreparedTitleAss,
	time: number,
	cellIndex: number,
	signal: AbortSignal,
	/** Подключённый inputFile или явный файл ручной подложки (media.storedPath/path). */
	source: { port: string; path?: never } | { path: string; port?: never } = { port: 'inputFile' },
): Promise<string | null> {
	const name = `fsm-title-preview-${prepared.graphKey}-${cellIndex}-${Math.round(time * 1000)}.ass`;
	const assPath = await host.temp.writeText(name, prepared.content);
	if (!assPath) throw new Error('Хозяин не создал временный ASS для превью');
	try {
		if (signal.aborted) throw new Error('Рендер кадра отменён');
		const filterGraph = buildTitleAssFilter(assPath, prepared.fontsDir);
		return await host.frame({
			inputs: [{ ...source, seek: time }],
			filterGraph,
			complex: false,
			time,
			maxDim: null,
		});
	} finally {
		await host.temp.remove(assPath);
	}
}

const DEBOUNCE_MS = 180;

export function useTitleAssPreview(
	host: PluginWindowHost,
	settings: TitleFormatSettings,
	text: string,
	frameWidth: number,
	frameHeight: number,
	paused: boolean,
	enabled: boolean,
): TitleAssPreviewState {
	const [state, setState] = useState<TitleAssPreviewState>(EMPTY);
	const genRef = useRef(0);
	useEffect(() => {
		if (paused) return;
		if (!enabled || !frameWidth || !frameHeight || !text.trim()) {
			setState(EMPTY);
			return;
		}
		const gen = ++genRef.current;
		const timer = window.setTimeout(async () => {
			try {
				const prepared = await prepareTitleAssPreview(host, settings, text, frameWidth, frameHeight);
				if (gen !== genRef.current) return;
				setState({ ...prepared, ready: true, error: null });
			} catch (e) {
				if (gen !== genRef.current) return;
				setState({ ...EMPTY, error: e instanceof Error ? e.message : String(e) });
			}
		}, DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [host, settings, text, frameWidth, frameHeight, paused, enabled]);
	return state;
}
