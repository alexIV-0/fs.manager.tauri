// Источник медиа переносимых окон: ручной выбор, подключённый вход и сохранённый файл.
// Только узкий PluginWindowHost: никаких команд, fs и догадок о хранении путей.
//
// Приоритет как в 0.1 (useUpstreamPreview): ручной выбор перекрывает всё до закрытия
// окна; пока его не было — результат подключённого входа; без входа — сохранённый файл.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FrameSpec, PluginWindowHost, WindowMedia } from '../plugin/contract';
import { baseName } from '../utils/fileName';

export type WindowMediaServices = Pick<PluginWindowHost, 'media'>;

async function withUrl(host: WindowMediaServices, media: WindowMedia | null): Promise<WindowMedia | null> {
	if (!media) return null;
	if (media.url) return media;
	return { ...media, url: await host.media.url(media.path) };
}

/** Выбрать один файл и гарантированно получить пригодный для DOM URL, если хозяин его даёт. */
export async function pickWindowMedia(
	host: WindowMediaServices,
	extensions: readonly string[],
): Promise<WindowMedia | null> {
	const picked = await host.media.pick({ multiple: false, extensions: [...extensions] });
	return withUrl(host, picked[0] ?? null);
}

/** Развернуть сохранённый абсолютный/project-relative путь через ensureLocal хозяина. */
export async function resolveWindowMedia(
	host: WindowMediaServices,
	path: string,
): Promise<WindowMedia | null> {
	if (!path) return null;
	return withUrl(host, await host.media.resolve(path));
}

/** Что писать в настройки: storedPath хозяина (внутри проекта — относительный), иначе путь как есть. */
export function storedPathToSave(media: WindowMedia): string {
	return media.storedPath ?? media.path;
}

/** Сохранённый ручной файл 0.1 нужен только при отсутствии подключённого входа. */
export function shouldResolveSavedMedia(hasConnectedInput: boolean, manualChosen: boolean): boolean {
	return !hasConnectedInput && !manualChosen;
}

/** Вход точного кадра host.frame: подключённый порт или явный файл ручного превью. */
export type FrameTarget = { kind: 'port'; port: string } | { kind: 'path'; path: string };

export function portTarget(port: string): FrameTarget {
	return { kind: 'port', port };
}

export function pathTarget(path: string): FrameTarget {
	return { kind: 'path', path };
}

/** inputs[] для FrameSpec: path имеет приоритет (файл ручного превью), иначе порт. */
export function frameInputsOf(target: FrameTarget | null, seek: number): FrameSpec['inputs'] {
	if (!target) return [];
	return [target.kind === 'port' ? { port: target.port, seek } : { path: target.path, seek }];
}

export type WindowSourceKind = 'idle' | 'manual' | 'input' | 'saved';
export type WindowSourceStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

export type WindowSource = {
	kind: WindowSourceKind;
	status: WindowSourceStatus;
	/** Стабильный ключ источника для кеша кадров: не меняется, пока тот же файл грузится. */
	key: string;
	name: string;
	/** Локальный путь для media.audio и host.frame({ path }); null — хозяин отдал только постер. */
	path: string | null;
	/** Исходный поток для <video>/<img>; null — потока нет (живое воспроизведение недоступно). */
	url: string | null;
	/** Постер подключённого входа, когда исходный поток недоступен. */
	posterUrl: string | null;
	/** Вход точного кадра; null — точный кадр недоступен. */
	target: FrameTarget | null;
};

const IDLE_SOURCE: WindowSource = { kind: 'idle', status: 'idle', key: '', name: '', path: null, url: null, posterUrl: null, target: null };

function pendingSource(kind: WindowSourceKind, key: string, name: string, target: FrameTarget | null, status: WindowSourceStatus): WindowSource {
	return { kind, status, key, name, path: null, url: null, posterUrl: null, target };
}

/** Файл, выбранный руками в этой сессии: и живой поток, и точный кадр по { path }. */
export function manualWindowSource(media: WindowMedia): WindowSource {
	return {
		kind: 'manual',
		status: 'ready',
		key: JSON.stringify(['manual', media.path]),
		name: media.name,
		path: media.path,
		url: media.url,
		posterUrl: null,
		target: pathTarget(media.path),
	};
}

