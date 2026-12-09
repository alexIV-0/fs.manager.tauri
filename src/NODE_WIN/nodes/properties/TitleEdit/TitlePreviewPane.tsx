// src/NODE_WIN/nodes/properties/TitleEdit/TitlePreviewPane.tsx
//
// Левая часть модалки титров: холст + подложка-видео.
//
// Без подложки это прежний рисунок канваса на шахматке — быстрый, но всё-таки
// ДРУГОЙ движок, чем финальный рендер. Выбрали видео — и панель показывает
// настоящий кадр из ffmpeg с тем же .ass, который уйдёт в обработку: тот же
// libass, те же шрифты, те же переносы. Отсюда же уходит и вечная путаница с
// цветом: полупрозрачная плашка на шахматке и на реальном кадре выглядит
// по-разному, потому что это разные подложки, а не разные настройки.
//
// Кадры считает общий движок превью (`usePreviewCache` → Rust
// `preview_render_frame`) — тот же, что у keying/convert/ffSwitch/overlay.
// Окно берёт его через `host.usePreview` (nodes/properties/host.tsx).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { unwrap } from '@/Utils/specta';
import { loadFromLocalStorage, saveToLocalStorage } from '@/Utils/loadSaveToLS';
import { checkerboardStyle } from '@/Utils/CheckerboardBg';
import { MyPopoverColor } from '@/components/MyPopoverColor';
import type { PreviewRenderSpec } from '@/bindings';
import { escapeFilterPath } from '@/Utils/titleAss';
import { TitleFormatSettings, VideoFormat } from './types';
import TitleCanvas from './TitleCanvas';
import PreviewTimeline, { type PreviewTimelineHandle } from '../PreviewTimeline';
import PreviewStateDot from '../PreviewStateDot';
import { useWindowHost } from '../host';
import { useUpstreamFile } from '@/NODE_WIN/hooks/useUpstreamFile';
import { useTitleAssPreview } from './useTitleAssPreview';

/** Подложки помнятся по формату и живут в localStorage: это локальные пути
 *  конкретной машины, в options.json (который уезжает на сайт) им не место. */
const LS_KEY = 'titlePreviewSources';

type Sources = Partial<Record<VideoFormat, string>>;

const readSources = (): Sources => (loadFromLocalStorage(LS_KEY) as Sources) ?? {};

const VIDEO_FILTER = {
	name: 'Видео',
	extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'mpg', 'mpeg', 'wmv'],
};

const CONTROLS_H = 56;

/** Подложка холста, когда кадра нет: цвет титров без неё оценить нельзя —
 *  на белом и на чёрном один и тот же полупрозрачный фон выглядит по-разному. */
type BgMode = 'checker' | 'white' | 'black' | 'custom';

interface BgState {
	mode: BgMode;
	/** Свой цвет — помнится, даже когда выбран не он. */
	custom: string;
}

const LS_BG = 'titlePreviewBg';
const DEFAULT_BG: BgState = { mode: 'checker', custom: '#808080' };

const readBg = (): BgState => ({ ...DEFAULT_BG, ...((loadFromLocalStorage(LS_BG) as Partial<BgState>) ?? {}) });

/** null — шахматка (рисуется канвасом), иначе сплошная заливка. */
function bgToColor(bg: BgState): string | null {
	switch (bg.mode) {
		case 'checker':
			return null;
		case 'white':
			return '#ffffff';
		case 'black':
			return '#000000';
		default:
			return bg.custom;
	}
}

const SWATCHES: { mode: BgMode; color?: string; title: string }[] = [
	{ mode: 'checker', title: 'Шахматка (прозрачность)' },
	{ mode: 'white', color: '#ffffff', title: 'Белая подложка' },
	{ mode: 'black', color: '#000000', title: 'Чёрная подложка' },
];

