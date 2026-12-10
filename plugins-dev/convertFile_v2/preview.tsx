// ConvertPreview 0.1 на переносимом host: live canvas, точный кадр ffmpeg через previewQueue
// (порт входа или { path } ручного файла), Compare кадр-в-кадр, прежние ручки, render-bar,
// waveform и Orig/Filtered аудио-регион через media.audio по исходному пути источника.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWavesurfer } from '@wavesurfer/react';
import type { MediaInfo, PluginWindowHost, WindowInput } from '../../kit/plugin/contract';
import { usePreviewQueue } from '../../kit/plugin/usePreviewQueue';
import { fitTransform, refitPreservingView, type ViewSize, type ViewTransform, type WindowSource } from '../../kit/media/windowMedia';
import { buildAudioFilterString } from './graph';
import { PreviewTimeline, type PreviewTimelineHandle } from '../../kit/plugin/preview/PreviewTimeline';
import { PreviewToolbar, type PreviewToolbarHandle } from '../../kit/plugin/preview/PreviewToolbar';
import { PreviewWaveform } from '../../kit/plugin/preview/PreviewWaveform';
import { PreviewStateBadge } from '../../kit/plugin/preview/PreviewStateBadge';
import { themeColor } from '../../kit/plugin/preview/themeColor';
import { renderConvertPreview } from './convertPreviewCanvas';
import ConvertHandleOverlay from './handles';
import { createAudioRegionLoader, type AudioRegionLoader, type AudioRegionState } from './audioRegion';
import {
	CONVERT_PORT,
	convertCellCount,
	convertFrameSpec,
	convertGraphKey,
	convertOriginalFrameSpec,
} from './windowModel';
import type { ConvertOutputMode, ConvertSettings } from './settings';

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff', 'tif', 'tga', 'dpx']);
const CHECKERBOARD = {
	backgroundColor: '#8a8a8a',
	backgroundImage: 'linear-gradient(45deg, #666 25%, transparent 25%), linear-gradient(-45deg, #666 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #666 75%), linear-gradient(-45deg, transparent 75%, #666 75%)',
	backgroundSize: '20px 20px',
	backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
};
const IDLE_AUDIO: AudioRegionState = { key: '', status: 'idle', url: null, error: null };

function videoInfo(video: HTMLVideoElement, previous: MediaInfo | null): MediaInfo {
	return {
		hasVideo: true,
		hasAudio: previous?.hasAudio ?? true,
		width: video.videoWidth,
		height: video.videoHeight,
		durationSec: Number.isFinite(video.duration) ? video.duration : previous?.durationSec ?? 0,
		fps: previous?.fps ?? 30,
		codec: previous?.codec,
		pixFmt: previous?.pixFmt,
	};
}

