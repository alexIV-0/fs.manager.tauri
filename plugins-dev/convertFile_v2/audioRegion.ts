// Кеш и latest-only семантика прежнего аудио-региона ConvertPreview.
// host.media.audio не принимает AbortSignal, поэтому отмена логическая: поздний ответ
// не может заменить новый регион/источник. Успешные URL кешируются по всем параметрам ffmpeg.

export type AudioRegionRequest = { path: string; start: number; duration: number; filter: string };
export type AudioRegionStatus = 'idle' | 'loading' | 'ready' | 'error';
export type AudioRegionState = { key: string; status: AudioRegionStatus; url: string | null; error: unknown };
export type RenderAudioRegion = (request: AudioRegionRequest) => Promise<string | null>;

export function audioRegionKey(request: AudioRegionRequest): string {
	return JSON.stringify([request.path, request.start, request.duration, request.filter]);
}

export type AudioRegionLoader = {
	play: (request: AudioRegionRequest) => Promise<string | null>;
	cancel: () => void;
	dispose: () => void;
	cacheSize: () => number;
};

export function createAudioRegionLoader(
	render: RenderAudioRegion,
	onState: (state: AudioRegionState) => void = () => {},
): AudioRegionLoader {
	const cache = new Map<string, string>();
	let generation = 0;
	let selectedKey = '';
	let disposed = false;
	const idle = (): AudioRegionState => ({ key: '', status: 'idle', url: null, error: null });

	return {
		async play(request) {
			if (disposed || !request.path || !(request.duration > 0)) return null;
			const key = audioRegionKey(request);
			selectedKey = key;
			const own = ++generation;
			const cached = cache.get(key);
			if (cached) {
				onState({ key, status: 'ready', url: cached, error: null });
				return cached;
			}
			onState({ key, status: 'loading', url: null, error: null });
			try {
				const url = await render(request);
				if (!url) throw new Error('Хозяин не вернул аудио-регион');
				if (disposed || own !== generation || selectedKey !== key) return null;
				cache.set(key, url);
				onState({ key, status: 'ready', url, error: null });
				return url;
			} catch (error) {
				if (!disposed && own === generation && selectedKey === key) onState({ key, status: 'error', url: null, error });
				return null;
			}
		},
		cancel() {
			if (disposed) return;
			generation++;
			selectedKey = '';
			onState(idle());
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			generation++;
			selectedKey = '';
		},
		cacheSize: () => cache.size,
	};
}
