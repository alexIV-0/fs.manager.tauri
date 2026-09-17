// Зум / пан / вписывание для превью, которые показывают кадр ОБЫЧНЫМ DOM-узлом
// (<img>, <video>, <canvas> с абсолютными left/top/width/height).
//
// Зачем отдельно от `useCanvasTransform`: там трансформ — параметр рисования ВНУТРИ
// canvas, здесь — CSS-бокс. Арифметика одна, а точка приложения разная, поэтому
// объединять их в один хук нельзя: hit-test, курсоры и порядок слоёв устроены
// несовместимо. Общее у них ровно то, что лежит ниже.
//
// До этого хука тот же код жил тремя посимвольными копиями — в ConvertPreview,
// KeyingPreview и VideoAdjustPreview, — и копии успели разойтись: пределы зума
// 0.1…10 против 0.05…5, отступ вписывания 20 против 40. Поэтому пределы и отступ
// здесь ПАРАМЕТРЫ, а не приведённые к одному числу константы: молча поменять
// масштабирование сразу в трёх окнах — не рефакторинг, а смена поведения.
//
// Размер кадра хук сам не угадывает: у каждого превью он свой и появляется в разный
// момент (у одного это фиксированный формат из настроек, у другого — размер выхода
// фильтра, известный только после клиентского рендера). Поэтому источник размера
// приходит колбэком `getSourceSize`, и хук читает его в момент вписывания.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface ViewportTransform {
	scale: number;
	offsetX: number;
	offsetY: number;
}

interface UseViewportTransformProps {
	/** Область просмотра: на неё вешаются колесо и пан, от неё считается вписывание. */
	areaRef: React.RefObject<HTMLDivElement | null>;
	/** Размер кадра в пикселях источника. `null` — размер ещё не известен, вписывание пропускается. */
	getSourceSize: () => { w: number; h: number } | null;
	/** Поля вокруг кадра при вписывании, в пикселях области. */
	padding?: number;
	minScale?: number;
	maxScale?: number;
}

export function useViewportTransform({
	areaRef,
	getSourceSize,
	padding = 20,
	minScale = 0.1,
	maxScale = 10,
}: UseViewportTransformProps) {
	const [transform, setTransform] = useState<ViewportTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
	// Ref рядом со state: обработчики колеса и пана подписаны один раз и через
	// замыкание видели бы только первый рендер. Читать текущий трансформ можно
	// только отсюда.
	const transformRef = useRef<ViewportTransform>(transform);
	const isPanningRef = useRef(false);
	const lastPanPosRef = useRef({ x: 0, y: 0 });

	const apply = useCallback((t: ViewportTransform) => {
		transformRef.current = t;
		setTransform(t);
	}, []);

	// Колбэк размера держим в ref: он пересоздаётся на каждом рендере вызывающего,
	// и без этого `fitToView` менял бы личность, а вместе с ним — все useEffect,
	// куда он попадает зависимостью.
	const getSourceSizeRef = useRef(getSourceSize);
	getSourceSizeRef.current = getSourceSize;

	const fitToView = useCallback(() => {
		const area = areaRef.current;
		if (!area) return;
		const src = getSourceSizeRef.current();
		if (!src || !src.w || !src.h) return;

		const areaW = area.clientWidth;
		const areaH = area.clientHeight;
		const scale = Math.min((areaW - padding) / src.w, (areaH - padding) / src.h);
		apply({
			scale,
			offsetX: (areaW - src.w * scale) / 2,
			offsetY: (areaH - src.h * scale) / 2,
		});
	}, [areaRef, padding, apply]);

	// ── Зум колесом: точка под курсором остаётся на месте ────────────────────

	useEffect(() => {
		const area = areaRef.current;
		if (!area) return;

		const onWheel = (e: WheelEvent) => {
			// Без preventDefault страница уезжает вместе с зумом.
			e.preventDefault();
			const rect = area.getBoundingClientRect();
			const mx = e.clientX - rect.left;
			const my = e.clientY - rect.top;

			const delta = e.deltaY > 0 ? 0.9 : 1.1;
			const { scale, offsetX, offsetY } = transformRef.current;
			const newScale = Math.min(maxScale, Math.max(minScale, scale * delta));
			apply({
				scale: newScale,
				offsetX: mx - (mx - offsetX) * (newScale / scale),
				offsetY: my - (my - offsetY) * (newScale / scale),
			});
		};

		area.addEventListener('wheel', onWheel, { passive: false });
		return () => area.removeEventListener('wheel', onWheel);
	}, [areaRef, minScale, maxScale, apply]);

	// ── Пан средней кнопкой ──────────────────────────────────────────────────

	useEffect(() => {
		const area = areaRef.current;
		if (!area) return;

		const onDown = (e: MouseEvent) => {
			if (e.button !== 1) return;
			e.preventDefault();
			isPanningRef.current = true;
			lastPanPosRef.current = { x: e.clientX, y: e.clientY };
		};
		// move/up — на окне, иначе пан обрывается, как только курсор уходит за
		// границу области.
		const onMove = (e: MouseEvent) => {
			if (!isPanningRef.current) return;
			const dx = e.clientX - lastPanPosRef.current.x;
			const dy = e.clientY - lastPanPosRef.current.y;
			lastPanPosRef.current = { x: e.clientX, y: e.clientY };
			const { scale, offsetX, offsetY } = transformRef.current;
			apply({ scale, offsetX: offsetX + dx, offsetY: offsetY + dy });
		};
		const onUp = (e: MouseEvent) => {
			if (e.button === 1) isPanningRef.current = false;
		};

		area.addEventListener('mousedown', onDown);
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
		return () => {
			area.removeEventListener('mousedown', onDown);
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
	}, [areaRef, apply]);

	return { transform, transformRef, fitToView };
}
