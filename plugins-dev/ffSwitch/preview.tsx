// Live-canvas и точный ffmpeg-кадр ffSwitch 0.2 — перенос VideoAdjustPreview 0.1.
// BG tiles, boxblur/eq/hFlip, FG fitPercent/copies и shadow повторяют граф; render-bar
// работает через переносимую usePreviewQueue. Ручной файл уходит в host.frame явным path,
// подключённый вход — портом; реальное видео входа даёт host.media.input.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PluginWindowHost, WindowInput, WindowMedia } from '../../kit/plugin/contract';
import { usePreviewQueue } from '../../kit/plugin/usePreviewQueue';
import { fitTransform, refitPreservingView, type Size, type ViewTransform } from '../../kit/utils/viewTransform';
import { applyBoxBlur, applyFfmpegEq, makeShadowLayer } from '../../kit/media/canvasFilters';
import { buildFfSwitchGraph, shadowGeometry } from './graph';
import { oppositeFormat, defaultFgShadow, type FgShadowSettings, type VideoAdjustSettings } from './settings';
import { PreviewTimeline, PreviewToolbar, type TimelineHandle } from './timeline';
import {
	BG_PORT,
	FG_PORT,
	buildFfSwitchFrameSpec,
	loadConnectedPreviewMedia,
	manualPreviewActive,
	previewCellCount,
	previewFrameLayout,
	previewMediaHint,
	previewMediaKind,
	previewSlotSources,
	type ManualSlot,
	type SlotMedia,
} from './windowModel';

const CHECKERBOARD = {
	backgroundColor: '#8a8a8a',
	backgroundImage: 'linear-gradient(45deg, #666 25%, transparent 25%), linear-gradient(-45deg, #666 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #666 75%), linear-gradient(-45deg, transparent 75%, #666 75%)',
	backgroundSize: '20px 20px',
	backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
};

type Dim = { w: number; h: number };
type Drawable = { source: CanvasImageSource; width: number; height: number };

async function settle<T>(promise: Promise<T>): Promise<T | null> {
	try {
		return await promise;
	} catch {
		return null;
	}
}

const EMPTY_SLOT: SlotMedia = { media: null, info: null, fallback: false };
const emptySlots = (): Record<ManualSlot, SlotMedia> => ({ fg: EMPTY_SLOT, bg: EMPTY_SLOT });

/**
 * Буфер под BG-плитку. Плитки считаются по отдельности (как отдельные ветки графа), а
 * канвасы переиспользуются между кадрами — в RAF-цикле аллокации на кадр слишком дороги.
 */
function cellBuffer(cache: React.MutableRefObject<HTMLCanvasElement[]>, index: number, width: number, height: number): HTMLCanvasElement {
	let canvas = cache.current[index];
	if (!canvas) {
		canvas = document.createElement('canvas');
		cache.current[index] = canvas;
	}
	if (canvas.width !== width || canvas.height !== height) {
		canvas.width = width;
		canvas.height = height;
	}
	return canvas;
}

/** Слой тени зависит только от настроек и размера слота → считаем один раз и кэшируем. */
function shadowLayerFor(
	cache: React.MutableRefObject<{ key: string; canvas: HTMLCanvasElement } | null>,
	shadow: FgShadowSettings,
	width: number,
	height: number,
): HTMLCanvasElement {
	const geometry = shadowGeometry(shadow, width, height);
	// Раздувание входит в ключ через размер слоя: `geometry.width/height` уже с ним.
	const key = `${shadow.color}|${shadow.opacity}|${geometry.radius}|${geometry.power}|${geometry.width}x${geometry.height}`;
	if (cache.current?.key === key) return cache.current.canvas;
	const canvas = makeShadowLayer({
		color: shadow.color || '#000000',
		opacity: shadow.opacity ?? 0.6,
		width: geometry.width,
		height: geometry.height,
		pad: geometry.pad,
		radius: geometry.radius,
		power: geometry.power,
	});
	cache.current = { key, canvas };
	return canvas;
}

function drawable(video: HTMLVideoElement | null, image: HTMLImageElement | null): Drawable | null {
	if (video && video.readyState >= 2 && video.videoWidth > 0) return { source: video, width: video.videoWidth, height: video.videoHeight };
	if (image && image.complete && image.naturalWidth > 0) return { source: image, width: image.naturalWidth, height: image.naturalHeight };
	return null;
}

