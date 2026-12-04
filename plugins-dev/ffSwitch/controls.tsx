// Контролы ffSwitch 0.2: перенос VideoAdjustPanel 0.1 (File & Format, FG Layer, BG Layer)
// плюс прежний EncodeSettingsPanel из шапки ноды. Файлы выбираются только через переданные
// media.pick-действия окна; аппаратный энкодер показывается лишь после host.hardware и
// выбирается той же pickHwEncoder, что исполнение.

import type { ReactNode } from 'react';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { Input } from '../../kit/ui/input';
import { NumberInput } from '../../kit/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../kit/ui/select';
import { Separator } from '../../kit/ui/separator';
import { Slider } from '../../kit/ui/slider';
import {
	ENCODE_CONTAINERS,
	VIDEO_CODECS,
	VIDEO_PRESETS,
	alphaAvailable,
	defaultEncodeSettings,
	pixFmtsFor,
	videoCodecsForContainer,
	type EncodeSettings,
	type VideoCodecId,
} from '../../kit/media/ffmpegCaps';
import { HW_DEFAULT_BITRATE_MBPS, type HwCaps } from '../../kit/media/hwEncode';
import { videoAdjustHardwareView, type VideoAdjustSettings } from './settings';

function SectionLabel({ children }: { children: ReactNode }) { return <div className='mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground'>{children}</div>; }
function Hint({ children }: { children: ReactNode }) { return <p className='mb-2 text-xs leading-relaxed text-muted-foreground'>// {children}</p>; }
function Row({ label, children }: { label: string; children: ReactNode }) { return <label className='mb-2 flex items-center gap-2 text-xs text-muted-foreground'><span className='w-24 shrink-0'>{label}</span><span className='min-w-0 flex-1'>{children}</span></label>; }
function CheckRow({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) { return <label className='mb-2 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground'><Checkbox checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />{label}</label>; }
function Num({ value, onChange, min = 0, max, step = 1, disabled }: { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; disabled?: boolean }) { return <NumberInput value={value} min={min} max={max} step={step} decimals={step < 1 ? 2 : 0} disabled={disabled} allowEmpty={false} onCommit={(next) => next !== null && onChange(next)} className='h-8 bg-background text-xs' />; }
function SliderRow({ label, value, onChange, min, max, step }: { label: string; value: number; onChange: (value: number) => void; min: number; max: number; step: number }) { return <div className='mb-3'><div className='mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground'><span>{label}</span><NumberInput value={value} min={min} max={max} step={step} decimals={step < 1 ? 2 : 0} allowEmpty={false} onCommit={(next) => next !== null && onChange(next)} autoSize className='h-7 bg-background text-xs' /></div><Slider value={[value]} min={min} max={max} step={step} onValueChange={(values) => onChange(values[0] ?? value)} /></div>; }
function Choice<T extends string>({ value, options, onChange, labels, disabled }: { value: T; options: readonly T[]; onChange: (value: T) => void; labels?: Record<string, string>; disabled?: boolean }) { return <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next as T)}><SelectTrigger className='h-8 bg-background text-xs'><SelectValue /></SelectTrigger><SelectContent>{options.map((option) => <SelectItem key={option} value={option} className='font-mono text-xs'>{labels?.[option] ?? option}</SelectItem>)}</SelectContent></Select>; }
function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) { return <Row label={label}><div className='flex gap-2'><Input type='color' aria-label={label} value={value || '#000000'} onChange={(event) => onChange(event.target.value)} className='h-8 w-12 p-1' /><Input value={value} aria-label={`${label} hex`} onChange={(event) => onChange(event.target.value)} className='h-8 font-mono text-xs' /></div></Row>; }
function fileBasename(path: string): string { return path.split(/[/\\]/).pop() ?? path; }

const CODEC_LABELS: Record<string, string> = { h264: 'H.264', h265: 'H.265', vp9: 'VP9', av1: 'AV1', prores: 'ProRes', dnxhd: 'DNxHD', hap: 'Hap', hap_q: 'Hap Q', copy: 'Copy' };
type Lang = 'ru' | 'en';

