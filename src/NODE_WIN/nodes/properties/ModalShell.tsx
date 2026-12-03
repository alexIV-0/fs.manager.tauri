// src/NODE_WIN/nodes/properties/ModalShell.tsx

import { ReactNode, useState, useRef, useEffect, useCallback } from 'react';
import { X, Maximize2, Minimize2, Save } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { ResizeDirection } from './TextEdit/types';
import { ResizeHandle } from './TextEdit/ResizeHandle';

export interface ModalShellConfig {
	defaultSize?: { width: number; height: number };
	minWidth?: number;
	minHeight?: number;
	maxWidth?: number;
	maxHeight?: number;
	defaultPanelWidth?: number;
	minPanelWidth?: number;
	maxPanelWidth?: number;
}

interface ModalShellProps {
	title: string;
	onClose: () => void;
	onSave: () => void;
	config?: ModalShellConfig;
	/** Element rendered before the title/center area (e.g. presets button) */
	headerLeft?: ReactNode;
	/** Replaces the default title Typography — must include flex: 1 */
	headerCenter?: ReactNode;
	/** Extra content between center and action buttons (e.g. eyedropper hint) */
	headerExtra?: ReactNode;
	/** Show the left canvas/preview column. false → panel fills the modal. Default true. */
	showCanvas?: boolean;
	/** Canvas / preview area that fills the left body column */
	canvasSlot: ReactNode;
	/** Settings panel — receives current panelWidth so it can set its own width prop */
	panelSlot: (panelWidth: number) => ReactNode;
}