interface TitlePreviewPaneProps {
	settings: TitleFormatSettings;
	format: VideoFormat;
	placeholderText: string;
	onPlaceholderTextChange: (text: string) => void;
	onVideoSizeChange: (width: number, height: number) => void;
	canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

export default function TitlePreviewPane({
	settings,
	format,
	placeholderText,
	onPlaceholderTextChange,
	onVideoSizeChange,
	canvasRef,
}: TitlePreviewPaneProps) {
	const host = useWindowHost();
	const videoRef = useRef<HTMLVideoElement>(null);
	const timelineRef = useRef<PreviewTimelineHandle>(null);

	const [sources, setSources] = useState<Sources>(readSources);
	// Результат ноды на входе inputFile — подложка на любой вкладке, пока подложку не
	// выбрали или не убрали руками (тогда — как раньше, своя на формат).
	const upstream = useUpstreamFile(['inputFile']);
	const [manualSource, setManualSource] = useState(false);
	const source = (!manualSource && upstream) || (sources[format] ?? '');

	const [bg, setBg] = useState<BgState>(readBg);

	const applyBg = useCallback((next: BgState) => {
		setBg(next);
		saveToLocalStorage(LS_BG, next);
	}, []);

	const [editingText, setEditingText] = useState(false);
	const [meta, setMeta] = useState({ width: 0, height: 0, duration: 0 });
	const [time, setTime] = useState(0);

	// Сменили формат — метаданные прежней подложки уже не про эту.
	useEffect(() => {
		setMeta({ width: 0, height: 0, duration: 0 });
		setTime(0);
	}, [format]);

	const pickSource = useCallback(async () => {
		const picked = unwrap(await host.files.pick({ multiSelect: false, filters: [VIDEO_FILTER] }));
		if (!picked?.length) return;
		setManualSource(true);
		setSources((prev) => {
			const next = { ...prev, [format]: picked[0] };
			saveToLocalStorage(LS_KEY, next);
			return next;
		});
	}, [format, host]);

	const clearSource = useCallback(() => {
		setManualSource(true);
		setSources((prev) => {
			const next = { ...prev };
			delete next[format];
			saveToLocalStorage(LS_KEY, next);
			return next;
		});
	}, [format]);

	// ── ASS для превью — той же сборкой, что и финальный рендер ──────────────

	const { assPath, fontsDir, graphKey, error } = useTitleAssPreview({
		settings,
		text: placeholderText,
		frameWidth: meta.width,
		frameHeight: meta.height,
		paused: editingText,
	});

	// Сетка render-bar: ~4 ячейки в секунду, как у остальных превью.
	const cellCount = useMemo(
		() => (meta.duration > 0 ? Math.min(600, Math.max(20, Math.round(meta.duration * 4))) : 1),
		[meta.duration],
	);

	const buildSpec = useCallback(
		(t: number): PreviewRenderSpec | null => {
			if (!source || !assPath) return null;
			// `fontsdir` — как у ноды: libass своим провайдером знает только шрифты
			// системы, а выбранный может лежать в проекте (`options/fonts`). Без него
			// панель показывала бы системного тёзку вместо того файла, которым рисует
			// нода, и разойтись они могли бы молча.
			return {
				inputs: [{ path: source, seek: t }],
				filterGraph: fontsDir
					? `ass=${escapeFilterPath(assPath)}:fontsdir=${escapeFilterPath(fontsDir)}`
					: `ass=${escapeFilterPath(assPath)}`,
				complex: false,
				outLabel: null,
				time: t,
				maxDim: null,
				namespace: 'title',
			};
		},
		[source, assPath, fontsDir],
	);

	const { cellStates, frameUrl, frameState, requestFrame } = host.usePreview({
		duration: meta.duration,
		cellCount,
		buildSpec,
		graphKey: `${source}|${graphKey}`,
	});

	// Кадр перезапрашиваем и при смене позиции, и при смене ASS: настройки
	// поменялись — прежний кадр уже не показывает то, что настроено.
	useEffect(() => {
		if (source && assPath && !editingText) requestFrame(time);
	}, [source, assPath, graphKey, time, editingText, requestFrame]);

	const handleSeek = useCallback(
		(ratio: number) => {
			const t = ratio * meta.duration;
			setTime(t);
			timelineRef.current?.update(t, meta.duration);
		},
		[meta.duration],
	);

	const fileName = source ? source.split(/[\\/]/).pop() : '';
	const aspectMismatch =
		meta.width > 0 &&
		Math.abs(meta.width / meta.height - settings.videoWidth / settings.videoHeight) > 0.02;

	return (
		<div className='relative flex h-full w-full flex-col'>
			<div className='relative min-h-0 flex-1'>
				<TitleCanvas
					settings={settings}
					frameUrl={source ? frameUrl : null}
					bgColor={bgToColor(bg)}
					placeholderText={placeholderText}
					onPlaceholderTextChange={onPlaceholderTextChange}
					onVideoSizeChange={onVideoSizeChange}
					onEditingChange={setEditingText}
					canvasRef={canvasRef}
				/>
				{source && <PreviewStateDot state={frameState} />}
			</div>

			{/* Подложка + таймлайн. Подсказки — сверху: полоса у нижнего края окна, а подсказка
			    kit/ui не в портале — снизу её обрезало бы окно. */}
			<div style={{ height: CONTROLS_H }} className='flex shrink-0 items-center gap-3 border-t border-border px-3'>
				<Tooltip>
					<TooltipTrigger asChild>
						<button
							type='button'
							onClick={pickSource}
							className={cn(
								'inline-flex max-w-[260px] shrink-0 cursor-pointer items-center gap-[5px] overflow-hidden whitespace-nowrap rounded-3 border border-border bg-transparent px-2 py-1 text-[0.6875rem] hover:bg-ws-raised hover:text-ws-2',
								source ? 'text-ws-2' : 'text-ws-4',
							)}
						>
							<FolderOpen size={13} strokeWidth={1.5} className='shrink-0' />
							<span className='overflow-hidden text-ellipsis'>{fileName || 'Видео для превью…'}</span>
						</button>
					</TooltipTrigger>
					<TooltipContent side='top' className='max-w-[480px] break-all text-[0.6875rem]'>
						{source ? source : 'Показать титры на реальном кадре — как их отрисует ffmpeg'}
					</TooltipContent>
				</Tooltip>

				{source && (
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type='button'
								onClick={clearSource}
								className='inline-flex shrink-0 cursor-pointer rounded-3 border-none bg-transparent p-[3px] text-ws-4 hover:text-ws-2'
							>
								<X size={13} strokeWidth={1.5} />
							</button>
						</TooltipTrigger>
						<TooltipContent side='top'>Убрать подложку</TooltipContent>
					</Tooltip>
				)}

				{/* Подложка холста — только пока нет кадра: поверх кадра она не видна. */}
				{!source && (
					<div className='flex shrink-0 items-center gap-1'>
						{SWATCHES.map((sw) => (
							<Tooltip key={sw.mode}>
								<TooltipTrigger asChild>
									<button
										type='button'
										onClick={() => applyBg({ ...bg, mode: sw.mode })}
										className={cn(
											'h-5 w-5 cursor-pointer rounded-3 border p-0',
											bg.mode === sw.mode ? 'border-ws-3 outline outline-1 outline-ws-3' : 'border-border outline-none',
										)}
										// Шахматка и цвет образца — данные подложки, поэтому в `style`.
										style={
											sw.mode === 'checker'
												? { ...checkerboardStyle, backgroundSize: '8px 8px' }
												: { backgroundColor: sw.color }
										}
									/>
								</TooltipTrigger>
								<TooltipContent side='top'>{sw.title}</TooltipContent>
							</Tooltip>
						))}

						{/* Свой цвет: клик и выбирает подложку, и открывает пикер. */}
						<Tooltip>
							<TooltipTrigger asChild>
								<div
									onClick={() => applyBg({ ...bg, mode: 'custom' })}
									className={cn(
										'inline-flex rounded p-px border',
										bg.mode === 'custom' ? 'border-ws-3' : 'border-transparent',
									)}
								>
									<MyPopoverColor
										color={bg.custom}
										size={20}
										onChange={(color) => applyBg({ mode: 'custom', custom: color })}
									/>
								</div>
							</TooltipTrigger>
							<TooltipContent side='top'>Свой цвет подложки</TooltipContent>
						</Tooltip>
					</div>
				)}

				<div className='min-w-0 flex-1'>
					{source && meta.duration > 0 && (
						<PreviewTimeline
							ref={timelineRef}
							duration={meta.duration}
							cellCount={cellCount}
							cellStates={cellStates}
							onSeek={handleSeek}
							showHoverTime
						/>
					)}
				</div>

				{error && (
					<span className='max-w-[220px] shrink-0 truncate text-[0.625rem] text-warning' title={error}>
						{error}
					</span>
				)}

				{aspectMismatch && !error && (
					<span className='shrink-0 truncate text-[0.625rem] text-warning'>
						подложка {meta.width}×{meta.height} — не пропорции формата
					</span>
				)}
			</div>

			{/* Только источник метаданных: длительность и стороны КАДРА (с учётом поворота). */}
			{source && (
				<video
					ref={videoRef}
					src={host.files.url(source)}
					preload='metadata'
					muted
					// НЕ display:none: скрытому таким образом видео WebKit может не
					// грузить метаданные, а нам нужны стороны кадра и длительность.
					style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none', left: 0, bottom: 0 }}
					onLoadedMetadata={() => {
						const v = videoRef.current;
						if (!v) return;
						setMeta({ width: v.videoWidth, height: v.videoHeight, duration: v.duration || 0 });
					}}
				/>
			)}
		</div>
	);
}
