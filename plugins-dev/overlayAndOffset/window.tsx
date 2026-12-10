// Переносимое окно overlayAndOffset 0.2 — паритет с окном 0.1 (OverlaySettingsModal/Canvas/Panel)
// плюс таймлайн. Только kit/ui, kit/*, WindowProps и host: никаких команд программы, сторов, fs.
//
// - Холст: OverlayCanvas (ручки, поворот, зум/пан, Shift — одна ось), правая панель — OverlayPanel.
// - Источники превью — как 0.1: ручной выбор в сеансе → подключённый вход → сохранённый файл
//   (fgFilePath/bgFilePath). Вход даёт исходный файл через media.input, постер — только запасной.
// - Таймлайн (общий kit/plugin/preview): BG и FG идут синхронно от 0, как их сводит экспорт;
//   FG короче — держится его последний кадр. Мастер — BG-видео, без него — FG-видео.
// - Точный кадр — тем же buildOverlayGraph, что экспорт, на текущем времени (seek у каждого входа).
// - На сайте host «недоступный»: нет потоков и кадров — холст с заглушками, без ошибок.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaInfo, WindowProps } from '../../kit/plugin/contract';
import { storedPathToSave, useWindowSource, type WindowSource } from '../../kit/media/windowMedia';
import { usePreviewQueue } from '../../kit/plugin/usePreviewQueue';
import type { PreviewCellState } from '../../kit/plugin/previewQueue';
import { PreviewTimeline, type PreviewTimelineHandle } from '../../kit/plugin/preview/PreviewTimeline';
import { PreviewToolbar, type PreviewToolbarHandle } from '../../kit/plugin/preview/PreviewToolbar';
import { PreviewStateBadge } from '../../kit/plugin/preview/PreviewStateBadge';
import { Button } from '../../kit/ui/button';
import { Tabs, TabsList, TabsTrigger } from '../../kit/ui/tabs';
import { buildOverlayGraph, getOverlayFormatType } from './graph';
import { OverlayCanvas, type Drawable, type OverlayCanvasHandle } from './OverlayCanvas';
import { OverlayPanel, type PanelSource } from './OverlayPanel';
import { FORMATS, fgTimeAt, fitLayerToFile, overlayCellCount, overlayFrameSpec, previewMediaKind } from './overlayModel';
import {
	defaultOverlaySettings,
	normalizeOverlaySettings,
	transferOverlayFormat,
	type OverlayFormatSettings,
	type OverlaySettings,
	type VideoFormat,
} from './settings';

type Props = WindowProps<Record<string, unknown>>;
type Slot = 'bg' | 'fg';
type Dims = { w: number; h: number };

const BG_PORT = 'inputBG';
const FG_PORT = 'inputFG';
/** Ручной выбор файла превью — список 0.1. */
const MEDIA_EXTENSIONS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp'];
const EMPTY_CELLS: Readonly<Record<number, PreviewCellState>> = {};
const FORMAT_LABEL: Record<VideoFormat, { ru: string; en: string }> = {
	landscape: { ru: 'Горизонтальный', en: 'Landscape' },
	portrait: { ru: 'Вертикальный', en: 'Portrait' },
	square: { ru: 'Квадрат', en: 'Square' },
};

function drawableOf(video: HTMLVideoElement | null, image: HTMLImageElement | null): Drawable | null {
	if (video && video.readyState >= 2 && video.videoWidth > 0) return { source: video, width: video.videoWidth, height: video.videoHeight };
	if (image && image.complete && image.naturalWidth > 0) return { source: image, width: image.naturalWidth, height: image.naturalHeight };
	return null;
}

function finiteDuration(video: HTMLVideoElement | null): number {
	return video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
}

