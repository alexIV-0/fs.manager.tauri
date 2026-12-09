// src/NODE_WIN/nodes/properties/ConvertEdit/ConvertPreview.tsx
//
// Left panel: converted-frame preview with the unified render-bar workflow (same as
// KeyingPreview). Live client-side canvas approximation (🟡) → accurate ffmpeg frame
// swapped in on pause (🟢). The old Original/Converted toggle is gone — fidelity is
// shown by the corner dot, not chosen. Render-bar timeline shows cached cells & scrubs.
// Interactive scale/crop/position handles (ConvertHandleOverlay) stay.

import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { useWavesurfer } from '@wavesurfer/react';
import { unwrap } from '@/Utils/specta';
import type { PreviewRenderSpec } from '@/bindings';
import { ConvertSettings, FALLBACK_IMAGE_FORMATS, buildPreviewFilterString, buildAudioFilterString } from './types';
import { renderConvertPreview } from './convertPreviewCanvas';
import { checkerboardStyle } from '@/Utils/CheckerboardBg';
import ConvertHandleOverlay from './ConvertHandleOverlay';
import PreviewToolbar, { type PreviewToolbarHandle } from '../PreviewToolbar';
import PreviewTimeline, { type PreviewTimelineHandle } from '../PreviewTimeline';
import PreviewStateDot from '../PreviewStateDot';
import { useWindowHost } from '../host';
import { PreviewState } from '../previewState';
import { useViewportTransform } from '@/NODE_WIN/hooks/useViewportTransform';
import { cn } from '@kit/ui/cn';

const CONTROLS_H = 84;

interface ConvertPreviewProps {
	filePath: string;
	settings: ConvertSettings;
	/** Fires when the timecode changes so the panel can show it */
	onTimecodeChange?: (tc: number) => void;
	/** Called when interactive handles change a filter value */
	onSettingsChange?: (s: ConvertSettings) => void;
	/** Fires once when the source file dimensions become known */
	onOrigSizeDetected?: (w: number, h: number) => void;
}

