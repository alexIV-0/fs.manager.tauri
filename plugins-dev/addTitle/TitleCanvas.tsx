// Прежний интерактивный canvas TitleEdit: zoom/pan/fit, редактирование текста и
// размера кадра, точный ASS-кадр либо canvas-приближение (для ручного видео — поверх него).

import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TitleFormatSettings } from '../../kit/media/titleAss';
import { drawChecker, drawTextBlock, layoutTextBlock } from '../../kit/media/titleAss/canvasUtils';
import { fitTransform, refitPreservingView, type Size, type ViewTransform } from '../../kit/utils/viewTransform';

export const CHECKER_COLOR_LIGHT = '#ffffff';
export const CHECKER_COLOR_DARK = '#d3d3d3';
export const checkerboardStyle: React.CSSProperties = { background: `repeating-conic-gradient(${CHECKER_COLOR_LIGHT} 0% 25%, ${CHECKER_COLOR_DARK} 0% 50%) 50% / 22px 22px` };

function useCanvasTransform({ canvasRef, containerRef, videoWidth, videoHeight, onTransformChange }: {
	canvasRef: React.RefObject<HTMLCanvasElement | null>;
	containerRef: React.RefObject<HTMLDivElement | null>;
	videoWidth: number; videoHeight: number; onTransformChange: () => void;
}) {
	const transformRef = useRef<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const isPanningRef = useRef(false);
	const lastPanPosRef = useRef({ x: 0, y: 0 });
	const [transform, setTransform] = useState<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const applyTransform = useCallback((next: ViewTransform) => { transformRef.current = next; setTransform(next); onTransformChange(); }, [onTransformChange]);
	const areaSize = useCallback((): Size | null => containerRef.current ? { w: containerRef.current.clientWidth, h: containerRef.current.clientHeight } : null, [containerRef]);
	const fitToContainer = useCallback(() => {
		const area = areaSize(); if (!area) return;
		const next = fitTransform({ source: { w: videoWidth, h: videoHeight }, area, padding: 40 });
		if (next) applyTransform(next);
	}, [areaSize, videoWidth, videoHeight, applyTransform]);
	const lastSizeRef = useRef<Size>({ w: videoWidth, h: videoHeight });
	useEffect(() => {
		const prevSource = lastSizeRef.current;
		if (prevSource.w === videoWidth && prevSource.h === videoHeight) return;
		lastSizeRef.current = { w: videoWidth, h: videoHeight };
		const area = areaSize(); if (!area) return;
		const next = refitPreservingView({ prevSource, prevTransform: transformRef.current, source: { w: videoWidth, h: videoHeight }, area, padding: 40 });
		if (next) applyTransform(next);
	}, [videoWidth, videoHeight, areaSize, applyTransform]);
	useEffect(() => {
		const canvas = canvasRef.current; if (!canvas) return;
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			const rect = canvas.getBoundingClientRect();
			const mouseX = e.clientX - rect.left; const mouseY = e.clientY - rect.top;
			const delta = e.deltaY > 0 ? 0.9 : 1.1;
			const { scale, offsetX, offsetY } = transformRef.current;
			const newScale = Math.min(5, Math.max(0.05, scale * delta));
			applyTransform({ scale: newScale, offsetX: mouseX - (mouseX - offsetX) * (newScale / scale), offsetY: mouseY - (mouseY - offsetY) * (newScale / scale) });
		};
		const down = (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); isPanningRef.current = true; lastPanPosRef.current = { x: e.clientX, y: e.clientY }; } };
		const move = (e: MouseEvent) => {
			if (!isPanningRef.current) return;
			const dx = e.clientX - lastPanPosRef.current.x; const dy = e.clientY - lastPanPosRef.current.y;
			lastPanPosRef.current = { x: e.clientX, y: e.clientY };
			const { scale, offsetX, offsetY } = transformRef.current;
			applyTransform({ scale, offsetX: offsetX + dx, offsetY: offsetY + dy });
		};
		const up = (e: MouseEvent) => { if (e.button === 1) isPanningRef.current = false; };
		canvas.addEventListener('wheel', wheel, { passive: false }); canvas.addEventListener('mousedown', down);
		window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
		return () => { canvas.removeEventListener('wheel', wheel); canvas.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
	}, [canvasRef, applyTransform]);
	return { transform, transformRef, fitToContainer };
}

interface TitleCanvasProps {
	settings: TitleFormatSettings;
	frameUrl?: string | null;
	bgColor?: string | null;
	placeholderText: string;
	onPlaceholderTextChange: (text: string) => void;
	onVideoSizeChange: (width: number, height: number) => void;
	onEditingChange?: (editing: boolean) => void;
	canvasRef: React.RefObject<HTMLCanvasElement | null>;
	backgroundVideoRef?: React.RefObject<HTMLVideoElement | null>;
}

