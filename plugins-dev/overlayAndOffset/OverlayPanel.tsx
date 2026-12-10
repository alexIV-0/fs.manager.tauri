// Правая панель окна overlayAndOffset 0.2 — разделы OverlaySettingsPanel 0.1 на kit/ui:
// файлы превью, размер кадра BG, пресеты положения 3×3 (с подсветкой текущего; Shift + клик —
// слой на весь кадр от точки пресета, пояснение текстом под кнопками), X/Y,
// «Сохранять пропорции», W/H, поворот, «Сохранять пропорции FG»; «Слой BG» — фон другой
// пропорции «как есть» или «под формат»; внизу — сброс настроек.

import { useState, type ReactNode } from 'react';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { NumberInput } from '../../kit/ui/number-input';
import { Separator } from '../../kit/ui/separator';
import { Slider } from '../../kit/ui/slider';
import { PRESETS, PRESET_NAMES, activePreset, applyPreset, fillFromPreset, resizeLayer, type PresetId } from './overlayModel';
import type { BgFit, OverlayFormatSettings } from './settings';

function SectionLabel({ children }: { children: ReactNode }) {
	return <div className='mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground'>{children}</div>;
}

/** Ползунок: по ходу — черновик (`final = false`), отпустили — запись в настройки. */
function SliderField({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number, final: boolean) => void }) {
	return (
		<div className='flex flex-col gap-2'>
			<div className='flex items-center justify-between gap-2 text-xs text-muted-foreground'>
				<span>{label}</span>
				<NumberInput value={value} min={min} max={max} decimals={step < 1 ? 2 : 0} allowEmpty={false} onCommit={(next) => next !== null && onChange(next, true)} className='h-7 w-24 shrink-0 bg-background font-mono text-xs text-foreground' inputClassName='px-1.5 text-right' />
			</div>
			<Slider value={[Math.min(max, Math.max(min, value))]} min={min} max={max} step={step} onValueChange={(values) => onChange(values[0] ?? value, false)} onValueCommit={(values) => onChange(values[0] ?? value, true)} />
		</div>
	);
}

function FileButton({ label, name, origin, title, onClick }: { label: string; name: string; origin: string; title: string; onClick: () => void }) {
	return (
		<button type='button' title={title} onClick={onClick} className='flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm border border-border bg-background px-2 py-1.5 text-left text-xs text-foreground outline-none hover:bg-muted'>
			<span className='shrink-0 font-medium text-muted-foreground'>{label}</span>
			<span className='min-w-0 flex-1 truncate'>{name}</span>
			{origin && <span className='shrink-0 text-[10px] text-muted-foreground'>{origin}</span>}
		</button>
	);
}

export type PanelSource = { name: string; origin: string };

