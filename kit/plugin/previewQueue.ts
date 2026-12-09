/**
 * Переносимая очередь точных кадров для render-bar окна плагина.
 *
 * Здесь нет React, DOM и IPC: хозяин передаёт async render(frame), а окно получает
 * состояния ячеек и URL выбранного кадра. Отмена — логическая даже для render, который
 * не слушает frame.signal: поздний ответ отменённого/устаревшего задания не меняет экран.
 */

export type PreviewCellState = 'idle' | 'loading' | 'ready' | 'error';

export type PreviewFrame = {
	/** Версия входов и графа фильтров; входит в ключ кеша. */
	graphKey: string;
	/** Точное запрошенное время, без привязки к центру ячейки. */
	time: number;
	cellIndex: number;
	/** render МОЖЕТ прерывать свою работу по этому сигналу. */
	signal: AbortSignal;
};

export type RenderPreviewFrame = (frame: PreviewFrame) => Promise<string | null>;

export type PreviewQueueSnapshot = {
	/** URL точного кадра только для выбранных graphKey + time. */
	frameUrl: string | null;
	frameState: PreviewCellState;
	/** Разреженная карта текущего graphKey; отсутствующая ячейка означает idle. */
	cellStates: Readonly<Record<number, PreviewCellState>>;
	selectedTime: number | null;
	/** Ошибка выбранного кадра; null, если её нет. */
	frameError: unknown;
};

export type PreviewQueueOptions = {
	duration: number;
	cellCount: number;
	graphKey: string;
	render: RenderPreviewFrame;
	/** Как в прежнем usePreviewCache: одновременно не больше двух рендеров. */
	maxConcurrent?: number;
	/** Как в прежнем usePreviewCache: пауза перед постановкой в очередь. */
	debounceMs?: number;
};

export type PreviewQueueConfig = Partial<PreviewQueueOptions>;

export type PreviewQueue = {
	getSnapshot: () => PreviewQueueSnapshot;
	/** Подписка для useSyncExternalStore или другого адаптера. */
	subscribe: (listener: () => void) => () => void;
	/** Выбрать точное время и запросить кадр, если его нет в кеше. */
	requestFrame: (time: number) => void;
	/** Смена графа сохраняет независимый кеш и перезапрашивает выбранное время. */
	setGraphKey: (graphKey: string) => void;
	configure: (config: PreviewQueueConfig) => void;
	/** Отменить ожидание и активные render, но оставить кеш и разрешить повтор. */
	cancel: () => void;
	/** Необратимо остановить очередь и освободить подписчиков/кеш. */
	dispose: () => void;
};

type CacheEntry = { url: string; time: number; cellIndex: number };
type Selection = { key: string; graphKey: string; time: number; cellIndex: number };
type Job = Selection & {
	render: RenderPreviewFrame;
	controller: AbortController;
	cancelled: boolean;
};

const initialSnapshot = (): PreviewQueueSnapshot => ({
	frameUrl: null,
	frameState: 'idle',
	cellStates: {},
	selectedTime: null,
	frameError: null,
});

/** Тот же расчет сетки, что у старого render-bar; время duration попадает в последнюю ячейку. */
export function previewCellForTime(time: number, duration: number, cellCount: number): number {
	if (duration <= 0 || cellCount <= 0) return 0;
	return Math.max(0, Math.min(cellCount - 1, Math.floor((time / duration) * cellCount)));
}

/** JSON исключает коллизии разделителей в произвольных graphKey. */
function frameKey(graphKey: string, time: number): string {
	return JSON.stringify([graphKey, time]);
}

function positiveInteger(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isFinite(value) && value > 0 ? Math.max(1, Math.floor(value)) : fallback;
}