/** Подпись источника в панели: откуда файл и доступен ли он. */
function sourceLabel(source: WindowSource, t: (ru: string, en: string) => string): PanelSource {
	if (source.kind === 'idle') return { name: '', origin: '' };
	if (source.status === 'loading') return { name: source.name, origin: '…' };
	if (source.status === 'unavailable') return { name: source.name, origin: t('нет доступа', 'unavailable') };
	return { name: source.name, origin: source.kind === 'input' ? t('вход', 'input') : t('файл', 'file') };
}

export default function OverlayWindow({ value, onChange, inputs, host, lang }: Props) {
	const settings = normalizeOverlaySettings(value);
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const hostRef = useRef(host);
	hostRef.current = host;
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);

	const [format, setFormat] = useState<VideoFormat>('landscape');
	const [lockAspect, setLockAspect] = useState(true);
	const [justCopied, setJustCopied] = useState(false);
	/** Черновик жеста (перетаскивание, ползунок): в граф пишется только итог. */
	const [draft, setDraft] = useState<{ format: VideoFormat; value: OverlayFormatSettings } | null>(null);
	const effective: OverlaySettings = draft ? { ...settings, [draft.format]: draft.value } : settings;
	const effectiveJson = JSON.stringify(effective);
	const active = effective[format];

	const update = useCallback((next: OverlaySettings) => onChange(next as unknown as Record<string, unknown>), [onChange]);
	const changeActive = useCallback((next: OverlayFormatSettings, final: boolean) => {
		if (!final) {
			setDraft({ format, value: next });
			return;
		}
		setDraft(null);
		// Уход из поля без правки и клик без сдвига — не шаг отмены.
		const current = settingsRef.current[format];
		if ((Object.keys(next) as (keyof OverlayFormatSettings)[]).every((key) => next[key] === current[key])) return;
		update({ ...settingsRef.current, [format]: next });
	}, [format, update]);

	// ── Источники: ручной выбор → вход → сохранённый файл ───────────────────────
	const bgInput = inputs.find((input) => input.port === BG_PORT) ?? null;
	const fgInput = inputs.find((input) => input.port === FG_PORT) ?? null;
	const bgSrc = useWindowSource({ host, port: BG_PORT, connected: !!bgInput, connectedName: bgInput?.name ?? '', savedPath: settings.bgFilePath ?? '', extensions: MEDIA_EXTENSIONS });
	const fgSrc = useWindowSource({ host, port: FG_PORT, connected: !!fgInput, connectedName: fgInput?.name ?? '', savedPath: settings.fgFilePath ?? '', extensions: MEDIA_EXTENSIONS });
	const bg = bgSrc.source;
	const fg = fgSrc.source;
	const bgUrl = bg.url ?? bg.posterUrl;
	const fgUrl = fg.url ?? fg.posterUrl;
	const bgKind = bgUrl ? previewMediaKind(bg.name, !!bg.url, bgInput?.type) : null;
	const fgKind = fgUrl ? previewMediaKind(fg.name, !!fg.url, fgInput?.type) : null;
	const master: Slot | null = bgKind === 'video' ? 'bg' : fgKind === 'video' ? 'fg' : null;

	const bgVideoRef = useRef<HTMLVideoElement>(null);
	const fgVideoRef = useRef<HTMLVideoElement>(null);
	const bgImageRef = useRef<HTMLImageElement>(null);
	const fgImageRef = useRef<HTMLImageElement>(null);
	const canvasRef = useRef<OverlayCanvasHandle>(null);
	const toolbarRef = useRef<PreviewToolbarHandle>(null);
	const timelineRef = useRef<PreviewTimelineHandle>(null);
	const masterRef = useRef(master);
	masterRef.current = master;
	const timeRef = useRef(0);

	const [probes, setProbes] = useState<{ bg: MediaInfo | null; fg: MediaInfo | null }>({ bg: null, fg: null });
	const [dims, setDims] = useState<{ bg: Dims | null; fg: Dims | null }>({ bg: null, fg: null });
	const [durations, setDurations] = useState<{ bg: number; fg: number }>({ bg: 0, fg: 0 });
	const [playing, setPlaying] = useState(false);
	const [message, setMessage] = useState('');

	// Сведения о входе (стороны с учётом поворота, pix_fmt, fps) — только для подключённого порта.
	useEffect(() => {
		let alive = true;
		setProbes((old) => (old.bg ? { ...old, bg: null } : old));
		if (bg.kind === 'input' && bg.status === 'ready') hostRef.current.probe(BG_PORT).then((info) => { if (alive) setProbes((old) => ({ ...old, bg: info })); }).catch(() => {});
		return () => { alive = false; };
	}, [bg.key, bg.kind, bg.status]);
	useEffect(() => {
		let alive = true;
		setProbes((old) => (old.fg ? { ...old, fg: null } : old));
		if (fg.kind === 'input' && fg.status === 'ready') hostRef.current.probe(FG_PORT).then((info) => { if (alive) setProbes((old) => ({ ...old, fg: info })); }).catch(() => {});
		return () => { alive = false; };
	}, [fg.key, fg.kind, fg.status]);

	// Сменился файл слота — прежние размеры и длительность больше не про него.
	useEffect(() => {
		setDims((old) => ({ ...old, bg: null }));
		setDurations((old) => ({ ...old, bg: 0 }));
	}, [bgUrl]);
	useEffect(() => {
		setDims((old) => ({ ...old, fg: null }));
		setDurations((old) => ({ ...old, fg: 0 }));
	}, [fgUrl]);
	useEffect(() => {
		setPlaying(false);
		setMessage('');
		timeRef.current = 0;
	}, [bgUrl, fgUrl]);

	const bgDims: Dims | null = probes.bg && probes.bg.width > 0 && probes.bg.height > 0 ? { w: probes.bg.width, h: probes.bg.height } : dims.bg;
	const fgPixFmt = probes.fg?.pixFmt ?? '';
	const masterDuration = master === 'bg' ? durations.bg || probes.bg?.durationSec || 0 : master === 'fg' ? durations.fg || probes.fg?.durationSec || 0 : 0;
	const fgDuration = fgKind === 'video' ? durations.fg || probes.fg?.durationSec || 0 : 0;
	const fps = (master === 'bg' ? probes.bg?.fps : probes.fg?.fps) || 30;
	const durationRef = useRef(masterDuration);
	durationRef.current = masterDuration;

	// Вкладка формата — по сторонам BG, один раз на файл: экспорт сводит этот BG именно так.
	const autoFormatRef = useRef('');
	useEffect(() => {
		if (!bgDims || autoFormatRef.current === bg.key) return;
		autoFormatRef.current = bg.key;
		setFormat(getOverlayFormatType(bgDims.w, bgDims.h));
	}, [bg.key, bgDims?.w, bgDims?.h]); // eslint-disable-line react-hooks/exhaustive-deps

	// Ручной FG: после загрузки размеров слой подгоняется под файл (handleFgFile 0.1), одной записью.
	const pendingFgRef = useRef<string | null>(null);
	const onSlotDims = (slot: Slot, w: number, h: number) => {
		if (!(w > 0) || !(h > 0)) return;
		setDims((old) => (old[slot]?.w === w && old[slot]?.h === h ? old : { ...old, [slot]: { w, h } }));
		canvasRef.current?.invalidate();
		if (slot === 'fg' && pendingFgRef.current !== null) {
			const stored = pendingFgRef.current;
			pendingFgRef.current = null;
			update({ ...fitLayerToFile(settingsRef.current, w, h), fgFilePath: stored });
		}
	};
	const onSlotError = (slot: Slot) => {
		if (slot === 'fg' && pendingFgRef.current !== null) {
			update({ ...settingsRef.current, fgFilePath: pendingFgRef.current });
			pendingFgRef.current = null;
		}
		setMessage(t('Файл превью не открылся для показа; точный кадр считается рендером.', 'The preview file could not be shown; the accurate frame is still rendered.'));
	};
	const pickFg = async () => {
		const media = await fgSrc.pick();
		if (!media) return;
		const stored = storedPathToSave(media);
		if (media.url) pendingFgRef.current = stored;
		else update({ ...settingsRef.current, fgFilePath: stored });
	};
	const pickBg = async () => {
		const media = await bgSrc.pick();
		if (media) update({ ...settingsRef.current, bgFilePath: storedPathToSave(media) });
	};

	// ── Воспроизведение: мастер играет, второй слой следует за ним ─────────────
	const masterVideo = useCallback((): HTMLVideoElement | null => (masterRef.current === 'bg' ? bgVideoRef.current : masterRef.current === 'fg' ? fgVideoRef.current : null), []);

	useEffect(() => {
		let raf = 0;
		const loop = () => {
			const video = masterVideo();
			const total = finiteDuration(video) || durationRef.current;
			if (video) {
				const time = video.currentTime;
				timeRef.current = time;
				// FG за BG: идёт с тем же временем; после своего конца стоит на последнем кадре.
				const follower = masterRef.current === 'bg' ? fgVideoRef.current : null;
				if (follower && follower.readyState >= 1 && !follower.seeking) {
					const fgTotal = finiteDuration(follower);
					const target = fgTimeAt(time, fgTotal);
					const ended = fgTotal > 0 && time >= fgTotal - 0.05;
					if (!video.paused && !ended) {
						if (follower.paused) follower.play().catch(() => {});
						if (Math.abs(follower.currentTime - time) > 0.25) follower.currentTime = time;
					} else {
						if (!follower.paused) follower.pause();
						if (Math.abs(follower.currentTime - target) > 0.04) follower.currentTime = target;
					}
				}
			}
			toolbarRef.current?.update(timeRef.current, total);
			timelineRef.current?.update(timeRef.current, total);
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(raf);
	}, [masterVideo]);

	const isLive = useCallback(() => {
		const b = bgVideoRef.current;
		const f = fgVideoRef.current;
		return Boolean((b && (!b.paused || b.seeking)) || (f && (!f.paused || f.seeking)));
	}, []);
	const getSource = useCallback((slot: Slot) => (slot === 'bg' ? drawableOf(bgVideoRef.current, bgImageRef.current) : drawableOf(fgVideoRef.current, fgImageRef.current)), []);

	// ── Точный кадр: очередь kit, кадр на текущем времени ─────────────────────────
	const [accurate, setAccurate] = useState(false);
	const bgVideo = bgKind === 'video';
	const fgVideo = fgKind === 'video';
	const filterKey = useMemo(
		() => (bgDims ? buildOverlayGraph({ overlaySettings: effective, bgDims: { width: bgDims.w, height: bgDims.h }, fgPixFmt, offsetBG: false }).videoFilter : ''),
		[effectiveJson, bgDims?.w, bgDims?.h, fgPixFmt], // eslint-disable-line react-hooks/exhaustive-deps
	);
	const graphKey = JSON.stringify([bg.key, fg.key, bgVideo, fgVideo, fgDuration, filterKey]);
	const specAt = useCallback((time: number) => {
		if (!bg.target || !fg.target || !bgDims) return null;
		return overlayFrameSpec({
			settings: effective,
			bgDims: { width: bgDims.w, height: bgDims.h },
			fgPixFmt,
			bg: { target: bg.target, video: bgVideo },
			fg: { target: fg.target, video: fgVideo, duration: fgDuration },
			time,
		});
	}, [graphKey, bg.target, fg.target]); // eslint-disable-line react-hooks/exhaustive-deps
	const specAtRef = useRef(specAt);
	specAtRef.current = specAt;
	// Выключенный точный кадр не должен считать кадры в фоне: ключ очереди замирает, пока режим выключен.
	const frozenKeyRef = useRef(graphKey);
	if (accurate) frozenKeyRef.current = graphKey;
	const queueKey = accurate ? graphKey : frozenKeyRef.current;
	const queue = usePreviewQueue({
		duration: masterDuration,
		cellCount: overlayCellCount(masterDuration),
		graphKey: queueKey,
		render: useCallback(async ({ time, signal }) => {
			if (signal.aborted) return null;
			const spec = specAtRef.current(time);
			return spec ? hostRef.current.frame(spec) : null;
		}, []),
	});
	const requestFrame = queue.requestFrame;
	const accurateRef = useRef(accurate);
	accurateRef.current = accurate;

	const pauseAll = () => {
		bgVideoRef.current?.pause();
		fgVideoRef.current?.pause();
	};
	const toggleAccurate = () => {
		setMessage('');
		if (accurate) {
			setAccurate(false);
			queue.cancel();
			return;
		}
		const at = timeRef.current;
		if (!specAt(at)) {
			setMessage(!bg.target || !fg.target
				? t('Для точного кадра нужны оба файла: BG и FG.', 'The accurate frame needs both BG and FG files.')
				: t('Нет сведений о размерах BG.', 'Background size is unknown.'));
			return;
		}
		setAccurate(true);
		pauseAll();
		requestFrame(at);
	};

	const seekTo = useCallback((ratio: number) => {
		const total = durationRef.current;
		const at = Math.max(0, Math.min(total, ratio * total));
		timeRef.current = at;
		const video = masterVideo();
		if (video) video.currentTime = at;
		canvasRef.current?.invalidate();
		if (accurateRef.current && (!video || video.paused)) requestFrame(at);
	}, [masterVideo, requestFrame]);

	const stepFrame = (direction: -1 | 1) => {
		const video = masterVideo();
		if (!video) return;
		video.pause();
		const at = Math.max(0, Math.min(durationRef.current || Infinity, video.currentTime + direction / fps));
		video.currentTime = at;
		timeRef.current = at;
		if (accurate) requestFrame(at);
	};

	const togglePlay = useCallback(() => {
		const video = masterVideo();
		if (!video) return;
		if (video.paused) video.play().catch(() => setMessage(t('Хозяин не отдал воспроизводимое видео.', 'The host did not provide a playable video.')));
		else video.pause();
	}, [masterVideo]); // eslint-disable-line react-hooks/exhaustive-deps

	const onMasterPause = () => {
		setPlaying(false);
		const at = masterVideo()?.currentTime ?? timeRef.current;
		timeRef.current = at;
		if (accurateRef.current) requestFrame(at);
	};

	// Пробел — пуск/пауза, кроме полей ввода и кнопок (там у пробела своё действие).
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.code !== 'Space') return;
			const element = event.target as HTMLElement | null;
			if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(element?.tagName ?? '') || element?.isContentEditable || element?.getAttribute('role') === 'slider') return;
			if (!masterVideo()) return;
			event.preventDefault();
			togglePlay();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [masterVideo, togglePlay]);

	useEffect(() => {
		if (!justCopied) return;
		const timer = setTimeout(() => setJustCopied(false), 1400);
		return () => clearTimeout(timer);
	}, [justCopied]);

	// ── Что показать ─────────────────────────────────────────────────────────────
	const exportFormat = bgDims ? getOverlayFormatType(bgDims.w, bgDims.h) : null;
	const formatMatches = !exportFormat || exportFormat === format;
	const showAccurate = accurate && !playing && formatMatches && queue.frameState === 'ready' && !!queue.frameUrl;
	const hints = t(
		'Колесо — масштаб · средняя кнопка — панорама · Shift — сдвиг по одной оси · ○ — поворот · двойной клик мимо кадра — вписать',
		'Scroll — zoom · Middle btn — pan · Shift — move along one axis · ○ — rotate · Dbl click outside — fit',
	);
	const status = message
		|| (accurate && !formatMatches && exportFormat ? t(`Точный кадр — во вкладке «${FORMAT_LABEL[exportFormat].ru}»: по ней экспорт сводит этот BG.`, `The accurate frame is shown on the “${FORMAT_LABEL[exportFormat].en}” tab: the export uses it for this BG.`) : '')
		|| (accurate && queue.frameState === 'error' ? t('Хозяин не вернул точный кадр.', 'The host did not return an accurate frame.') : '')
		|| (bg.status === 'unavailable' || fg.status === 'unavailable' ? t('Файл входа недоступен для превью.', 'The input file is unavailable for the preview.') : '')
		|| (!bgInput && !fgInput && bg.kind === 'idle' && fg.kind === 'idle' ? t('Подключите входы BG и FG или выберите файлы превью.', 'Connect BG and FG inputs or pick preview files.') : '')
		|| hints;

	return (
		<div className='flex h-full min-h-[480px] flex-col bg-background text-foreground'>
			<div className='flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2'>
				<Tabs value={format} onValueChange={(next) => { setDraft(null); setFormat(next as VideoFormat); }}>
					<TabsList className='h-8'>
						{FORMATS.map((item) => <TabsTrigger key={item} value={item} className='h-6 px-3 text-xs'>{FORMAT_LABEL[item][lang]}</TabsTrigger>)}
					</TabsList>
				</Tabs>
				<Button
					variant='outline'
					size='sm'
					className='h-8 text-xs'
					title={t(
						`Перенести слой из «${FORMAT_LABEL[format].ru}» в остальные форматы: размер — по короткой стороне кадра, положение — от того же угла или центра`,
						`Copy the layer from “${FORMAT_LABEL[format].en}” to the other formats: size by the short side, position from the same corner or center`,
					)}
					onClick={() => {
						const next = { ...settings };
						for (const item of FORMATS) if (item !== format) next[item] = transferOverlayFormat(settings[format], next[item]);
						update(next);
						setJustCopied(true);
					}}
				>
					{justCopied ? t('✓ Скопировано', '✓ Copied') : t('Копировать во все форматы', 'Copy to all formats')}
				</Button>
			</div>

			<div className='flex min-h-0 flex-1 flex-col md:flex-row'>
				<div className='flex min-h-[360px] min-w-0 flex-1 flex-col bg-muted/30'>
					<div className='relative min-h-[260px] flex-1'>
						<div className='absolute inset-0'>
							<OverlayCanvas
								ref={canvasRef}
								settings={active}
								onChange={changeActive}
								lockAspect={lockAspect}
								bgFit={settings.bgFit ?? 'stretch'}
								getSource={getSource}
								isLive={isLive}
								accurateUrl={showAccurate ? queue.frameUrl : null}
								lang={lang}
							>
								{accurate && (bgUrl || fgUrl) && <PreviewStateBadge state={showAccurate ? 'cached' : 'approx'} lang={lang} />}
							</OverlayCanvas>
						</div>
					</div>
					<PreviewToolbar
						ref={toolbarRef}
						playing={playing}
						onTogglePlay={togglePlay}
						onStepFrame={stepFrame}
						disabled={!master}
						lang={lang}
						progressSlot={<PreviewTimeline ref={timelineRef} duration={masterDuration} cellCount={overlayCellCount(masterDuration)} cellStates={queueKey === graphKey ? queue.cellStates : EMPTY_CELLS} onSeek={seekTo} />}
						rightSlot={<span className='font-mono text-[10px] text-muted-foreground'>{active.bgWidth} × {active.bgHeight}</span>}
						bottomSlot={
							<div className='flex items-center gap-2'>
								<button
									type='button'
									onClick={toggleAccurate}
									className={`shrink-0 cursor-pointer rounded-sm border px-2 py-1 text-[10px] outline-none ${accurate ? 'border-success bg-success/15 font-semibold text-success' : 'border-border bg-background text-muted-foreground hover:text-foreground'}`}
									title={t('Точный кадр ffmpeg для текущих настроек и времени', 'Render the exact ffmpeg composite for the current settings and time')}
								>
									{accurate ? t('🟢 Точный кадр: вкл', '🟢 Accurate frame: on') : t('Точный кадр', 'Accurate frame')}
								</button>
								<span className='min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground'>{status}</span>
							</div>
						}
					/>
				</div>

				<aside className='w-full shrink-0 overflow-y-auto border-t border-border md:w-[300px] md:border-l md:border-t-0'>
					<OverlayPanel
						settings={active}
						onChange={changeActive}
						lockAspect={lockAspect}
						onLockAspect={setLockAspect}
						bgFit={settings.bgFit ?? 'stretch'}
						keepFgAspect={settings.keepFgAspect === true}
						onFit={(next) => update({ ...settings, ...next })}
						fg={sourceLabel(fg, t)}
						bg={sourceLabel(bg, t)}
						onPickFg={() => { void pickFg(); }}
						onPickBg={() => { void pickBg(); }}
						onReset={() => {
							setDraft(null);
							// Сброс — только расположение слоя; файлы превью, кодирование и подгонка фона остаются.
							update({ ...defaultOverlaySettings(), fgFilePath: settings.fgFilePath, bgFilePath: settings.bgFilePath, encode: settings.encode, bgFit: settings.bgFit, keepFgAspect: settings.keepFgAspect });
						}}
						lang={lang}
					/>
				</aside>
			</div>

			{/* Источники кадра холста — скрытые <video>/<img>. Без crossOrigin: холст только рисует
			    кадр (пиксели не читает), а CORS-запрос сорвал бы показ там, где хозяин его не отдаёт. */}
			{bgUrl && bgKind === 'video' && (
				<video
					key={bgUrl}
					ref={bgVideoRef}
					src={bgUrl}
					muted
					playsInline
					preload='auto'
					loop={master === 'bg'}
					className='hidden'
					onLoadedMetadata={(event) => {
						const video = event.currentTarget;
						onSlotDims('bg', video.videoWidth, video.videoHeight);
						setDurations((old) => ({ ...old, bg: finiteDuration(video) }));
					}}
					onLoadedData={() => canvasRef.current?.invalidate()}
					onSeeked={() => canvasRef.current?.invalidate()}
					onPlay={master === 'bg' ? () => setPlaying(true) : undefined}
					onPause={master === 'bg' ? onMasterPause : undefined}
					onError={() => onSlotError('bg')}
				/>
			)}
			{bgUrl && bgKind === 'image' && <img key={bgUrl} ref={bgImageRef} src={bgUrl} alt='' className='hidden' onLoad={(event) => onSlotDims('bg', event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} onError={() => onSlotError('bg')} />}
			{fgUrl && fgKind === 'video' && (
				<video
					key={fgUrl}
					ref={fgVideoRef}
					src={fgUrl}
					muted
					playsInline
					preload='auto'
					loop={master === 'fg'}
					className='hidden'
					onLoadedMetadata={(event) => {
						const video = event.currentTarget;
						onSlotDims('fg', video.videoWidth, video.videoHeight);
						setDurations((old) => ({ ...old, fg: finiteDuration(video) }));
					}}
					onLoadedData={() => canvasRef.current?.invalidate()}
					onSeeked={() => canvasRef.current?.invalidate()}
					onPlay={master === 'fg' ? () => setPlaying(true) : undefined}
					onPause={master === 'fg' ? onMasterPause : undefined}
					onError={() => onSlotError('fg')}
				/>
			)}
			{fgUrl && fgKind === 'image' && <img key={fgUrl} ref={fgImageRef} src={fgUrl} alt='' className='hidden' onLoad={(event) => onSlotDims('fg', event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} onError={() => onSlotError('fg')} />}
		</div>
	);
}
