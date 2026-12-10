// Зум / пан / вписывание для превью окон плагинов, которые рисуют кадр ВНУТРИ canvas:
// трансформ — параметр рисования, а не CSS-бокс. Перенос src/NODE_WIN/hooks/useCanvasTransform.ts
// 0.1 без изменений поведения (окно плагина не может импортировать src/): колесо — к курсору,
// средняя кнопка — пан, смена размера кадра — перенос вида, а не вписывание заново.
// Арифметика общая — kit/utils/viewTransform. Кандидаты перейти сюда: хук src/ и копия в addTitle.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { fitTransform, refitPreservingView, type Size, type ViewTransform } from '../../utils/viewTransform';

const MIN_SCALE = 0.05;
const MAX_SCALE = 5;
/** Поля вокруг вписанного кадра — как у 0.1. */
const FIT_PADDING = 40;

export function useCanvasTransform({ canvasRef, containerRef, videoWidth, videoHeight, onTransformChange }: {
	canvasRef: RefObject<HTMLCanvasElement | null>;
	containerRef: RefObject<HTMLDivElement | null>;
	videoWidth: number;
	videoHeight: number;
	/** После каждого изменения — перерисовать. */
	onTransformChange: () => void;
}) {
	const transformRef = useRef<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const [transform, setTransform] = useState<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const panRef = useRef<{ x: number; y: number } | null>(null);
	const changeRef = useRef(onTransformChange);
	changeRef.current = onTransformChange;

	const applyTransform = useCallback((next: ViewTransform) => {
		transformRef.current = next;
		setTransform(next);
		changeRef.current();
	}, []);

	const areaSize = useCallback((): Size | null => {
		const element = containerRef.current;
		return element ? { w: element.clientWidth, h: element.clientHeight } : null;
	}, [containerRef]);

	const sizeRef = useRef<Size>({ w: videoWidth, h: videoHeight });
	sizeRef.current = { w: videoWidth, h: videoHeight };

	/** Вписать кадр в область (двойной клик мимо кадра, первое открытие). */
	const fitToContainer = useCallback(() => {
		const area = areaSize();
		if (!area) return;
		const next = fitTransform({ source: sizeRef.current, area, padding: FIT_PADDING });
		if (next) applyTransform(next);
	}, [areaSize, applyTransform]);

	// Кадр сменил размер (вкладка формата, правка BG) → переносим вид: та же кратность
	// приближения и та же точка кадра в центре экрана, как в 0.1.
	const lastSizeRef = useRef<Size>({ w: videoWidth, h: videoHeight });
	useEffect(() => {
		const prevSource = lastSizeRef.current;
		if (prevSource.w === videoWidth && prevSource.h === videoHeight) return;
		lastSizeRef.current = { w: videoWidth, h: videoHeight };
		const area = areaSize();
		if (!area) return;
		const next = refitPreservingView({ prevSource, prevTransform: transformRef.current, source: { w: videoWidth, h: videoHeight }, area, padding: FIT_PADDING });
		if (next) applyTransform(next);
	}, [videoWidth, videoHeight, areaSize, applyTransform]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		// Колесо — нативный слушатель с passive: false, иначе preventDefault не работает.
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const rect = canvas.getBoundingClientRect();
			const mx = event.clientX - rect.left;
			const my = event.clientY - rect.top;
			const { scale, offsetX, offsetY } = transformRef.current;
			const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * (event.deltaY > 0 ? 0.9 : 1.1)));
			applyTransform({ scale: nextScale, offsetX: mx - (mx - offsetX) * (nextScale / scale), offsetY: my - (my - offsetY) * (nextScale / scale) });
		};
		const onDown = (event: MouseEvent) => {
			if (event.button !== 1) return;
			event.preventDefault();
			panRef.current = { x: event.clientX, y: event.clientY };
		};
		const onMove = (event: MouseEvent) => {
			const pan = panRef.current;
			if (!pan) return;
			const dx = event.clientX - pan.x;
			const dy = event.clientY - pan.y;
			panRef.current = { x: event.clientX, y: event.clientY };
			const { scale, offsetX, offsetY } = transformRef.current;
			applyTransform({ scale, offsetX: offsetX + dx, offsetY: offsetY + dy });
		};
		const onUp = (event: MouseEvent) => {
			if (event.button === 1) panRef.current = null;
		};
		canvas.addEventListener('wheel', onWheel, { passive: false });
		canvas.addEventListener('mousedown', onDown);
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
		return () => {
			canvas.removeEventListener('wheel', onWheel);
			canvas.removeEventListener('mousedown', onDown);
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
	}, [canvasRef, applyTransform]);

	return { transform, transformRef, fitToContainer };
}
