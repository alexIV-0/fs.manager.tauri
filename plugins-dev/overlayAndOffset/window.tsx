// Переносимое окно overlayAndOffset 0.2. Только kit/ui, WindowProps и host:
// никаких команд программы, сторов, fs или прямых импортов React-хозяина.

import { useEffect, useRef, useState } from 'react';
import type { WindowProps } from '../../kit/plugin/contract';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { NumberInput } from '../../kit/ui/number-input';
import { Slider } from '../../kit/ui/slider';
import { Tabs, TabsList, TabsTrigger } from '../../kit/ui/tabs';
import { buildOverlayGraph } from './graph';
import { defaultOverlaySettings, normalizeOverlaySettings, transferOverlayFormat, type OverlayFormatSettings, type OverlaySettings, type VideoFormat } from './settings';

const FORMATS: VideoFormat[] = ['landscape', 'portrait', 'square'];
const PRESETS = [
	['tl', '↖'], ['tc', '↑'], ['tr', '↗'],
	['ml', '←'], ['cc', '+'], ['mr', '→'],
	['bl', '↙'], ['bc', '↓'], ['br', '↘'],
] as const;

type Preset = (typeof PRESETS)[number][0];
type Props = WindowProps<Record<string, unknown>>;

const round2 = (value: number): number => parseFloat(value.toFixed(2));

function applyPreset(id: Preset, s: OverlayFormatSettings): OverlayFormatSettings {
	let posX = s.posX;
	let posY = s.posY;
	if (id.includes('l')) posX = 0;
	if (id.includes('r')) posX = s.bgWidth - s.scaleW;
	if (id === 'tc' || id === 'cc' || id === 'bc') posX = (s.bgWidth - s.scaleW) / 2;
	if (id.startsWith('t')) posY = 0;
	if (id.startsWith('b')) posY = s.bgHeight - s.scaleH;
	if (id === 'ml' || id === 'cc' || id === 'mr') posY = (s.bgHeight - s.scaleH) / 2;
	return { ...s, posX: round2(posX), posY: round2(posY) };
}

function NumberField({ label, value, onChange, min = 0, max, decimals = 0 }: { label: string; value: number; onChange: (value: number) => void; min?: number | null; max?: number; decimals?: number }) {
	return (
		<label className='flex min-w-0 flex-col gap-1 text-xs text-muted-foreground'>
			{label}
			<NumberInput value={value} min={min} max={max} decimals={decimals} allowEmpty={false} onCommit={(next) => next !== null && onChange(next)} className='h-8 bg-background text-foreground' />
		</label>
	);
}

