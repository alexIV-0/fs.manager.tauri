// Локальные переносимые элементы прежнего TitleEdit. Визуально и по событиям они
// повторяют PanelUI/PanelSlider/PreviewTimeline, но зависят только от React и kit/ui.

import type React from 'react';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { HexColorPicker } from 'react-colorful';
import { cn } from '../../kit/ui/cn';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../kit/ui/collapsible';
import { Popover, PopoverAnchor, PopoverContent } from '../../kit/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../kit/ui/select';
import { Switch } from '../../kit/ui/switch';
import type { PreviewCellState } from '../../kit/plugin/previewQueue';

// ── Цвет ─────────────────────────────────────────────────────────────────────

export const MyPopoverColor = memo(function MyPopoverColor({ color, onChange, size = 30, onOpenChange }: {
	color: string;
	onChange: (color: string) => void;
	size?: number;
	onOpenChange?: (open: boolean) => void;
}) {
	const buttonRef = useRef<HTMLDivElement>(null);
	const [isOpen, setIsOpen] = useState(false);
	const [localColor, setLocalColor] = useState(color);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const lastEmitRef = useRef(0);
	const pendingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => { if (!isOpen) setLocalColor(color); }, [color, isOpen]);
	useEffect(() => () => { if (pendingRef.current) clearTimeout(pendingRef.current); }, []);
	const handleColorChange = useCallback((next: string) => {
		setLocalColor(next);
		const now = Date.now();
		if (now - lastEmitRef.current >= 80) {
			lastEmitRef.current = now;
			onChangeRef.current(next);
		} else {
			if (pendingRef.current) clearTimeout(pendingRef.current);
			pendingRef.current = setTimeout(() => {
				lastEmitRef.current = Date.now();
				onChangeRef.current(next);
				pendingRef.current = null;
			}, 80);
		}
	}, []);
	return (
		<div className='relative ml-3 inline-block'>
			<Popover open={isOpen} onOpenChange={(next) => { if (!next) { setIsOpen(false); onOpenChange?.(false); } }}>
				<PopoverAnchor asChild>
					<div
						ref={buttonRef}
						data-testid='color-swatch'
						className='aspect-square shrink-0 cursor-pointer rounded-sm border-[0.5px] border-ws-1'
						style={{ height: size, backgroundColor: localColor }}
						onClick={(e) => { e.stopPropagation(); e.preventDefault(); if (buttonRef.current) { setIsOpen(true); onOpenChange?.(true); } }}
					/>
				</PopoverAnchor>
				<PopoverContent
					side='bottom' align='start' sideOffset={8} collisionPadding={8}
					className='z-[99999] w-auto rounded-md p-1'
					onOpenAutoFocus={(e) => e.preventDefault()}
					onCloseAutoFocus={(e) => e.preventDefault()}
					onFocusOutside={(e) => e.preventDefault()}
					onPointerDownOutside={(e) => { if (buttonRef.current?.contains(e.target as Node)) e.preventDefault(); }}
					onClick={(e) => e.stopPropagation()}
				>
					<HexColorPicker color={localColor} onChange={handleColorChange} />
				</PopoverContent>
			</Popover>
		</div>
	);
});

// ── Слайдер прежней панели ────────────────────────────────────────────────────