export function ConvertPreview({ settings, mode, inputs, host, onChange, source, lang }: {
	settings: ConvertSettings;
	mode: ConvertOutputMode;
	inputs: WindowInput[];
	host: PluginWindowHost;
	onChange: (settings: ConvertSettings) => void;
	/** Тот же источник, что у панели: вход → ручной файл → сохранённый файл. */
	source: WindowSource;
	lang: 'ru' | 'en';
}) {
	const input = inputs.find((item) => item.port === CONVERT_PORT) ?? null;
	const inputKey = input ? `${input.port}:${input.name ?? ''}:${input.type}` : '';
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const sourceRef = useRef(source);
	sourceRef.current = source;
	const hostRef = useRef(host);
	hostRef.current = host;
	const infoRef = useRef<MediaInfo | null>(null);
	const modeRef = useRef(mode);
	modeRef.current = mode;
	const sourceKey = source.key;
	const isImage = input?.type === 'image' || IMAGE_EXTS.has(source.name.split('.').pop()?.toLowerCase() ?? '');
	const hasStream = source.url !== null;
	const domUrl = source.url ?? source.posterUrl;
	const canExactFrame = source.target !== null;

	const previewAreaRef = useRef<HTMLDivElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const imgRef = useRef<HTMLImageElement>(null);
	const fallbackImgRef = useRef<HTMLImageElement>(null);
	const convertedCanvasRef = useRef<HTMLCanvasElement>(null);
	const toolbarRef = useRef<PreviewToolbarHandle>(null);
	const timelineRef = useRef<PreviewTimelineHandle>(null);
	const audioRef = useRef<HTMLAudioElement>(null);
	const rafRef = useRef(0);
	const durationRef = useRef(0);
	const timeRef = useRef(0);
	const autoFitRef = useRef(false);
	const lastSizeRef = useRef<ViewSize | null>(null);
	const regionRef = useRef<{ start: number; end: number } | null>(null);
	const regionPlayRef = useRef(false);
	const panRef = useRef<{ pointer: number; x: number; y: number; vx: number; vy: number } | null>(null);

	const [info, setInfo] = useState<MediaInfo | null>(input?.media ?? null);
	const [playing, setPlaying] = useState(false);
	const [duration, setDuration] = useState(0);
	const [time, setTime] = useState(0);
	const [viewMode, setViewMode] = useState<'converted' | 'compare'>('converted');
	const viewModeRef = useRef(viewMode);
	viewModeRef.current = viewMode;
	const [wipeX, setWipeX] = useState(50);
	const [audioMode, setAudioMode] = useState<'original' | 'processed'>('processed');
	const audioModeRef = useRef(audioMode);
	audioModeRef.current = audioMode;
	const [audioState, setAudioState] = useState<AudioRegionState>(IDLE_AUDIO);
	const [message, setMessage] = useState('');
	const [origImageSize, setOrigImageSize] = useState<{ w: number; h: number } | null>(null);
	const [origVideoSize, setOrigVideoSize] = useState<{ w: number; h: number } | null>(null);
	const [convertedSize, setConvertedSize] = useState<{ w: number; h: number } | null>(null);
	const [view, setView] = useState<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const viewRef = useRef(view);
	viewRef.current = view;

	infoRef.current = info;
	/** Размер кадра для вписывания: результат конвертации → исходник → сведения о входе. */
	const viewSizeRef = useRef<ViewSize | null>(null);
	viewSizeRef.current = convertedSize ?? origImageSize ?? origVideoSize ?? (info?.width && info.height ? { w: info.width, h: info.height } : null);
	const sourceWidth = info?.width || origVideoSize?.w || origImageSize?.w || 1920;
	const sourceHeight = info?.height || origVideoSize?.h || origImageSize?.h || 1080;
	const settingsJson = JSON.stringify(settings);
	const filterGraph = useMemo(() => convertFrameSpec(settings, mode, { width: sourceWidth, height: sourceHeight }, 0, null).filterGraph, [settingsJson, mode, sourceWidth, sourceHeight]); // eslint-disable-line react-hooks/exhaustive-deps
	const hasEffect = mode !== 'audio' && filterGraph.length > 0;
	const hasEffectRef = useRef(hasEffect);
	hasEffectRef.current = hasEffect;
	const cellCount = convertCellCount(duration);
	const graphKey = useMemo(() => convertGraphKey(sourceKey, settings, mode, sourceWidth, sourceHeight), [sourceKey, settingsJson, mode, sourceWidth, sourceHeight]); // eslint-disable-line react-hooks/exhaustive-deps

	const queue = usePreviewQueue({
		duration,
		cellCount,
		graphKey,
		render: useCallback(async ({ time: at, signal }) => {
			if (signal.aborted || modeRef.current === 'audio' || !hasEffectRef.current) return null;
			const current = sourceRef.current;
			if (!current.target) return null;
			return hostRef.current.frame(convertFrameSpec(settingsRef.current, modeRef.current, infoRef.current ?? { width: sourceWidth, height: sourceHeight }, at, current.target));
		}, [sourceWidth, sourceHeight]),
	});
	const originalQueue = usePreviewQueue({
		duration,
		cellCount,
	// Оригинал зависит только от файла: смена настроек его кеш не инвалидирует (как `${filePath}|orig` 0.1).
	graphKey: JSON.stringify(['original', sourceKey]),
		render: useCallback(async ({ time: at, signal }) => {
			if (signal.aborted || modeRef.current === 'audio') return null;
			const current = sourceRef.current;
			if (!current.target) return null;
			return hostRef.current.frame(convertOriginalFrameSpec(current.target, at));
		}, []),
	});

	const audioLoaderRef = useRef<AudioRegionLoader | null>(null);
	if (!audioLoaderRef.current) audioLoaderRef.current = createAudioRegionLoader((request) => hostRef.current.media.audio(request), setAudioState);
	useEffect(() => () => audioLoaderRef.current?.dispose(), []);

	// Сведения о входе — только по порту и пока вход действительно показан.
	useEffect(() => {
		let alive = true;
		setInfo(null);
		setDuration(0);
		if (!input) return () => { alive = false; };
		hostRef.current.probe(CONVERT_PORT).then((next) => {
			if (!alive || !next || sourceRef.current.kind !== 'input') return;
			setInfo(next);
			if (next.durationSec > 0) setDuration(next.durationSec);
		}).catch(() => {});
		return () => { alive = false; };
	}, [inputKey]); // eslint-disable-line react-hooks/exhaustive-deps

	// Смена источника: прежние размеры, время, регион и ожидающие кадры сбрасываются.
	useEffect(() => {
		setPlaying(false);
		setTime(0);
		setMessage('');
		setAudioState(IDLE_AUDIO);
		setOrigImageSize(null);
		setOrigVideoSize(null);
		setConvertedSize(null);
		regionRef.current = null;
		regionPlayRef.current = false;
		autoFitRef.current = false;
		lastSizeRef.current = null;
		audioRef.current?.pause();
		audioLoaderRef.current?.cancel();
		queue.cancel();
		originalQueue.cancel();
		if (source.kind !== 'input') { setInfo(null); setDuration(0); }
	}, [sourceKey, source.kind]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => { durationRef.current = duration; }, [duration]);
	useEffect(() => { timeRef.current = time; }, [time]);

	// Смена аудио-цепочки или файла отменяет ждущий регион: его ответ уже не про эти настройки.
	const audioFilterKey = buildAudioFilterString(settings.audio);
	useEffect(() => {
		audioRef.current?.pause();
		audioLoaderRef.current?.cancel();
	}, [audioFilterKey, sourceKey]);

	// Новый источник, ставший известным эффект или возможность кадра — запросить кадр текущего момента
	// (как в 0.1: время <video>, иначе 0). Смена настроек перезапрашивает сама очередь (она помнит
	// выбранное время); оригинал для Compare зависит только от файла и запрашивается при входе в Compare.
	const needInitialFrameRef = useRef(true);
	const frameSourceRef = useRef(sourceKey);
	useEffect(() => {
		if (sourceKey !== frameSourceRef.current) {
			frameSourceRef.current = sourceKey;
			needInitialFrameRef.current = true;
		}
		if (canExactFrame && viewMode === 'compare') originalQueue.requestFrame(videoRef.current?.currentTime ?? timeRef.current);
		if (!needInitialFrameRef.current || !sourceKey || !hasEffect || !canExactFrame) return;
		if (!isImage && duration <= 0) return; // видео: ждём длительность
		needInitialFrameRef.current = false;
		queue.requestFrame(videoRef.current?.currentTime ?? 0);
	}, [sourceKey, duration, hasEffect, canExactFrame, isImage, viewMode, queue.requestFrame, originalQueue.requestFrame]);

	// ── Зум / пан / вписывание — арифметика useViewportTransform 0.1 ──────────────
	// Размер кадра здесь плавающий: результат меняется от кропа и скейла, которые крутят
	// слайдером. Первый расчёт — вписывание, дальше ПЕРЕНОС вида: приближение и точка интереса
	// сохраняются, иначе бросало бы масштаб, в котором смотрят на результат.
	const applyView = useCallback((next: ViewTransform) => {
		viewRef.current = next;
		setView(next);
	}, []);
	const fitToView = useCallback(() => {
		const area = previewAreaRef.current;
		const sourceSize = viewSizeRef.current;
		if (!area || !sourceSize) return;
		const next = fitTransform({ source: sourceSize, area: { w: area.clientWidth, h: area.clientHeight }, padding: 20 });
		if (!next) return;
		lastSizeRef.current = sourceSize;
		applyView(next);
	}, [applyView]);
	const refitToSource = useCallback(() => {
		const area = previewAreaRef.current;
		const sourceSize = viewSizeRef.current;
		if (!area || !sourceSize) return;
		const previous = lastSizeRef.current;
		if (!previous) {
			fitToView();
			return;
		}
		const next = refitPreservingView({ prevSource: previous, prevTransform: viewRef.current, source: sourceSize, area: { w: area.clientWidth, h: area.clientHeight }, padding: 20 });
		if (!next) return;
		lastSizeRef.current = sourceSize;
		applyView(next);
	}, [applyView, fitToView]);

	const sourceForCanvas = useCallback((): { source: CanvasImageSource; w: number; h: number } | null => {
		if (isImage) {
			const image = imgRef.current;
			return image?.complete && image.naturalWidth ? { source: image, w: image.naturalWidth, h: image.naturalHeight } : null;
		}
		const video = videoRef.current;
		if (video && video.readyState >= 2 && video.videoWidth) return { source: video, w: video.videoWidth, h: video.videoHeight };
		const image = fallbackImgRef.current;
		return image?.complete && image.naturalWidth ? { source: image, w: image.naturalWidth, h: image.naturalHeight } : null;
	}, [isImage]);

	const drawConverted = useCallback(() => {
		const canvas = convertedCanvasRef.current;
		const sourceFrame = sourceForCanvas();
		if (!canvas || !sourceFrame || modeRef.current === 'audio') return;
		const rendered = renderConvertPreview(sourceFrame.source, sourceFrame.w, sourceFrame.h, settingsRef.current, modeRef.current);
		if (!rendered) return;
		if (canvas.width !== rendered.width || canvas.height !== rendered.height) { canvas.width = rendered.width; canvas.height = rendered.height; }
		const context = canvas.getContext('2d');
		if (!context) return;
		context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(rendered, 0, 0);
		if (!convertedSize || convertedSize.w !== rendered.width || convertedSize.h !== rendered.height) {
			setConvertedSize({ w: rendered.width, h: rendered.height });
			// Первый расчёт — вписывание, дальше перенос вида на новый размер выхода.
			const first = !autoFitRef.current;
			autoFitRef.current = true;
			requestAnimationFrame(() => (first ? fitToView() : refitToSource()));
		}
	}, [sourceForCanvas, convertedSize, fitToView, refitToSource]);

	useEffect(() => {
		const loop = () => {
			const video = videoRef.current;
			if (video && video.duration > 0) {
				const region = regionRef.current;
				if (regionPlayRef.current && region && !video.paused && video.currentTime >= region.end) video.currentTime = region.start;
				toolbarRef.current?.update(video.currentTime, video.duration);
				timelineRef.current?.update(video.currentTime, video.duration);
			} else {
				toolbarRef.current?.update(timeRef.current, durationRef.current);
				timelineRef.current?.update(timeRef.current, durationRef.current);
			}
			drawConverted(); rafRef.current = requestAnimationFrame(loop);
		};
		rafRef.current = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(rafRef.current);
	}, [drawConverted]);

	// Рендер + проигрывание аудио региона: 'processed' = с -af фильтрами, 'original' = пустая цепочка.
	const playRegionAudio = useCallback(async (nextMode: 'original' | 'processed') => {
		const region = regionRef.current;
		const audio = audioRef.current;
		const path = sourceRef.current.path;
		if (!region || !audio) return;
		if (!path) {
			setMessage('No source path is available for the audio preview.');
			return;
		}
		const filter = nextMode === 'processed' ? buildAudioFilterString(settingsRef.current.audio) : '';
		const url = await audioLoaderRef.current?.play({ path, start: region.start, duration: Math.max(0.05, region.end - region.start), filter });
		if (!url || !audioRef.current) return;
		audioRef.current.src = url; audioRef.current.loop = true; audioRef.current.currentTime = 0;
		audioRef.current.play().catch((error) => setMessage(String(error?.message ?? error)));
	}, []);

	// Участок на вейвформе таймлайна: выбор/сброс останавливает звук участка; кнопки Orig/Filtered — проиграть.
	const onRegion = useCallback((region: { start: number; end: number } | null) => {
		regionRef.current = region; regionPlayRef.current = false; audioRef.current?.pause(); audioLoaderRef.current?.cancel();
	}, []);
	const onPlayMode = useCallback((next: 'original' | 'processed') => {
		videoRef.current?.pause(); setAudioMode(next); void playRegionAudio(next);
	}, [playRegionAudio]);

	const seekTo = useCallback((ratio: number) => {
		const at = ratio * durationRef.current;
		regionPlayRef.current = false; audioRef.current?.pause(); audioLoaderRef.current?.cancel();
		if (videoRef.current) videoRef.current.currentTime = at;
		setTime(at);
		if (sourceRef.current.target && hasEffectRef.current) queue.requestFrame(at);
		if (sourceRef.current.target && viewModeRef.current === 'compare') originalQueue.requestFrame(at);
	}, [queue.requestFrame, originalQueue.requestFrame]);
	const requestAt = useCallback((at: number) => {
		setTime(at);
		if (videoRef.current) videoRef.current.currentTime = at;
		if (sourceRef.current.target && hasEffectRef.current) queue.requestFrame(at);
		if (sourceRef.current.target && viewModeRef.current === 'compare') originalQueue.requestFrame(at);
	}, [queue.requestFrame, originalQueue.requestFrame]);
	const stepFrame = (direction: -1 | 1) => {
		const video = videoRef.current; video?.pause();
		requestAt(Math.max(0, Math.min(duration || Infinity, (video?.currentTime ?? timeRef.current) + direction / 30)));
	};
	const togglePlay = () => {
		const video = videoRef.current;
		if (!video) return;
		if (video.paused) video.play().catch(() => setMessage('Preview playback is not supported for this source.'));
		else video.pause();
	};

	// Пробел: что-то играет → стоп; регион выбран → аудио региона; иначе видео целиком со звуком.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.code !== 'Space') return;
			const element = event.target as HTMLElement | null;
			if (['INPUT', 'TEXTAREA', 'SELECT'].includes(element?.tagName ?? '') || element?.isContentEditable) return;
			event.preventDefault();
			const video = videoRef.current, audio = audioRef.current;
			if ((audio && !audio.paused) || (video && !video.paused)) { audio?.pause(); video?.pause(); regionPlayRef.current = false; return; }
			if (regionRef.current) void playRegionAudio(audioModeRef.current);
			else if (video) { video.muted = false; regionPlayRef.current = false; video.play().catch(() => {}); }
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [playRegionAudio]);

	const cropActive = (mode === 'image' ? settings.image.filters : settings.video.filters).some((filter) => filter.type === 'crop' && filter.enabled !== false);
	const cropEdit = viewMode === 'converted' && cropActive && mode !== 'audio';
	const isCompare = viewMode === 'compare';
	const processedView = isCompare || (viewMode === 'converted' && !cropActive);
	const displaySize = processedView && convertedSize ? convertedSize : (origImageSize ?? origVideoSize ?? { w: info?.width || 1920, h: info?.height || 1080 });
	const origW = origImageSize?.w ?? origVideoSize?.w ?? info?.width ?? 0;
	const origH = origImageSize?.h ?? origVideoSize?.h ?? info?.height ?? 0;
	const mediaStyle = { position: 'absolute' as const, left: view.offsetX, top: view.offsetY, width: displaySize.w * view.scale, height: displaySize.h * view.scale };
	// Правило экрана 0.1: исходник — база только при правке кропа; иначе живой canvas, на паузе — 🟢 точный кадр.
	const showGreen = processedView && hasEffect && canExactFrame && !playing && queue.frameState === 'ready' && !!queue.frameUrl;
	const showCanvas = processedView && !showGreen && mode !== 'audio';
	const sourceStyle = cropEdit ? { ...mediaStyle, zIndex: 1 } : { position: 'absolute' as const, width: 0, height: 0, opacity: 0, pointerEvents: 'none' as const };
	const dotState = cropEdit || !hasEffect ? 'original' : showGreen ? 'cached' : 'approx';

	const onWipeDown = (event: React.MouseEvent) => {
		event.preventDefault(); event.stopPropagation();
		const move = (next: MouseEvent) => {
			const area = previewAreaRef.current; if (!area) return;
			const width = displaySize.w * view.scale; if (width <= 0) return;
			const x = next.clientX - area.getBoundingClientRect().left - view.offsetX;
			setWipeX(Math.max(0, Math.min(100, x / width * 100)));
		};
		const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
		window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
	};

	const showPlayback = !isImage && mode !== 'audio';
	const placeholder = source.status === 'loading'
		? 'Loading file…'
		: source.status === 'unavailable'
			? (source.kind === 'saved' ? 'The saved preview file is unavailable. Connect an input or select a file.' : 'The input file is unavailable to the host.')
			: 'Select file or connect an input to preview';
	const statusLine = message
		|| (audioState.status === 'loading' ? 'Rendering audio region…' : audioState.status === 'error' ? `Audio preview failed: ${String(audioState.error)}` : '')
		|| (source.status === 'loading' ? 'Loading file…' : '')
		|| (source.kind === 'input' && !hasStream && source.status === 'ready' ? 'The host supplied a still frame instead of a video stream; live playback is unavailable.' : '')
		|| (hasEffect && !canExactFrame ? 'Accurate frame needs a source file.' : '')
		|| (showPlayback ? `${duration.toFixed(2)} s · ${time.toFixed(2)} s` : `${Math.round(displaySize.w)}×${Math.round(displaySize.h)} · ${duration.toFixed(2)} s · ${time.toFixed(2)} s`);

	return <div className='flex h-full min-h-[280px] w-full flex-col bg-muted/30'>
		<div ref={previewAreaRef} className='relative min-h-[260px] flex-1 cursor-default overflow-hidden'
			onDoubleClick={fitToView}
			onWheel={(event) => { event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect(); const x = event.clientX - rect.left, y = event.clientY - rect.top; setView((old) => { const scale = Math.max(0.1, Math.min(10, old.scale * (event.deltaY > 0 ? 0.9 : 1.1))); return { scale, offsetX: x - (x - old.offsetX) * scale / old.scale, offsetY: y - (y - old.offsetY) * scale / old.scale }; }); }}
			onPointerDown={(event) => { if (event.button !== 1) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); panRef.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, vx: viewRef.current.offsetX, vy: viewRef.current.offsetY }; }}
			onPointerMove={(event) => { const pan = panRef.current; if (pan?.pointer === event.pointerId) setView((old) => ({ ...old, offsetX: pan.vx + event.clientX - pan.x, offsetY: pan.vy + event.clientY - pan.y })); }}
			onPointerUp={() => { panRef.current = null; }}
		>
			{domUrl && mode !== 'audio' && <div className='absolute box-border border border-foreground/20' style={{ ...mediaStyle, ...CHECKERBOARD }} />}
			{/* Ручки монтируются только с известным размером исходника: внутри ConvertHandleOverlay ранний return
			    стоит до хуков, и смена «есть размер / нет размера» на живом компоненте ломала бы порядок хуков. */}
			{!isCompare && mode !== 'audio' && origW > 0 && origH > 0 && <ConvertHandleOverlay settings={settings} outputMode={mode} previewMode={cropEdit ? 'original' : 'converted'} origW={origW} origH={origH} displayW={displaySize.w} displayH={displaySize.h} transform={view} onSettingsChange={onChange} />}
			{domUrl && isImage && mode !== 'audio' && <img ref={imgRef} crossOrigin='anonymous' src={domUrl} style={sourceStyle} alt='Original' onLoad={(event) => { const image = event.currentTarget; const size = { w: image.naturalWidth, h: image.naturalHeight }; setOrigImageSize(size); setInfo((old) => ({ hasVideo: true, hasAudio: old?.hasAudio ?? false, width: size.w, height: size.h, durationSec: 0, fps: old?.fps ?? 30, codec: old?.codec, pixFmt: old?.pixFmt })); if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); } }} />}
			{source.url && !isImage && mode !== 'audio' && <video ref={videoRef} crossOrigin='anonymous' src={source.url} loop muted playsInline preload='auto' style={sourceStyle}
				onLoadedMetadata={(event) => { const video = event.currentTarget; const next = videoInfo(video, infoRef.current); setInfo(next); setOrigVideoSize({ w: video.videoWidth, h: video.videoHeight }); setDuration(next.durationSec); video.play().then(() => video.pause()).catch(() => {}); if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); } }}
				onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); const at = videoRef.current?.currentTime ?? timeRef.current; setTime(at); if (sourceRef.current.target && hasEffectRef.current) queue.requestFrame(at); if (sourceRef.current.target && viewModeRef.current === 'compare') originalQueue.requestFrame(at); }} onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
				onError={() => setMessage('Preview playback not supported; use Accurate frame.')} />}
			{/* Постер входа без потока: статичный кадр как источник живого canvas. */}
			{!source.url && source.posterUrl && !isImage && mode !== 'audio' && <img ref={fallbackImgRef} crossOrigin='anonymous' src={source.posterUrl} alt='Source frame' style={sourceStyle} onLoad={(event) => { const image = event.currentTarget; const size = { w: image.naturalWidth, h: image.naturalHeight }; setOrigVideoSize(size); setInfo((old) => old ? { ...old, width: size.w, height: size.h } : { hasVideo: true, hasAudio: false, width: size.w, height: size.h, durationSec: 0, fps: 30 }); setDuration((oldDuration) => oldDuration || info?.durationSec || 0); if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); } }} />}
			<canvas ref={convertedCanvasRef} style={{ ...mediaStyle, ...CHECKERBOARD, zIndex: 1, display: showCanvas ? 'block' : 'none' }} />
			{showGreen && queue.frameUrl && <img src={queue.frameUrl} style={{ ...mediaStyle, zIndex: 1, pointerEvents: 'none' }} alt='Accurate preview' />}
			{isCompare && originalQueue.frameUrl && <div className='pointer-events-none absolute overflow-hidden' style={{ left: view.offsetX, top: view.offsetY, width: Math.max(0, displaySize.w * view.scale * wipeX / 100), height: displaySize.h * view.scale, zIndex: 2 }}><img src={originalQueue.frameUrl} style={{ position: 'absolute', left: 0, top: 0, width: displaySize.w * view.scale, height: displaySize.h * view.scale }} alt='Original' /></div>}
			{isCompare && domUrl && <><span className='pointer-events-none absolute z-[3] rounded bg-background/70 px-1 text-[0.625rem] text-primary' style={{ left: view.offsetX + 4, top: view.offsetY + 4 }}>Original</span><span className='pointer-events-none absolute z-[3] rounded bg-background/70 px-1 text-[0.625rem] text-success' style={{ left: view.offsetX + displaySize.w * view.scale - 46, top: view.offsetY + 4 }}>Result</span><div onMouseDown={onWipeDown} className='absolute z-[3] w-0.5 cursor-ew-resize bg-primary' style={{ left: view.offsetX + displaySize.w * view.scale * wipeX / 100 - 1, top: view.offsetY, height: displaySize.h * view.scale }}><div className='absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary' /></div></>}
			{mode === 'audio' && source.url && <ConvertAudioWave url={source.url} />}
			<audio ref={audioRef} className='hidden' />
			{domUrl && mode !== 'audio' && (origW > 0 || convertedSize) && <PreviewStateBadge state={dotState} lang={lang} />}
			{!domUrl && <div className='pointer-events-none absolute inset-0 z-[2] flex items-center justify-center px-6 text-center text-sm text-muted-foreground'>{placeholder}</div>}
			<div className='pointer-events-none absolute bottom-1 right-2 z-[3] font-mono text-[0.625rem] text-muted-foreground'>{Math.round(view.scale * 100)}%</div>
		</div>

		<PreviewToolbar ref={toolbarRef} playing={playing} onTogglePlay={togglePlay} onStepFrame={stepFrame} showPlayback={showPlayback} disabled={!source.url} lang={lang}
			progressSlot={<PreviewTimeline ref={timelineRef} duration={duration} cellCount={cellCount} cellStates={queue.cellStates} onSeek={seekTo}>
				{source.url && duration > 0 && <PreviewWaveform url={source.url} duration={duration} onSeek={seekTo} onRegion={onRegion} audioMode={audioMode} onPlayMode={onPlayMode} lang={lang} />}
			</PreviewTimeline>}
			rightSlot={<span className='font-mono text-[10px] text-muted-foreground'>{Math.round(displaySize.w)} × {Math.round(displaySize.h)}</span>}
			bottomSlot={<div className='flex flex-wrap items-center gap-2'>
				<div className='flex overflow-hidden rounded-sm border border-border'>
					{(['converted', 'compare'] as const).map((item) => <button key={item} type='button' onClick={() => setViewMode(item)} className={`cursor-pointer px-2 py-1 text-[10px] outline-none ${viewMode === item ? 'bg-primary/20 font-semibold text-primary' : 'bg-background text-muted-foreground hover:text-foreground'}`}>{item === 'compare' ? 'Compare' : 'Result'}</button>)}
				</div>
				<button type='button' disabled={!canExactFrame || !hasEffect || queue.frameState === 'loading'} onClick={() => { const at = videoRef.current?.currentTime ?? timeRef.current; queue.requestFrame(at); if (viewMode === 'compare') originalQueue.requestFrame(at); }} className={`cursor-pointer rounded-sm border px-2 py-1 text-[10px] outline-none disabled:cursor-default disabled:opacity-50 ${showGreen ? 'border-success bg-success/15 font-semibold text-success' : 'border-border bg-background text-muted-foreground hover:text-foreground'}`} title='Render the exact ffmpeg frame for the current time'>Accurate frame</button>
				<span className='min-w-0 flex-1 truncate text-xs text-muted-foreground' title={statusLine}>{statusLine}</span>
			</div>}
		/>
	</div>;
}

