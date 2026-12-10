// Общая панель управления превью окон плагинов — вид ffSwitch на токенах темы:
// таймлайн (слот), круглая ▶/⏸, шаг по кадру ◀ ▶, время «м:сс / м:сс» моноширинным,
// справа — свой слот (размер кадра и т.п.), ниже — строка кнопок и подсказок.
// Время обновляет родительский RAF через update(time, duration), без React-рендера.

import { forwardRef, useImperativeHandle, useRef, type ReactNode } from 'react';
import { formatPreviewTime } from './timelineModel';

export interface PreviewToolbarHandle {
	update(currentTime: number, duration: number): void;
}

export interface PreviewToolbarProps {
	playing: boolean;
	onTogglePlay: () => void;
	/** Шаг по кадру: есть обработчик — есть кнопки ◀ ▶. */
	onStepFrame?: (direction: -1 | 1) => void;
	/** false — без таймлайна и строки воспроизведения (картинка, звук). По умолчанию — да. */
	showPlayback?: boolean;
	/** Нечего проигрывать — кнопки видны, но неактивны. */
	disabled?: boolean;
	/** Таймлайн над строкой кнопок (обычно PreviewTimeline). */
	progressSlot?: ReactNode;
	/** Правый край строки воспроизведения. */
	rightSlot?: ReactNode;
	/** Строка под воспроизведением: режимы, «Точный кадр», статус. */
	bottomSlot?: ReactNode;
	lang?: 'ru' | 'en';
}

const roundButton =
	'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-muted text-[10px] text-foreground outline-none hover:bg-secondary disabled:cursor-default disabled:opacity-50';
const stepButton =
	'flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-border bg-muted text-[10px] text-muted-foreground outline-none hover:text-foreground disabled:cursor-default disabled:opacity-50';

export const PreviewToolbar = forwardRef<PreviewToolbarHandle, PreviewToolbarProps>(function PreviewToolbar(
	{ playing, onTogglePlay, onStepFrame, showPlayback = true, disabled = false, progressSlot, rightSlot, bottomSlot, lang = 'en' },
	ref,
) {
	const timeRef = useRef<HTMLSpanElement>(null);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	useImperativeHandle(ref, () => ({
		update(currentTime, duration) {
			const element = timeRef.current;
			if (!element) return;
			// Нет длительности (источник сменился, картинка) — пустое время, а не прежнее.
			const text = duration > 0 ? `${formatPreviewTime(currentTime)} / ${formatPreviewTime(duration)}` : '0:00 / 0:00';
			if (element.textContent !== text) element.textContent = text;
		},
	}), []);
	return (
		<div className='flex shrink-0 flex-col justify-center gap-1.5 border-t border-border bg-background px-3 py-2'>
			{showPlayback && (
				<>
					{progressSlot}
					<div className='flex items-center gap-2'>
						<button type='button' aria-label={playing ? t('Пауза', 'Pause') : t('Воспроизвести', 'Play')} disabled={disabled} onClick={onTogglePlay} className={roundButton}>
							{playing ? '⏸' : '▶'}
						</button>
						{onStepFrame && (
							<>
								<button type='button' title={t('Предыдущий кадр', 'Previous frame')} aria-label={t('Предыдущий кадр', 'Previous frame')} disabled={disabled} onClick={() => onStepFrame(-1)} className={stepButton}>◀</button>
								<button type='button' title={t('Следующий кадр', 'Next frame')} aria-label={t('Следующий кадр', 'Next frame')} disabled={disabled} onClick={() => onStepFrame(1)} className={stepButton}>▶</button>
							</>
						)}
						<span ref={timeRef} className='font-mono text-[11px] text-muted-foreground'>0:00 / 0:00</span>
						<span className='flex-1' />
						{rightSlot}
					</div>
				</>
			)}
			{bottomSlot}
		</div>
	);
});