export const PanelSlider = memo(function PanelSlider({ label, value, min, max, step = 1, noClamp = false, onChange }: {
	label: string; value: number; min: number; max: number; step?: number; noClamp?: boolean; onChange: (value: number) => void;
}) {
	const trackRef = useRef<HTMLDivElement>(null);
	const isDragging = useRef(false);
	const [isEditing, setIsEditing] = useState(false);
	const [inputVal, setInputVal] = useState(String(value));
	useEffect(() => { if (!isEditing) setInputVal(String(value)); }, [value, isEditing]);
	const clamp = useCallback((v: number) => Math.min(max, Math.max(min, v)), [min, max]);
	const posFromEvent = useCallback((clientX: number) => {
		if (!trackRef.current) return value;
		const rect = trackRef.current.getBoundingClientRect();
		const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
		const stepped = Math.round((min + ratio * (max - min)) / step) * step;
		return clamp(parseFloat(stepped.toFixed(10)));
	}, [min, max, step, value, clamp]);
	const handleInputBlur = useCallback(() => {
		setIsEditing(false);
		const parsed = parseFloat(inputVal);
		if (!Number.isNaN(parsed)) onChange(noClamp ? parsed : clamp(parsed));
		else setInputVal(String(value));
	}, [inputVal, value, onChange, clamp, noClamp]);
	const percent = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
	return (
		<div className='mb-2' data-testid={`slider-${label}`}>
			<div className='mb-0.5 flex items-center justify-between'>
				<span className='select-none text-[0.6875rem] text-ws-4'>{label}</span>
				{isEditing ? (
					<input
						autoFocus value={inputVal} aria-label={`${label} value`}
						onChange={(e) => setInputVal(e.target.value)} onBlur={handleInputBlur}
						onKeyDown={(e) => {
							e.stopPropagation();
							if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
							if (e.key === 'Escape') { setIsEditing(false); setInputVal(String(value)); }
						}}
						className='w-[52px] rounded-3 border border-border bg-ws-control px-1 py-px text-right font-mono text-[0.6875rem] text-ws-2 outline-none focus:border-ring'
					/>
				) : (
					<span
						className='cursor-text select-none rounded-2 px-1 font-mono text-[0.6875rem] text-ws-2 hover:bg-ws-control'
						onDoubleClick={(e) => { e.stopPropagation(); setIsEditing(true); setInputVal(String(value)); }}
						title='Double click to edit'
					>{value}</span>
				)}
			</div>
			<div
				ref={trackRef}
				onMouseDown={(e) => {
					if (isEditing) return;
					e.preventDefault(); isDragging.current = true; onChange(posFromEvent(e.clientX));
					const onMove = (ev: MouseEvent) => { if (isDragging.current) onChange(posFromEvent(ev.clientX)); };
					const onUp = () => { isDragging.current = false; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
					window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
				}}
				onDoubleClick={(e) => { e.stopPropagation(); setIsEditing(true); setInputVal(String(value)); }}
				className={`relative h-1 select-none rounded-full bg-ws-bubble ${isEditing ? 'cursor-default' : 'cursor-pointer'}`}
			>
				<div className='pointer-events-none absolute left-0 top-0 h-full rounded-full bg-ws-4' style={{ width: `${percent}%` }} />
				<div className='pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ws-2' style={{ left: `${percent}%`, boxShadow: '0 1px 4px rgba(0,0,0,0.5)' }} />
			</div>
		</div>
	);
});

export const Row = memo(function Row({ label, children }: { label: string; children: React.ReactNode }) {
	return <div className='mb-2'><div className='mb-0.5 select-none text-[0.6875rem] text-ws-4'>{label}</div>{children}</div>;
});

export const ColorRow = memo(function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
	return (
		<div className='mb-2' data-testid={`color-${label}`}>
			<div className='mb-0.5 select-none text-[0.6875rem] text-ws-4'>{label}</div>
			<div className='flex flex-row items-center gap-2'><MyPopoverColor color={value} onChange={onChange} size={24} /><span className='font-mono text-[0.6875rem] text-ws-4'>{value}</span></div>
		</div>
	);
});

export const SliderRow = memo(function SliderRow(props: Parameters<typeof PanelSlider>[0]) {
	return <PanelSlider {...props} />;
});

export const SectionAccordion = memo(function SectionAccordion({ title, expanded, onToggle, children }: {
	title: string; expanded: boolean; onToggle: () => void; children: React.ReactNode;
}) {
	return (
		<Collapsible open={expanded} onOpenChange={onToggle} className='mb-1 rounded border border-border bg-ws-panel' data-testid={`section-${title.toLowerCase()}`}>
			<CollapsibleTrigger className='flex min-h-9 w-full items-center justify-between rounded px-4 text-left hover:bg-ws-hover'>
				<span className='text-xs font-semibold text-ws-2'>{title}</span><ChevronDown size={16} className={cn('shrink-0 text-ws-3', expanded && 'rotate-180')} />
			</CollapsibleTrigger>
			<CollapsibleContent forceMount className='border-t border-border px-3 pb-3 pt-2 data-[state=closed]:hidden'>{children}</CollapsibleContent>
		</Collapsible>
	);
});