export default function ConvertPreview({ filePath, settings, onTimecodeChange, onSettingsChange, onOrigSizeDetected }: ConvertPreviewProps) {
	const host = useWindowHost();
	const containerRef    = useRef<HTMLDivElement>(null);
	const previewAreaRef  = useRef<HTMLDivElement>(null);
	const videoRef        = useRef<HTMLVideoElement>(null);
	const imgRef          = useRef<HTMLImageElement>(null);
	const convertedCanvasRef = useRef<HTMLCanvasElement>(null);
	const toolbarRef      = useRef<PreviewToolbarHandle>(null);
	const timelineRef     = useRef<PreviewTimelineHandle>(null);
	const rafRef          = useRef<number>(0);
	const durationRef     = useRef(0);

	const [playing, setPlaying] = useState(false);
	const [duration, setDuration] = useState(0);
	// View toggle: 'original' for editing crop on the source frame, 'converted' (Result)
	// for the rendered output where the accurate-frame engine lives.
	const [mode, setMode] = useState<'converted' | 'compare'>('converted');
	const [wipeX, setWipeX] = useState(50); // % положение полосы сравнения (режим compare)
	const wipeGeomRef = useRef({ offsetX: 0, offsetY: 0, scale: 1, displayW: 1, displayH: 1 });
	const regionRef = useRef<{ start: number; end: number } | null>(null); // выбранный регион на вейвформе
	const regionPlayRef = useRef(false); // идёт ли зацикленное проигрывание региона
	const audioRef = useRef<HTMLAudioElement>(null); // плеер отрендеренного аудио-региона
	const [audioMode, setAudioMode] = useState<'original' | 'processed'>('processed');
	const audioModeRef = useRef(audioMode);
	audioModeRef.current = audioMode;
	const [audioErr, setAudioErr] = useState<string | null>(null);
	const modeRef = useRef(mode);
	modeRef.current = mode;

	// ── Converted output size (from the rendered canvas) ───────────────────
	const [convertedSize, setConvertedSize] = useState<{ w: number; h: number } | null>(null);
	const convertedSizeRef = useRef(convertedSize);
	convertedSizeRef.current = convertedSize;

	// ── Original image size (for static image files) ───────────────────────
	const [origImageSize, setOrigImageSize] = useState<{ w: number; h: number } | null>(null);
	const origImageSizeRef = useRef(origImageSize);
	origImageSizeRef.current = origImageSize;

	// ── Original video size (from loadedmetadata) ──────────────────────────
	const [origVideoSize, setOrigVideoSize] = useState<{ w: number; h: number } | null>(null);

	// ── Auto-fit guard: only fit to view on first load per file ───────────
	const hasAutoFitRef = useRef(false);

	// ── Store + derived outputMode ─────────────────────────────────────────
	const fileTypes    = host.useFileTypes();

	// Computed at render time so both the overlay and the canvas renderer can use it
	const imageExts  = fileTypes.find((e) => e.id === 'image')?.path ?? FALLBACK_IMAGE_FORMATS;
	const audioExts  = fileTypes.find((e) => e.id === 'audio')?.path ?? [];
	const outputExt  = settings.outputExtension.toLowerCase();
	const outputMode: 'image' | 'video' | 'audio' =
		imageExts.includes(outputExt) ? 'image' :
		audioExts.includes(outputExt) ? 'audio' :
		'video';
	const outputModeRef = useRef(outputMode);
	outputModeRef.current = outputMode;

	const fileUrl = filePath ? host.files.url(filePath) : '';

	const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff', 'tif', 'tga', 'dpx']);
	const fileExt    = filePath.split('.').pop()?.toLowerCase() ?? '';
	const isImage    = IMAGE_EXTS.has(fileExt);

	const settingsRef = useRef(settings);
	settingsRef.current = settings;

	// ── Filtergraph (single source of truth — same builder as the export) ───
	const settingsStr = JSON.stringify(settings);
	const filterGraph = useMemo(
		() => buildPreviewFilterString(settings, outputMode),
		[settingsStr, outputMode], // eslint-disable-line react-hooks/exhaustive-deps
	);
	// Audio output has no frame to render; an empty graph means "no visible change".
	const hasEffect = outputMode !== 'audio' && filterGraph.length > 0;

	const cellCount = useMemo(
		() => (duration > 0 ? Math.min(600, Math.max(20, Math.round(duration * 4))) : 1),
		[duration],
	);

	const buildSpec = useCallback(
		(time: number): PreviewRenderSpec | null => {
			if (!filePath || !hasEffect) return null;
			return {
				inputs: [{ path: filePath, seek: time }],
				filterGraph,
				complex: false,
				outLabel: null,
				time,
				maxDim: null,
				namespace: 'convert',
			};
		},
		[filePath, hasEffect, filterGraph],
	);

	const { cellStates, frameUrl, frameState, requestFrame } = host.usePreview({
		duration,
		cellCount,
		buildSpec,
		graphKey: `${filePath}|${outputMode}|${filterGraph}`,
	});

	// Второй пайплайн: оригинал через ffmpeg (пустой фильтрграф) — для кадр-в-кадр Compare
	// (тот же декодер, что и у результата → нет рассинхрона браузер/ffmpeg).
	const buildOrigSpec = useCallback(
		(time: number): PreviewRenderSpec | null =>
			filePath ? { inputs: [{ path: filePath, seek: time }], filterGraph: '', complex: false, outLabel: null, time, maxDim: null, namespace: 'convert-orig' } : null,
		[filePath],
	);
	const origPreview = host.usePreview({ duration, cellCount, buildSpec: buildOrigSpec, graphKey: `${filePath}|orig` });

	// Reset sizes and auto-fit guard on file change
	useEffect(() => {
		setOrigImageSize(null);
		origImageSizeRef.current = null;
		setOrigVideoSize(null);
		setConvertedSize(null);
		convertedSizeRef.current = null;
		hasAutoFitRef.current = false;
	}, [filePath]);

	// ── Zoom / Pan / Fit — общий вьюпорт-хук ────────────────────────────────
	//
	// Размер кадра плавающий: результат конвертации может быть не равен исходнику
	// (кроп и скейл живут внутри фильтра), и становится известен только после
	// клиентского рендера. Порядок кандидатов менять нельзя — вписывать будет не то.
	// `transformRef` не нужен: геометрия для полосы сравнения отдельно копится в
	// `wipeGeomRef` при рендере, а ручки кропа считают координаты сами.
	const { transform, fitToView, refitToSource } = useViewportTransform({
		areaRef: previewAreaRef,
		getSourceSize: () => {
			const v = videoRef.current;
			const w = convertedSizeRef.current?.w ?? origImageSizeRef.current?.w ?? v?.videoWidth ?? 0;
			const h = convertedSizeRef.current?.h ?? origImageSizeRef.current?.h ?? v?.videoHeight ?? 0;
			return w && h ? { w, h } : null;
		},
		padding: 20,
		minScale: 0.1,
		maxScale: 10,
	});

	// ── Video metadata / size detection ───────────────────────────────────

	const [playbackError, setPlaybackError] = useState(false);

	useEffect(() => {
		if (!fileUrl || isImage) return;
		const v = videoRef.current;
		if (!v) return;
		setPlaybackError(false);
		const onMeta = () => {
			durationRef.current = v.duration;
			setDuration(v.duration);
			setOrigVideoSize({ w: v.videoWidth, h: v.videoHeight });
			onOrigSizeDetected?.(v.videoWidth, v.videoHeight);
			// A hidden, paused video doesn't reliably decode a frame for the canvas in
			// WKWebView. Autoplay (muted+loop) keeps decoded frames flowing — same proven
			// approach as the ffSwitch/VideoAdjust preview. User can pause/seek afterwards.
			// Декодируем первый кадр, но НЕ оставляем воспроизведение — стартуем на паузе.
			v.play().then(() => v.pause()).catch(() => {});
			if (!hasAutoFitRef.current) {
				hasAutoFitRef.current = true;
				requestAnimationFrame(fitToView);
			}
		};
		const onError = () => setPlaybackError(true);
		v.addEventListener('loadedmetadata', onMeta, { once: true });
		v.addEventListener('error', onError);
		return () => {
			v.removeEventListener('loadedmetadata', onMeta);
			v.removeEventListener('error', onError);
		};
	}, [fileUrl, isImage, fitToView, onOrigSizeDetected]);

	// ── Sync playing state + request an accurate frame on pause ─────────────

	useEffect(() => {
		const v = videoRef.current;
		if (!v) return;
		const onPlay  = () => setPlaying(true);
		const onPause = () => {
			setPlaying(false);
			requestFrame(v.currentTime);
			if (modeRef.current === 'compare') origPreview.requestFrame(v.currentTime);
		};
		setPlaying(!v.paused);
		v.addEventListener('play', onPlay);
		v.addEventListener('pause', onPause);
		return () => {
			v.removeEventListener('play', onPlay);
			v.removeEventListener('pause', onPause);
		};
	}, [fileUrl, requestFrame]);

	// ── Draw converted frame onto the canvas (client-side, no ffmpeg) ──────

	const drawConverted = useCallback(() => {
		const cvs = convertedCanvasRef.current;
		if (!cvs) return;

		let source: CanvasImageSource | null = null;
		let sw = 0;
		let sh = 0;
		if (isImage) {
			const im = imgRef.current;
			if (im && im.complete && im.naturalWidth > 0) { source = im; sw = im.naturalWidth; sh = im.naturalHeight; }
		} else {
			const v = videoRef.current;
			if (v && v.readyState >= 2 && v.videoWidth > 0) { source = v; sw = v.videoWidth; sh = v.videoHeight; }
		}
		if (!source) return;

		const rendered = renderConvertPreview(source, sw, sh, settingsRef.current, outputModeRef.current);
		if (!rendered) return;

		if (cvs.width !== rendered.width || cvs.height !== rendered.height) {
			cvs.width = rendered.width;
			cvs.height = rendered.height;
		}
		const ctx = cvs.getContext('2d');
		if (!ctx) return;
		ctx.clearRect(0, 0, cvs.width, cvs.height);
		ctx.drawImage(rendered, 0, 0);

		const prev = convertedSizeRef.current;
		if (!prev || prev.w !== rendered.width || prev.h !== rendered.height) {
			const size = { w: rendered.width, h: rendered.height };
			convertedSizeRef.current = size;
			setConvertedSize(size);
			// Первый расчёт — вписывание, дальше ПЕРЕНОС вида. Размер выхода здесь
			// меняется от кропа и скейла, которые крутят слайдером: вписывание на
			// каждое движение выбрасывало бы из приближения, в котором человек как
			// раз и разглядывает результат.
			const first = !hasAutoFitRef.current;
			hasAutoFitRef.current = true;
			requestAnimationFrame(() => (first ? fitToView() : refitToSource()));
		}
	}, [isImage, fitToView, refitToSource]);

	// ── RAF loop: progress + timeline playhead + live converted render ──────

	useEffect(() => {
		const loop = () => {
			const v = videoRef.current;
			if (v && v.duration > 0) {
				const r = regionRef.current;
				if (regionPlayRef.current && r && !v.paused && v.currentTime >= r.end) v.currentTime = r.start;
				toolbarRef.current?.update(v.currentTime, v.duration);
				timelineRef.current?.update(v.currentTime, v.duration);
			}
			drawConverted();
			rafRef.current = requestAnimationFrame(loop);
		};
		rafRef.current = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(rafRef.current);
	}, [drawConverted]);

	// Пробел: play/pause. Регион выбран → играем аудио региона (зациклено, со звуком);
	// нет региона → играем видео целиком с оригинальным звуком.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.code !== 'Space') return;
			const el = e.target as HTMLElement | null;
			const tag = el?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
			e.preventDefault();
			const v = videoRef.current;
			const a = audioRef.current;
			// Что-то играет → стоп всё.
			if ((a && !a.paused) || (v && !v.paused)) {
				a?.pause();
				if (v) { v.pause(); v.muted = true; }
				regionPlayRef.current = false;
				return;
			}
			const r = regionRef.current;
			if (r && a && filePath) {
				// Регион → играем выбранный режим (Original / Filtered).
				playRegionAudio(audioModeRef.current);
			} else if (v) {
				// Нет региона → видео целиком с оригинальным звуком.
				v.muted = false;
				regionPlayRef.current = false;
				v.play().catch(() => {});
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [filePath]);

	// Auto-switch to Result view when settings change so the user sees the effect.
	useEffect(() => {
		if (!filePath) return;
		// настройки изменились — текущий режим (Result/Compare) не трогаем
	}, [settingsStr, filePath]);

	// ── Re-request the accurate frame when graph / file / duration / view changes ──

	useEffect(() => {
		if (!filePath || !hasEffect) return;
		if (!isImage && duration <= 0) return; // video: wait for metadata (duration)
		requestFrame(videoRef.current?.currentTime ?? 0);
		if (mode === 'compare') origPreview.requestFrame(videoRef.current?.currentTime ?? 0);
	}, [filterGraph, filePath, duration, hasEffect, isImage, outputMode, mode, requestFrame]);

	// ── Seek ───────────────────────────────────────────────────────────────

	const seekTo = useCallback((ratio: number) => {
		const v = videoRef.current;
		if (!v) return;
		regionPlayRef.current = false;
		audioRef.current?.pause();
		const t = ratio * durationRef.current;
		v.currentTime = t;
		onTimecodeChange?.(t);
		requestFrame(t);
		if (modeRef.current === 'compare') origPreview.requestFrame(t);
	}, [onTimecodeChange, requestFrame]);

	const handleRegion = useCallback((r: { start: number; end: number } | null) => {
		regionRef.current = r;
		regionPlayRef.current = false;
		audioRef.current?.pause();
	}, []);

	// Рендер + проигрывание аудио региона в выбранном режиме: 'processed' = с -af фильтрами,
	// 'original' = пустая цепочка (исходный участок). Один путь через preview_render_audio.
	const playRegionAudio = useCallback((m: 'original' | 'processed') => {
		const r = regionRef.current;
		const a = audioRef.current;
		if (!r || !a || !filePath) return;
		const filter = m === 'processed' ? buildAudioFilterString(settingsRef.current.audio) : '';
		host.preview.renderAudio({ path: filePath, start: r.start, duration: Math.max(0.05, r.end - r.start), filter })
			.then((res) => {
				const out = unwrap(res);
				if (!audioRef.current) return;
				setAudioErr(null);
				audioRef.current.src = host.files.url(out.path);
				audioRef.current.loop = true;
				audioRef.current.currentTime = 0;
				audioRef.current.play().catch(() => {});
			})
			.catch((err) => setAudioErr(String((err && (err as { message?: string }).message) || err)));
	}, [filePath]);

	const handlePlayMode = useCallback((m: 'original' | 'processed') => {
		videoRef.current?.pause();
		setAudioMode(m);
		audioModeRef.current = m;
		playRegionAudio(m);
	}, [playRegionAudio]);

	// Авто-сброс сообщения об ошибке аудио-превью.
	useEffect(() => {
		if (!audioErr) return;
		const t = window.setTimeout(() => setAudioErr(null), 6000);
		return () => window.clearTimeout(t);
	}, [audioErr]);

	const togglePlay = useCallback(() => {
		const v = videoRef.current;
		if (!v) return;
		if (v.paused) v.play().catch(() => {}); else v.pause();
	}, []);

	const stepFrame = useCallback((dir: 1 | -1) => {
		const v = videoRef.current;
		if (!v) return;
		v.pause();
		v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + dir * (1 / 30)));
		onTimecodeChange?.(v.currentTime);
		requestFrame(v.currentTime);
		if (modeRef.current === 'compare') origPreview.requestFrame(v.currentTime);
	}, [onTimecodeChange, requestFrame]);

	// ── Display dimensions ─────────────────────────────────────────────────

	const v        = videoRef.current;
	const vidW     = v?.videoWidth  || 1920;
	const vidH     = v?.videoHeight || 1080;
	const isCompare = mode === 'compare';
	// Активен crop-фильтр → показываем исходник с ручками (правка кропа), иначе результат.
	const cropActive = (outputMode === 'image' ? settings.image.filters : settings.video.filters).some((f) => f.type === 'crop' && f.enabled !== false);
	const cropEdit = mode === 'converted' && cropActive;
	const processedView = isCompare || (mode === 'converted' && !cropActive);
	const displayW = processedView && convertedSize ? convertedSize.w : (origImageSize?.w ?? vidW);
	const displayH = processedView && convertedSize ? convertedSize.h : (origImageSize?.h ?? vidH);

	// Original frame dimensions for the frame-boundary outline / handles
	const origW = origImageSize?.w ?? origVideoSize?.w ?? 0;
	const origH = origImageSize?.h ?? origVideoSize?.h ?? 0;

	const mediaStyle: React.CSSProperties = {
		position: 'absolute',
		left:     transform.offsetX,
		top:      transform.offsetY,
		width:    displayW * transform.scale,
		height:   displayH * transform.scale,
		imageRendering: 'auto',
	};
	wipeGeomRef.current = { offsetX: transform.offsetX, offsetY: transform.offsetY, scale: transform.scale, displayW, displayH };

	// ── Display rule per view ──────────────────────────────────────────────
	// Original view → source frame (+ crop handles). Result view → 🟡 live canvas,
	// swapped to 🟢 accurate ffmpeg frame on pause when an effect is active.
	const engineActive = processedView && hasEffect;
	const showGreen  = engineActive && !playing && frameState === 'cached' && !!frameUrl;
	const showCanvas = processedView && !showGreen;
	// Исходник (браузерный <video>/<img>) — база ТОЛЬКО при правке кропа; иначе скрыт.
	// В Compare оригинал берётся не отсюда, а из ffmpeg (origPreview) — кадр-в-кадр.
	const sourceStyle: React.CSSProperties = cropEdit
		? { ...mediaStyle, zIndex: 1 }
		: { position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' };
	// Перетаскивание полосы сравнения.
	const onWipeDown = (e: React.MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		const move = (ev: MouseEvent) => {
			const area = previewAreaRef.current;
			if (!area) return;
			const g = wipeGeomRef.current;
			const w = g.displayW * g.scale;
			if (w <= 0) return;
			const x = ev.clientX - area.getBoundingClientRect().left - g.offsetX;
			setWipeX(Math.max(0, Math.min(100, (x / w) * 100)));
		};
		const up = () => {
			window.removeEventListener('mousemove', move);
			window.removeEventListener('mouseup', up);
		};
		window.addEventListener('mousemove', move);
		window.addEventListener('mouseup', up);
	};
	const dotState: PreviewState =
		cropEdit ? 'original' : (!hasEffect ? 'original' : (showGreen ? 'cached' : 'approx'));

	// ── Render ─────────────────────────────────────────────────────────────

	return (
		<div ref={containerRef} className='flex h-full w-full flex-col bg-ws-well'>
			{/* Preview area */}
			<div ref={previewAreaRef} className='relative flex-1 cursor-default overflow-hidden bg-ws-well' onDoubleClick={fitToView}>
				{/* Frame background — checkerboard + border */}
				{fileUrl && (origW > 0 || convertedSize) && (
					<div
						className='absolute box-border border border-foreground/[0.12]'
						style={{
							left: transform.offsetX,
							top: transform.offsetY,
							width: displayW * transform.scale,
							height: displayH * transform.scale,
							...checkerboardStyle,
						}}
					/>
				)}

				{/* Interactive scale / crop / position handles */}
				{onSettingsChange && !isCompare && outputMode !== 'audio' && (
					<ConvertHandleOverlay
						settings={settings}
						outputMode={outputMode}
						previewMode={cropEdit ? 'original' : 'converted'}
						origW={origW}
						origH={origH}
						displayW={displayW}
						displayH={displayH}
						transform={transform}
						onSettingsChange={onSettingsChange}
					/>
				)}

				{/* Static image — always mounted (display source / canvas source) */}
				{fileUrl && isImage && (
					<img
						ref={imgRef}
						crossOrigin='anonymous'
						src={fileUrl}
						onLoad={(e) => {
							const img  = e.currentTarget;
							const size = { w: img.naturalWidth, h: img.naturalHeight };
							setOrigImageSize(size);
							origImageSizeRef.current = size;
							onOrigSizeDetected?.(img.naturalWidth, img.naturalHeight);
							if (!hasAutoFitRef.current) {
								hasAutoFitRef.current = true;
								requestAnimationFrame(() => fitToView());
							}
						}}
						style={sourceStyle}
						alt='Original'
					/>
				)}

				{/* Video element — always mounted for timecode/dimensions/converted source */}
				{fileUrl && !isImage && (
					<video
						ref={videoRef}
						crossOrigin='anonymous'
						src={fileUrl}
						loop
						muted
						playsInline
						preload='auto'
						style={sourceStyle}
					/>
				)}

				{/* 🟡 Live converted approximation — client-side canvas over checkerboard */}
				<canvas
					ref={convertedCanvasRef}
					style={{
						...mediaStyle,
						...checkerboardStyle,
						zIndex: 1,
						display: showCanvas ? 'block' : 'none',
					}}
				/>

				{/* 🟢 Accurate ffmpeg frame — swapped in on pause for the cached cell */}
				{showGreen && frameUrl && (
					<img
						src={frameUrl}
						style={{ ...mediaStyle, zIndex: 1, pointerEvents: 'none' }}
						alt='Accurate preview'
					/>
				)}

				{/* Compare: оригинал через ffmpeg (кадр-в-кадр), слева от полосы.
				    Обрезка контейнером width+overflow (надёжнее clip-path в WKWebView). */}
				{isCompare && origPreview.frameUrl && (
					<div
						style={{
							position: 'absolute',
							left: transform.offsetX,
							top: transform.offsetY,
							width: Math.max(0, displayW * transform.scale * (wipeX / 100)),
							height: displayH * transform.scale,
							overflow: 'hidden',
							zIndex: 2,
							pointerEvents: 'none',
						}}
					>
						<img
							src={origPreview.frameUrl}
							style={{ position: 'absolute', left: 0, top: 0, width: displayW * transform.scale, height: displayH * transform.scale }}
							alt='Original'
						/>
					</div>
				)}

				{/* Compare wipe: polosa + side labels */}
				{isCompare && fileUrl && (
					<>
						<div
							className='pointer-events-none absolute z-[3] rounded-3 bg-surface-overlay/60 px-1 py-px text-[0.5625rem] text-primary'
							style={{ left: transform.offsetX + 4, top: transform.offsetY + 4 }}
						>
							Original
						</div>
						<div
							className='pointer-events-none absolute z-[3] rounded-3 bg-surface-overlay/60 px-1 py-px text-[0.5625rem] text-success'
							style={{ left: transform.offsetX + displayW * transform.scale - 46, top: transform.offsetY + 4 }}
						>
							Result
						</div>
						<div
							onMouseDown={onWipeDown}
							className='absolute z-[3] w-0.5 cursor-ew-resize bg-primary'
							style={{
								left: transform.offsetX + displayW * transform.scale * (wipeX / 100) - 1,
								top: transform.offsetY,
								height: displayH * transform.scale,
							}}
						>
							<div className='absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ws-well bg-primary' />
						</div>
					</>
				)}

				{/* Audio output → вейвформа источника вместо видео-превью */}
				{outputMode === 'audio' && filePath && <ConvertAudioWave filePath={filePath} />}

				{/* Скрытый плеер отрендеренного аудио-региона (превью аудио-фильтров) */}
				<audio ref={audioRef} className='hidden' />

				{/* Fidelity indicator */}
				{fileUrl && (origW > 0 || convertedSize) && <PreviewStateDot state={dotState} showLabel />}

				{!isImage && fileUrl && playbackError && (
					<div className='pointer-events-none absolute inset-0 z-[2] flex items-center justify-center p-4 text-center text-xs text-warning/85'>
						Preview playback not supported for this codec.<br/>
						Adjust settings to render a frame.
					</div>
				)}

				{!fileUrl && (
					<div className='pointer-events-none absolute inset-0 z-[2] flex items-center justify-center text-[0.8125rem] text-foreground/30'>
						Select file to preview
					</div>
				)}

				{/* Ошибка аудио-превью (напр. фильтра нет в сборке ffmpeg) */}
				{audioErr && (
					<div className='pointer-events-none absolute bottom-2 left-1/2 z-[7] max-w-[90%] -translate-x-1/2 rounded bg-destructive/90 px-2.5 py-1 text-center text-[0.6875rem] text-destructive-foreground'>
						Аудио-превью не отрисовалось: {audioErr}
					</div>
				)}

				{/* Zoom indicator */}
				<div className='pointer-events-none absolute bottom-1 right-2 z-[3] font-mono text-[0.625rem] text-foreground/35'>
					{Math.round(transform.scale * 100)}%
				</div>
			</div>

			{/* Controls — render-bar timeline replaces the thin progress bar */}
			<PreviewToolbar
				ref={toolbarRef}
				playing={playing}
				onTogglePlay={togglePlay}
				onSeek={seekTo}
				showPlayback={!isImage && outputMode !== 'audio'}
				showFrameStep
				onStepFrame={stepFrame}
				height={isImage ? CONTROLS_H / 2 : undefined}
				progressSlot={!isImage && outputMode !== 'audio' ? (
					<PreviewTimeline
						ref={timelineRef}
						duration={duration}
						cellCount={cellCount}
						cellStates={cellStates}
						onSeek={seekTo}
						audioUrl={filePath ? host.files.url(filePath) : undefined}
						onRegion={handleRegion}
						audioMode={audioMode}
						onPlayMode={handlePlayMode}
					/>
				) : undefined}
				bottomSlot={
					<div className='flex gap-1'>
						{(['converted', 'compare'] as const).map((m) => (
							<button
								key={m}
								type='button'
								onClick={() => setMode(m)}
								className={cn(
									'flex-1 cursor-pointer rounded-3 border px-2 py-[3px] text-[0.625rem] outline-none',
									mode === m ? 'border-primary bg-primary/20 font-semibold text-primary' : 'border-border bg-ws-control font-normal text-ws-5',
								)}
								title={m === 'compare' ? 'Сравнение оригинал/результат — тащи полосу' : 'Результат — точный кадр на паузе'}
							>
								{m === 'compare' ? 'Compare' : 'Result'}
							</button>
						))}
					</div>
				}
			/>
		</div>
	);
}