/** Прежний EncodeSettingsPanel из шапки ноды 0.1: те же контролы, условия и подсказки. */
function EncodePanel({ value, onChange, hwCaps, lang }: { value: EncodeSettings; onChange: (value: EncodeSettings) => void; hwCaps: HwCaps | null; lang: Lang }) {
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const codecs = videoCodecsForContainer(value.container).filter((codec) => codec !== 'copy');
	const caps = VIDEO_CODECS[value.codec];
	// Альфа — не «ещё один pix_fmt», а отдельный вопрос: ProRes 4444, Hap Alpha или yuva420p.
	const canAlpha = alphaAvailable(value.container, value.codec);
	const wantAlpha = canAlpha && !!value.alpha;
	const formats = pixFmtsFor(value.codec, wantAlpha);
	// Энкодер показываем только когда проба машины его нашла: иначе «ускорить» нечестно.
	const hardware = videoAdjustHardwareView(value, hwCaps);
	const hwEnc = hardware.encoder;
	const hwOn = hardware.enabled;
	return <section><SectionLabel>Output encoding</SectionLabel>
		<Row label='container'><Choice value={value.container} options={ENCODE_CONTAINERS} labels={Object.fromEntries(ENCODE_CONTAINERS.map((container) => [container, container === 'original' ? t('original (как у источника)', 'original (same as source)') : container.toUpperCase()]))} onChange={(container) => { const next = videoCodecsForContainer(container).filter((codec) => codec !== 'copy'); onChange({ ...value, container, codec: next.some((codec) => codec === value.codec) ? value.codec : next[0] ?? 'h264' }); }} /></Row>
		<Row label='codec'><Choice value={value.codec} options={codecs} labels={CODEC_LABELS} onChange={(codec) => onChange({ ...value, codec: codec as VideoCodecId })} /></Row>
		{caps?.preset && <Row label='preset'><Choice value={value.preset} options={VIDEO_PRESETS} onChange={(preset) => onChange({ ...value, preset })} /></Row>}
		{caps?.quality === 'crf' && <><Row label='crf'><Num value={value.crf} min={0} max={51} onChange={(crf) => onChange({ ...value, crf })} /></Row><Hint>{t('0 = без потерь, 51 = худшее качество', '0 = lossless, 51 = worst')}</Hint></>}
		{canAlpha && <><CheckRow label={t('alpha (прозрачность)', 'alpha (transparency)')} checked={wantAlpha} onChange={(alpha) => onChange({ ...value, alpha })} /><Hint>{value.codec === 'hap' ? t('Hap Alpha; Hap Q альфу не несёт', 'Hap Alpha; Hap Q carries no alpha') : value.codec === 'prores' ? t('ProRes 4444 (профиль 4444 вместо HQ)', 'ProRes 4444 (4444 profile instead of HQ)') : 'yuva420p'}</Hint></>}
		{value.codec === 'hap_q' && <Hint>{t('Hap Q без альфы; нужна прозрачность → codec Hap', 'Hap Q has no alpha; choose codec Hap for transparency')}</Hint>}
		{formats.length > 0 && <Row label='pix_fmt'><Choice value={formats.includes(value.pixFmt) ? value.pixFmt : formats[0]} options={formats} onChange={(pixFmt) => onChange({ ...value, pixFmt })} /></Row>}
		{hwEnc && <>
			<CheckRow label={t(`аппаратный энкод (${hwEnc.backend})`, `hardware encoder (${hwEnc.backend})`)} checked={hwOn} onChange={(hw) => onChange({ ...value, hw })} />
			<Hint>{hwOn ? `${hwEnc.id}; ${t('выигрыш от 2+ параллельных ffmpeg, на одном файле его нет', 'benefit starts with 2+ parallel ffmpeg jobs')}` : t('GPU-энкод: та же скорость, но CPU свободен под другие задачи', 'GPU encoding: same speed, CPU stays free for other jobs')}</Hint>
			{hwOn && <Hint>{t('на машине без железа шаг кодируется на CPU; вес файла будет другим', 'a machine without hardware encodes on CPU; file size will differ')}</Hint>}
			{hardware.showBitrate && <><Row label={t('hw битрейт, Мбит/с', 'hw bitrate, Mbit/s')}><Num value={value.hwBitrateMbps ?? HW_DEFAULT_BITRATE_MBPS} min={1} max={200} onChange={(hwBitrateMbps) => onChange({ ...value, hwBitrateMbps })} /></Row><Hint>{t('у этого энкодера нет crf — качество задаётся битрейтом', 'this encoder has no CRF; quality is set by bitrate')}</Hint></>}
			{hardware.pixFmtWarning && <Hint>{t('hw-энкод идёт только в yuv420p; при другом pix_fmt рендер уйдёт на CPU', 'hardware encoding requires yuv420p; another pix_fmt renders on CPU')}</Hint>}
		</>}
	</section>;
}