export function SwitchRow({ label, checked, onChange, className }: { label: string; checked: boolean; onChange: (checked: boolean) => void; className?: string }) {
	return <label className={cn('inline-flex cursor-pointer select-none items-center gap-2', className)}><Switch size='sm' checked={checked} onCheckedChange={onChange} /><span className='text-[0.6875rem] text-ws-4'>{label}</span></label>;
}

export function SectionSelect({ value, options, onChange, label }: { value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void; label: string }) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger aria-label={label} className='h-7 w-full py-0 text-[0.75rem] text-ws-2 hover:border-ws-4'><SelectValue /></SelectTrigger>
			<SelectContent className='z-[10001] bg-ws-panel'>{options.map((option) => <SelectItem key={option.value} value={option.value} className='py-1 text-[0.75rem] text-ws-2'>{option.label}</SelectItem>)}</SelectContent>
		</Select>
	);
}

// ── Render-bar ────────────────────────────────────────────────────────────────

export interface PreviewTimelineHandle { update(currentTime: number, duration: number): void; }
type LegacyCellState = 'approx' | 'cached';
type Segment = { start: number; end: number; state: LegacyCellState };
const COLORS: Record<LegacyCellState, string> = { approx: '#e0a82e', cached: '#46b450' };
const formatTime = (s: number) => `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, '0')}`;

function mergeCells(cellStates: Readonly<Record<number, PreviewCellState>>, duration: number, cellCount: number): Segment[] {
	const cells = Object.keys(cellStates).map(Number).filter((i) => Number.isFinite(i) && i >= 0 && i < cellCount && (cellStates[i] === 'loading' || cellStates[i] === 'ready')).sort((a, b) => a - b);
	const runs: { s: number; e: number; state: LegacyCellState }[] = [];
	for (const idx of cells) {
		const state: LegacyCellState = cellStates[idx] === 'ready' ? 'cached' : 'approx';
		const last = runs[runs.length - 1];
		if (last && last.state === state && last.e === idx) last.e = idx + 1;
		else runs.push({ s: idx, e: idx + 1, state });
	}
	const width = cellCount > 0 ? duration / cellCount : 0;
	return runs.map((run) => ({ start: run.s * width, end: run.e * width, state: run.state }));
}