export default function TitleCanvas({ settings, frameUrl, bgColor, placeholderText, onPlaceholderTextChange, onVideoSizeChange, onEditingChange, canvasRef, backgroundVideoRef }: TitleCanvasProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const settingsRef = useRef(settings); settingsRef.current = settings;
	const placeholderRef = useRef(placeholderText); placeholderRef.current = placeholderText;
	const frameImgRef = useRef<HTMLImageElement | null>(null);
	const bgColorRef = useRef(bgColor); bgColorRef.current = bgColor;
	const [isEditing, setIsEditing] = useState(false);
	const editInputRef = useRef<HTMLTextAreaElement>(null);
	const isEditingRef = useRef(isEditing); isEditingRef.current = isEditing;
	const onEditingChangeRef = useRef(onEditingChange); onEditingChangeRef.current = onEditingChange;
	useEffect(() => { onEditingChangeRef.current?.(isEditing); }, [isEditing]);
	const [isEditingSize, setIsEditingSize] = useState(false);
	const [sizeInput, setSizeInput] = useState({ w: settings.videoWidth, h: settings.videoHeight });
	const drawRef = useRef<() => void>(() => {});
	const draw = useCallback(() => {
		const canvas = canvasRef.current; const ctx = canvas?.getContext('2d'); if (!canvas || !ctx) return;
		const { scale, offsetX, offsetY } = transformRef.current;
		const s = settingsRef.current; const { videoWidth, videoHeight } = s;
		const W = canvas.width; const H = canvas.height; const vx = offsetX; const vy = offsetY; const vw = videoWidth * scale; const vh = videoHeight * scale;
		ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H);
		const frame = isEditingRef.current ? null : frameImgRef.current;
		if (frame && frame.naturalWidth > 0) {
			const k = Math.min(vw / frame.naturalWidth, vh / frame.naturalHeight); const fw = frame.naturalWidth * k; const fh = frame.naturalHeight * k;
			ctx.drawImage(frame, vx + (vw - fw) / 2, vy + (vh - fh) / 2, fw, fh);
		} else {
			const video = backgroundVideoRef?.current;
			if (video && video.readyState >= 2 && video.videoWidth > 0) {
				const k = Math.min(vw / video.videoWidth, vh / video.videoHeight); const fw = video.videoWidth * k; const fh = video.videoHeight * k;
				ctx.drawImage(video, vx + (vw - fw) / 2, vy + (vh - fh) / 2, fw, fh);
			} else if (bgColorRef.current) {
				ctx.fillStyle = bgColorRef.current; ctx.fillRect(vx, vy, vw, vh);
			} else drawChecker(ctx, vx, vy, vw, vh, scale, CHECKER_COLOR_LIGHT, CHECKER_COLOR_DARK);
			ctx.save(); ctx.beginPath(); ctx.rect(vx, vy, vw, vh); ctx.clip();
			drawTextBlock({ ctx, s, text: placeholderRef.current, vx, vy, scale, skipText: isEditingRef.current }); ctx.restore();
		}
		ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.strokeRect(vx, vy, vw, vh);
	}, [canvasRef, backgroundVideoRef]);
	drawRef.current = draw;
	useEffect(() => {
		if (!frameUrl) { frameImgRef.current = null; drawRef.current(); return; }
		const img = new Image(); img.onload = () => { frameImgRef.current = img; drawRef.current(); }; img.src = frameUrl;
		return () => { img.onload = null; };
	}, [frameUrl]);
	const { transform, transformRef, fitToContainer } = useCanvasTransform({ canvasRef, containerRef, videoWidth: settings.videoWidth, videoHeight: settings.videoHeight, onTransformChange: draw });
	useEffect(() => {
		const canvas = canvasRef.current; const container = containerRef.current; if (!canvas || !container) return;
		const observer = new ResizeObserver(() => { canvas.width = container.clientWidth; canvas.height = container.clientHeight; drawRef.current(); });
		observer.observe(container); canvas.width = container.clientWidth; canvas.height = container.clientHeight; fitToContainer();
		return () => observer.disconnect();
	}, [canvasRef, fitToContainer]);
	const rafRef = useRef(0);
	useEffect(() => { cancelAnimationFrame(rafRef.current); rafRef.current = requestAnimationFrame(() => drawRef.current()); });
	const handleDoubleClick = useCallback((e: MouseEvent) => {
		const canvas = canvasRef.current; if (!canvas) return;
		const rect = canvas.getBoundingClientRect(); const mouseX = e.clientX - rect.left; const mouseY = e.clientY - rect.top;
		const { scale, offsetX, offsetY } = transformRef.current; const { videoWidth, videoHeight } = settingsRef.current;
		const vx = offsetX; const vy = offsetY; const vw = videoWidth * scale; const vh = videoHeight * scale;
		if (mouseX >= vx && mouseX <= vx + vw && mouseY >= vy && mouseY <= vy + vh) {
			setIsEditing(true); setTimeout(() => { editInputRef.current?.focus(); editInputRef.current?.select(); }, 30);
		} else fitToContainer();
	}, [canvasRef, transformRef, fitToContainer]);
	useEffect(() => { const canvas = canvasRef.current; if (!canvas) return; canvas.addEventListener('dblclick', handleDoubleClick); return () => canvas.removeEventListener('dblclick', handleDoubleClick); }, [canvasRef, handleDoubleClick]);
	const applySizeInput = useCallback(() => { onVideoSizeChange(Math.max(1, Math.round(sizeInput.w)), Math.max(1, Math.round(sizeInput.h))); setIsEditingSize(false); }, [sizeInput, onVideoSizeChange]);
	const editBox = useMemo(() => {
		if (!isEditing) return null;
		const canvas = canvasRef.current; const ctx = canvas?.getContext('2d'); if (!canvas || !ctx) return null;
		const { scale, offsetX, offsetY } = transform;
		const lay = layoutTextBlock(ctx, settings, placeholderText, offsetX, offsetY, scale);
		const top = lay.blockTop - (lay.lineHeight - lay.realLineH) / 2;
		const left = settings.position.hAlign === 'left' ? lay.textX : settings.position.hAlign === 'right' ? lay.textX - lay.wrapWidth : lay.textX - lay.wrapWidth / 2;
		return { left, top, width: lay.wrapWidth, height: lay.lineHeight * Math.max(1, lay.lines.length), font: lay.fontStyle, lineHeight: lay.lineHeight };
	}, [isEditing, settings, placeholderText, transform, canvasRef]);
	return (
		<div ref={containerRef} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
			<canvas ref={canvasRef} style={{ display: 'block' }} data-testid='title-canvas' />
			<div style={{ position: 'absolute', left: transform.offsetX, top: Math.max(4, transform.offsetY - 22), fontSize: 11, color: 'rgba(255,255,255,0.45)', userSelect: 'none', pointerEvents: 'all', display: 'flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}>
				{isEditingSize ? <>
					<input autoFocus type='number' aria-label='Frame width' value={sizeInput.w} onChange={(e) => setSizeInput((p) => ({ ...p, w: Number(e.target.value) }))} onBlur={applySizeInput} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') applySizeInput(); if (e.key === 'Escape') setIsEditingSize(false); }} style={sizeInputStyle} />
					<span style={{ color: 'rgba(255,255,255,0.3)' }}>×</span>
					<input type='number' aria-label='Frame height' value={sizeInput.h} onChange={(e) => setSizeInput((p) => ({ ...p, h: Number(e.target.value) }))} onBlur={applySizeInput} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') applySizeInput(); if (e.key === 'Escape') setIsEditingSize(false); }} style={sizeInputStyle} />
				</> : <span data-testid='frame-size' title='Double click to edit size' style={{ cursor: 'text' }} onDoubleClick={() => { setSizeInput({ w: settings.videoWidth, h: settings.videoHeight }); setIsEditingSize(true); }}>{settings.videoWidth} × {settings.videoHeight}</span>}
			</div>
			{isEditing && editBox && <textarea ref={editInputRef} value={placeholderText} onChange={(e) => onPlaceholderTextChange(e.target.value)} onBlur={() => setIsEditing(false)} onKeyDown={(e) => { if (e.key === 'Escape') setIsEditing(false); e.stopPropagation(); }} spellCheck={false} placeholder='Текст образца…' style={{ position: 'absolute', left: editBox.left, top: editBox.top, width: editBox.width, height: editBox.height, font: editBox.font, lineHeight: `${editBox.lineHeight}px`, color: settings.text.color, caretColor: settings.text.color, textAlign: settings.position.hAlign, backgroundColor: 'transparent', border: 'none', padding: 0, margin: 0, resize: 'none', overflow: 'hidden', whiteSpace: 'pre-wrap', outline: '1px dashed rgba(255,255,255,0.35)', outlineOffset: 6, zIndex: 5 }} />}
			<div style={{ position: 'absolute', bottom: 8, left: 8, fontSize: 10, color: 'rgba(255,255,255,0.2)', pointerEvents: 'none', userSelect: 'none' }}>Scroll — zoom · Middle btn — pan · Dbl click inside — edit text · Dbl click outside — fit</div>
			<div style={{ position: 'absolute', bottom: 8, right: 8, fontSize: 11, color: 'rgba(255,255,255,0.35)', pointerEvents: 'none', userSelect: 'none', fontFamily: 'monospace' }}>{Math.round(transform.scale * 100)}%</div>
		</div>
	);
}

const sizeInputStyle: React.CSSProperties = { width: 54, fontSize: 11, fontFamily: 'monospace', textAlign: 'center', backgroundColor: 'rgba(0,0,0,0.7)', color: 'hsl(var(--ws-text-1))', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 3, padding: '1px 4px', outline: 'none' };