/** Сохранённый filePath 0.1 после media.resolve: тот же файл, что и ручной, только не выбранный сейчас. */
export function savedWindowSource(media: WindowMedia): WindowSource {
	return { ...manualWindowSource(media), kind: 'saved', key: JSON.stringify(['saved', media.path]) };
}

export function savedSourceName(savedPath: string): string {
	return baseName(savedPath);
}

/**
 * Подключённый вход. media.input даёт исходный файл (path + url); когда потока нет,
 * inputUrl оставляет постер, чтобы live canvas и пипетка работали хотя бы по кадру.
 */
export function connectedWindowSource(
	port: string,
	media: WindowMedia | null,
	posterUrl: string | null,
	fallbackName: string,
): WindowSource {
	const available = Boolean(media) || Boolean(posterUrl);
	const name = media?.name ?? fallbackName;
	return {
		kind: 'input',
		status: available ? 'ready' : 'unavailable',
		key: JSON.stringify(['input', port, name]),
		name,
		path: media?.path ?? null,
		url: media?.url ?? null,
		posterUrl,
		target: available ? portTarget(port) : null,
	};
}

export type ConnectedWindowMedia = { media: WindowMedia | null; posterUrl: string | null };

/** Исходный файл входа; постер — только когда хозяин не отдал поток. Никогда не отвергает. */
export async function inputWindowMedia(
	host: Pick<PluginWindowHost, 'media' | 'inputUrl'>,
	port: string,
): Promise<ConnectedWindowMedia> {
	let media: WindowMedia | null = null;
	try {
		media = typeof host.media.input === 'function' ? await host.media.input(port) : null;
	} catch {
		media = null;
	}
	if (media?.url) return { media, posterUrl: null };
	let posterUrl: string | null = null;
	try {
		posterUrl = await host.inputUrl(port);
	} catch {
		posterUrl = null;
	}
	return { media, posterUrl };
}

/** Всё, что хук узнал асинхронно; приоритет считает чистая selectWindowSource. */
export type WindowSourceState = {
	manual: WindowMedia | null;
	connected: boolean;
	connectedName: string;
	input: ConnectedWindowMedia | null;
	port: string;
	savedPath: string;
	saved: WindowMedia | null | undefined;
};

/** Ручной выбор → подключённый вход → сохранённый файл → пусто; статусы — loading/unavailable. */
export function selectWindowSource({ manual, connected, connectedName, input, port, savedPath, saved }: WindowSourceState): WindowSource {
	if (manual) return manualWindowSource(manual);
	if (connected) {
		return input
			? connectedWindowSource(port, input.media, input.posterUrl, connectedName)
			: pendingSource('input', JSON.stringify(['input', port, connectedName]), connectedName, portTarget(port), 'loading');
	}
	if (savedPath) {
		const key = JSON.stringify(['saved', savedPath]);
		if (saved === undefined) return pendingSource('saved', key, savedSourceName(savedPath), null, 'loading');
		return saved ? savedWindowSource(saved) : pendingSource('saved', key, savedSourceName(savedPath), null, 'unavailable');
	}
	return IDLE_SOURCE;
}

export type UseWindowSourceArgs = {
	host: PluginWindowHost;
	port: string;
	/** Подключён ли вход с этим портом. */
	connected: boolean;
	/** Имя файла входа (WindowInput.name): смена имени означает другой файл. */
	connectedName?: string;
	/** Сохранённый ручной путь из настроек (filePath 0.1). */
	savedPath?: string;
	/** Расширения системного диалога ручного выбора. */
	extensions: readonly string[];
};

export type UseWindowSourceResult = {
	source: WindowSource;
	/** Ручной выбор на эту сессию (markManual 0.1): перекрывает вход до закрытия окна. */
	pick: () => Promise<WindowMedia | null>;
};