export const PreviewTimeline = forwardRef<PreviewTimelineHandle, {
	duration: number; cellCount: number; cellStates?: Readonly<Record<number, PreviewCellState>>; onSeek: (ratio: number) => void; barHeight?: number; showHoverTime?: boolean;
}>(function PreviewTimeline({ duration, cellCount, cellStates = {}, onSeek, barHeight = 8, showHoverTime = true }, ref) {
	const trackRef = useRef<HTMLDivElement>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const playheadRef = useRef<HTMLDivElement>(null);
	const draggingRef = useRef(false);
	const [hoverRatio, setHoverRatio] = useState<number | null>(null);
	const [trackW, setTrackW] = useState(0);
	const runs = useMemo(() => mergeCells(cellStates, duration, cellCount), [cellStates, duration, cellCount]);
	const ruler = useMemo(() => {
		if (duration <= 0 || trackW <= 0) return { minor: [] as number[], labels: [] as number[] };
		const pxPerSec = trackW / duration;
		const nice = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
		const labelStep = nice.find((s) => s * pxPerSec >= 55) ?? 3600;
		const minorStep = nice.find((s) => s * pxPerSec >= 9) ?? labelStep;
		const minor: number[] = []; const labels: number[] = [];
		for (let t = 0; t <= duration + 1e-6; t += minorStep) minor.push(t);
		for (let t = 0; t <= duration + 1e-6; t += labelStep) labels.push(t);
		return { minor, labels };
	}, [duration, trackW]);
	useImperativeHandle(ref, () => ({ update(currentTime, dur) { if (dur > 0 && playheadRef.current) playheadRef.current.style.left = `${Math.max(0, Math.min(100, currentTime / dur * 100))}%`; } }));
	const ratioAt = useCallback((clientX: number) => {
		const rect = trackRef.current?.getBoundingClientRect();
		return rect ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
	}, []);
	useEffect(() => {
		const onMove = (e: MouseEvent) => { if (draggingRef.current) onSeek(ratioAt(e.clientX)); };
		const onUp = () => { draggingRef.current = false; };
		window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
		return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
	}, [onSeek, ratioAt]);
	useEffect(() => {
		const el = rootRef.current; if (!el) return;
		const update = () => setTrackW(el.clientWidth); update();
		const observer = new ResizeObserver(update); observer.observe(el); return () => observer.disconnect();
	}, []);
	const pct = (t: number) => duration > 0 ? Math.max(0, Math.min(100, t / duration * 100)) : 0;
	return (
		<div ref={rootRef} style={{ position: 'relative', userSelect: 'none' }} data-testid='title-render-bar'>
			{ruler.minor.length > 0 && <div style={{ position: 'relative', height: 14, marginBottom: 1, background: 'linear-gradient(to bottom, rgba(0,0,0,0.5), rgba(0,0,0,0))' }}>
				{ruler.minor.map((t) => <div key={`m${t}`} style={{ position: 'absolute', left: `${pct(t)}%`, bottom: 0, width: 1, height: 4, background: '#3a3a3a' }} />)}
				{ruler.labels.map((t) => <span key={`l${t}`} style={{ position: 'absolute', left: `${pct(t)}%`, top: 0, transform: 'translateX(-50%)', fontSize: 9, color: '#777', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{formatTime(t)}</span>)}
			</div>}
			<div style={{ position: 'relative', height: barHeight, background: '#1c1c1c', borderRadius: 2, overflow: 'hidden' }}>
				{duration > 0 && runs.map((run, i) => <div key={`${i}-${run.start}`} title={`${formatTime(run.start)} – ${formatTime(run.end)}`} style={{ position: 'absolute', left: `${pct(run.start)}%`, width: `${Math.max(0, pct(run.end) - pct(run.start))}%`, minWidth: 2, top: 0, bottom: 0, background: COLORS[run.state], opacity: 0.9 }} />)}
			</div>
			<div ref={trackRef} onMouseDown={(e) => { draggingRef.current = true; onSeek(ratioAt(e.clientX)); }} onMouseMove={(e) => { if (showHoverTime) setHoverRatio(ratioAt(e.clientX)); }} onMouseLeave={() => setHoverRatio(null)} style={{ position: 'relative', height: 16, display: 'flex', alignItems: 'center', cursor: 'pointer', marginTop: 2 }}>
				<div style={{ position: 'absolute', width: '100%', height: 2, background: '#2a2a2a', borderRadius: 2 }} />
				<div ref={playheadRef} style={{ position: 'absolute', left: '0%', top: 0, bottom: 0, transform: 'translateX(-50%)', pointerEvents: 'none' }}><div style={{ width: 1, height: '100%', background: '#5a9fd4', margin: '0 auto' }} /><div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width: 10, height: 10, borderRadius: '50%', background: '#ccc' }} /></div>
				{showHoverTime && hoverRatio !== null && duration > 0 && <div style={{ position: 'absolute', left: `${hoverRatio * 100}%`, top: -22, transform: 'translateX(-50%)', background: '#000a', color: '#ddd', fontSize: 10, fontFamily: 'monospace', padding: '1px 4px', borderRadius: 3, pointerEvents: 'none', whiteSpace: 'nowrap' }}>{formatTime(hoverRatio * duration)}</div>}
			</div>
		</div>
	);
});

export function PreviewStateDot({ state }: { state: PreviewCellState }) {
	const cached = state === 'ready';
	const color = cached ? '#46b450' : state === 'loading' ? '#e0a82e' : '#c9ced3';
	const label = cached ? 'Готово — точный кадр' : state === 'loading' ? 'Приближение / считается…' : state === 'error' ? 'Ошибка точного кадра' : 'Оригинал';
	return <div title={label} data-testid='preview-state' style={{ position: 'absolute', top: 8, right: 8, display: 'flex', alignItems: 'center', padding: 2, borderRadius: 10, background: '#000000a0', pointerEvents: 'none', zIndex: 5 }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: color, boxShadow: `0 0 4px ${color}` }} /></div>;
}