function eventTime(video: HTMLVideoElement): number {
	return Number.isFinite(video.currentTime) ? video.currentTime : 0;
}

export function FfSwitchPreview({ settings, onChange, inputs, host, manualFg, manualBg, manualOverride }: {
	settings: VideoAdjustSettings;
	onChange: (settings: VideoAdjustSettings) => void;
	inputs: WindowInput[];
	host: PluginWindowHost;
	manualFg: WindowMedia | null;
	manualBg: WindowMedia | null;
	manualOverride: { fg: boolean; bg: boolean };
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const previewAreaRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const fgVideoRef = useRef<HTMLVideoElement>(null);
	const bgVideoRef = useRef<HTMLVideoElement>(null);
	const fgImageRef = useRef<HTMLImageElement>(null);
	const bgImageRef = useRef<HTMLImageElement>(null);
	const toolbarRef = useRef<TimelineHandle>(null);
	const timelineRef = useRef<TimelineHandle>(null);
	const rafRef = useRef(0);
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const durationRef = useRef(0);
	const timeRef = useRef(0);
	const bgCellsRef = useRef<HTMLCanvasElement[]>([]);
	const shadowRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
	const panRef = useRef<{ x: number; y: number; view: ViewTransform } | null>(null);
	const lastViewSizeRef = useRef<Size | null>(null);

	const fgConnected = inputs.some((input) => input.port === FG_PORT);
	const bgConnected = inputs.some((input) => input.port === BG_PORT);
	const fgManualActive = manualPreviewActive(manualFg, manualOverride.fg, fgConnected);
	const bgManualActive = manualPreviewActive(manualBg, manualOverride.bg, bgConnected);

	const [connected, setConnected] = useState<Record<ManualSlot, SlotMedia>>(emptySlots);
	// On-demand accurate frame: off → live canvas; on → render the exact ffmpeg composite.
	const [accurate, setAccurate] = useState(false);
	const [fgDim, setFgDim] = useState<Dim | null>(null);
	const [bgDim, setBgDim] = useState<Dim | null>(null);
	const [slotDurations, setSlotDurations] = useState<{ fg: number; bg: number }>({ fg: 0, bg: 0 });
	const [playing, setPlaying] = useState(false);
	const [message, setMessage] = useState('');
	const [view, setView] = useState<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const canvasErrorRef = useRef(false);

	// ── Подключённые входы: исходный файл через media.input, постер — только fallback ──
	const inputKey = inputs.map((input) => `${input.port}:${input.name ?? ''}`).join('|');
	useEffect(() => {
		let alive = true;
		setConnected(emptySlots());
		Promise.all([settle(loadConnectedPreviewMedia(host, FG_PORT)), settle(loadConnectedPreviewMedia(host, BG_PORT))]).then(([fg, bg]) => {
			if (alive) setConnected({ fg: fg ?? EMPTY_SLOT, bg: bg ?? EMPTY_SLOT });
		});
		return () => {
			alive = false;
		};
	}, [host, inputKey]);

	const fgMedia = fgManualActive ? manualFg : connected.fg.media;
	const bgMedia = bgManualActive ? manualBg : connected.bg.media;
	const fgUrl = fgMedia?.url ?? null;
	// BG = FG при useFgAsBg (тот же <video>), иначе отдельный файл; без файла — заливка цветом.
	const bgUrlRaw = settings.useFgAsBg ? fgUrl : bgMedia?.url ?? null;
	const bgUrl = settings.useFgAsBg ? null : bgUrlRaw;
	const fgInfo = fgManualActive ? null : connected.fg.info;
	const bgInfo = bgManualActive ? null : connected.bg.info;
	// Размеры для графа: у ручного файла — только метаданные <video>/<img>, у входа — probe.
	const fgSourceDim = fgDim ?? (fgInfo ? { w: fgInfo.width, h: fgInfo.height } : null);
	const bgSourceDim = settings.useFgAsBg ? fgSourceDim : bgDim ?? (bgInfo ? { w: bgInfo.width, h: bgInfo.height } : null);
	// Длительность — как 0.1: мастер-видео (FG, иначе BG); без воспроизводимого видео — probe входа.
	const duration = slotDurations.fg || slotDurations.bg || fgInfo?.durationSec || bgInfo?.durationSec || 0;
	// Ручной файл — по расширению, вход — по типу порта; иначе <img> качал бы целое видео ради ошибки.
	const fgKind = previewMediaKind(fgMedia, previewMediaHint(fgManualActive, connected.fg, inputs.find((input) => input.port === FG_PORT)?.type));
	const bgKind = previewMediaKind(bgMedia, previewMediaHint(bgManualActive, connected.bg, inputs.find((input) => input.port === BG_PORT)?.type));

	const sourceKey = `${fgManualActive ? 'file' : 'port'}:${fgMedia?.path ?? ''}|${bgManualActive ? 'file' : 'port'}:${bgMedia?.path ?? ''}`;
	useEffect(() => {
		setFgDim(null);
		setBgDim(null);
		setMessage('');
		canvasErrorRef.current = false;
	}, [sourceKey]);
	// Смена файла слота сбрасывает его длительность до метаданных нового <video>.
	useEffect(() => { setSlotDurations((old) => (old.fg === 0 ? old : { ...old, fg: 0 })); }, [fgUrl]);
	useEffect(() => { setSlotDurations((old) => (old.bg === 0 ? old : { ...old, bg: 0 })); }, [bgUrl]);
	useEffect(() => { durationRef.current = duration; }, [duration]);

	// Auto format — как handleFgFile 0.1: противоположный формат пишется в настройки только
	// для файла, выбранного руками в этом сеансе; результат входа настройки не меняет.
	useEffect(() => {
		if (!manualOverride.fg || !settings.autoFormat || !fgDim) return;
		const [width, height] = oppositeFormat(fgDim.w, fgDim.h);
		if (settings.finalFormat[0] !== width || settings.finalFormat[1] !== height) onChange({ ...settings, finalFormat: [width, height] });
	}, [manualOverride.fg, settings.autoFormat, settings.finalFormat[0], settings.finalFormat[1], fgDim?.w, fgDim?.h]); // eslint-disable-line react-hooks/exhaustive-deps

	// ── Accurate-frame engine (same builder as the ffSwitch export) ─────────────
	const settingsKey = JSON.stringify(settings);
	const graph = useMemo(() => {
		if (!fgSourceDim || !(fgSourceDim.w > 0) || !(fgSourceDim.h > 0)) return null;
		const copies = Math.max(1, settings.fg.copies);
		return buildFfSwitchGraph({
			settings,
			fgDims: Array.from({ length: copies }, () => ({ width: fgSourceDim.w, height: fgSourceDim.h })),
			bgDims: settings.useFgAsBg
				? { width: fgSourceDim.w, height: fgSourceDim.h }
				: bgSourceDim
					? { width: bgSourceDim.w, height: bgSourceDim.h }
					: null,
			duration: 1,
		});
	}, [settingsKey, fgSourceDim?.w, fgSourceDim?.h, bgSourceDim?.w, bgSourceDim?.h]); // eslint-disable-line react-hooks/exhaustive-deps

	const [fw, fh] = graph?.finalFormat ?? settings.finalFormat;
	const cellCount = useMemo(() => previewCellCount(duration), [duration]);
	const sources = useMemo(
		() => previewSlotSources(fgManualActive ? manualFg : null, bgManualActive ? manualBg : null, fgConnected, bgConnected),
		[fgManualActive, bgManualActive, manualFg?.path, manualBg?.path, fgConnected, bgConnected],
	);
	const buildSpec = useCallback(
		(at: number) => (graph ? buildFfSwitchFrameSpec(settings, graph, at, sources) : null),
		[graph, settingsKey, sources], // eslint-disable-line react-hooks/exhaustive-deps
	);
	const graphKey = `${sourceKey}|${graph?.filterComplex ?? ''}`;
	const { cellStates, frameUrl, frameState, frameError, requestFrame } = usePreviewQueue({
		duration,
		cellCount,
		graphKey,
		render: async (frame) => {
			const spec = buildSpec(frame.time);
			return spec ? host.frame(spec) : null;
		},
	});

	// ── Zoom / Pan / Fit: вписывается заданный формат вывода, он известен из настроек ──
	// Размер кадра читается через ref: fitToView остаётся стабильной, поэтому наблюдатель
	// resize подключается один раз, а смену формата обрабатывает отдельный refit ниже.
	const frameSizeRef = useRef<Size>({ w: fw, h: fh });
	frameSizeRef.current = { w: fw, h: fh };
	const viewRef = useRef(view);
	viewRef.current = view;
	const fitToView = useCallback(() => {
		const area = previewAreaRef.current;
		const frame = frameSizeRef.current;
		if (!area || !(frame.w > 0) || !(frame.h > 0)) return;
		const next = fitTransform({ source: frame, area: { w: area.clientWidth, h: area.clientHeight }, padding: 20 });
		if (next) {
			lastViewSizeRef.current = frame;
			setView(next);
		}
	}, []);

	// Container resize → re-fit
	useEffect(() => {
		const element = containerRef.current;
		if (!element) return;
		fitToView();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(fitToView);
		observer.observe(element);
		return () => observer.disconnect();
	}, [fitToView]);

	// Сменился формат вывода → переносим вид на новый кадр, а не вписываем заново: формат
	// меняют, чтобы посмотреть на то же место в кадре другой формы (useViewportTransform 0.1).
	useEffect(() => {
		const area = previewAreaRef.current;
		const previous = lastViewSizeRef.current;
		if (!area) return;
		if (!previous) {
			fitToView();
			return;
		}
		if (previous.w === fw && previous.h === fh) return;
		const next = refitPreservingView({
			prevSource: previous,
			prevTransform: viewRef.current,
			source: { w: fw, h: fh },
			area: { w: area.clientWidth, h: area.clientHeight },
			padding: 20,
		});
		if (next) {
			lastViewSizeRef.current = { w: fw, h: fh };
			setView(next);
		}
	}, [fw, fh, fitToView]);

	// Колесо — нативный слушатель с passive: false: React-свойство onWheel пассивно,
	// и preventDefault в нём не работает (страница уезжала бы вместе с зумом).
	useEffect(() => {
		const area = previewAreaRef.current;
		if (!area) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const rect = area.getBoundingClientRect();
			const mx = event.clientX - rect.left;
			const my = event.clientY - rect.top;
			const previous = viewRef.current;
			const scale = Math.min(10, Math.max(0.05, previous.scale * (event.deltaY > 0 ? 0.9 : 1.1)));
			setView({ scale, offsetX: mx - (mx - previous.offsetX) * (scale / previous.scale), offsetY: my - (my - previous.offsetY) * (scale / previous.scale) });
		};
		area.addEventListener('wheel', onWheel, { passive: false });
		return () => area.removeEventListener('wheel', onWheel);
	}, []);

	// ── Autoplay при появлении видео; размеры — для точного кадра ────────────────
	const onMediaMetadata = (slot: ManualSlot, video: HTMLVideoElement) => {
		if (video.videoWidth > 0 && video.videoHeight > 0) (slot === 'fg' ? setFgDim : setBgDim)({ w: video.videoWidth, h: video.videoHeight });
		if (Number.isFinite(video.duration) && video.duration > 0) {
			durationRef.current = video.duration;
			setSlotDurations((old) => ({ ...old, [slot]: video.duration }));
		}
		video.play().catch(() => {});
		const other = slot === 'fg' ? bgVideoRef.current : fgVideoRef.current;
		other?.play().catch(() => {});
	};
	const onImageLoad = (slot: ManualSlot, image: HTMLImageElement) => {
		if (image.naturalWidth > 0 && image.naturalHeight > 0) (slot === 'fg' ? setFgDim : setBgDim)({ w: image.naturalWidth, h: image.naturalHeight });
	};
	const onPlay = () => setPlaying(true);
	const onPause = (event: React.SyntheticEvent<HTMLVideoElement>) => {
		setPlaying(false);
		// Мастер — FG-видео, BG только без него (как masterV в draw 0.1): оба pause-события
		// приходят подряд, и время должно остаться временем мастера.
		timeRef.current = eventTime(fgVideoRef.current ?? event.currentTarget);
	};

	// ── Draw ──────────────────────────────────────────────────────────────────────
	/** Один раз на источник: канвас закрыт для чтения пикселей (источник без CORS). */
	const reportCanvasError = useCallback(() => {
		if (canvasErrorRef.current) return;
		canvasErrorRef.current = true;
		setMessage('Фильтры превью недоступны: источник не отдал CORS, канвас закрыт для чтения пикселей. Точный кадр считается рендером.');
	}, []);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext('2d');
		if (!canvas || !ctx) return;

		const s = settingsRef.current;
		const [finalW, finalH] = graph?.finalFormat ?? s.finalFormat;
		if (canvas.width !== Math.round(finalW)) canvas.width = Math.round(finalW);
		if (canvas.height !== Math.round(finalH)) canvas.height = Math.round(finalH);

		const fgSource = drawable(fgVideoRef.current, fgImageRef.current);
		const bgSource = s.useFgAsBg ? fgSource : drawable(bgVideoRef.current, bgImageRef.current);
		const sizeOf = (source: Drawable) => ({ w: source.width, h: source.height });
		// Геометрия общая с графом ffmpeg: превью обязано показывать то, что даст рендер.
		const layout = previewFrameLayout([finalW, finalH], s, {
			bg: bgSource ? sizeOf(bgSource) : null,
			fg: fgSource ? sizeOf(fgSource) : null,
		});

		ctx.fillStyle = s.bgColor || '#000000';
		ctx.fillRect(0, 0, finalW, finalH);

		// ── BG layer ──────────────────────────────────────────────────────────────
		if (bgSource && layout.bg) {
			const adj = s.bg.adjust;
			// В графе каждая плитка — своя ветка: scale → crop → boxblur → eq → hflip.
			// Поэтому и здесь плитка считается в своём буфере: блюр НЕ течёт через границы
			// плиток (при bg.copies > 1 общий блюр по всему кадру давал шов не как в рендере).
			for (const [index, cell] of layout.bg.cells.entries()) {
				const buffer = cellBuffer(bgCellsRef, index, cell.bufferWidth, cell.bufferHeight);
				const bufferCtx = buffer.getContext('2d');
				if (!bufferCtx) continue;

				// cover — то же, что `scale=` по большей стороне + центральный crop
				const coverScale = Math.max(cell.bufferWidth / bgSource.width, cell.bufferHeight / bgSource.height);
				const renderW = bgSource.width * coverScale;
				const renderH = bgSource.height * coverScale;

				bufferCtx.save();
				bufferCtx.translate(cell.bufferWidth / 2, cell.bufferHeight / 2);
				if (adj.hFlip) bufferCtx.scale(-1, 1);
				bufferCtx.drawImage(bgSource.source, -renderW / 2, -renderH / 2, renderW, renderH);
				bufferCtx.restore();

				// Пиксельные фильтры читают канвас: источник без CORS делает его tainted, и
				// getImageData бросает SecurityError. Тогда плитка остаётся без фильтра, а не
				// пустой, и окно один раз объясняет причину (у 0.1 цикл RAF на этом умирал).
				if (!canvasErrorRef.current) {
					try {
						applyBoxBlur(buffer, Math.max(1, Math.round(layout.bg.blurRadius / layout.bg.shrink)), 1);
						applyFfmpegEq(buffer, { brightness: adj.brightness || 0, contrast: adj.contrast, saturation: adj.saturation });
					} catch {
						reportCanvasError();
					}
				}
				ctx.drawImage(buffer, 0, 0, cell.bufferWidth, cell.bufferHeight, cell.x, cell.y, cell.width, cell.height);
			}
		}

		// ── FG layer ──────────────────────────────────────────────────────────────
		if (fgSource && layout.fg) {
			const shadow = s.fg.shadow ?? defaultFgShadow();
			for (const slot of layout.fg.slots) {
				const clipW = Math.round(slot.clipWidth);
				const clipH = Math.round(slot.clipHeight);

				// Тень — готовый размытый слой (как отдельный вход графа), а не ctx.shadow*:
				// у канваса своя математика размытия, да и в WKWebView она вела себя иначе.
				if (shadow.enabled && (shadow.opacity ?? 0) > 0) {
					const layer = shadowLayerFor(shadowRef, shadow, clipW, clipH);
					// Смещение целиком в `dx/dy`: там уже и offset, и раздувание, и pad под блюр.
					const { dx, dy } = shadowGeometry(shadow, clipW, clipH);
					ctx.drawImage(layer, slot.clipLeft + dx, slot.clipTop + dy);
				}

				ctx.save();
				ctx.beginPath();
				ctx.rect(slot.clipLeft, slot.clipTop, clipW, clipH);
				ctx.clip();
				ctx.drawImage(fgSource.source, slot.renderLeft, slot.renderTop, slot.renderWidth, slot.renderHeight);
				ctx.restore();
			}
		}

		// ── Update toolbar progress ────────────────────────────────────────────────
		const masterVideo = (fgVideoRef.current && fgVideoRef.current.duration > 0)
			? fgVideoRef.current
			: (bgVideoRef.current && bgVideoRef.current.duration > 0)
				? bgVideoRef.current
				: null;
		if (masterVideo && masterVideo.duration > 0) {
			durationRef.current = masterVideo.duration;
			timeRef.current = masterVideo.currentTime;
			toolbarRef.current?.update(masterVideo.currentTime, masterVideo.duration);
			timelineRef.current?.update(masterVideo.currentTime, masterVideo.duration);
		}
	}, [graph, reportCanvasError]);

	// ── RAF loop: упавший кадр не останавливает превью ────────────────────────────
	useEffect(() => {
		const loop = () => {
			try {
				draw();
			} catch {
				reportCanvasError();
			}
			rafRef.current = requestAnimationFrame(loop);
		};
		rafRef.current = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(rafRef.current);
	}, [draw, reportCanvasError]);

	// ── Play / Pause ──────────────────────────────────────────────────────────────
	const togglePlay = useCallback(() => {
		const fgVideo = fgVideoRef.current;
		const bgVideo = bgVideoRef.current;
		const master = fgVideo?.src ? fgVideo : bgVideo;
		if (!master) return;
		if (master.paused) {
			master.play().catch(() => setMessage('Хозяин не отдал воспроизводимый video URL.'));
			if (fgVideo?.src && bgVideo?.src) bgVideo.play().catch(() => {});
		} else {
			master.pause();
			if (fgVideo?.src && bgVideo?.src) bgVideo.pause();
		}
	}, []);

	const seekTo = useCallback((ratio: number) => {
		const at = ratio * durationRef.current;
		timeRef.current = at;
		if (fgVideoRef.current?.src) fgVideoRef.current.currentTime = at;
		if (bgVideoRef.current?.src) bgVideoRef.current.currentTime = at;
		if (accurate) requestFrame(at);
	}, [accurate, requestFrame]);

	// On-demand accurate frame: toggle on → pause + render the current frame.
	const toggleAccurate = useCallback(() => {
		const at = (fgVideoRef.current ?? bgVideoRef.current)?.currentTime ?? timeRef.current;
		const next = !accurate;
		setAccurate(next);
		setMessage('');
		if (!next) return;
		if (!buildSpec(at)) {
			setMessage('Для точного кадра нужны FG и, без «Use FG as Background», BG.');
			return;
		}
		fgVideoRef.current?.pause();
		bgVideoRef.current?.pause();
		requestFrame(at);
	}, [accurate, buildSpec, requestFrame]);

	// Re-render the accurate frame when the graph changes while accurate mode is on.
	useEffect(() => {
		if (!accurate || !graph) return;
		const at = timeRef.current;
		if (buildSpec(at)) requestFrame(at);
	}, [graphKey, accurate, requestFrame, buildSpec, graph]);

	// On-demand accurate frame: 🟢 shown when ready, else live canvas (🟡 while rendering).
	const showGreen = accurate && frameState === 'ready' && !!frameUrl;
	const frameProblem = accurate && frameState === 'error'
		? frameError instanceof Error ? frameError.message : 'Хозяин не вернул точный кадр.'
		: '';
	const currentMessage = message || frameProblem;
	const dotLabel = showGreen ? '● Точный кадр' : frameState === 'error' ? '● Приближение' : '● Приближение / считается…';
	const mediaStyle = { left: view.offsetX, top: view.offsetY, width: fw * view.scale, height: fh * view.scale };
	const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
		if (event.button !== 1) return;
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
		panRef.current = { x: event.clientX, y: event.clientY, view: viewRef.current };
	};
	const movePan = (event: React.PointerEvent<HTMLDivElement>) => {
		const pan = panRef.current;
		if (pan) setView({ scale: pan.view.scale, offsetX: pan.view.offsetX + event.clientX - pan.x, offsetY: pan.view.offsetY + event.clientY - pan.y });
	};

	return (
		<div ref={containerRef} className='flex h-full min-h-[320px] w-full flex-col bg-muted/30'>
			{/* Hidden video elements: one per layer — all copies read from it → guaranteed sync */}
			{fgUrl && fgKind !== 'image' && (
				<video
					ref={fgVideoRef}
					crossOrigin='anonymous'
					src={fgUrl}
					loop
					muted
					playsInline
					className='hidden'
					onLoadedMetadata={(event) => onMediaMetadata('fg', event.currentTarget)}
					onPlay={onPlay}
					onPause={onPause}
				/>
			)}
			{/* Картинка (png/jpg) и постер-fallback входа читаются <img>, а не <video>. */}
			{fgUrl && fgKind !== 'video' && (
				<img ref={fgImageRef} src={fgUrl} crossOrigin='anonymous' alt='' className='hidden' onLoad={(event) => onImageLoad('fg', event.currentTarget)} />
			)}
			{bgUrl && bgKind !== 'image' && (
				<video
					ref={bgVideoRef}
					crossOrigin='anonymous'
					src={bgUrl}
					loop
					muted
					playsInline
					className='hidden'
					onLoadedMetadata={(event) => onMediaMetadata('bg', event.currentTarget)}
					onPlay={onPlay}
					onPause={onPause}
				/>
			)}
			{bgUrl && bgKind !== 'video' && (
				<img ref={bgImageRef} src={bgUrl} crossOrigin='anonymous' alt='' className='hidden' onLoad={(event) => onImageLoad('bg', event.currentTarget)} />
			)}

			{/* Preview area with pan/zoom */}
			<div
				ref={previewAreaRef}
				className='relative min-h-[280px] flex-1 overflow-hidden'
				onDoubleClick={fitToView}
				onPointerDown={startPan}
				onPointerMove={movePan}
				onPointerUp={() => { panRef.current = null; }}
				onPointerCancel={() => { panRef.current = null; }}
			>
				{/* Frame background — checkerboard + border */}
				<div className='absolute box-border border border-foreground/[0.12]' style={{ ...mediaStyle, ...CHECKERBOARD }} />

				{/* 🟡 Live approximation */}
				<canvas ref={canvasRef} width={Math.round(fw)} height={Math.round(fh)} className='absolute' style={{ ...mediaStyle, display: showGreen ? 'none' : 'block', imageRendering: 'auto' }} />

				{/* 🟢 Accurate ffmpeg composite (on-demand); max-w-none: кадр шире области не сжимается */}
				{showGreen && frameUrl && <img src={frameUrl} alt='Accurate preview' className='pointer-events-none absolute max-w-none' style={{ ...mediaStyle, imageRendering: 'auto' }} />}

				{/* Fidelity indicator — only while accurate mode is on */}
				{accurate && (fgUrl || bgUrlRaw) && (
					<span className={`pointer-events-none absolute left-2 top-2 rounded-full px-2 py-1 text-[10px] ${showGreen ? 'bg-success/15 text-success' : 'bg-background/85 text-muted-foreground'}`}>{dotLabel}</span>
				)}

				{!fgUrl && !bgUrlRaw && (
					<div className='pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-muted-foreground'>Select FG file to preview</div>
				)}

				{/* Zoom indicator */}
				<div className='pointer-events-none absolute bottom-1 right-2 font-mono text-[10px] text-muted-foreground'>{Math.round(view.scale * 100)}%</div>
			</div>

			{/* Controls */}
			<PreviewToolbar
				ref={toolbarRef}
				playing={playing}
				onTogglePlay={togglePlay}
				progressSlot={<PreviewTimeline ref={timelineRef} duration={duration} cellCount={cellCount} cellStates={cellStates} onSeek={seekTo} />}
				rightSlot={<span className='font-mono text-[10px] text-muted-foreground'>{fw} × {fh}</span>}
				bottomSlot={
					<div className='flex items-center gap-2'>
						<button
							type='button'
							onClick={toggleAccurate}
							disabled={!graph}
							className={`cursor-pointer rounded-sm border px-2 py-1 text-[10px] outline-none disabled:cursor-default ${accurate ? 'border-success bg-success/15 font-semibold text-success' : 'border-border bg-background text-muted-foreground disabled:text-muted-foreground/50'}`}
							title='Render the exact ffmpeg composite for the current frame'
						>
							{accurate ? '🟢 Точный кадр: вкл' : 'Точный кадр'}
						</button>
						<span className='min-w-0 text-xs text-muted-foreground'>{currentMessage || 'Колесо — масштаб, средняя кнопка — панорама, двойной клик — вписать.'}</span>
					</div>
				}
			/>
		</div>
	);
}