export default function ModalShell({
	title,
	onClose,
	onSave,
	config = {},
	headerLeft,
	headerCenter,
	headerExtra,
	canvasSlot,
	panelSlot,
	showCanvas = true,
}: ModalShellProps) {
	const {
		defaultSize = { width: 1060, height: 680 },
		minWidth = 700,
		minHeight = 460,
		defaultPanelWidth = 300,
		minPanelWidth = 240,
		maxPanelWidth = 480,
		maxWidth = Infinity,
		maxHeight = Infinity,
	} = config;

	const [isFullscreen, setIsFullscreen] = useState(false);
	const [modalSize, setModalSize] = useState(defaultSize);
	const [panelWidth, setPanelWidth] = useState(defaultPanelWidth);

	const modalSizeRef = useRef(defaultSize);
	const panelWidthRef = useRef(defaultPanelWidth);

	const resizingModalRef = useRef<{
		dir: ResizeDirection;
		startX: number;
		startY: number;
		startW: number;
		startH: number;
	} | null>(null);
	const resizingPanelRef = useRef(false);
	const resizingPanelStartX = useRef(0);
	const resizingPanelStartW = useRef(0);

	// Keep constraint refs stable so the mousemove effect needs no deps
	const minWidthRef = useRef(minWidth);
	const minHeightRef = useRef(minHeight);
	const minPanelWidthRef = useRef(minPanelWidth);
	const maxPanelWidthRef = useRef(maxPanelWidth);
	const maxWidthRef = useRef(maxWidth);
	const maxHeightRef = useRef(maxHeight);

	useEffect(() => { modalSizeRef.current = modalSize; }, [modalSize]);
	useEffect(() => { panelWidthRef.current = panelWidth; }, [panelWidth]);

	const handleModalResizeMouseDown = useCallback((e: React.MouseEvent, dir: ResizeDirection) => {
		e.preventDefault();
		e.stopPropagation();
		resizingModalRef.current = {
			dir,
			startX: e.clientX,
			startY: e.clientY,
			startW: modalSizeRef.current.width,
			startH: modalSizeRef.current.height,
		};
	}, []);

	const handlePanelResizeMouseDown = useCallback((e: React.MouseEvent) => {
		e.preventDefault();
		resizingPanelRef.current = true;
		resizingPanelStartX.current = e.clientX;
		resizingPanelStartW.current = panelWidthRef.current;
	}, []);

	useEffect(() => {
		const onMouseMove = (e: MouseEvent) => {
			if (resizingModalRef.current) {
				const { dir, startX, startY, startW, startH } = resizingModalRef.current;
				const dx = e.clientX - startX;
				const dy = e.clientY - startY;
				let nw = startW, nh = startH;
				if (dir === 'e' || dir === 'ne' || dir === 'se') nw = Math.max(minWidthRef.current, startW + dx * 2);
				if (dir === 'w' || dir === 'nw' || dir === 'sw') nw = Math.max(minWidthRef.current, startW - dx * 2);
				if (dir === 's' || dir === 'se' || dir === 'sw') nh = Math.max(minHeightRef.current, startH + dy * 2);
				if (dir === 'n' || dir === 'ne' || dir === 'nw') nh = Math.max(minHeightRef.current, startH - dy * 2);
					nw = Math.min(maxWidthRef.current, nw);
					nh = Math.min(maxHeightRef.current, nh);
					setModalSize({ width: Math.round(nw), height: Math.round(nh) });
			}
			if (resizingPanelRef.current) {
				const delta = resizingPanelStartX.current - e.clientX;
				const nw = Math.min(maxPanelWidthRef.current, Math.max(minPanelWidthRef.current, resizingPanelStartW.current + delta));
				setPanelWidth(Math.round(nw));
			}
		};
		const onMouseUp = () => {
			resizingModalRef.current = null;
			resizingPanelRef.current = false;
		};
		window.addEventListener('mousemove', onMouseMove);
		window.addEventListener('mouseup', onMouseUp);
		return () => {
			window.removeEventListener('mousemove', onMouseMove);
			window.removeEventListener('mouseup', onMouseUp);
		};
	}, []);

	// Размер окна — вычисляемый, поэтому в `style`; положение и рамка — классами ниже.
	const modalStyle: React.CSSProperties = isFullscreen
		? { width: '100vw', height: '100vh' }
		: { width: modalSize.width, height: modalSize.height };

	return (
		// Всегда открыт: окно монтирует вызывающий, закрытие — его `onClose`.
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent
				showClose={false}
				aria-describedby={undefined}
				// Esc окно не закрывает, как и раньше: внутри окон Esc отменяет правку поля
				// (размер слоя, имя пресета), и закрытие по нему выбросило бы все настройки.
				onEscapeKeyDown={(e) => e.preventDefault()}
				// Фокус не прыгает в окно при открытии — как было до переезда.
				onOpenAutoFocus={(e) => e.preventDefault()}
				onClick={(e) => e.stopPropagation()}
				style={modalStyle}
				className={cn(
					'flex max-w-none flex-col gap-0 overflow-hidden border-border bg-background p-0',
					isFullscreen
						? 'left-0 top-0 translate-x-0 translate-y-0 rounded-none sm:rounded-none'
						: 'rounded-sm sm:rounded-sm',
				)}
			>
				{/* Resize handles */}
				{!isFullscreen &&
					(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as ResizeDirection[]).map((dir) => (
						<ResizeHandle key={dir} direction={dir} onMouseDown={handleModalResizeMouseDown} />
					))}

				{/* ── Header ─────────────────────────────────────────────── */}
				<div className='flex h-10 shrink-0 items-center gap-2 border-b border-border bg-card px-3'>
					{headerLeft}

					{headerCenter ? (
						<>
							{/* Заголовок для читалки экрана: шапку рисует вызывающий. */}
							<DialogTitle className='sr-only'>{title}</DialogTitle>
							{headerCenter}
						</>
					) : (
						<DialogTitle className='flex-1 text-[0.8125rem] font-medium leading-normal tracking-normal text-ws-2'>
							{title}
						</DialogTitle>
					)}

					{headerExtra}

					<div className='flex items-center gap-1'>
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant='ghost'
									size='icon'
									onClick={() => setIsFullscreen((p) => !p)}
									className='h-7 w-7 text-ws-3 hover:bg-ws-hover hover:text-ws-2'
								>
									{isFullscreen ? <Minimize2 size={16} strokeWidth={1.5} /> : <Maximize2 size={16} strokeWidth={1.5} />}
								</Button>
							</TooltipTrigger>
							{/* Снизу, как у MUI по умолчанию: подсказка kit/ui не в портале, а окно режет всё,
							    что выходит за его край (overflow-hidden + transform). */}
							<TooltipContent side='bottom'>{isFullscreen ? 'Restore' : 'Fullscreen'}</TooltipContent>
						</Tooltip>

						<Button
							variant='secondary'
							size='sm'
							onClick={onSave}
							className='h-6 gap-1 rounded border border-border px-3 text-[0.6875rem] font-normal text-ws-1 hover:bg-ws-bubble [&_svg]:size-[13px]'
						>
							<Save size={13} /> Save
						</Button>

						<Button
							variant='ghost'
							size='icon'
							onClick={onClose}
							className='h-7 w-7 text-ws-3 hover:bg-ws-hover hover:text-ws-2'
						>
							<X size={16} strokeWidth={1.5} />
						</Button>
					</div>
				</div>

				{/* ── Body ───────────────────────────────────────────────── */}
				<div className='relative flex flex-1 overflow-hidden'>
					{showCanvas ? (
						<>
							{/* Canvas / preview (left) */}
							<div className='relative flex-1 overflow-hidden'>{canvasSlot}</div>

							{/* Panel resize handle */}
							<div onMouseDown={handlePanelResizeMouseDown} className='w-1.5 shrink-0 cursor-ew-resize hover:bg-ws-bubble' />

							{/* Settings panel (right) */}
							{panelSlot(panelWidth)}
						</>
					) : (
						<div className='flex flex-1 overflow-hidden'>{panelSlot(modalSize.width)}</div>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}
