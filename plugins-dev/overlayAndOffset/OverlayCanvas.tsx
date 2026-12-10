// Холст окна overlayAndOffset 0.2 — перенос OverlayCanvas 0.1 на kit: BG-кадр с шахматкой,
// слой FG с рамкой, 8 ручек размера и ручка поворота, курсоры по попаданию, «Сохранять
// пропорции», зум колесом к курсору, пан средней кнопкой, двойной клик мимо кадра — вписать,
// подпись/правка размера BG над кадром, масштаб в %. Shift при перетаскивании — одна ось.
// Отличие от 0.1: BG/FG — живые <video>/<img> родителя (текущий кадр таймлайна), а не постеры;
// цвета рамки и подложки — из темы окна.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { drawChecker } from '../../kit/media/titleAss/canvasUtils';
import { useCanvasTransform } from '../../kit/plugin/preview/useCanvasTransform';
import { themeColor } from '../../kit/plugin/preview/themeColor';
import { NumberInput } from '../../kit/ui/number-input';
import {
	HANDLE_SIZE,
	applyInteraction,
	beginInteraction,
	cursorFor,
	fgCanvasRect,
	handlePoints,
	hitTest,
	rotationHandle,
	type OverlayInteraction,
} from './overlayModel';
import type { BgFit, OverlayFormatSettings } from './settings';
import { fitBackground } from './graph';

/** Шахматка прозрачности — цвета 0.1 (src/Utils/CheckerboardBg). */
const CHECKER_LIGHT = '#ffffff';
const CHECKER_DARK = '#d3d3d3';
/** BG под слоем приглушён, как в 0.1: слой и его рамка читаются поверх любого фона. */
const BG_ALPHA = 0.65;

export type Drawable = { source: CanvasImageSource; width: number; height: number };

export interface OverlayCanvasHandle {
	/** Перерисовать на следующем кадре (сменился кадр видео, загрузился файл). */
	invalidate(): void;
}

type Colors = { frame: string; layer: string; layerFill: string; handleFill: string; guide: string };

function readColors(element: Element | null): Colors {
	return {
		frame: themeColor(element, 'foreground', 'rgba(255,255,255,0.12)', 0.12),
		layer: themeColor(element, 'violet', 'rgba(160,120,255,0.9)', 0.9),
		layerFill: themeColor(element, 'foreground', 'rgba(255,255,255,0.06)', 0.06),
		handleFill: themeColor(element, 'foreground', '#ffffff', 0.95),
		guide: themeColor(element, 'foreground', 'rgba(255,255,255,0.35)', 0.35),
	};
}

