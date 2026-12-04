// Превью титров: прежние подложки по форматам/localStorage, цвета фона, скрытые
// метаданные видео, точный ASS-кадр через previewQueue и прежний render-bar.

import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import type { PluginWindowHost, WindowInput } from '../../kit/plugin/contract';
import type { TitleFormatSettings, VideoFormat } from '../../kit/media/titleAss';
import { usePreviewQueue } from '../../kit/plugin/usePreviewQueue';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../kit/ui/tooltip';
import { cn } from '../../kit/ui/cn';
import TitleCanvas, { checkerboardStyle } from './TitleCanvas';
import { MyPopoverColor, PreviewStateDot, PreviewTimeline, type PreviewTimelineHandle } from './windowUi';
import { renderTitleAssFrame, useTitleAssPreview } from './useTitleAssPreview';

const LS_KEY = 'titlePreviewSources';
const LS_BG = 'titlePreviewBg';
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'mpg', 'mpeg', 'wmv'];
type Sources = Partial<Record<VideoFormat, string>>;
type BgMode = 'checker' | 'white' | 'black' | 'custom';
interface BgState { mode: BgMode; custom: string; }
const DEFAULT_BG: BgState = { mode: 'checker', custom: '#808080' };

function readLocal<T>(key: string, fallback: T): T {
	try { const raw = globalThis.localStorage?.getItem(key); return raw ? { ...fallback, ...JSON.parse(raw) } : fallback; } catch { return fallback; }
}
function writeLocal(key: string, value: unknown): void { try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch {} }
function bgColor(bg: BgState): string | null { return bg.mode === 'checker' ? null : bg.mode === 'white' ? '#ffffff' : bg.mode === 'black' ? '#000000' : bg.custom; }