function ConvertAudioWave({ url }: { url: string }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const { wavesurfer, isPlaying } = useWavesurfer({ container: containerRef, url, height: 150, waveColor: 'rgba(128,128,128,0.4)', progressColor: 'rgba(128,128,128,0.8)', cursorColor: 'rgba(128,128,128,1)', cursorWidth: 1, barWidth: 2, barGap: 1, barRadius: 2, dragToSeek: true, normalize: true });
	// Цвета — из темы окна (строкой для wavesurfer), без пересоздания: оно заново декодировало бы файл.
	useEffect(() => {
		if (!wavesurfer) return;
		const element = containerRef.current;
		wavesurfer.setOptions({
			waveColor: themeColor(element, 'muted-foreground', 'rgba(128,128,128,0.4)', 0.4),
			progressColor: themeColor(element, 'primary', 'rgba(128,128,128,0.8)'),
			cursorColor: themeColor(element, 'foreground', 'rgba(128,128,128,1)'),
		});
	}, [wavesurfer]);
	return <div className='absolute inset-0 z-[6] flex flex-col justify-center bg-muted px-6'><div ref={containerRef} className='w-full cursor-pointer' /><div className='mt-3.5 flex items-center gap-2.5'><button type='button' aria-label='Play audio waveform' onClick={() => wavesurfer?.playPause()} className='h-[34px] w-[34px] cursor-pointer rounded-full border border-border bg-background text-foreground'>{isPlaying ? '⏸' : '▶'}</button><span className='font-mono text-[0.6875rem] text-muted-foreground'>Audio output — waveform (no video preview)</span></div></div>;
}
