// Чистый планировщик kit/plugin/previewQueue.ts: без DOM, React, IPC и медиа.
// Все render — управляемые Promise; проверяются только состояния, URL-заглушки и вызовы.

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

export default async function previewQueueCase(t) {
	const { expectEqual, notes } = t;
	const { createPreviewQueue, previewCellForTime } = await t.loadTs('kit/plugin/previewQueue.ts', 'preview-queue');

	// ── Последовательные кадры, cache hit и последняя ячейка ───────────────────
	{
		const calls = [];
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 10,
			graphKey: 'graph',
			debounceMs: 0,
			render: async (frame) => {
				calls.push([frame.graphKey, frame.time, frame.cellIndex]);
				return `frame://${frame.graphKey}/${frame.time}`;
			},
		});
		try {
			expectEqual('previewQueue: начальное состояние', [queue.getSnapshot().frameState, queue.getSnapshot().frameUrl, queue.getSnapshot().selectedTime], ['idle', null, null]);
			queue.requestFrame(1);
			expectEqual('previewQueue: первый запрос — loading', [queue.getSnapshot().frameState, queue.getSnapshot().cellStates[1]], ['loading', 'loading']);
			await settle();
			expectEqual('previewQueue: первый запрос — ready', [queue.getSnapshot().frameState, queue.getSnapshot().frameUrl, queue.getSnapshot().cellStates[1], queue.getSnapshot().selectedTime], ['ready', 'frame://graph/1', 'ready', 1]);

			queue.requestFrame(2);
			await settle();
			expectEqual('previewQueue: последовательный второй запрос', [queue.getSnapshot().frameUrl, calls.map((call) => call[1])], ['frame://graph/2', [1, 2]]);

			queue.requestFrame(1);
			expectEqual('previewQueue: cache hit синхронный и без render', [queue.getSnapshot().frameUrl, queue.getSnapshot().frameState, calls.length], ['frame://graph/1', 'ready', 2]);

			queue.requestFrame(10);
			await settle();
			expectEqual('previewQueue: duration относится к последней ячейке', [previewCellForTime(10, 10, 10), queue.getSnapshot().frameUrl, queue.getSnapshot().cellStates[9], calls.at(-1)], [9, 'frame://graph/10', 'ready', ['graph', 10, 9]]);
		} finally {
			queue.dispose();
		}
	}

	// ── Предел 2, очередь и устаревшие ответы в одной ячейке ───────────────────
	{
		const jobs = new Map();
		const calls = [];
		let active = 0;
		let maxActive = 0;
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 1,
			graphKey: 'parallel',
			maxConcurrent: 2,
			debounceMs: 0,
			render: (frame) => {
				calls.push(frame.time);
				active += 1;
				maxActive = Math.max(maxActive, active);
				const job = deferred();
				jobs.set(frame.time, job);
				return job.promise.finally(() => {
					active -= 1;
				});
			},
		});
		try {
			queue.requestFrame(1);
			queue.requestFrame(2);
			queue.requestFrame(3);
			expectEqual('previewQueue: параллельность ограничена двумя', [calls, active, maxActive, queue.getSnapshot().selectedTime], [[1, 2], 2, 2, 3]);

			jobs.get(1).resolve('frame://old-1');
			await settle();
			expectEqual('previewQueue: после освобождения слота стартует третий', calls, [1, 2, 3]);
			expectEqual('previewQueue: старый ответ не заменяет выбранный кадр', [queue.getSnapshot().frameUrl, queue.getSnapshot().frameState, queue.getSnapshot().cellStates[0]], [null, 'loading', 'loading']);

			jobs.get(3).resolve('frame://newest-3');
			await settle();
			expectEqual('previewQueue: последний выбранный кадр показан', [queue.getSnapshot().frameUrl, queue.getSnapshot().frameState, queue.getSnapshot().cellStates[0]], ['frame://newest-3', 'ready', 'ready']);

			jobs.get(2).resolve('frame://stale-2');
			await settle();
			expectEqual('previewQueue: поздний соседний render ничего не перезаписывает', [queue.getSnapshot().frameUrl, queue.getSnapshot().cellStates[0], maxActive], ['frame://newest-3', 'ready', 2]);
		} finally {
			for (const job of jobs.values()) job.resolve('frame://cleanup');
			queue.dispose();
			await settle();
		}
	}

	// ── Ошибка, повтор и unavailable=null ──────────────────────────────────────
	{
		let attempts = 0;
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 10,
			graphKey: 'errors',
			debounceMs: 0,
			render: async (frame) => {
				if (frame.time === 5) return null;
				attempts += 1;
				if (attempts === 1) throw new Error('mock render failed');
				return 'frame://recovered';
			},
		});
		try {
			queue.requestFrame(4);
			await settle();
			expectEqual('previewQueue: ошибка видна в кадре и ячейке', [queue.getSnapshot().frameState, queue.getSnapshot().cellStates[4], queue.getSnapshot().frameUrl], ['error', 'error', null]);
			expectEqual('previewQueue: исходная ошибка сохранена', queue.getSnapshot().frameError?.message, 'mock render failed');

			queue.requestFrame(4);
			await settle();
			expectEqual('previewQueue: повтор после ошибки', [attempts, queue.getSnapshot().frameState, queue.getSnapshot().cellStates[4], queue.getSnapshot().frameUrl, queue.getSnapshot().frameError], [2, 'ready', 'ready', 'frame://recovered', null]);

			queue.requestFrame(5);
			await settle();
			expectEqual('previewQueue: null не имитирует готовность', [queue.getSnapshot().frameState, queue.getSnapshot().cellStates[5], queue.getSnapshot().frameUrl], ['error', 'error', null]);
		} finally {
			queue.dispose();
		}
	}

	// ── graphKey — независимая часть ключа кеша ────────────────────────────────
	{
		const calls = [];
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 10,
			graphKey: 'A',
			debounceMs: 0,
			render: async (frame) => {
				calls.push(`${frame.graphKey}:${frame.time}`);
				return `frame://${frame.graphKey}/${frame.time}`;
			},
		});
		try {
			queue.requestFrame(2);
			await settle();
			queue.setGraphKey('B');
			await settle();
			expectEqual('previewQueue: другой graphKey получает свой render', [queue.getSnapshot().frameUrl, calls], ['frame://B/2', ['A:2', 'B:2']]);

			queue.setGraphKey('A');
			expectEqual('previewQueue: возврат к графу — его собственный cache hit', [queue.getSnapshot().frameUrl, queue.getSnapshot().frameState, queue.getSnapshot().selectedTime, calls], ['frame://A/2', 'ready', 2, ['A:2', 'B:2']]);
			queue.setGraphKey('B');
			expectEqual('previewQueue: второй граф тоже сохранил кеш', [queue.getSnapshot().frameUrl, calls.length], ['frame://B/2', 2]);
		} finally {
			queue.dispose();
		}
	}

	// ── cancel: AbortSignal, поздний ответ отброшен, можно запросить снова ─────
	{
		const jobs = [];
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 10,
			graphKey: 'cancel',
			debounceMs: 0,
			render: (frame) => {
				const job = { ...deferred(), signal: frame.signal };
				jobs.push(job);
				return job.promise;
			},
		});
		try {
			queue.requestFrame(1);
			queue.cancel();
			expectEqual('previewQueue: cancel прерывает render и возвращает idle', [jobs[0].signal.aborted, queue.getSnapshot().frameState, queue.getSnapshot().cellStates[1], queue.getSnapshot().selectedTime], [true, 'idle', 'idle', 1]);
			jobs[0].resolve('frame://cancelled');
			await settle();
			expectEqual('previewQueue: ответ после cancel не проходит', [queue.getSnapshot().frameUrl, queue.getSnapshot().frameState], [null, 'idle']);

			queue.requestFrame(1);
			expectEqual('previewQueue: после cancel разрешён новый запрос', jobs.length, 2);
			jobs[1].resolve('frame://after-cancel');
			await settle();
			expectEqual('previewQueue: новый запрос завершается готовым кадром', [queue.getSnapshot().frameUrl, queue.getSnapshot().frameState], ['frame://after-cancel', 'ready']);
		} finally {
			for (const job of jobs) job.resolve('frame://cleanup');
			queue.dispose();
			await settle();
		}
	}

	// ── Debounce: заменённый до старта выбор не оставляет loading ──────────────
	{
		const calls = [];
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 10,
			graphKey: 'debounce',
			debounceMs: 10,
			render: async (frame) => {
				calls.push(frame.time);
				return `frame://${frame.time}`;
			},
		});
		try {
			queue.requestFrame(1);
			queue.requestFrame(2);
			expectEqual('previewQueue: заменённый debounce возвращает прежней ячейке idle', [queue.getSnapshot().cellStates[1], queue.getSnapshot().cellStates[2], calls], ['idle', 'loading', []]);
			await new Promise((resolve) => setTimeout(resolve, 25));
			expectEqual('previewQueue: после debounce рендерится только последний выбор', [calls, queue.getSnapshot().frameUrl], [[2], 'frame://2']);
		} finally {
			queue.dispose();
		}
	}

	// ── dispose: отмена, очистка и полное игнорирование поздних вызовов ────────
	{
		const job = deferred();
		let signal;
		let renders = 0;
		let notifications = 0;
		const queue = createPreviewQueue({
			duration: 10,
			cellCount: 10,
			graphKey: 'dispose',
			debounceMs: 0,
			render: (frame) => {
				renders += 1;
				signal = frame.signal;
				return job.promise;
			},
		});
		queue.subscribe(() => {
			notifications += 1;
		});
		queue.requestFrame(7);
		queue.dispose();
		expectEqual('previewQueue: dispose отменяет активный render', signal.aborted, true);
		expectEqual('previewQueue: dispose очищает выбор и ячейки', [queue.getSnapshot().frameUrl, queue.getSnapshot().selectedTime, queue.getSnapshot().cellStates], [null, null, {}]);
		const afterDispose = notifications;
		job.resolve('frame://too-late');
		await settle();
		queue.requestFrame(8);
		expectEqual('previewQueue: после dispose нет render и уведомлений', [renders, notifications, queue.getSnapshot().frameUrl], [1, afterDispose, null]);
	}

	notes.push('previewQueue: порядок, лимит 2, stale-ответы, ошибка/retry, graphKey-кеш, cancel/dispose и последний кадр проверены без медиа');
}