export const OverlayCanvas = forwardRef<OverlayCanvasHandle, {
	settings: OverlayFormatSettings;
	/**
	 * `final = false` — черновик по ходу перетаскивания: окно показывает его, но в настройки
	 * (граф, Ctrl+Z) пишет только итог при отпускании мыши — один шаг отмены на жест.
	 */
	onChange: (next: OverlayFormatSettings, final: boolean) => void;
	lockAspect: boolean;
	/** `crop` — фон рисуется обрезанным по центру до пропорций кадра, как его обрежет экспорт. */
	bgFit: BgFit;
	/** Текущий кадр BG/FG: <video> на времени таймлайна или <img>; null — заглушка. */
	getSource: (slot: 'bg' | 'fg') => Drawable | null;
	/** Идёт воспроизведение — рисуем каждый кадр. */
	isLive: () => boolean;
	/** Точный кадр ffmpeg поверх кадра BG; null — живой холст. */
	accurateUrl: string | null;
	/** Поверх холста: значок точности и т.п. */
	children?: ReactNode;
	lang: 'ru' | 'en';
}>(function OverlayCanvas({ settings, onChange, lockAspect, bgFit, getSource, isLive, accurateUrl, children, lang }, ref) {
	const bgFitRef = useRef(bgFit);
	bgFitRef.current = bgFit;
	const containerRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const lockRef = useRef(lockAspect);
	lockRef.current = lockAspect;
	const getSourceRef = useRef(getSource);
	getSourceRef.current = getSource;
	const isLiveRef = useRef(isLive);
	isLiveRef.current = isLive;
	const interactionRef = useRef<OverlayInteraction | null>(null);
	const lastMouseRef = useRef<{ x: number; y: number; shift: boolean } | null>(null);
	/** Последний черновик жеста — уходит в настройки при отпускании. */
	const pendingRef = useRef<OverlayFormatSettings | null>(null);
	const dirtyRef = useRef(true);
	const colorsRef = useRef<Colors | null>(null);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);

	const invalidate = useCallback(() => { dirtyRef.current = true; }, []);
	useImperativeHandle(ref, () => ({ invalidate }), [invalidate]);

	const { transform, transformRef, fitToContainer } = useCanvasTransform({
		canvasRef,
		containerRef,
		videoWidth: settings.bgWidth,
		videoHeight: settings.bgHeight,
		onTransformChange: invalidate,
	});

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext('2d');
		if (!canvas || !ctx) return;
		const colors = colorsRef.current ?? (colorsRef.current = readColors(containerRef.current));
		const { scale, offsetX, offsetY } = transformRef.current;
		const s = settingsRef.current;
		const bx = offsetX;
		const by = offsetY;
		const bw = s.bgWidth * scale;
		const bh = s.bgHeight * scale;

		// Снаружи кадра — подложка области (класс контейнера, цвет темы).
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		drawChecker(ctx, bx, by, bw, bh, scale, CHECKER_LIGHT, CHECKER_DARK);

		const bg = getSourceRef.current('bg');
		if (bg) {
			ctx.save();
			ctx.globalAlpha = BG_ALPHA;
			// «Под формат»: та же центральная часть, что вырежет экспорт (fitBackground); иначе — во весь кадр.
			const fit = bgFitRef.current === 'crop' && bg.width > 0 && bg.height > 0 ? fitBackground(s, bg, 'crop') : null;
			if (fit?.crop) {
				const sx = (bg.width - fit.width) / 2;
				const sy = (bg.height - fit.height) / 2;
				ctx.drawImage(bg.source, sx, sy, fit.width, fit.height, bx, by, bw, bh);
			} else {
				ctx.drawImage(bg.source, bx, by, bw, bh);
			}
			ctx.restore();
		}
		ctx.strokeStyle = colors.frame;
		ctx.lineWidth = 1;
		ctx.strokeRect(bx, by, bw, bh);

		// ── Слой FG ─────────────────────────────────────────────────────────
		const { fx, fy, fw, fh, cx, cy } = fgCanvasRect(s, transformRef.current);
		const r = (s.rotation * Math.PI) / 180;
		ctx.save();
		ctx.translate(cx, cy);
		ctx.rotate(r);
		ctx.translate(-cx, -cy);
		const fg = getSourceRef.current('fg');
		if (fg) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(fx, fy, fw, fh);
			ctx.clip();
			ctx.drawImage(fg.source, fx, fy, fw, fh);
			ctx.restore();
		} else {
			ctx.fillStyle = colors.layerFill;
			ctx.fillRect(fx, fy, fw, fh);
		}
		ctx.strokeStyle = colors.layer;
		ctx.lineWidth = 2;
		ctx.strokeRect(fx, fy, fw, fh);
		for (const [, hx, hy] of handlePoints(fx, fy, fw, fh)) {
			ctx.fillStyle = colors.handleFill;
			ctx.fillRect(hx - HANDLE_SIZE / 2, hy - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
			ctx.strokeStyle = colors.layer;
			ctx.lineWidth = 1;
			ctx.strokeRect(hx - HANDLE_SIZE / 2, hy - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
		}
		ctx.restore();

		// ── Ручка поворота (в координатах холста) ─────────────────────────────
		const rot = rotationHandle(s, transformRef.current);
		ctx.beginPath();
		ctx.moveTo(rot.topX, rot.topY);
		ctx.lineTo(rot.x, rot.y);
		ctx.setLineDash([3, 3]);
		ctx.strokeStyle = colors.guide;
		ctx.lineWidth = 1;
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.beginPath();
		ctx.arc(rot.x, rot.y, 5, 0, Math.PI * 2);
		ctx.fillStyle = colors.handleFill;
		ctx.fill();
		ctx.strokeStyle = colors.layer;
		ctx.lineWidth = 1.5;
		ctx.stroke();
	}, [transformRef]);

	// Один цикл: рисуем, когда что-то поменялось или идёт видео. Упавший кадр цикл не роняет.
	useEffect(() => {
		let raf = 0;
		const loop = () => {
			if (dirtyRef.current || isLiveRef.current()) {
				dirtyRef.current = false;
				try {
					draw();
				} catch {
					/* следующий кадр попробует снова */
				}
			}
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(raf);
	}, [draw]);

	// Любой рендер (настройки, источники, точный кадр) — перерисовать.
	useEffect(() => { dirtyRef.current = true; });

	// Размер холста = размер области; первый раз — вписать кадр.
	useEffect(() => {
		const canvas = canvasRef.current;
		const container = containerRef.current;
		if (!canvas || !container) return;
		const resize = () => {
			canvas.width = container.clientWidth;
			canvas.height = container.clientHeight;
			colorsRef.current = readColors(container);
			dirtyRef.current = true;
		};
		resize();
		fitToContainer();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(resize);
		observer.observe(container);
		return () => observer.disconnect();
	}, []); // eslint-disable-line react-hooks/exhaustive-deps

	// ── Мышь: перетаскивание, размер, поворот ───────────────────────────────────
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const local = (event: MouseEvent) => {
			const rect = canvas.getBoundingClientRect();
			return { x: event.clientX - rect.left, y: event.clientY - rect.top };
		};
		const apply = () => {
			const inter = interactionRef.current;
			const mouse = lastMouseRef.current;
			if (!inter || !mouse) return;
			const next = applyInteraction(inter, mouse.x, mouse.y, settingsRef.current, transformRef.current.scale, { lockAspect: lockRef.current, shift: mouse.shift });
			const s = settingsRef.current;
			if (next.posX === s.posX && next.posY === s.posY && next.scaleW === s.scaleW && next.scaleH === s.scaleH && next.rotation === s.rotation) return;
			pendingRef.current = next;
			onChangeRef.current(next, false);
		};
		const onDown = (event: MouseEvent) => {
			if (event.button !== 0) return;
			const { x, y } = local(event);
			const hit = hitTest(x, y, settingsRef.current, transformRef.current);
			if (hit === 'none') return;
			event.preventDefault();
			event.stopPropagation();
			interactionRef.current = beginInteraction(hit, x, y, settingsRef.current, transformRef.current);
			lastMouseRef.current = { x, y, shift: event.shiftKey };
			pendingRef.current = null;
			canvas.style.cursor = cursorFor(hit, true);
		};
		const onMove = (event: MouseEvent) => {
			const { x, y } = local(event);
			const inter = interactionRef.current;
			if (!inter) {
				canvas.style.cursor = cursorFor(hitTest(x, y, settingsRef.current, transformRef.current));
				return;
			}
			lastMouseRef.current = { x, y, shift: event.shiftKey };
			apply();
		};
		const onUp = (event: MouseEvent) => {
			if (event.button !== 0 || !interactionRef.current) return;
			interactionRef.current = null;
			lastMouseRef.current = null;
			const pending = pendingRef.current;
			pendingRef.current = null;
			if (pending) onChangeRef.current(pending, true);
			const { x, y } = local(event);
			canvas.style.cursor = cursorFor(hitTest(x, y, settingsRef.current, transformRef.current));
		};
		// Shift нажали/отпустили без движения мыши — ось меняется сразу.
		const onShift = (event: KeyboardEvent) => {
			if (event.key !== 'Shift' || !interactionRef.current || !lastMouseRef.current) return;
			lastMouseRef.current = { ...lastMouseRef.current, shift: event.type === 'keydown' };
			apply();
		};
		const onDouble = (event: MouseEvent) => {
			const { x, y } = local(event);
			const { scale, offsetX, offsetY } = transformRef.current;
			const s = settingsRef.current;
			const inside = x >= offsetX && x <= offsetX + s.bgWidth * scale && y >= offsetY && y <= offsetY + s.bgHeight * scale;
			if (!inside) fitToContainer();
		};
		canvas.addEventListener('mousedown', onDown);
		canvas.addEventListener('dblclick', onDouble);
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
		window.addEventListener('keydown', onShift);
		window.addEventListener('keyup', onShift);
		return () => {
			canvas.removeEventListener('mousedown', onDown);
			canvas.removeEventListener('dblclick', onDouble);
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
			window.removeEventListener('keydown', onShift);
			window.removeEventListener('keyup', onShift);
		};
	}, [fitToContainer, transformRef]);

	// ── Подпись и правка размера BG над кадром (двойной клик) ───────────────────
	const [sizeDraft, setSizeDraft] = useState<{ w: number; h: number } | null>(null);
	const sizeRef = useRef<HTMLDivElement>(null);
	const editingSize = sizeDraft !== null;
	// Как autoFocus 0.1: двойной клик сразу ставит курсор в ширину.
	useEffect(() => {
		if (!editingSize) return;
		const input = sizeRef.current?.querySelector('input');
		input?.focus();
		input?.select();
	}, [editingSize]);
	const applySize = () => {
		if (!sizeDraft) return;
		const w = Math.max(1, Math.round(sizeDraft.w));
		const h = Math.max(1, Math.round(sizeDraft.h));
		setSizeDraft(null);
		if (w !== settings.bgWidth || h !== settings.bgHeight) onChange({ ...settings, bgWidth: w, bgHeight: h }, true);
	};

	return (
		<div ref={containerRef} className='relative h-full w-full overflow-hidden'>
			<canvas ref={canvasRef} className='block' />
			{/* Точный кадр ffmpeg поверх кадра BG. max-w-none: иначе кадр шире области сжимался бы. */}
			{accurateUrl && (
				<img
					src={accurateUrl}
					alt={t('Точный кадр', 'Accurate frame')}
					className='pointer-events-none absolute z-[2] max-w-none object-contain'
					style={{ left: transform.offsetX, top: transform.offsetY, width: settings.bgWidth * transform.scale, height: settings.bgHeight * transform.scale }}
				/>
			)}
			<div
				ref={sizeRef}
				className='absolute z-[3] flex select-none items-center gap-[3px] whitespace-nowrap text-[11px] text-foreground/45'
				style={{ left: transform.offsetX, top: Math.max(4, transform.offsetY - 22) }}
				onKeyDown={(event) => {
					event.stopPropagation();
					if (event.key === 'Enter') applySize();
					if (event.key === 'Escape') setSizeDraft(null);
				}}
				onBlur={(event) => {
					if (sizeDraft && !event.currentTarget.contains(event.relatedTarget as Node | null)) applySize();
				}}
			>
				{sizeDraft ? (
					<>
						<NumberInput value={sizeDraft.w} min={1} allowEmpty={false} aria-label='BG width' onChange={(w) => w !== null && setSizeDraft((d) => (d ? { ...d, w } : d))} className='h-5 w-[58px] rounded-sm bg-background/80 font-mono text-[11px] text-foreground' inputClassName='px-1 text-center' />
						<span className='text-foreground/30'>×</span>
						<NumberInput value={sizeDraft.h} min={1} allowEmpty={false} aria-label='BG height' onChange={(h) => h !== null && setSizeDraft((d) => (d ? { ...d, h } : d))} className='h-5 w-[58px] rounded-sm bg-background/80 font-mono text-[11px] text-foreground' inputClassName='px-1 text-center' />
					</>
				) : (
					<span className='cursor-text' title={t('Двойной клик — изменить размер BG', 'Double click to edit BG size')} onDoubleClick={() => setSizeDraft({ w: settings.bgWidth, h: settings.bgHeight })}>
						{settings.bgWidth} × {settings.bgHeight}
					</span>
				)}
			</div>
			{children}
			<div className='pointer-events-none absolute bottom-1 right-2 z-[3] select-none font-mono text-[10px] text-muted-foreground'>{Math.round(transform.scale * 100)}%</div>
		</div>
	);
});