export function OverlayPanel({ settings, onChange, lockAspect, onLockAspect, bgFit, keepFgAspect, onFit, fg, bg, onPickFg, onPickBg, onReset, lang }: {
	settings: OverlayFormatSettings;
	/** Фон другой пропорции: как есть или обрезать под формат (общая настройка всех форматов). */
	bgFit: BgFit;
	keepFgAspect: boolean;
	onFit: (next: { bgFit: BgFit; keepFgAspect: boolean }) => void;
	/** `final = false` — черновик по ходу ползунка; в настройки пишется только итог. */
	onChange: (next: OverlayFormatSettings, final: boolean) => void;
	lockAspect: boolean;
	onLockAspect: (value: boolean) => void;
	fg: PanelSource;
	bg: PanelSource;
	onPickFg: () => void;
	onPickBg: () => void;
	onReset: () => void;
	lang: 'ru' | 'en';
}) {
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const { bgWidth, bgHeight, posX, posY, scaleW, scaleH, rotation } = settings;
	// Нажатая кнопка — для подсветки, когда слой стоит сразу в нескольких точках (activePreset).
	const [pressed, setPressed] = useState<PresetId | null>(null);
	const current = activePreset(settings, pressed);
	const fileTitle = t('Выбрать файл для предпросмотра (в обработку не идёт)', 'Pick a preview file (not used for processing)');

	return (
		<div className='flex flex-col'>
			<div className='px-4 pb-3 pt-4'>
				<SectionLabel>{t('Файлы превью', 'Preview files')}</SectionLabel>
				<div className='flex flex-col gap-1'>
					<FileButton label='FG' name={fg.name || t('Выбрать передний план…', 'Set foreground…')} origin={fg.origin} title={fileTitle} onClick={onPickFg} />
					<FileButton label='BG' name={bg.name || t('Выбрать фон…', 'Set background…')} origin={bg.origin} title={fileTitle} onClick={onPickBg} />
				</div>
			</div>
			<Separator />
			<div className='px-4 py-3'>
				<SectionLabel>{t('Размер кадра BG', 'BG canvas size')}</SectionLabel>
				<div className='flex items-center gap-1'>
					<NumberInput value={bgWidth} min={1} allowEmpty={false} aria-label='BG width' onCommit={(next) => next !== null && onChange({ ...settings, bgWidth: Math.max(1, Math.round(next)) }, true)} className='h-8 min-w-0 flex-1 bg-background font-mono text-xs text-foreground' inputClassName='px-1 text-center' />
					<span className='shrink-0 text-xs text-muted-foreground'>×</span>
					<NumberInput value={bgHeight} min={1} allowEmpty={false} aria-label='BG height' onCommit={(next) => next !== null && onChange({ ...settings, bgHeight: Math.max(1, Math.round(next)) }, true)} className='h-8 min-w-0 flex-1 bg-background font-mono text-xs text-foreground' inputClassName='px-1 text-center' />
				</div>
			</div>
			<Separator />
			<div className='px-4 py-3'>
				<SectionLabel>{t('Положение', 'Position preset')}</SectionLabel>
				{/* Клик — слой в точку; Shift + клик — слой на весь кадр от этой точки (fillFromPreset). */}
				<div className='grid grid-cols-3 gap-1'>
					{PRESETS.map(([id, symbol]) => (
						<button
							key={id}
							type='button'
							aria-label={PRESET_NAMES[id][lang]}
							onClick={(e) => {
								setPressed(id);
								onChange(e.shiftKey ? fillFromPreset(id, settings) : applyPreset(id, settings), true);
							}}
							className={`flex h-[30px] cursor-pointer select-none items-center justify-center rounded-sm border text-base outline-none ${current === id ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'}`}
						>
							{symbol}
						</button>
					))}
				</div>
				<div className='mt-2 text-[11px] leading-snug text-muted-foreground'>
					{t('Клик — поставить FG в точку, размер не меняется. Shift + клик — заполнить FG весь кадр от этой точки: пропорции сохраняются, лишнее уходит за край, поворот сбрасывается.', 'Click — move FG to the point, size unchanged. Shift + click — fill the whole frame with FG from this point: aspect is kept, the excess goes off the edge, rotation is reset.')}
				</div>
			</div>
			<Separator />
			<div className='flex flex-col gap-4 px-4 py-3'>
				<SectionLabel>{t('Слой FG', 'FG transform')}</SectionLabel>
				<SliderField label='X' value={posX} min={-bgWidth} max={bgWidth * 2} step={0.01} onChange={(next, final) => onChange({ ...settings, posX: next }, final)} />
				<SliderField label='Y' value={posY} min={-bgHeight} max={bgHeight * 2} step={0.01} onChange={(next, final) => onChange({ ...settings, posY: next }, final)} />
				<label className='flex cursor-pointer items-center gap-2 text-xs text-muted-foreground'>
					<Checkbox checked={lockAspect} onCheckedChange={(checked) => onLockAspect(checked === true)} />
					{t('Сохранять пропорции', 'Lock aspect')}
				</label>
				<SliderField label='W' value={scaleW} min={1} max={Math.max(1, bgWidth * 3)} step={1} onChange={(next, final) => onChange(resizeLayer(settings, 'w', next, lockAspect), final)} />
				<SliderField label='H' value={scaleH} min={1} max={Math.max(1, bgHeight * 3)} step={1} onChange={(next, final) => onChange(resizeLayer(settings, 'h', next, lockAspect), final)} />
				<SliderField label={t('Поворот°', 'Rotation°')} value={rotation} min={-180} max={180} step={0.1} onChange={(next, final) => onChange({ ...settings, rotation: next }, final)} />
				{/* Пропорции слоя на фоне другой пропорции, чем формат (graph.ts). При «Под формат» — всегда. */}
				<div className='flex flex-col gap-1'>
					<label
						className={`flex items-center gap-2 text-xs text-muted-foreground ${bgFit === 'crop' ? 'opacity-60' : 'cursor-pointer'}`}
						title={bgFit === 'crop'
							? t('С фоном «Под формат» пропорции слоя сохраняются всегда', 'Always kept when the background is fitted to the format')
							: t('Если пропорции фона отличаются от формата, слой не искажается', 'Keeps the layer undistorted when the background aspect differs from the format')}
					>
						<Checkbox checked={bgFit === 'crop' || keepFgAspect} disabled={bgFit === 'crop'} onCheckedChange={(checked) => onFit({ bgFit, keepFgAspect: checked === true })} />
						{t('Сохранять пропорции FG', 'Keep FG aspect')}
					</label>
					{bgFit !== 'crop' && !keepFgAspect && (
						<div className='text-[11px] leading-snug text-muted-foreground'>{t('Выключено: на фоне другой пропорции ширина и высота слоя тянутся отдельно — как у версии 0.1, слой может исказиться.', 'Off: on a background of another aspect width and height scale separately, as in 0.1 — the layer may be distorted.')}</div>
					)}
				</div>
			</div>
			<Separator />
			<div className='flex flex-col gap-2 px-4 py-3'>
				<SectionLabel>{t('Слой BG', 'BG transform')}</SectionLabel>
				<div className='grid grid-cols-2 gap-1'>
					{([
						['stretch', t('Как есть', 'As is')],
						['crop', t('Под формат', 'Fit to format')],
					] as const).map(([value, label]) => (
						<button
							key={value}
							type='button'
							onClick={() => value !== bgFit && onFit({ bgFit: value, keepFgAspect })}
							className={`flex h-[30px] cursor-pointer select-none items-center justify-center rounded-sm border text-xs outline-none ${bgFit === value ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'}`}
						>
							{label}
						</button>
					))}
				</div>
				<div className='text-[11px] leading-snug text-muted-foreground'>
					{bgFit === 'crop'
						? t('Фон обрезается по центру до пропорций формата и заполняет кадр целиком: лишнее уходит за края — у более широкого фона бока, у более узкого верх и низ.', 'The background is center-cropped to the format aspect and fills the whole frame: the excess goes off the edges.')
						: t('Фон не меняется. Если его пропорции отличаются от формата, слой переносится на него.', 'The background is kept as is. If its aspect differs from the format, the layer is mapped onto it.')}
				</div>
			</div>
			<Separator />
			<div className='px-4 py-3'>
				<Button variant='ghost' size='sm' className='w-full' onClick={onReset}>{t('Сбросить настройки', 'Reset settings')}</Button>
			</div>
		</div>
	);
}