export function VideoAdjustPanel({ settings, onChange, bgConnected, fgFileName, bgFileName, onFgFile, onBgFile, hwCaps, lang }: {
	settings: VideoAdjustSettings;
	onChange: (settings: VideoAdjustSettings) => void;
	/** Эффективный BG есть (ручной или вход) — тогда выбора цвета не показываем, как 0.1. */
	bgConnected: boolean;
	fgFileName: string;
	bgFileName: string;
	onFgFile: () => void;
	onBgFile: () => void;
	hwCaps: HwCaps | null;
	lang: Lang;
}) {
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const fg = settings.fg;
	const bg = settings.bg;
	const shadow = fg.shadow;
	const [fw, fh] = settings.finalFormat;
	return <div className='flex flex-col gap-4'>
		<section><SectionLabel>File &amp; Format</SectionLabel>
			<Button type='button' variant='outline' size='sm' className='mb-2 h-8 w-full justify-start truncate px-2 text-xs' title={t('Выбрать FG видео для превью', 'Choose an FG video for the preview')} aria-label='Select FG file' onClick={onFgFile}>FG: {fgFileName ? fileBasename(fgFileName) : 'Select FG file…'}</Button>
			<CheckRow label='Use FG as Background' checked={settings.useFgAsBg} onChange={(useFgAsBg) => onChange({ ...settings, useFgAsBg })} />
			<Button type='button' variant='outline' size='sm' disabled={settings.useFgAsBg} className='mb-2 h-8 w-full justify-start truncate px-2 text-xs' title={settings.useFgAsBg ? t('Отключён: используется FG-файл', 'Disabled: the FG file is used') : t('Выбрать BG видео для превью', 'Choose a BG video for the preview')} aria-label='Select BG file' onClick={onBgFile}>BG: {settings.useFgAsBg ? '← same as FG' : bgFileName ? fileBasename(bgFileName) : 'Select BG file…'}</Button>
			{!settings.useFgAsBg && !bgConnected && <ColorRow label='BG Color' value={settings.bgColor} onChange={(bgColor) => onChange({ ...settings, bgColor })} />}
			<CheckRow label='Auto (opposite format)' checked={settings.autoFormat} onChange={(autoFormat) => onChange({ ...settings, autoFormat })} />
			<p className='mb-1 text-xs text-muted-foreground'>Final Format (px){settings.autoFormat ? ' — auto' : ''}</p>
			<div className='grid grid-cols-2 gap-2'><Row label='Width'><Num value={fw} min={1} disabled={settings.autoFormat} onChange={(width) => onChange({ ...settings, finalFormat: [width, fh] })} /></Row><Row label='Height'><Num value={fh} min={1} disabled={settings.autoFormat} onChange={(height) => onChange({ ...settings, finalFormat: [fw, height] })} /></Row></div>
		</section><Separator />
		<section><SectionLabel>FG Layer</SectionLabel>
			<SliderRow label='Copies' value={fg.copies} min={1} max={5} step={1} onChange={(copies) => onChange({ ...settings, fg: { ...fg, copies: Math.round(copies) } })} />
			<SliderRow label='Fill %' value={fg.fitPercent} min={0} max={100} step={1} onChange={(fitPercent) => onChange({ ...settings, fg: { ...fg, fitPercent: Math.round(fitPercent) } })} />
			<p className='-mt-2 mb-3 text-xs text-muted-foreground'>0 = fit (bars visible) · 100 = fill (crop)</p><Separator className='mb-3' />
			<p className='mb-1.5 text-xs text-muted-foreground'>{t('Тень', 'Drop Shadow')}</p>
			<CheckRow label='Enable Shadow' checked={shadow.enabled} onChange={(enabled) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, enabled } } })} />
			{shadow.enabled && <><SliderRow label='Blur (px)' value={shadow.blur} min={0} max={60} step={1} onChange={(blur) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, blur } } })} /><SliderRow label='Spread (px)' value={shadow.spread ?? 0} min={0} max={200} step={1} onChange={(spread) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, spread: Math.round(spread) } } })} /><p className='-mt-2 mb-3 text-xs text-muted-foreground'>{t('раздувает тень во все стороны · с Blur 0 и нулевым смещением = цветная рамка', 'expands the shadow in every direction · with Blur 0 and zero offset = a colored frame')}</p><SliderRow label='Offset X' value={shadow.offsetX} min={-100} max={100} step={1} onChange={(offsetX) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, offsetX: Math.round(offsetX) } } })} /><SliderRow label='Offset Y' value={shadow.offsetY} min={-100} max={100} step={1} onChange={(offsetY) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, offsetY: Math.round(offsetY) } } })} /><SliderRow label='Opacity' value={shadow.opacity} min={0} max={1} step={0.01} onChange={(opacity) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, opacity: parseFloat(opacity.toFixed(2)) } } })} /><ColorRow label='Color' value={shadow.color} onChange={(color) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, color } } })} /></>}
		</section><Separator />
		<section><SectionLabel>BG Layer</SectionLabel>
			<SliderRow label='Copies' value={bg.copies} min={1} max={5} step={1} onChange={(copies) => onChange({ ...settings, bg: { ...bg, copies: Math.round(copies) } })} />
			<Separator className='my-2' />
			<p className='mb-1.5 text-xs text-muted-foreground'>{t('Коррекция', 'Adjustments')}</p>
			<SliderRow label='Blur (px)' value={bg.adjust.blur} min={0} max={50} step={0.5} onChange={(blur) => onChange({ ...settings, bg: { ...bg, adjust: { ...bg.adjust, blur } } })} />
			<SliderRow label='Brightness' value={bg.adjust.brightness} min={-1} max={1} step={0.01} onChange={(brightness) => onChange({ ...settings, bg: { ...bg, adjust: { ...bg.adjust, brightness: parseFloat(brightness.toFixed(2)) } } })} />
			<SliderRow label='Contrast' value={bg.adjust.contrast} min={0} max={3} step={0.01} onChange={(contrast) => onChange({ ...settings, bg: { ...bg, adjust: { ...bg.adjust, contrast: parseFloat(contrast.toFixed(2)) } } })} />
			<SliderRow label='Saturation' value={bg.adjust.saturation} min={0} max={3} step={0.01} onChange={(saturation) => onChange({ ...settings, bg: { ...bg, adjust: { ...bg.adjust, saturation: parseFloat(saturation.toFixed(2)) } } })} />
			<CheckRow label='Horizontal Flip' checked={bg.adjust.hFlip} onChange={(hFlip) => onChange({ ...settings, bg: { ...bg, adjust: { ...bg.adjust, hFlip } } })} />
		</section><Separator />
		<EncodePanel value={settings.encode} hwCaps={hwCaps} lang={lang} onChange={(encode) => onChange({ ...settings, encode })} />
		<Button variant='ghost' size='sm' onClick={() => onChange({ ...settings, encode: defaultEncodeSettings() })}>{t('Вернуть кодирование по умолчанию', 'Reset encoding')}</Button>
	</div>;
}
