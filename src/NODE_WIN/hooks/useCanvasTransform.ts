// Зум / пан / вписывание для превью, которые рисуют кадр ВНУТРИ canvas: трансформ
// здесь — параметр рисования, а не CSS-бокс. Парный хук для DOM-узлов лежит рядом
// (`useViewportTransform`), объединять их нельзя — hit-test, курсоры и порядок слоёв
// устроены несовместимо. Общая у них только арифметика, и она вынесена в
// `@/NODE_WIN/utils/viewTransform`.

import { useRef, useState, useCallback, useEffect } from 'react';
import { fitTransform, refitPreservingView, type Size, type ViewTransform } from '@/NODE_WIN/utils/viewTransform';

export type Transform = ViewTransform;

const MIN_SCALE = 0.05;
const MAX_SCALE = 5;

/** Поля вокруг вписанного кадра. Было зашито числом в формулу — не менять заодно. */
const FIT_PADDING = 40;

interface UseCanvasTransformProps {
	canvasRef: React.RefObject<HTMLCanvasElement | null>;
	containerRef: React.RefObject<HTMLDivElement | null>;
	videoWidth: number;
	videoHeight: number;
	onTransformChange: () => void; // вызывается после изменения — триггер перерисовки
}

export function useCanvasTransform({
	canvasRef,
	containerRef,
	videoWidth,
	videoHeight,
	onTransformChange,
}: UseCanvasTransformProps) {
	const transformRef = useRef<Transform>({ scale: 1, offsetX: 0, offsetY: 0 });
	const isPanningRef = useRef(false);
	const lastPanPosRef = useRef({ x: 0, y: 0 });
	const [transform, setTransform] = useState<Transform>({ scale: 1, offsetX: 0, offsetY: 0 });

	const applyTransform = useCallback(
		(t: Transform) => {
			transformRef.current = t;
			setTransform(t);
			onTransformChange();
		},
		[onTransformChange],
	);

	// ── Fit to container ────────────────────────────────────────────────────────

	/** Размер области просмотра. `null` — контейнера ещё нет. */
	const areaSize = useCallback((): Size | null => {
		const el = containerRef.current;
		return el ? { w: el.clientWidth, h: el.clientHeight } : null;
	}, [containerRef]);

	const fitToContainer = useCallback(() => {
		const area = areaSize();
		if (!area) return;
		const t = fitTransform({ source: { w: videoWidth, h: videoHeight }, area, padding: FIT_PADDING });
		if (t) applyTransform(t);
	}, [areaSize, videoWidth, videoHeight, applyTransform]);

	// ── Кадр сменил размер → переносим вид на новый ──────────────────────────
	//
	// Переключение формата (landscape ↔ portrait ↔ square) холст НЕ перемонтирует:
	// меняются только `videoWidth`/`videoHeight`, а трансформ остаётся прежним —
	// посчитанным от старой геометрии. Приблизившись к титру в горизонтальном кадре
	// и переключившись на вертикальный, человек оказывался в случайном углу нового
	// кадра, и искать себя приходилось руками.
	//
	// Не вписываем, а ПЕРЕНОСИМ: формат переключают, чтобы посмотреть на то же самое
	// место в кадре другой формы, поэтому сохраняем и кратность приближения, и точку
	// в центре экрана — обе в долях кадра (см. `refitPreservingView`). Вписывание
	// осталось там, где его просят явно, — двойной клик мимо кадра.
	//
	// Сравниваем размер, а не полагаемся на список зависимостей: `fitToContainer` —
	// колбэк, и его личность может смениться сама по себе. Переносить вид надо
	// тогда, когда изменился КАДР.
	//
	// Начальное значение — размер первого рендера, поэтому на монтировании эффект
	// молчит: там холст вписывает сам вызывающий, уже установив ему ширину и высоту.
	const lastSizeRef = useRef<Size>({ w: videoWidth, h: videoHeight });
	useEffect(() => {
		const prevSource = lastSizeRef.current;
		if (prevSource.w === videoWidth && prevSource.h === videoHeight) return;
		lastSizeRef.current = { w: videoWidth, h: videoHeight };

		const area = areaSize();
		if (!area) return;
		const t = refitPreservingView({
			prevSource,
			prevTransform: transformRef.current,
			source: { w: videoWidth, h: videoHeight },
			area,
			padding: FIT_PADDING,
		});
		if (t) applyTransform(t);
	}, [videoWidth, videoHeight, areaSize, applyTransform]);

	// ── Zoom ────────────────────────────────────────────────────────────────────

	const handleWheel = useCallback(
		(e: WheelEvent) => {
			e.preventDefault();
			const canvas = canvasRef.current;
			if (!canvas) return;

			const rect = canvas.getBoundingClientRect();
			const mouseX = e.clientX - rect.left;
			const mouseY = e.clientY - rect.top;

			const delta = e.deltaY > 0 ? 0.9 : 1.1;
			const { scale, offsetX, offsetY } = transformRef.current;
			const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * delta));

			applyTransform({
				scale: newScale,
				offsetX: mouseX - (mouseX - offsetX) * (newScale / scale),
				offsetY: mouseY - (mouseY - offsetY) * (newScale / scale),
			});
		},
		[canvasRef, applyTransform],
	);

	// ── Pan (средняя кнопка) ────────────────────────────────────────────────────

	const handleMouseDown = useCallback((e: MouseEvent) => {
		if (e.button === 1) {
			e.preventDefault();
			isPanningRef.current = true;
			lastPanPosRef.current = { x: e.clientX, y: e.clientY };
		}
	}, []);

	const handleMouseMove = useCallback(
		(e: MouseEvent) => {
			if (!isPanningRef.current) return;
			const dx = e.clientX - lastPanPosRef.current.x;
			const dy = e.clientY - lastPanPosRef.current.y;
			lastPanPosRef.current = { x: e.clientX, y: e.clientY };

			const { scale, offsetX, offsetY } = transformRef.current;
			applyTransform({ scale, offsetX: offsetX + dx, offsetY: offsetY + dy });
		},
		[applyTransform],
	);

	const handleMouseUp = useCallback((e: MouseEvent) => {
		if (e.button === 1) isPanningRef.current = false;
	}, []);

	// ── Подписка событий ────────────────────────────────────────────────────────

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;

		canvas.addEventListener('wheel', handleWheel, { passive: false });
		canvas.addEventListener('mousedown', handleMouseDown);
		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('mouseup', handleMouseUp);

		return () => {
			canvas.removeEventListener('wheel', handleWheel);
			canvas.removeEventListener('mousedown', handleMouseDown);
			window.removeEventListener('mousemove', handleMouseMove);
			window.removeEventListener('mouseup', handleMouseUp);
		};
	}, [handleWheel, handleMouseDown, handleMouseMove, handleMouseUp]);

	return { transform, transformRef, fitToContainer };
}