// Вейвформа источника для аудио-вывода (вместо видео-превью). Переиспользует wavesurfer
// (как PREVIEW_WIN/AudioPreview). Клик/драг по волне = seek.
function ConvertAudioWave({ filePath }: { filePath: string }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const host = useWindowHost();
	// Цвета волны — данные для canvas wavesurfer: CSS-переменные темы он не понимает, поэтому строками.
	const { wavesurfer, isPlaying } = useWavesurfer({
		container: containerRef,
		url: host.files.url(filePath),
		height: 150,
		waveColor: '#3a4a52',
		progressColor: '#4fc3f7',
		cursorColor: '#fff',
		cursorWidth: 1,
		barWidth: 2,
		barGap: 1,
		barRadius: 2,
		dragToSeek: true,
		normalize: true,
	});
	return (
		<div className='absolute inset-0 z-[6] flex flex-col justify-center bg-ws-well px-6'>
			<div ref={containerRef} className='w-full cursor-pointer' />
			<div className='mt-3.5 flex items-center gap-2.5'>
				<button
					type='button'
					onClick={() => wavesurfer?.playPause()}
					className='h-[34px] w-[34px] cursor-pointer rounded-full border border-border bg-ws-raised text-ws-1 outline-none'
				>
					{isPlaying ? '⏸' : '▶'}
				</button>
				<span className='font-mono text-[0.6875rem] text-ws-4'>Audio output — waveform (no video preview)</span>
			</div>
		</div>
	);
}