function nonNegative(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

class PreviewQueueImpl implements PreviewQueue {
	private duration: number;
	private cellCount: number;
	private graphKey: string;
	private render: RenderPreviewFrame;
	private maxConcurrent: number;
	private debounceMs: number;

	private readonly cache = new Map<string, CacheEntry>();
	private readonly statesByGraph = new Map<string, Map<number, PreviewCellState>>();
	private readonly latestCellByGraph = new Map<string, Map<number, string>>();
	private readonly pending: Job[] = [];
	private readonly inFlight = new Set<Job>();
	private readonly jobByKey = new Map<string, Job>();
	private readonly listeners = new Set<() => void>();

	private selection: Selection | null = null;
	private debounceTimer: ReturnType<typeof setTimeout> | null = null;
	private debounceSelection: Selection | null = null;
	private snapshot = initialSnapshot();
	private disposed = false;

	constructor(options: PreviewQueueOptions) {
		this.duration = options.duration;
		this.cellCount = options.cellCount;
		this.graphKey = options.graphKey;
		this.render = options.render;
		this.maxConcurrent = positiveInteger(options.maxConcurrent, 2);
		this.debounceMs = nonNegative(options.debounceMs, 200);
	}

	getSnapshot(): PreviewQueueSnapshot {
		return this.snapshot;
	}

	subscribe(listener: () => void): () => void {
		if (this.disposed) return () => {};
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	requestFrame(time: number): void {
		if (this.disposed || this.cellCount <= 0 || !Number.isFinite(time)) return;
		this.clearDebounce();

		const cellIndex = previewCellForTime(time, this.duration, this.cellCount);
		const selection: Selection = { key: frameKey(this.graphKey, time), graphKey: this.graphKey, time, cellIndex };
		this.selection = selection;
		this.latestCells(this.graphKey).set(cellIndex, selection.key);

		const cached = this.cache.get(selection.key);
		if (cached) {
			this.states(this.graphKey).set(cellIndex, 'ready');
			this.snapshot = {
				...this.snapshot,
				frameUrl: cached.url,
				frameState: 'ready',
				selectedTime: time,
				frameError: null,
				cellStates: this.visibleCells(),
			};
			this.notify();
			return;
		}

		// Новый выбор в той же ячейке делает прежний loading/ready устаревшим.
		this.states(this.graphKey).set(cellIndex, 'loading');
		this.snapshot = {
			...this.snapshot,
			frameUrl: null,
			frameState: 'loading',
			selectedTime: time,
			frameError: null,
			cellStates: this.visibleCells(),
		};

		const enqueue = () => {
			this.debounceTimer = null;
			if (this.debounceSelection?.key === selection.key) this.debounceSelection = null;
			if (this.disposed || this.selection?.key !== selection.key) return;
			this.enqueue(selection);
		};
		if (this.debounceMs > 0) {
			this.debounceSelection = selection;
			this.debounceTimer = setTimeout(enqueue, this.debounceMs);
		} else {
			this.debounceSelection = null;
			enqueue();
		}
		this.notify();
	}

	setGraphKey(graphKey: string): void {
		this.configure({ graphKey });
	}

	configure(config: PreviewQueueConfig): void {
		if (this.disposed) return;
		const nextGraphKey = config.graphKey ?? this.graphKey;
		const nextDuration = config.duration ?? this.duration;
		const nextCellCount = config.cellCount ?? this.cellCount;
		const nextRender = config.render ?? this.render;
		const nextMaxConcurrent = config.maxConcurrent === undefined ? this.maxConcurrent : positiveInteger(config.maxConcurrent, 2);
		const nextDebounceMs = config.debounceMs === undefined ? this.debounceMs : nonNegative(config.debounceMs, 200);
		const graphChanged = nextGraphKey !== this.graphKey;
		const gridChanged = nextDuration !== this.duration || nextCellCount !== this.cellCount;
		const changed =
			graphChanged ||
			gridChanged ||
			nextRender !== this.render ||
			nextMaxConcurrent !== this.maxConcurrent ||
			nextDebounceMs !== this.debounceMs;
		if (!changed) return;

		const selectedTime = this.selection?.time ?? null;
		if (graphChanged || gridChanged) {
			this.clearDebounce();
			this.cancelJobs();
			this.selection = null;
			this.snapshot = { ...initialSnapshot(), selectedTime };
		}
		this.duration = nextDuration;
		this.cellCount = nextCellCount;
		this.graphKey = nextGraphKey;
		this.render = nextRender;
		this.maxConcurrent = nextMaxConcurrent;
		this.debounceMs = nextDebounceMs;

		if ((graphChanged || gridChanged) && selectedTime !== null) {
			// requestFrame создаст выбор уже для нового графа/сетки и сам уведомит подписчиков.
			this.requestFrame(selectedTime);
			return;
		}
		this.pump();
		this.emit();
	}

	cancel(): void {
		if (this.disposed) return;
		this.clearDebounce();
		this.cancelJobs();
		const selected = this.selection;
		const cached = selected ? this.cache.get(selected.key) : undefined;
		this.snapshot = {
			...this.snapshot,
			frameUrl: cached?.url ?? null,
			frameState: cached ? 'ready' : 'idle',
			frameError: null,
			cellStates: this.visibleCells(),
		};
		this.notify();
	}

	dispose(): void {
		if (this.disposed) return;
		this.clearDebounce();
		this.cancelJobs();
		this.disposed = true;
		this.cache.clear();
		this.statesByGraph.clear();
		this.latestCellByGraph.clear();
		this.selection = null;
		this.snapshot = initialSnapshot();
		this.listeners.clear();
	}

	private states(graphKey: string): Map<number, PreviewCellState> {
		let states = this.statesByGraph.get(graphKey);
		if (!states) {
			states = new Map();
			this.statesByGraph.set(graphKey, states);
		}
		return states;
	}

	private latestCells(graphKey: string): Map<number, string> {
		let cells = this.latestCellByGraph.get(graphKey);
		if (!cells) {
			cells = new Map();
			this.latestCellByGraph.set(graphKey, cells);
		}
		return cells;
	}

	private visibleCells(): Readonly<Record<number, PreviewCellState>> {
		return Object.fromEntries(this.states(this.graphKey));
	}

	private clearDebounce(): void {
		if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
		this.debounceTimer = null;
		const scheduled = this.debounceSelection;
		this.debounceSelection = null;
		if (
			scheduled &&
			!this.jobByKey.has(scheduled.key) &&
			!this.cache.has(scheduled.key) &&
			this.latestCells(scheduled.graphKey).get(scheduled.cellIndex) === scheduled.key
		) {
			this.states(scheduled.graphKey).set(scheduled.cellIndex, 'idle');
		}
	}

	private enqueue(selection: Selection): void {
		if (this.jobByKey.has(selection.key)) {
			this.pump();
			return;
		}
		const job: Job = { ...selection, render: this.render, controller: new AbortController(), cancelled: false };
		this.jobByKey.set(job.key, job);
		this.pending.push(job);
		this.pump();
	}

	private pump(): void {
		if (this.disposed) return;
		while (this.inFlight.size < this.maxConcurrent && this.pending.length > 0) {
			const job = this.pending.shift()!;
			if (job.cancelled) continue;

			// Пока задание ждало слот, ту же ячейку могли перевести на другое время.
			if (this.latestCells(job.graphKey).get(job.cellIndex) !== job.key) {
				job.cancelled = true;
				this.jobByKey.delete(job.key);
				continue;
			}
			const cached = this.cache.get(job.key);
			if (cached) {
				this.jobByKey.delete(job.key);
				this.applyReady(job, cached.url);
				continue;
			}

			this.inFlight.add(job);
			void this.run(job);
		}
	}

	private async run(job: Job): Promise<void> {
		let url: string | null = null;
		let error: unknown = null;
		try {
			url = await job.render({
				graphKey: job.graphKey,
				time: job.time,
				cellIndex: job.cellIndex,
				signal: job.controller.signal,
			});
			if (typeof url !== 'string' || url.length === 0) {
				throw new Error('Хозяин не вернул URL кадра превью');
			}
		} catch (caught) {
			error = caught;
		}

		this.inFlight.delete(job);
		if (this.jobByKey.get(job.key) === job) this.jobByKey.delete(job.key);
		if (this.disposed || job.cancelled) {
			this.pump();
			return;
		}

		if (error === null && url !== null) {
			this.cache.set(job.key, { url, time: job.time, cellIndex: job.cellIndex });
			this.applyReady(job, url);
		} else {
			this.applyError(job, error);
		}
		this.pump();
		if (job.graphKey === this.graphKey) this.emit();
	}

	private applyReady(job: Job, url: string): void {
		if (this.latestCells(job.graphKey).get(job.cellIndex) === job.key) {
			this.states(job.graphKey).set(job.cellIndex, 'ready');
		}
		if (this.selection?.key === job.key) {
			this.snapshot = { ...this.snapshot, frameUrl: url, frameState: 'ready', frameError: null };
		}
	}

	private applyError(job: Job, error: unknown): void {
		if (this.latestCells(job.graphKey).get(job.cellIndex) === job.key) {
			this.states(job.graphKey).set(job.cellIndex, 'error');
		}
		if (this.selection?.key === job.key) {
			this.snapshot = { ...this.snapshot, frameUrl: null, frameState: 'error', frameError: error };
		}
	}

	private cancelJobs(): void {
		for (const job of this.pending) {
			job.cancelled = true;
			job.controller.abort();
		}
		for (const job of this.inFlight) {
			job.cancelled = true;
			job.controller.abort();
		}
		this.pending.length = 0;
		this.inFlight.clear();
		this.jobByKey.clear();
		for (const states of this.statesByGraph.values()) {
			for (const [cell, state] of states) if (state === 'loading') states.set(cell, 'idle');
		}
	}

	private emit(): void {
		this.snapshot = {
			...this.snapshot,
			selectedTime: this.selection?.time ?? null,
			cellStates: this.visibleCells(),
		};
		this.notify();
	}

	private notify(): void {
		for (const listener of [...this.listeners]) listener();
	}
}

export function createPreviewQueue(options: PreviewQueueOptions): PreviewQueue {
	return new PreviewQueueImpl(options);
}
