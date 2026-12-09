// Прежний render-bar KeyingPreview поверх переносимой previewQueue.
// Зелёный = точный кадр готов, жёлтый = считается/есть только приближение.

import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { mergeKeyingCells, type LegacyCellState } from './previewUtils';

export type KeyingTimelineHandle = { update: (time: number, duration: number) => void };

const COLORS: Record<LegacyCellState, string> = { original: '#c9ced3', approx: '#e0a82e', cached: '#46b450' };
const LABELS: Record<LegacyCellState, string> = { original: 'Оригинал', approx: 'Приближение / считается…', cached: 'Готово — точный кадр' };

function timeText(seconds: number): string {
	if (!Number.isFinite(seconds)) return '0:00';
	const minutes = Math.floor(seconds / 60);
	const rest = Math.floor(seconds % 60);
	return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export const KeyingTimeline = forwardRef<KeyingTimelineHandle, {
	duration: number;
	cellCount: number;
	cellStates: Readonly<Record<number, LegacyCellState>>;
	onSeek: (ratio: number) => void;
}>(function KeyingTimeline({ duration, cellCount, cellStates, onSeek }, ref) {
	const trackRef = useRef<HTMLDivElement>(null);
	const playheadRef = useRef<HTMLDivElement>(null);
	const segments = useMemo(() => mergeKeyingCells(cellStates, duration, cellCount), [cellStates, duration, cellCount]);
	useImperativeHandle(ref, () => ({
		update(time, nextDuration) {
			if (!playheadRef.current || !(nextDuration > 0)) return;
			playheadRef.current.style.left = `${Math.max(0, Math.min(100, time / nextDuration * 100))}%`;
		},
	}), []);
	const seek = (clientX: number) => {
		const rect = trackRef.current?.getBoundingClientRect();
		if (!rect?.width) return;
		onSeek(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)));
	};
	return <div className='select-none'>
		<div className='relative h-2 overflow-hidden rounded-sm bg-[#1c1c1c]' aria-label='Render bar'>
			{segments.map((segment, index) => {
				const left = duration > 0 ? segment.start / duration * 100 : 0;
				const width = duration > 0 ? (segment.end - segment.start) / duration * 100 : 0;
				return <div key={`${index}-${segment.start}`} title={`${timeText(segment.start)} – ${timeText(segment.end)}: ${LABELS[segment.state]}`} className='absolute inset-y-0 min-w-0.5' style={{ left: `${left}%`, width: `${width}%`, background: COLORS[segment.state], opacity: 0.9 }} />;
			})}
		</div>
		<div
			ref={trackRef}
			className='relative mt-0.5 h-4 cursor-pointer'
			onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); seek(event.clientX); }}
			onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event.clientX); }}
		>
			<div className='absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded bg-[#2a2a2a]' />
			<div ref={playheadRef} className='pointer-events-none absolute inset-y-0 left-0 -translate-x-1/2'>
				<div className='mx-auto h-full w-px bg-[#5a9fd4]' />
				<div className='absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ccc]' />
			</div>
		</div>
	</div>;
});