function SliderField({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
	return (
		<div className='flex flex-col gap-2'>
			<div className='flex items-center justify-between gap-2 text-xs text-muted-foreground'>
				<span>{label}</span>
				<NumberInput value={value} min={min} max={max} decimals={step < 1 ? 2 : 0} allowEmpty={false} onCommit={(next) => next !== null && onChange(next)} autoSize className='h-7 bg-background text-foreground' />
			</div>
			<Slider value={[value]} min={min} max={max} step={step} onValueChange={(values) => onChange(values[0] ?? value)} />
		</div>
	);
}

export default function OverlayWindow({ value, onChange, inputs, host, lang }: Props) {
	const settings = normalizeOverlaySettings(value);
	const [format, setFormat] = useState<VideoFormat>('landscape');
	const [lockAspect, setLockAspect] = useState(true);
	const [urls, setUrls] = useState<{ bg: string | null; fg: string | null }>({ bg: null, fg: null });
	const [accurateUrl, setAccurateUrl] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [message, setMessage] = useState('');
	const previewRef = useRef<HTMLDivElement>(null);
	const dragRef = useRef<{ x: number; y: number; posX: number; posY: number; rect: DOMRect } | null>(null);
	const active = settings[format];
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const inputKey = inputs.map((input) => `${input.port}:${input.name ?? ''}`).join('|');

	useEffect(() => {
		let alive = true;
		setUrls({ bg: null, fg: null });
		Promise.all([host.inputUrl('inputBG'), host.inputUrl('inputFG')]).then(([bg, fg]) => {
			if (alive) setUrls({ bg, fg });
		});
		return () => {
			alive = false;
		};
	}, [host, inputKey]);

	const update = (next: OverlaySettings) => {
		setAccurateUrl(null);
		setMessage('');
		onChange(next as unknown as Record<string, unknown>);
	};
	const updateActive = (patch: Partial<OverlayFormatSettings>) => update({ ...settings, [format]: { ...active, ...patch } });
	const changeWidth = (width: number) => {
		const scaleW = Math.max(1, Math.round(width));
		if (lockAspect && active.scaleW > 0) updateActive({ scaleW, scaleH: Math.max(1, Math.round(scaleW * (active.scaleH / active.scaleW))) });
		else updateActive({ scaleW });
	};
	const changeHeight = (height: number) => {
		const scaleH = Math.max(1, Math.round(height));
		if (lockAspect && active.scaleH > 0) updateActive({ scaleH, scaleW: Math.max(1, Math.round(scaleH * (active.scaleW / active.scaleH))) });
		else updateActive({ scaleH });
	};

	const renderAccurate = async () => {
		setLoading(true);
		setMessage('');
		try {
			const [bg, fg] = await Promise.all([host.probe('inputBG'), host.probe('inputFG')]);
			if (!bg || bg.width <= 0 || bg.height <= 0) {
				setMessage(t('Нет сведений о фоновом входе.', 'Background input is not available.'));
				return;
			}
			const graph = buildOverlayGraph({ overlaySettings: settings, bgDims: { width: bg.width, height: bg.height }, fgPixFmt: fg?.pixFmt ?? '', offsetBG: false });
			const url = await host.frame({
				inputs: [{ port: 'inputBG', seek: 0 }, { port: 'inputFG', seek: 0 }],
				filterGraph: graph.videoFilter,
				complex: true,
				outLabel: graph.outLabel,
				time: 0,
				maxDim: 1280,
			});
			if (url) setAccurateUrl(url);
			else setMessage(t('Хозяин пока не умеет рисовать точный кадр.', 'The host cannot render an accurate frame yet.'));
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className='flex h-full min-h-[480px] flex-col bg-background text-foreground'>
			<div className='flex items-center justify-between gap-3 border-b border-border px-4 py-3'>
				<Tabs value={format} onValueChange={(next) => { setFormat(next as VideoFormat); setAccurateUrl(null); setMessage(''); }}>
					<TabsList className='h-8'>
						{FORMATS.map((item) => <TabsTrigger key={item} value={item} className='h-6 px-3 text-xs'>{item}</TabsTrigger>)}
					</TabsList>
				</Tabs>
				<Button variant='outline' size='sm' onClick={() => {
					const next = { ...settings };
					for (const item of FORMATS) if (item !== format) next[item] = transferOverlayFormat(active, next[item]);
					update(next);
				}}>{t('Копировать во все форматы', 'Copy to all formats')}</Button>
			</div>

			<div className='flex min-h-0 flex-1 flex-col md:flex-row'>
				<div className='flex min-h-0 flex-1 flex-col gap-3 p-4'>
					<div ref={previewRef} className='relative mx-auto flex w-full max-w-3xl items-center justify-center overflow-hidden rounded-md border border-border bg-muted' style={{ aspectRatio: `${active.bgWidth} / ${active.bgHeight}` }}>
						{accurateUrl ? <img src={accurateUrl} alt='' className='absolute inset-0 h-full w-full object-contain' /> : (
							<>
								{urls.bg ? <img src={urls.bg} alt='' className='absolute inset-0 h-full w-full object-contain' /> : <span className='text-sm text-muted-foreground'>BG</span>}
								<button
									type='button'
									className='absolute cursor-move border-0 bg-transparent p-0 outline-1 outline-primary'
									style={{
										left: `${(active.posX / active.bgWidth) * 100}%`,
										top: `${(active.posY / active.bgHeight) * 100}%`,
										width: `${(active.scaleW / active.bgWidth) * 100}%`,
										height: `${(active.scaleH / active.bgHeight) * 100}%`,
										transform: `rotate(${active.rotation}deg)`,
									}}
									onPointerDown={(event) => {
										const rect = previewRef.current?.getBoundingClientRect();
										if (!rect) return;
										event.currentTarget.setPointerCapture(event.pointerId);
										dragRef.current = { x: event.clientX, y: event.clientY, posX: active.posX, posY: active.posY, rect };
									}}
									onPointerMove={(event) => {
										const drag = dragRef.current;
										if (!drag) return;
										updateActive({
											posX: round2(drag.posX + ((event.clientX - drag.x) / drag.rect.width) * active.bgWidth),
											posY: round2(drag.posY + ((event.clientY - drag.y) / drag.rect.height) * active.bgHeight),
										});
									}}
									onPointerUp={() => { dragRef.current = null; }}
								>
									{urls.fg ? <img src={urls.fg} alt='FG' className='h-full w-full object-fill' draggable={false} /> : <span className='flex h-full w-full items-center justify-center bg-secondary text-xs text-secondary-foreground'>FG</span>}
								</button>
							</>
						)}
					</div>
					<div className='flex items-center justify-center gap-3'>
						<Button variant='secondary' size='sm' disabled={loading} onClick={renderAccurate}>{loading ? t('Рендер…', 'Rendering…') : t('Точный кадр', 'Accurate frame')}</Button>
						<span className='text-center text-xs text-muted-foreground'>{message || (inputs.length ? t('Перетащите слой или измените числа.', 'Drag the layer or edit the values.') : t('Подключите входы BG и FG.', 'Connect BG and FG inputs.'))}</span>
					</div>
				</div>

				<div className='flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-t border-border p-4 md:w-80 md:border-l md:border-t-0'>
					<div className='grid grid-cols-2 gap-2'>
						<NumberField label='BG width' value={active.bgWidth} min={1} onChange={(bgWidth) => updateActive({ bgWidth })} />
						<NumberField label='BG height' value={active.bgHeight} min={1} onChange={(bgHeight) => updateActive({ bgHeight })} />
					</div>
					<div>
						<div className='mb-2 text-xs text-muted-foreground'>{t('Положение', 'Position')}</div>
						<div className='grid grid-cols-3 gap-1'>
							{PRESETS.map(([id, symbol]) => <Button key={id} type='button' variant='outline' size='sm' className='h-8 px-0 text-base' onClick={() => updateActive(applyPreset(id, active))}>{symbol}</Button>)}
						</div>
					</div>
					<SliderField label='X' value={active.posX} min={-active.bgWidth} max={active.bgWidth * 2} step={0.01} onChange={(posX) => updateActive({ posX })} />
					<SliderField label='Y' value={active.posY} min={-active.bgHeight} max={active.bgHeight * 2} step={0.01} onChange={(posY) => updateActive({ posY })} />
					<label className='flex items-center gap-2 text-xs text-muted-foreground'>
						<Checkbox checked={lockAspect} onCheckedChange={(checked) => setLockAspect(checked === true)} />
						{t('Сохранять пропорции', 'Lock aspect')}
					</label>
					<SliderField label='W' value={active.scaleW} min={1} max={Math.max(1, active.bgWidth * 3)} step={1} onChange={changeWidth} />
					<SliderField label='H' value={active.scaleH} min={1} max={Math.max(1, active.bgHeight * 3)} step={1} onChange={changeHeight} />
					<SliderField label={t('Поворот°', 'Rotation°')} value={active.rotation} min={-180} max={180} step={0.1} onChange={(rotation) => updateActive({ rotation })} />
					<Button variant='ghost' size='sm' onClick={() => update(defaultOverlaySettings())}>{t('Сбросить настройки', 'Reset settings')}</Button>
				</div>
			</div>
		</div>
	);
}
