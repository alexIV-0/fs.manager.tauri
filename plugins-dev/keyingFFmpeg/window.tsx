// Полное переносимое окно keyingFFmpeg 0.2. Прежний KeyingPreview восстановлен целиком:
// ручной/связанный/сохранённый источник (useWindowSource), live canvas 0.1, RGBA-пипетка,
// render-bar и точный кадр тем же graph.ts, что финальный рендер — по порту входа или по
// { path } ручного файла. Здесь нет команд, сторов, fs и src/импортов.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaInfo, WindowProps } from '../../kit/plugin/contract';
import { renderKeyingPreview } from '../../kit/media/keyingPreviewCanvas';
import { fitTransform, storedPathToSave, useWindowSource, type WindowSource } from '../../kit/media/windowMedia';
import { usePreviewQueue } from '../../kit/plugin/usePreviewQueue';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { NumberInput } from '../../kit/ui/number-input';
import { Separator } from '../../kit/ui/separator';
import { Slider } from '../../kit/ui/slider';
import {
	defaultKeyingSettings,
	keyingSettingsObject,
	normalizeKeyingSettings,
	type KeyingSettings,
} from './settings';
import {
	KEYING_MEDIA_EXTENSIONS,
	KEYING_PORT,
	hasKeyingEffect,
	isKeyingImage,
	keyingCellCount,
	keyingFrameSpec,
	keyingGraphKey,
	keyingLegacyCellStates,
	keyingPixelCoordinates,
	rgbaHex,
} from './previewUtils';
import { KeyingTimeline, type KeyingTimelineHandle } from './timeline';

type Props = WindowProps<Record<string, unknown>>;
type Section = 'chromakey' | 'colorkey' | 'lumakey' | 'despill' | 'edge';
type ColorTarget = 'chromakey' | 'colorkey' | 'despill';
type PixelInfo = { r: number; g: number; b: number; a: number };
type Size = { w: number; h: number };
type SourceCandidate = { source: CanvasImageSource; size: Size };

const CHECKERBOARD = {
	backgroundColor: '#8a8a8a',
	backgroundImage: 'linear-gradient(45deg, #666 25%, transparent 25%), linear-gradient(-45deg, #666 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #666 75%), linear-gradient(-45deg, transparent 75%, #666 75%)',
	backgroundSize: '20px 20px',
	backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
};
const HIDDEN = { position: 'absolute' as const, width: 0, height: 0, opacity: 0, pointerEvents: 'none' as const };

function SliderField({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
	const decimals = step < 1 ? (String(step).split('.')[1]?.length ?? 2) : 0;
	const commit = (next: number) => onChange(parseFloat(next.toFixed(decimals)));
	return <div className='flex flex-col gap-1 py-1'>
		<div className='flex items-center justify-between gap-2 text-xs text-muted-foreground'><span>{label}</span><NumberInput value={value} min={min} max={max} decimals={decimals} allowEmpty={false} onCommit={(next) => next !== null && commit(next)} autoSize className='h-7 bg-background text-foreground' /></div>
		<Slider value={[value]} min={min} max={max} step={step} onValueChange={(values) => commit(values[0] ?? value)} />
	</div>;
}

/** Как CheckboxRow 0.1: у включённой секции чекбокс окрашен её акцентом. */
function CheckRow({ label, checked, onChange, accent }: { label: string; checked: boolean; onChange: (checked: boolean) => void; accent?: string }) {
	return <label className='flex cursor-pointer select-none items-center gap-2 py-1 text-xs font-medium text-foreground'><Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} style={accent && checked ? { borderColor: accent, backgroundColor: accent } : undefined} />{label}</label>;
}