export function useWindowSource({ host, port, connected, connectedName = '', savedPath = '', extensions }: UseWindowSourceArgs): UseWindowSourceResult {
	const [manual, setManual] = useState<WindowMedia | null>(null);
	const [input, setInput] = useState<ConnectedWindowMedia | null>(null);
	const [saved, setSaved] = useState<WindowMedia | null | undefined>(undefined);
	const extensionsRef = useRef(extensions);
	extensionsRef.current = extensions;
	// Идентичность host не должна перезапускать загрузку: эффекты читают его через ref.
	const hostRef = useRef(host);
	hostRef.current = host;

	useEffect(() => {
		if (!connected) {
			setInput(null);
			return;
		}
		let alive = true;
		void inputWindowMedia(hostRef.current, port).then((next) => {
			if (alive) setInput(next);
		});
		return () => {
			alive = false;
		};
	}, [port, connected, connectedName]);

	useEffect(() => {
		setSaved(undefined);
		if (connected || manual || !savedPath) return;
		let alive = true;
		void resolveWindowMedia(hostRef.current, savedPath).then(
			(media) => {
				if (alive) setSaved(media);
			},
			() => {
				if (alive) setSaved(null);
			},
		);
		return () => {
			alive = false;
		};
	}, [connected, manual, savedPath]);

	const source = useMemo<WindowSource>(
		() => selectWindowSource({ manual, connected, connectedName, input, port, savedPath, saved }),
		[manual, connected, input, connectedName, port, saved, savedPath],
	);

	const pick = useCallback(async (): Promise<WindowMedia | null> => {
		const media = await pickWindowMedia(hostRef.current, extensionsRef.current);
		if (media) setManual(media);
		return media;
	}, []);

	return { source, pick };
}

// ── Арифметика вида превью ────────────────────────────────────────────────────
// Перенос src/NODE_WIN/utils/viewTransform.ts 0.1 без изменений: окно плагина не может
// импортировать src/, а формула вписывания и переноса вида должна остаться одной на все
// превью (Keying/Convert/VideoAdjust). src-файл — кандидат на переэкспорт отсюда.

export interface ViewTransform {
	scale: number;
	offsetX: number;
	offsetY: number;
}

export interface ViewSize {
	w: number;
	h: number;
}

interface FitArgs {
	source: ViewSize;
	area: ViewSize;
	/** Поля вокруг кадра, в пикселях области. */
	padding: number;
}

/** Масштаб, при котором кадр целиком помещается в область. */
function fitScale({ source, area, padding }: FitArgs): number {
	return Math.min((area.w - padding) / source.w, (area.h - padding) / source.h);
}

/** Годится ли пара размеров для расчёта: нули дают Infinity и NaN. */
function usable(...sizes: ViewSize[]): boolean {
	return sizes.every((s) => s && s.w > 0 && s.h > 0);
}

/** Вписать кадр целиком и по центру области. `null` — считать не из чего. */
export function fitTransform(args: FitArgs): ViewTransform | null {
	if (!usable(args.source, args.area)) return null;
	const scale = fitScale(args);
	return {
		scale,
		offsetX: (args.area.w - args.source.w * scale) / 2,
		offsetY: (args.area.h - args.source.h * scale) / 2,
	};
}

interface RefitArgs extends FitArgs {
	/** Кадр, на который смотрели до смены, и вид на него. */
	prevSource: ViewSize;
	prevTransform: ViewTransform;
}

/**
 * Пересчитать вид под кадр ДРУГОГО размера, сохранив приближение и точку интереса.
 * Кратность приближения к вписанному (3× от «весь кадр» остаётся 3×) и точка в центре
 * экрана в долях кадра сохраняются. Прошлого кадра не было — обычное вписывание.
 */
export function refitPreservingView(args: RefitArgs): ViewTransform | null {
	const { prevSource, prevTransform, source, area, padding } = args;
	if (!usable(source, area)) return null;
	if (!usable(prevSource) || !(prevTransform.scale > 0)) return fitTransform(args);

	const zoomRatio = prevTransform.scale / fitScale({ source: prevSource, area, padding });
	if (!Number.isFinite(zoomRatio) || zoomRatio <= 0) return fitTransform(args);

	const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
	// Центр области в долях СТАРОГО кадра.
	const nx = clamp01((area.w / 2 - prevTransform.offsetX) / (prevSource.w * prevTransform.scale));
	const ny = clamp01((area.h / 2 - prevTransform.offsetY) / (prevSource.h * prevTransform.scale));

	const scale = fitScale({ source, area, padding }) * zoomRatio;
	return {
		scale,
		// Та же доля нового кадра — в центр области.
		offsetX: area.w / 2 - nx * source.w * scale,
		offsetY: area.h / 2 - ny * source.h * scale,
	};
}
