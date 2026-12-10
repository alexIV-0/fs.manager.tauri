// Общий таймлайн превью окон плагинов: линейка, полоса кэша точных кадров (ячейки
// usePreviewQueue), дорожка со скрабом, бегунок и время под курсором. Вид — как у ffSwitch,
// цвета — только токены темы (`bg-muted`, `bg-border`, `bg-primary`, `bg-success`…).
//
// Бегунок двигает родительский RAF через update(time, duration) — без React-рендера на
// каждый кадр видео. Под дорожкой — необязательный слот (вейвформа PreviewWaveform).

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PreviewCellState } from '../previewQueue';
import { formatPreviewTime, mergePreviewCells, previewRuler, type PreviewCellShown } from './timelineModel';

export interface PreviewTimelineHandle {
	/** Из RAF-цикла: передвинуть бегунок без React-рендера. */
	update(currentTime: number, duration: number): void;
}

const CELL_CLASS: Record<PreviewCellShown, string> = {
	loading: 'bg-warning',
	ready: 'bg-success',
	error: 'bg-destructive',
};

export interface PreviewTimelineProps {
	/** Длительность ролика, с. 0 — дорожка пустая, скраб ничего не делает. */
	duration: number;
	/** Сетка полосы кэша; без неё (и без `cellStates`) полоса не рисуется. */
	cellCount?: number;
	/** Разреженная карта ячеек из usePreviewQueue: нет ячейки — idle (голая дорожка). */
	cellStates?: Readonly<Record<number, PreviewCellState>>;
	/** Клик или перетаскивание: доля 0–1. */
	onSeek: (ratio: number) => void;
	/** Линейка времени над полосой. По умолчанию — да. */
	showRuler?: boolean;
	/** Время под курсором. По умолчанию — да. */
	showHoverTime?: boolean;
	/** Под дорожкой: вейвформа и т.п. */
	children?: ReactNode;
}

export const PreviewTimeline = forwardRef<PreviewTimelineHandle, PreviewTimelineProps>(function PreviewTimeline(
	{ duration, cellCount = 0, cellStates, onSeek, showRuler = true, showHoverTime = true, children },
	ref,
) {
	const rootRef = useRef<HTMLDivElement>(null);
	const trackRef = useRef<HTMLDivElement>(null);
	const playheadRef = useRef<HTMLDivElement>(null);
	const draggingRef = useRef(false);
	const [hoverRatio, setHoverRatio] = useState<number | null>(null);
	const [width, setWidth] = useState(0);
	const runs = useMemo(
		() => (cellStates && cellCount > 0 ? mergePreviewCells(cellStates, duration, cellCount) : []),
		[cellStates, duration, cellCount],
	);
	const ruler = useMemo(() => (showRuler ? previewRuler(duration, width) : { minor: [], labels: [] }), [showRuler, duration, width]);
	const pct = (time: number) => (duration > 0 ? Math.max(0, Math.min(100, (time / duration) * 100)) : 0);
	const ratioAt = (clientX: number) => {
		const rect = trackRef.current?.getBoundingClientRect();
		return rect && rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
	};

	useImperativeHandle(ref, () => ({
		update(currentTime, total) {
			if (!playheadRef.current) return;
			const left = total > 0 ? `${Math.max(0, Math.min(100, (currentTime / total) * 100))}%` : '0%';
			if (playheadRef.current.style.left !== left) playheadRef.current.style.left = left;
		},
	}), []);

	// Ширина → плотность линейки.
	useEffect(() => {
		const element = rootRef.current;
		if (!element) return;
		const update = () => setWidth(element.clientWidth);
		update();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	return (
		<div ref={rootRef} className='relative select-none'>
			{ruler.minor.length > 0 && (
				<div className='relative mb-px h-3.5'>
					{ruler.minor.map((time) => <span key={`m${time}`} className='absolute bottom-0 h-1 w-px bg-muted-foreground/40' style={{ left: `${pct(time)}%` }} />)}
					{ruler.labels.map((time) => (
						<span key={`l${time}`} className='absolute top-0 -translate-x-1/2 whitespace-nowrap font-mono text-[9px] text-muted-foreground' style={{ left: `${pct(time)}%` }}>
							{formatPreviewTime(time)}
						</span>
					))}
				</div>
			)}
			{cellCount > 0 && cellStates && (
				<div aria-label='Render bar' className='relative h-2 overflow-hidden rounded-sm bg-muted'>
					{duration > 0 && runs.map((run, index) => {
						const left = pct(run.start);
						const span = Math.max(0, pct(run.end) - left);
						return span > 0 ? (
							<div
								key={`${index}-${run.start}`}
								title={`${formatPreviewTime(run.start)} – ${formatPreviewTime(run.end)}`}
								className={`absolute inset-y-0 min-w-0.5 opacity-90 ${CELL_CLASS[run.state]}`}
								style={{ left: `${left}%`, width: `${span}%` }}
							/>
						) : null;
					})}
				</div>
			)}
			<div
				ref={trackRef}
				className={`relative mt-0.5 flex h-4 items-center ${duration > 0 ? 'cursor-pointer' : 'cursor-default'}`}
				onPointerDown={(event) => {
					if (event.button !== 0 || !(duration > 0)) return;
					draggingRef.current = true;
					event.currentTarget.setPointerCapture(event.pointerId);
					onSeek(ratioAt(event.clientX));
				}}
				onPointerMove={(event) => {
					if (draggingRef.current) onSeek(ratioAt(event.clientX));
					if (showHoverTime) setHoverRatio(ratioAt(event.clientX));
				}}
				onPointerUp={() => { draggingRef.current = false; }}
				onPointerCancel={() => { draggingRef.current = false; }}
				onPointerLeave={() => setHoverRatio(null)}
			>
				<div className='absolute h-0.5 w-full rounded-sm bg-border' />
				<div ref={playheadRef} className='pointer-events-none absolute inset-y-0 left-0 -translate-x-1/2'>
					<div className='mx-auto h-full w-px bg-primary' />
					<div className='absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground' />
				</div>
				{showHoverTime && hoverRatio !== null && duration > 0 && (
					<span className='pointer-events-none absolute -top-5 z-[1] -translate-x-1/2 whitespace-nowrap rounded-sm bg-background/90 px-1 font-mono text-[10px] text-foreground' style={{ left: `${hoverRatio * 100}%` }}>
						{formatPreviewTime(hoverRatio * duration)}
					</span>
				)}
			</div>
			{children}
		</div>
	);
});