/** Прежний PreviewStateDot: точность кадра на экране — оригинал / приближение / готовый точный кадр. */
type PreviewState = 'original' | 'approx' | 'cached';
const STATE_COLOR: Record<PreviewState, string> = { original: '#c9ced3', approx: '#e0a82e', cached: '#46b450' };
const STATE_LABEL: Record<'ru' | 'en', Record<PreviewState, string>> = {
	ru: { original: 'Оригинал', approx: 'Приближение / считается…', cached: 'Готово — точный кадр' },
	en: { original: 'Original', approx: 'Approximation / rendering…', cached: 'Ready — accurate frame' },
};
function StateDot({ state, lang }: { state: PreviewState; lang: 'ru' | 'en' }) {
	return <div title={STATE_LABEL[lang][state]} className='pointer-events-none absolute right-2 top-2 z-[5] flex items-center gap-1.5 rounded-[10px] bg-black/60 py-0.5 pl-1.5 pr-2'><span className='h-2 w-2 rounded-full' style={{ background: STATE_COLOR[state] }} /><span className='whitespace-nowrap text-[10px] text-neutral-300'>{STATE_LABEL[lang][state]}</span></div>;
}

function ColorRow({ color, picking, onChange, onPick }: { color: string; picking: boolean; onChange: (color: string) => void; onPick: () => void }) {
	const safe = /^#[0-9a-f]{6}$/i.test(color) ? color : '#00ff00';
	return <div className='mb-1 flex items-center gap-2'>
		<span className='shrink-0 text-xs text-muted-foreground'>Color</span>
		<input type='color' aria-label='Key color' value={safe} onChange={(event) => onChange(event.target.value)} className='h-7 w-8 cursor-pointer rounded border border-border bg-background p-0.5' />
		<span className='font-mono text-[0.625rem] text-muted-foreground'>{color}</span>
		<Button type='button' variant={picking ? 'secondary' : 'outline'} size='sm' className='ml-auto h-7 px-2 text-xs' onClick={onPick}>{picking ? 'Click frame…' : 'Pick'}</Button>
	</div>;
}

function PixelReadout({ pixel }: { pixel: PixelInfo | null }) {
	return <div className='flex min-h-[28px] items-center gap-2 rounded border border-border bg-muted px-2 py-1'>
		{pixel ? <>
			<div className='h-3.5 w-3.5 shrink-0 rounded-sm border border-border' style={{ backgroundColor: `rgba(${pixel.r},${pixel.g},${pixel.b},${pixel.a / 255})` }} />
			{(['R', 'G', 'B', 'A'] as const).map((key) => <span key={key} className='font-mono text-[0.625rem] text-muted-foreground'>{key} <span className='text-foreground'>{pixel[key.toLowerCase() as keyof PixelInfo]}</span></span>)}
			<span className='ml-auto font-mono text-[0.625rem] text-muted-foreground'>{Math.round(pixel.a / 255 * 100)}%α</span>
		</> : <span className='font-mono text-[0.625rem] text-muted-foreground'>hover keying preview → RGBA</span>}
	</div>;
}

