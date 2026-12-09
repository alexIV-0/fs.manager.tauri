// Прежние playback toolbar + render-bar ffSwitch на переносимой previewQueue.
// Playhead обновляется из RAF без React-рендера на каждый кадр видео.

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PreviewCellState } from '../../kit/plugin/previewQueue';
import { formatPreviewTime, mergePreviewCells } from './windowModel';

export interface TimelineHandle { update: (currentTime: number, duration: number) => void }

const CELL_COLOR: Record<Exclude<PreviewCellState, 'idle'>, string> = {
	loading: '#e0a82e',
	ready: '#46b450',
	error: '#c55a5a',
};

export const PreviewTimeline = forwardRef<TimelineHandle, {
	duration: number;
	cellCount: number;
	cellStates: Readonly<Record<number, PreviewCellState>>;
	onSeek: (ratio: number) => void;
}>(function PreviewTimeline({ duration, cellCount, cellStates, onSeek }, ref) {
	const rootRef = useRef<HTMLDivElement>(null);
	const trackRef = useRef<HTMLDivElement>(null);
	const playheadRef = useRef<HTMLDivElement>(null);
	const draggingRef = useRef(false);
	const [hoverRatio, setHoverRatio] = useState<number | null>(null);
	const [trackWidth, setTrackWidth] = useState(0);
	const runs = useMemo(() => mergePreviewCells(cellStates, duration, cellCount), [cellStates, duration, cellCount]);
	const pct = (time: number) => duration > 0 ? Math.max(0, Math.min(100, time / duration * 100)) : 0;
	const ratioAt = (clientX: number) => {
		const rect = trackRef.current?.getBoundingClientRect();
		return rect && rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
	};
	useImperativeHandle(ref, () => ({
		update(currentTime, nextDuration) {
			if (playheadRef.current && nextDuration > 0) playheadRef.current.style.left = `${pct(currentTime)}%`;
		},
	}), [duration]);
	useEffect(() => {
		const element = rootRef.current;
		if (!element) return;
		const update = () => setTrackWidth(element.clientWidth);
		update();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const ruler = useMemo(() => {
		if (duration <= 0 || trackWidth <= 0) return { minor: [] as number[], labels: [] as number[] };
		const pxPerSec = trackWidth / duration;
		const nice = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
		const labelStep = nice.find((step) => step * pxPerSec >= 55) ?? 3600;
		const minorStep = nice.find((step) => step * pxPerSec >= 9) ?? labelStep;
		const minor: number[] = [];
		const labels: number[] = [];
		for (let time = 0; time <= duration + 1e-6; time += minorStep) minor.push(time);
		for (let time = 0; time <= duration + 1e-6; time += labelStep) labels.push(time);
		return { minor, labels };
	}, [duration, trackWidth]);
	return <div ref={rootRef} className='relative select-none'>
		{ruler.minor.length > 0 && <div className='relative mb-px h-3.5'>
			{ruler.minor.map((time) => <span key={`m${time}`} className='absolute bottom-0 h-1 w-px bg-muted-foreground/40' style={{ left: `${pct(time)}%` }} />)}
			{ruler.labels.map((time) => <span key={`l${time}`} className='absolute top-0 -translate-x-1/2 whitespace-nowrap font-mono text-[9px] text-muted-foreground' style={{ left: `${pct(time)}%` }}>{formatPreviewTime(time)}</span>)}
		</div>}
		<div className='relative h-2 overflow-hidden rounded-sm bg-muted'>
			{duration > 0 && runs.map((run, index) => {
				const left = pct(run.start);
				const width = Math.max(0, pct(run.end) - left);
				return width > 0 ? <div key={`${index}-${run.start}`} title={`${formatPreviewTime(run.start)} – ${formatPreviewTime(run.end)}`} className='absolute inset-y-0 min-w-0.5 opacity-90' style={{ left: `${left}%`, width: `${width}%`, background: CELL_COLOR[run.state as Exclude<PreviewCellState, 'idle'>] }} /> : null;
			})}
		</div>
		<div ref={trackRef} className='relative mt-0.5 flex h-4 cursor-pointer items-center' onPointerDown={(event) => {
			draggingRef.current = true;
			event.currentTarget.setPointerCapture(event.pointerId);
			onSeek(ratioAt(event.clientX));
		}} onPointerMove={(event) => {
			if (draggingRef.current) onSeek(ratioAt(event.clientX));
			setHoverRatio(ratioAt(event.clientX));
		}} onPointerUp={() => { draggingRef.current = false; }} onPointerCancel={() => { draggingRef.current = false; }} onPointerLeave={() => setHoverRatio(null)}>
			<div className='absolute h-0.5 w-full rounded-sm bg-border' />
			<div ref={playheadRef} className='pointer-events-none absolute inset-y-0 left-0 -translate-x-1/2'>
				<div className='mx-auto h-full w-px bg-primary' /><div className='absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground' />
			</div>
			{hoverRatio !== null && duration > 0 && <span className='pointer-events-none absolute -top-5 -translate-x-1/2 whitespace-nowrap rounded-sm bg-background/90 px-1 font-mono text-[10px] text-foreground' style={{ left: `${hoverRatio * 100}%` }}>{formatPreviewTime(hoverRatio * duration)}</span>}
		</div>
	</div>;
});

export const PreviewToolbar = forwardRef<TimelineHandle, {
	playing: boolean;
	onTogglePlay: () => void;
	progressSlot: ReactNode;
	rightSlot?: ReactNode;
	bottomSlot?: ReactNode;
}>(function PreviewToolbar({ playing, onTogglePlay, progressSlot, rightSlot, bottomSlot }, ref) {
	const timeRef = useRef<HTMLSpanElement>(null);
	useImperativeHandle(ref, () => ({
		update(currentTime, duration) {
			if (timeRef.current && duration > 0) timeRef.current.textContent = `${formatPreviewTime(currentTime)} / ${formatPreviewTime(duration)}`;
		},
	}), []);
	return <div className='flex shrink-0 flex-col justify-center gap-1.5 border-t border-border bg-background px-3 py-2'>
		{progressSlot}
		<div className='flex items-center gap-2'>
			<button type='button' aria-label={playing ? 'Pause' : 'Play'} onClick={onTogglePlay} className='flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-muted text-[10px] text-foreground'>{playing ? '⏸' : '▶'}</button>
			<span ref={timeRef} className='font-mono text-[11px] text-muted-foreground'>0:00 / 0:00</span>
			<span className='flex-1' />{rightSlot}
		</div>
		{bottomSlot}
	</div>;
});
