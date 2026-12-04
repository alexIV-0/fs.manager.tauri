/**
 * React-адаптер переносимой очереди превью.
 *
 * Импортирует только React и чистый previewQueue: сборщик окон подменяет `react`
 * на копию хозяина, поэтому здесь нельзя импортировать React из src/NODE_WIN.
 */

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import {
	createPreviewQueue,
	type PreviewQueue,
	type PreviewQueueOptions,
	type PreviewQueueSnapshot,
	type RenderPreviewFrame,
} from './previewQueue';

export type UsePreviewQueueArgs = Omit<PreviewQueueOptions, 'render'> & {
	/** Обычно frame => host.frame(frameSpec). Свежая функция читается через ref. */
	render: RenderPreviewFrame;
};

export type UsePreviewQueueResult = PreviewQueueSnapshot & {
	requestFrame: (time: number) => void;
	cancel: () => void;
};

export function usePreviewQueue({
	duration,
	cellCount,
	graphKey,
	render,
	maxConcurrent = 2,
	debounceMs = 200,
}: UsePreviewQueueArgs): UsePreviewQueueResult {
	const renderRef = useRef(render);
	renderRef.current = render;
	const queueRef = useRef<PreviewQueue | null>(null);
	if (queueRef.current === null) {
		queueRef.current = createPreviewQueue({
			duration,
			cellCount,
			graphKey,
			maxConcurrent,
			debounceMs,
			render: (frame) => renderRef.current(frame),
		});
	}
	const queue = queueRef.current;

	useEffect(() => {
		queue.configure({ duration, cellCount, graphKey, maxConcurrent, debounceMs });
	}, [queue, duration, cellCount, graphKey, maxConcurrent, debounceMs]);

	// StrictMode сразу повторно подключает эффекты. Отложенный dispose даёт повторному
	// подключению отменить его; при настоящем размонтировании очередь уничтожается.
	const disposeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => {
		if (disposeTimer.current !== null) {
			clearTimeout(disposeTimer.current);
			disposeTimer.current = null;
		}
		return () => {
			queue.cancel();
			disposeTimer.current = setTimeout(() => {
				queue.dispose();
				disposeTimer.current = null;
			}, 0);
		};
	}, [queue]);

	const subscribe = useCallback((listener: () => void) => queue.subscribe(listener), [queue]);
	const getSnapshot = useCallback(() => queue.getSnapshot(), [queue]);
	const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
	const requestFrame = useCallback((time: number) => queue.requestFrame(time), [queue]);
	const cancel = useCallback(() => queue.cancel(), [queue]);

	return { ...snapshot, requestFrame, cancel };
}