export default function KeyingWindow({ value, onChange, inputs, host, lang }: Props) {
	const settings = normalizeKeyingSettings(value);
	const configured = keyingSettingsObject(value) !== null;
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const input = inputs.find((item) => item.port === KEYING_PORT) ?? null;
	const inputKey = input ? `${input.port}:${input.name ?? ''}:${input.type}` : '';
	const savedFilePath = typeof settings.filePath === 'string' ? settings.filePath : '';
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);

	// Источник — как в 0.1: ручной выбор до закрытия окна → результат входа → сохранённый файл.
	const { source, pick } = useWindowSource({
		host,
		port: KEYING_PORT,
		connected: !!input,
		connectedName: input?.name ?? '',
		savedPath: savedFilePath,
		extensions: KEYING_MEDIA_EXTENSIONS,
	});
	const sourceRef = useRef<WindowSource>(source);
	sourceRef.current = source;
	const hostRef = useRef(host);
	hostRef.current = host;
	const sourceKey = source.key;
	const isImage = input?.type === 'image' || isKeyingImage(source.name);
	const hasStream = source.url !== null;
	const hasEffect = hasKeyingEffect(settings);
	const hasEffectRef = useRef(hasEffect);
	hasEffectRef.current = hasEffect;
	const canExactFrame = source.target !== null;

	const [media, setMedia] = useState<MediaInfo | null>(input?.media ?? null);
	const [intrinsic, setIntrinsic] = useState<Size | null>(null);
	const [keyedSize, setKeyedSize] = useState<Size | null>(null);
	const [duration, setDuration] = useState(0);
	const [time, setTime] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [videoReady, setVideoReady] = useState(false);
	const [message, setMessage] = useState('');
	const [pickTarget, setPickTarget] = useState<ColorTarget | null>(null);
	const [hoveredPixel, setHoveredPixel] = useState<PixelInfo | null>(null);
	const [view, setView] = useState({ scale: 1, x: 0, y: 0 });

	const areaRef = useRef<HTMLDivElement>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const fallbackImageRef = useRef<HTMLImageElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const timelineRef = useRef<KeyingTimelineHandle>(null);
	const rafRef = useRef(0);
	const hoverRafRef = useRef(0);
	const durationRef = useRef(0);
	const timeRef = useRef(0);
	const autoFitRef = useRef(false);
	const panRef = useRef<{ pointer: number; x: number; y: number; vx: number; vy: number } | null>(null);

	const cellCount = keyingCellCount(duration);
	const graphKey = useMemo(() => keyingGraphKey(sourceKey, settings), [sourceKey, JSON.stringify(settings)]); // eslint-disable-line react-hooks/exhaustive-deps

	const update = useCallback((next: KeyingSettings) => {
		setHoveredPixel(null);
		setMessage('');
		onChange(next as unknown as Record<string, unknown>);
	}, [onChange]);
	const patch = <K extends Section>(section: K, next: Partial<KeyingSettings[K]>) => update({ ...settingsRef.current, [section]: { ...settingsRef.current[section], ...next } });

	const fitToView = useCallback(() => {
		const area = areaRef.current;
		const size = keyedSize ?? intrinsic;
		if (!area || !size?.w || !size.h) return;
		// То же вписывание, что useViewportTransform 0.1 (padding 20, без клампа масштаба).
		const next = fitTransform({ source: size, area: { w: area.clientWidth, h: area.clientHeight }, padding: 20 });
		if (!next) return;
		setView({ scale: next.scale, x: next.offsetX, y: next.offsetY });
	}, [keyedSize, intrinsic]);

	// Сведения о входе — только по порту; у ручного файла размеры и длительность даёт <video>/<img>.
	useEffect(() => {
		let alive = true;
		setMedia(null);
		setDuration(0);
		if (!input) return () => { alive = false; };
		hostRef.current.probe(KEYING_PORT).then((info) => {
			// Пока шла проба, человек мог выбрать ручной файл — тогда это не его сведения.
			if (!alive || !info || sourceRef.current.kind !== 'input') return;
			setMedia(info);
			if (info.durationSec > 0) setDuration(info.durationSec);
		}).catch(() => {});
		return () => { alive = false; };
	}, [inputKey]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => { durationRef.current = duration; }, [duration]);
	useEffect(() => { timeRef.current = time; }, [time]);

	const queue = usePreviewQueue({
		duration,
		cellCount,
		graphKey,
		render: useCallback(async ({ time: at, signal }) => {
			if (signal.aborted) return null;
			const current = sourceRef.current;
			if (!current.target) return null;
			return hostRef.current.frame(keyingFrameSpec(settingsRef.current, current.target, at));
		}, []),
	});
	const legacyCells = useMemo(() => keyingLegacyCellStates(queue.cellStates), [queue.cellStates]);

	// Смена файла: прежние размеры, время и вид сбрасываются, кеш очереди остаётся по своему ключу.
	useEffect(() => {
		setIntrinsic(null);
		setKeyedSize(null);
		setTime(0);
		setPlaying(false);
		setVideoReady(false);
		setHoveredPixel(null);
		setPickTarget(null);
		setMessage('');
		autoFitRef.current = false;
		if (source.kind !== 'input') setMedia(null);
		queue.cancel();
	}, [sourceKey, source.kind]); // eslint-disable-line react-hooks/exhaustive-deps

	const selectFile = useCallback(async () => {
		const mediaPicked = await pick();
		if (!mediaPicked) return;
		update({ ...settingsRef.current, filePath: storedPathToSave(mediaPicked) });
	}, [pick, update]);

	const sourceForCanvas = useCallback((): SourceCandidate | null => {
		if (isImage) {
			const image = imageRef.current;
			return image?.complete && image.naturalWidth ? { source: image, size: { w: image.naturalWidth, h: image.naturalHeight } } : null;
		}
		const video = videoRef.current;
		if (video && video.readyState >= 2 && video.videoWidth) return { source: video, size: { w: video.videoWidth, h: video.videoHeight } };
		const fallback = fallbackImageRef.current;
		return fallback?.complete && fallback.naturalWidth ? { source: fallback, size: { w: fallback.naturalWidth, h: fallback.naturalHeight } } : null;
	}, [isImage]);

	const drawKeyed = useCallback(() => {
		const canvas = canvasRef.current;
		const candidate = sourceForCanvas();
		if (!canvas || !candidate) return;
		const rendered = renderKeyingPreview(candidate.source, candidate.size.w, candidate.size.h, settingsRef.current);
		if (!rendered) return;
		if (canvas.width !== rendered.width || canvas.height !== rendered.height) { canvas.width = rendered.width; canvas.height = rendered.height; }
		const context = canvas.getContext('2d');
		if (!context) return;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(rendered, 0, 0);
		if (!keyedSize || keyedSize.w !== rendered.width || keyedSize.h !== rendered.height) {
			setKeyedSize({ w: rendered.width, h: rendered.height });
			if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); }
		}
	}, [sourceForCanvas, keyedSize, fitToView]);

	// RAF: плейхед таймлайна (у видео — по элементу) и живой приближённый кадр.
	useEffect(() => {
		const loop = () => {
			const video = videoRef.current;
			if (video && video.duration > 0) timelineRef.current?.update(video.currentTime, video.duration);
			else timelineRef.current?.update(timeRef.current, durationRef.current);
			if (hasEffectRef.current) drawKeyed();
			rafRef.current = requestAnimationFrame(loop);
		};
		rafRef.current = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(rafRef.current);
	}, [drawKeyed]);

	const requestAt = useCallback((at: number) => {
		setTime(at);
		if (canExactFrame && hasEffectRef.current) queue.requestFrame(at);
	}, [canExactFrame, queue.requestFrame]);

	// Новый источник, ставший известным эффект или возможность кадра — запросить кадр текущего момента
	// (как в 0.1: время <video>, иначе 0). Смена настроек идёт через саму очередь: она перезапрашивает
	// выбранное время для нового графа, поэтому здесь граф не в зависимостях.
	const needInitialFrameRef = useRef(true);
	const frameSourceRef = useRef(sourceKey);
	useEffect(() => {
		if (sourceKey !== frameSourceRef.current) {
			frameSourceRef.current = sourceKey;
			needInitialFrameRef.current = true;
		}
		if (!needInitialFrameRef.current || !sourceKey || !hasEffect || !canExactFrame) return;
		if (!isImage && duration <= 0) return; // видео: ждём длительность
		needInitialFrameRef.current = false;
		queue.requestFrame(videoRef.current?.currentTime ?? 0);
	}, [sourceKey, duration, hasEffect, canExactFrame, isImage, queue.requestFrame]);

	const seekRatio = useCallback((ratio: number) => {
		const at = ratio * durationRef.current;
		if (videoRef.current) videoRef.current.currentTime = at;
		requestAt(at);
	}, [requestAt]);
	const stepFrame = (direction: -1 | 1) => {
		const video = videoRef.current;
		video?.pause();
		const at = Math.max(0, Math.min(duration || Infinity, (video?.currentTime ?? timeRef.current) + direction / 30));
		if (video) video.currentTime = at;
		requestAt(at);
	};
	const togglePlay = () => {
		const video = videoRef.current;
		if (!video || !videoReady) return;
		if (video.paused) video.play().catch(() => setMessage(t('Видеопоток недоступен; доступен точный статичный кадр.', 'Video playback is unavailable; an accurate still frame remains available.')));
		else video.pause();
	};

	// Пипетка читает цвет исходника, наведение — RGBA приближённого canvas (как в 0.1).
	const pixelAt = (event: React.MouseEvent, candidate: SourceCandidate | null, fromCanvas: boolean): PixelInfo | null => {
		if (!candidate) return null;
		const size = fromCanvas && keyedSize ? keyedSize : candidate.size;
		const coordinates = keyingPixelCoordinates({ x: event.clientX, y: event.clientY }, areaRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 }, view, size);
		if (!coordinates) return null;
		try {
			if (!fromCanvas) {
				const canvas = document.createElement('canvas');
				canvas.width = candidate.size.w; canvas.height = candidate.size.h;
				const context = canvas.getContext('2d');
				if (!context) return null;
				context.drawImage(candidate.source, 0, 0);
				const [r, g, b, a] = context.getImageData(coordinates.x, coordinates.y, 1, 1).data;
				return { r, g, b, a };
			}
			const context = canvasRef.current?.getContext('2d');
			if (!context) return null;
			const [r, g, b, a] = context.getImageData(coordinates.x, coordinates.y, 1, 1).data;
			return { r, g, b, a };
		} catch { return null; }
	};

	const sourceSize = keyedSize ?? intrinsic ?? { w: media?.width ?? 1920, h: media?.height ?? 1080 };
	const mediaStyle = { position: 'absolute' as const, left: view.x, top: view.y, width: sourceSize.w * view.scale, height: sourceSize.h * view.scale };
	// Правило экрана 0.1: 🟢 точный кадр (пауза, готов) > 🟡 живой canvas > исходник.
	const showGreen = hasEffect && canExactFrame && !playing && queue.frameState === 'ready' && !!queue.frameUrl;
	const showCanvas = hasEffect && !showGreen;
	const showSource = !hasEffect;
	const domUrl = source.url ?? source.posterUrl;
	const dotState: PreviewState = !hasEffect ? 'original' : showGreen ? 'cached' : 'approx';
	const placeholder = source.status === 'loading'
		? t('Загрузка файла…', 'Loading file…')
		: source.status === 'unavailable'
			? (source.kind === 'saved'
				? t('Сохранённый файл недоступен. Подключите вход или выберите файл.', 'The saved preview file is unavailable. Connect an input or select a file.')
				: t('Входной файл недоступен хозяину.', 'The input file is unavailable to the host.'))
			: t('Подключите видео или изображение ко входу keyingFFmpeg.', 'Connect a video or image to the keyingFFmpeg input.');
	const hint = message
		|| (queue.frameState === 'error' ? t('Точный кадр не построен; показано приближение.', 'Accurate frame failed; showing the approximation.') : '')
		|| (source.kind === 'input' && !hasStream && source.status === 'ready' ? t('Хозяин отдал статичный кадр вместо видеопотока; живое воспроизведение недоступно.', 'The host supplied a still frame instead of a video stream; live playback is unavailable.') : '')
		|| t('Колесо — масштаб, средняя кнопка — панорама, двойной клик — вписать.', 'Wheel: zoom; middle drag: pan; double-click: fit.');
	const sourceLabel = source.kind === 'input' ? t('из подключённого входа', 'from the connected input') : source.kind === 'saved' ? t('сохранённый файл', 'saved file') : t('ручной выбор', 'manual choice');

	return <div className='flex h-full min-h-[460px] flex-col bg-background text-foreground md:flex-row'>
		<div className='flex min-h-0 min-w-0 flex-1 flex-col'>
			<div ref={areaRef} className={`relative min-h-[280px] flex-1 overflow-hidden bg-muted ${pickTarget ? 'cursor-crosshair' : ''}`}
				onDoubleClick={fitToView}
				onWheel={(event) => {
					event.preventDefault();
					const rect = event.currentTarget.getBoundingClientRect();
					const px = event.clientX - rect.left, py = event.clientY - rect.top;
					setView((old) => {
						const scale = Math.max(0.1, Math.min(10, old.scale * (event.deltaY > 0 ? 0.9 : 1.1)));
						return { scale, x: px - (px - old.x) * scale / old.scale, y: py - (py - old.y) * scale / old.scale };
					});
				}}
				onPointerDown={(event) => {
					if (event.button !== 1) return;
					event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
					panRef.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
				}}
				onPointerMove={(event) => { const pan = panRef.current; if (pan?.pointer === event.pointerId) setView((old) => ({ ...old, x: pan.vx + event.clientX - pan.x, y: pan.vy + event.clientY - pan.y })); }}
				onPointerUp={() => { panRef.current = null; }}
				onClick={(event) => {
					if (!pickTarget) return;
					const pixel = pixelAt(event, sourceForCanvas(), false);
					if (!pixel) { setMessage(t('Пиксель исходника недоступен.', 'The source pixel is unavailable.')); return; }
					patch(pickTarget, { color: rgbaHex(pixel) }); setPickTarget(null);
				}}
				onMouseMove={(event) => {
					cancelAnimationFrame(hoverRafRef.current);
					hoverRafRef.current = requestAnimationFrame(() => setHoveredPixel(hasEffectRef.current ? pixelAt(event, sourceForCanvas(), true) : null));
				}}
				onMouseLeave={() => { cancelAnimationFrame(hoverRafRef.current); setHoveredPixel(null); }}
			>
				{domUrl && <div className='absolute box-border border border-foreground/20' style={{ ...mediaStyle, ...CHECKERBOARD }} />}
				{domUrl && isImage && <img ref={imageRef} src={domUrl} crossOrigin='anonymous' alt='Source' draggable={false} className='max-w-none select-none' style={showSource ? mediaStyle : HIDDEN} onLoad={(event) => { const size = { w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight }; setIntrinsic(size); if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); } }} />}
				{source.url && !isImage && <video ref={videoRef} src={source.url} crossOrigin='anonymous' muted loop playsInline autoPlay className='max-w-none select-none' style={showSource && videoReady ? mediaStyle : HIDDEN}
					onLoadedMetadata={(event) => {
						const video = event.currentTarget;
						setVideoReady(true);
						setIntrinsic({ w: video.videoWidth, h: video.videoHeight });
						const nextDuration = Number.isFinite(video.duration) ? video.duration : media?.durationSec ?? 0;
						setDuration(nextDuration);
						video.play().catch(() => {});
						if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); }
					}}
					onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); requestAt(videoRef.current?.currentTime ?? timeRef.current); }} onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
					onError={() => { setVideoReady(false); setMessage(t('Видеопоток не воспроизводится; доступен точный кадр и live canvas по статичному кадру.', 'The video stream cannot play; the accurate frame and the live canvas on a still frame remain available.')); }} />}
				{/* Постер входа без потока: статичный кадр как источник canvas и пипетки. */}
				{!source.url && source.posterUrl && !isImage && <img ref={fallbackImageRef} src={source.posterUrl} crossOrigin='anonymous' alt='Source frame' draggable={false} className='max-w-none select-none' style={showSource ? mediaStyle : HIDDEN} onLoad={(event) => { const size = { w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight }; setIntrinsic(size); setDuration((old) => old || media?.durationSec || 0); if (!autoFitRef.current) { autoFitRef.current = true; requestAnimationFrame(fitToView); } }} />}
				<canvas ref={canvasRef} style={{ ...mediaStyle, ...CHECKERBOARD, display: showCanvas ? 'block' : 'none', pointerEvents: 'none' }} />
				{showGreen && queue.frameUrl && <img src={queue.frameUrl} crossOrigin='anonymous' alt='Accurate keying preview' draggable={false} className='max-w-none select-none' style={{ ...mediaStyle, pointerEvents: 'none' }} />}
				{!domUrl && <div className='pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground'>{placeholder}</div>}
				{domUrl && (intrinsic || keyedSize) && <StateDot state={dotState} lang={lang} />}
				{pickTarget && <div className='pointer-events-none absolute left-2 top-2 rounded bg-background/90 px-2 py-1 text-xs'>Click the source frame to pick {pickTarget} color</div>}
				<div className='pointer-events-none absolute bottom-2 right-2 rounded bg-background/80 px-1.5 py-0.5 font-mono text-[0.625rem] text-muted-foreground'>{Math.round(view.scale * 100)}% · {showGreen ? 'exact' : showCanvas ? 'approx' : 'source'}</div>
			</div>

			<div className='flex shrink-0 flex-col gap-2 border-t border-border p-3'>
				{!isImage && sourceKey && <KeyingTimeline ref={timelineRef} duration={duration} cellCount={cellCount} cellStates={legacyCells} onSeek={seekRatio} />}
				{!isImage && <div className='flex items-center gap-2'>
					<Button type='button' variant='outline' size='sm' disabled={!videoReady} onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</Button>
					<Button type='button' variant='outline' size='sm' disabled={!sourceKey} onClick={() => stepFrame(-1)}>−1 frame</Button>
					<Button type='button' variant='outline' size='sm' disabled={!sourceKey} onClick={() => stepFrame(1)}>+1 frame</Button>
					<NumberInput value={time} min={0} max={Math.max(0, duration)} decimals={3} allowEmpty={false} onCommit={(next) => { if (next === null) return; if (videoRef.current) videoRef.current.currentTime = next; requestAt(next); }} className='ml-auto h-8 w-24 bg-background' />
					<span className='text-xs text-muted-foreground'>/ {duration.toFixed(3)} s</span>
				</div>}
				<div className='flex items-center gap-2'>
					<Button type='button' variant='secondary' size='sm' disabled={!canExactFrame || !hasEffect || queue.frameState === 'loading'} onClick={() => queue.requestFrame(videoRef.current?.currentTime ?? timeRef.current)}>{queue.frameState === 'loading' ? t('Рендер…', 'Rendering…') : t('Точный кадр', 'Accurate frame')}</Button>
					<span className='text-xs text-muted-foreground'>{hint}</span>
				</div>
			</div>
		</div>

		<aside className='flex w-full shrink-0 flex-col gap-3 overflow-y-auto border-t border-border p-3 md:w-80 md:border-l md:border-t-0'>
			<div>
				<div className='mb-1 text-xs font-semibold'>File</div>
				<Button type='button' variant='outline' size='sm' className='w-full justify-start truncate text-xs' title={source.path ?? source.name} onClick={() => { void selectFile(); }}>{source.name || 'Select file…'}</Button>
				{source.name && <div className='mt-1 text-[0.625rem] text-muted-foreground'>{sourceLabel}</div>}
			</div>
			<PixelReadout pixel={hoveredPixel} />
			{!configured && <Button type='button' variant='secondary' size='sm' onClick={() => update(settings)}>{t('Применить настройки к ноде', 'Apply settings to node')}</Button>}
			<Separator />
			<section><CheckRow label='Chromakey' accent='hsl(var(--success))' checked={settings.chromakey.enabled} onChange={(enabled) => patch('chromakey', { enabled })} />{settings.chromakey.enabled && <><ColorRow color={settings.chromakey.color} picking={pickTarget === 'chromakey'} onChange={(color) => patch('chromakey', { color })} onPick={() => setPickTarget(pickTarget === 'chromakey' ? null : 'chromakey')} /><SliderField label='Similarity' value={settings.chromakey.similarity} min={0} max={1} step={0.01} onChange={(similarity) => patch('chromakey', { similarity })} /><SliderField label='Blend' value={settings.chromakey.blend} min={0} max={1} step={0.01} onChange={(blend) => patch('chromakey', { blend })} /><CheckRow label='YUV color space' checked={settings.chromakey.yuv} onChange={(yuv) => patch('chromakey', { yuv })} /></>}</section>
			<Separator />
			<section><CheckRow label='Colorkey' accent='hsl(var(--warning))' checked={settings.colorkey.enabled} onChange={(enabled) => patch('colorkey', { enabled })} />{settings.colorkey.enabled && <><ColorRow color={settings.colorkey.color} picking={pickTarget === 'colorkey'} onChange={(color) => patch('colorkey', { color })} onPick={() => setPickTarget(pickTarget === 'colorkey' ? null : 'colorkey')} /><SliderField label='Similarity' value={settings.colorkey.similarity} min={0} max={1} step={0.01} onChange={(similarity) => patch('colorkey', { similarity })} /><SliderField label='Blend' value={settings.colorkey.blend} min={0} max={1} step={0.01} onChange={(blend) => patch('colorkey', { blend })} /></>}</section>
			<Separator />
			<section><CheckRow label='Lumakey' accent='hsl(var(--violet))' checked={settings.lumakey.enabled} onChange={(enabled) => patch('lumakey', { enabled })} />{settings.lumakey.enabled && <><SliderField label='Threshold' value={settings.lumakey.threshold} min={0} max={1} step={0.01} onChange={(threshold) => patch('lumakey', { threshold })} /><SliderField label='Tolerance' value={settings.lumakey.tolerance} min={0} max={1} step={0.01} onChange={(tolerance) => patch('lumakey', { tolerance })} /><SliderField label='Softness' value={settings.lumakey.softness} min={0} max={1} step={0.01} onChange={(softness) => patch('lumakey', { softness })} /></>}</section>
			<Separator />
			<section><CheckRow label='Despill' accent='hsl(var(--info))' checked={settings.despill.enabled} onChange={(enabled) => patch('despill', { enabled })} />{settings.despill.enabled && <><ColorRow color={settings.despill.color} picking={pickTarget === 'despill'} onChange={(color) => patch('despill', { color })} onPick={() => setPickTarget(pickTarget === 'despill' ? null : 'despill')} /><SliderField label='Mix' value={settings.despill.mix} min={0} max={1} step={0.01} onChange={(mix) => patch('despill', { mix })} /><SliderField label='Expand' value={settings.despill.expand} min={0} max={1} step={0.01} onChange={(expand) => patch('despill', { expand })} /><SliderField label='Brightness' value={settings.despill.brightness} min={0} max={1} step={0.01} onChange={(brightness) => patch('despill', { brightness })} /></>}</section>
			<Separator />
			<section><div className='mb-1 text-xs font-semibold'>Edge Refinement</div><SliderField label='Erosion' value={settings.edge.erosion} min={0} max={5} step={1} onChange={(erosion) => patch('edge', { erosion })} /><SliderField label='Dilation' value={settings.edge.dilation} min={0} max={5} step={1} onChange={(dilation) => patch('edge', { dilation })} /><SliderField label='Edge Blur' value={settings.edge.blur} min={0} max={3} step={0.1} onChange={(blur) => patch('edge', { blur })} /></section>
			<Button type='button' variant='ghost' size='sm' onClick={() => update({ ...defaultKeyingSettings(), filePath: settings.filePath, encode: settings.encode })}>{t('Сбросить настройки', 'Reset settings')}</Button>
		</aside>
	</div>;
}