export default function TitlePreviewPane({ settings, format, placeholderText, onPlaceholderTextChange, onVideoSizeChange, canvasRef, inputs, host }: {
	settings: TitleFormatSettings; format: VideoFormat; placeholderText: string; onPlaceholderTextChange: (text: string) => void;
	onVideoSizeChange: (width: number, height: number) => void; canvasRef: React.RefObject<HTMLCanvasElement | null>;
	inputs: WindowInput[]; host: PluginWindowHost;
}) {
	const videoRef = useRef<HTMLVideoElement>(null); const timelineRef = useRef<PreviewTimelineHandle>(null);
	const [sources, setSources] = useState<Sources>(() => readLocal(LS_KEY, {}));
	const upstream = inputs.find((input) => input.port === 'inputFile') ?? null;
	const [manualSource, setManualSource] = useState(false);
	const exactPort = !manualSource && upstream ? 'inputFile' : null;
	const manualPath = sources[format] ?? '';
	const source = exactPort ? (upstream?.name || 'inputFile') : manualPath;
	const sourceKey = exactPort ? `inputFile:${upstream?.name ?? ''}` : manualPath;
	const [manualUrl, setManualUrl] = useState<string | null>(null);
	// Локальный путь ручной подложки (после media.resolve) — для точного host.frame.
	const [manualLocalPath, setManualLocalPath] = useState<string | null>(null);
	const [bg, setBg] = useState<BgState>(() => readLocal(LS_BG, DEFAULT_BG));
	const applyBg = useCallback((next: BgState) => { setBg(next); writeLocal(LS_BG, next); }, []);
	const [editingText, setEditingText] = useState(false);
	const [meta, setMeta] = useState({ width: 0, height: 0, duration: 0 }); const [time, setTime] = useState(0);
	const [, setVideoVersion] = useState(0);
	useEffect(() => { setMeta({ width: 0, height: 0, duration: 0 }); setTime(0); }, [format]);
	useEffect(() => {
		let alive = true; setManualUrl(null); setManualLocalPath(null);
		if (exactPort || !manualPath) return () => { alive = false; };
		void host.media.resolve(manualPath).then(async (media) => {
			const url = media?.url ?? await host.media.url(manualPath);
			if (alive) { setManualUrl(url); setManualLocalPath(media?.path ?? null); }
		});
		return () => { alive = false; };
	}, [host, exactPort, manualPath]);
	useEffect(() => {
		let alive = true;
		if (!exactPort) return () => { alive = false; };
		setMeta({ width: 0, height: 0, duration: 0 }); setTime(0);
		void host.probe(exactPort).then((info) => { if (alive && info) setMeta({ width: info.width, height: info.height, duration: info.durationSec || 0 }); });
		return () => { alive = false; };
	}, [host, exactPort, sourceKey]);
	useEffect(() => {
		if (exactPort || !videoRef.current || !Number.isFinite(time)) return;
		try { videoRef.current.currentTime = time; } catch {}
	}, [time, exactPort, manualUrl]);
	const pickSource = useCallback(async () => {
		const picked = await host.media.pick({ multiple: false, extensions: VIDEO_EXTENSIONS });
		if (!picked.length) return;
		const media = picked[0];
		// В настройки — storedPath (внутри проекта относительный, как подложки 0.1); для кадра — локальный path.
		setManualSource(true); setSources((prev) => { const next = { ...prev, [format]: media.storedPath ?? media.path }; writeLocal(LS_KEY, next); return next; });
		setManualLocalPath(media.path);
	}, [host, format]);
	const clearSource = useCallback(() => {
		setManualSource(true); setSources((prev) => { const next = { ...prev }; delete next[format]; writeLocal(LS_KEY, next); return next; });
	}, [format]);
	// Точный кадр: подключённый inputFile (port) либо ручная подложка (явный path).
	const frameSource = exactPort ? { port: 'inputFile' } : manualLocalPath ? { path: manualLocalPath } : null;
	const exactEnabled = Boolean(source && frameSource && meta.width && meta.height);
	const prepared = useTitleAssPreview(host, settings, placeholderText, meta.width, meta.height, editingText, exactEnabled);
	const cellCount = useMemo(() => meta.duration > 0 ? Math.min(600, Math.max(20, Math.round(meta.duration * 4))) : 1, [meta.duration]);
	const graphKey = `${sourceKey}|${prepared.graphKey}`;
	const framePort = frameSource?.port; const framePath = frameSource?.path;
	const render = useCallback((frame: { time: number; cellIndex: number; signal: AbortSignal }) => renderTitleAssFrame(host, prepared, frame.time, frame.cellIndex, frame.signal, framePort ? { port: framePort } : { path: framePath ?? '' }), [host, prepared, framePort, framePath]);
	const { cellStates, frameUrl, frameState, frameError, requestFrame } = usePreviewQueue({ duration: meta.duration, cellCount, graphKey, render });
	useEffect(() => { if (exactEnabled && prepared.ready && !editingText) requestFrame(time); }, [exactEnabled, prepared.ready, prepared.graphKey, time, editingText, requestFrame]);
	const handleSeek = useCallback((ratio: number) => { const next = ratio * meta.duration; setTime(next); timelineRef.current?.update(next, meta.duration); }, [meta.duration]);
	const fileName = source ? source.split(/[\\/]/).pop() : '';
	const aspectMismatch = meta.width > 0 && Math.abs(meta.width / meta.height - settings.videoWidth / settings.videoHeight) > 0.02;
	// Ручная подложка без локального файла у хозяина (сайт) — только canvas-приближение; на машине кадр точный.
	const manualLimit = source && !frameSource ? 'Хозяин не отдал локальный файл подложки — показано canvas-приближение поверх видео.' : '';
	const queueError = frameError ? (frameError instanceof Error ? frameError.message : String(frameError)) : '';
	const error = prepared.error || queueError || manualLimit;
	return <div className='relative flex h-full w-full flex-col'>
		<div className='relative min-h-0 flex-1'>
			<TitleCanvas settings={settings} frameUrl={frameSource ? frameUrl : null} bgColor={bgColor(bg)} placeholderText={placeholderText} onPlaceholderTextChange={onPlaceholderTextChange} onVideoSizeChange={onVideoSizeChange} onEditingChange={setEditingText} canvasRef={canvasRef} backgroundVideoRef={!frameSource && manualUrl ? videoRef : undefined} />
			{source && <PreviewStateDot state={frameSource ? frameState : 'idle'} />}
		</div>
		<div style={{ height: 56 }} className='flex shrink-0 items-center gap-3 border-t border-border px-3'>
			<Tooltip><TooltipTrigger asChild><button type='button' data-testid='preview-source-pick' onClick={() => void pickSource()} className={cn('inline-flex max-w-[260px] shrink-0 cursor-pointer items-center gap-[5px] overflow-hidden whitespace-nowrap rounded-3 border border-border bg-transparent px-2 py-1 text-[0.6875rem] hover:bg-ws-raised hover:text-ws-2', source ? 'text-ws-2' : 'text-ws-4')}><FolderOpen size={13} strokeWidth={1.5} className='shrink-0' /><span className='overflow-hidden text-ellipsis'>{fileName || 'Видео для превью…'}</span></button></TooltipTrigger><TooltipContent side='top' className='max-w-[480px] break-all text-[0.6875rem]'>{source || 'Показать титры на реальном кадре — как их отрисует ffmpeg'}</TooltipContent></Tooltip>
			{source && <Tooltip><TooltipTrigger asChild><button type='button' data-testid='preview-source-clear' onClick={clearSource} className='inline-flex shrink-0 cursor-pointer rounded-3 border-none bg-transparent p-[3px] text-ws-4 hover:text-ws-2'><X size={13} strokeWidth={1.5} /></button></TooltipTrigger><TooltipContent side='top'>Убрать подложку</TooltipContent></Tooltip>}
			{!source && <div className='flex shrink-0 items-center gap-1'>
				{([{ mode: 'checker', title: 'Шахматка (прозрачность)' }, { mode: 'white', color: '#ffffff', title: 'Белая подложка' }, { mode: 'black', color: '#000000', title: 'Чёрная подложка' }] as const).map((swatch) => <Tooltip key={swatch.mode}><TooltipTrigger asChild><button type='button' data-testid={`bg-${swatch.mode}`} onClick={() => applyBg({ ...bg, mode: swatch.mode })} className={cn('h-5 w-5 cursor-pointer rounded-3 border p-0', bg.mode === swatch.mode ? 'border-ws-3 outline outline-1 outline-ws-3' : 'border-border outline-none')} style={swatch.mode === 'checker' ? { ...checkerboardStyle, backgroundSize: '8px 8px' } : { backgroundColor: swatch.color }} /></TooltipTrigger><TooltipContent side='top'>{swatch.title}</TooltipContent></Tooltip>)}
				<Tooltip><TooltipTrigger asChild><div onClick={() => applyBg({ ...bg, mode: 'custom' })} className={cn('inline-flex rounded p-px border', bg.mode === 'custom' ? 'border-ws-3' : 'border-transparent')}><MyPopoverColor color={bg.custom} size={20} onChange={(color) => applyBg({ mode: 'custom', custom: color })} /></div></TooltipTrigger><TooltipContent side='top'>Свой цвет подложки</TooltipContent></Tooltip>
			</div>}
			<div className='min-w-0 flex-1'>{source && meta.duration > 0 && <PreviewTimeline ref={timelineRef} duration={meta.duration} cellCount={cellCount} cellStates={frameSource ? cellStates : {}} onSeek={handleSeek} showHoverTime />}</div>
			{error && <span data-testid='preview-error' className='max-w-[260px] shrink-0 truncate text-[0.625rem] text-warning' title={error}>{error}</span>}
			{aspectMismatch && !error && <span className='shrink-0 truncate text-[0.625rem] text-warning'>подложка {meta.width}×{meta.height} — не пропорции формата</span>}
		</div>
		{!exactPort && manualUrl && <video ref={videoRef} src={manualUrl} preload='auto' muted onLoadedMetadata={() => { const video = videoRef.current; if (video) { setMeta({ width: video.videoWidth, height: video.videoHeight, duration: video.duration || 0 }); setVideoVersion((v) => v + 1); } }} onSeeked={() => setVideoVersion((v) => v + 1)} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none', left: 0, bottom: 0 }} />}
	</div>;
}
