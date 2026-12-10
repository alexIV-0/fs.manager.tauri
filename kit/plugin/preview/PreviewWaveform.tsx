// Вейвформа всей дорожки под общим таймлайном (PreviewTimeline → children): клик —
// перенос времени и сброс участка, перетаскивание — выбор участка для прослушивания,
// на участке — кнопки «▶ Orig» / «▶ Filtered». Перенос TimelineWave convertFile_v2.
//
// Отдельный файл: wavesurfer попадает только в окна, которые его рисуют. Цвета wavesurfer
// задаются строкой — берём их из переменных темы у живого элемента (themeColor) и ставим
// через setOptions, не пересоздавая wavesurfer (пересоздание заново декодирует файл).

import { useEffect, useMemo, useRef, useState } from 'react';
import { useWavesurfer } from '@wavesurfer/react';
import RegionsPlugin from 'wavesurfer.js/plugins/regions';
import { themeColor } from './themeColor';

type Region = { start: number; end: number };
type AudioMode = 'original' | 'processed';

export interface PreviewWaveformProps {
	url: string;
	duration: number;
	onSeek: (ratio: number) => void;
	/** Выбор участка: {start, end} в секундах или null при сбросе. */
	onRegion?: (region: Region | null) => void;
	/** Какой режим участка играет сейчас — подсветка кнопки. */
	audioMode?: AudioMode;
	/** Кнопки на участке; без обработчика их нет. */
	onPlayMode?: (mode: AudioMode) => void;
	height?: number;
	lang?: 'ru' | 'en';
}

// До первого чтения темы — нейтральные цвета; затем setOptions из переменных темы.
const FALLBACK = { wave: 'rgba(128,128,128,0.35)', progress: 'rgba(128,128,128,0.7)', cursor: 'rgba(128,128,128,1)', region: 'rgba(128,128,128,0.18)' };

export function PreviewWaveform({ url, duration, onSeek, onRegion, audioMode, onPlayMode, height = 36, lang = 'en' }: PreviewWaveformProps) {
	const ref = useRef<HTMLDivElement>(null);
	const regions = useMemo(() => RegionsPlugin.create(), []);
	const plugins = useMemo(() => [regions], [regions]);
	const [region, setRegion] = useState<Region | null>(null);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const { wavesurfer } = useWavesurfer({
		container: ref,
		url,
		height,
		waveColor: FALLBACK.wave,
		progressColor: FALLBACK.progress,
		cursorColor: FALLBACK.cursor,
		cursorWidth: 1,
		barWidth: 1,
		barGap: 0,
		interact: true,
		normalize: true,
		plugins,
	});

	useEffect(() => {
		if (!wavesurfer) return;
		const element = ref.current;
		wavesurfer.setOptions({
			waveColor: themeColor(element, 'muted-foreground', FALLBACK.wave, 0.35),
			progressColor: themeColor(element, 'muted-foreground', FALLBACK.progress, 0.7),
			cursorColor: themeColor(element, 'primary', FALLBACK.cursor),
		});
	}, [wavesurfer]);

	// Клик → перенос бегунка + сброс участка; перетаскивание → выбор участка.
	useEffect(() => {
		if (!wavesurfer) return;
		const disableDrag = regions.enableDragSelection({ color: themeColor(ref.current, 'primary', FALLBACK.region, 0.18) });
		const onCreated = (created: { id: string; start: number; end: number }) => {
			regions.getRegions().forEach((other) => { if (other.id !== created.id) other.remove(); });
			const next = { start: created.start, end: created.end };
			setRegion(next);
			onRegion?.(next);
		};
		const onUpdated = (updated: { start: number; end: number }) => {
			const next = { start: updated.start, end: updated.end };
			setRegion(next);
			onRegion?.(next);
		};
		const onRemoved = () => {
			if (regions.getRegions().length > 0) return;
			setRegion(null);
			onRegion?.(null);
		};
		const onInteraction = (newTime: number) => {
			const total = duration > 0 ? duration : wavesurfer.getDuration();
			if (total > 0) onSeek(Math.max(0, Math.min(1, newTime / total)));
			regions.clearRegions();
			setRegion(null);
			onRegion?.(null);
		};
		const offCreated = regions.on('region-created', onCreated);
		const offUpdated = regions.on('region-updated', onUpdated);
		const offRemoved = regions.on('region-removed', onRemoved);
		const offInteraction = wavesurfer.on('interaction', onInteraction);
		return () => {
			disableDrag?.();
			offCreated();
			offUpdated();
			offRemoved();
			offInteraction();
		};
	}, [wavesurfer, regions, duration, onSeek, onRegion]);

	const left = region && duration > 0 ? (region.start / duration) * 100 : 0;
	const width = region && duration > 0 ? Math.max(0, ((region.end - region.start) / duration) * 100) : 0;
	const modeButton = (mode: AudioMode, label: string, title: string) => (
		<button
			type='button'
			title={title}
			onClick={(event) => { event.stopPropagation(); onPlayMode?.(mode); }}
			className={`cursor-pointer whitespace-nowrap rounded-sm border px-1.5 py-px text-[9px] outline-none ${audioMode === mode ? 'border-success bg-success/15 text-success' : 'border-border bg-background/85 text-muted-foreground hover:text-foreground'}`}
		>
			{label}
		</button>
	);

	return (
		<div className='relative mt-1 w-full'>
			<div ref={ref} className='w-full cursor-pointer opacity-90' />
			{region && duration > 0 && (
				<>
					{/* Полоса под участком — диапазон проигрывания. */}
					<div className='pointer-events-none absolute bottom-0 h-[3px] bg-success' style={{ left: `${left}%`, width: `${width}%` }} />
					{onPlayMode && (
						<div className='absolute top-px z-[5] flex -translate-x-1/2 gap-[3px]' style={{ left: `${left + width / 2}%` }}>
							{modeButton('original', '▶ Orig', t('Проиграть оригинал участка', 'Play the original segment'))}
							{modeButton('processed', '▶ Filtered', t('Проиграть участок с аудио-фильтрами', 'Play the segment with audio filters'))}
						</div>
					)}
				</>
			)}
		</div>
	);
}
