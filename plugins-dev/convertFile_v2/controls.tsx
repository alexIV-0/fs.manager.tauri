// Панель ConvertPanel 0.1: прежние секции и фильтры, ручной файл, кнопки форматов,
// LUT picker через host.media и hardware через host.hardware + pickHwEncoder.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PluginWindowHost } from '../../kit/plugin/contract';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { Input } from '../../kit/ui/input';
import { NumberInput } from '../../kit/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../kit/ui/select';
import { Separator } from '../../kit/ui/separator';
import { Slider } from '../../kit/ui/slider';
import { alphaAvailable, pixFmtsFor, videoCodecsForContainer } from '../../kit/media/ffmpegCaps';
import { HW_DEFAULT_BITRATE_MBPS, pickHwEncoder, type HwCaps } from '../../kit/media/hwEncode';
import {
	AUDIO_BITRATES,
	AUDIO_CODEC_LIST,
	AUDIO_CODECS_FOR_EXT,
	AUDIO_FILTER_LABELS,
	AUDIO_SAMPLE_RATES,
	DEFAULT_AUDIO_CODEC_FOR_EXT,
	IMAGE_FILTER_LABELS,
	PIXEL_FORMATS,
	VIDEO_FILTER_LABELS,
	VIDEO_PRESETS,
	defaultAudioFilter,
	defaultVideoFilter,
	type AudioConvertSettings,
	type AudioFilterItem,
	type AudioFilterType,
	type ConvertOutputMode,
	type ConvertSettings,
	type FrameSettings,
	type ImageFilterItem,
	type VideoFilterItem,
	type VideoFilterType,
} from './settings';
import { convertExtensionGroups, convertSettingsForExtension, pickConvertLut } from './windowModel';

const PRESET_CODECS = new Set(['h264', 'h265', 'av1']);
const CRF_CODECS = new Set(['h264', 'h265', 'vp9', 'av1']);
const crfMax = (codec: string) => codec === 'vp9' ? 63 : 51;
const round = (value: number, digits = 2) => parseFloat(value.toFixed(digits));

export function SectionLabel({ children }: { children: ReactNode }) {
	return <div className='mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground'>{children}</div>;
}
function ParamRow({ label, children }: { label: string; children: ReactNode }) {
	return <div className='mb-2 flex items-center gap-2 text-xs text-muted-foreground'><span className='w-20 shrink-0'>{label}</span><span className='min-w-0 flex-1'>{children}</span></div>;
}
function StyledSelect<T extends string | number>({ value, onChange, options, getLabel, disabled }: { value: T; onChange: (value: T) => void; options: readonly T[]; getLabel?: (value: T) => string; disabled?: boolean }) {
	return <Select value={String(value)} disabled={disabled} onValueChange={(raw) => { const found = options.find((item) => String(item) === raw); if (found !== undefined) onChange(found); }}>
		<SelectTrigger className='h-8 bg-background text-xs'><SelectValue /></SelectTrigger>
		<SelectContent>{options.map((item) => <SelectItem key={String(item)} value={String(item)} className='text-xs'>{getLabel?.(item) ?? String(item)}</SelectItem>)}</SelectContent>
	</Select>;
}
function NumberField({ label, value, min, max, step = 1, onChange, disabled }: { label?: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void; disabled?: boolean }) {
	const input = <NumberInput value={value} min={min} max={max} step={step} decimals={step < 1 ? 3 : 0} disabled={disabled} allowEmpty={false} onCommit={(next) => next !== null && onChange(next)} className='h-8 bg-background text-xs' />;
	return label ? <ParamRow label={label}>{input}</ParamRow> : input;
}
export function SliderField({ label, value, min, max, step, onChange, noClamp = false }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void; noClamp?: boolean }) {
	return <div className='mb-3 flex flex-col gap-1.5'>
		<div className='flex items-center justify-between gap-2 text-xs text-muted-foreground'><span>{label}</span><NumberInput value={value} min={noClamp ? -1e9 : min} max={noClamp ? 1e9 : max} step={step} decimals={step < 1 ? 3 : 0} allowEmpty={false} onCommit={(next) => next !== null && onChange(next)} autoSize className='h-7 bg-background text-xs' /></div>
		<Slider value={[value]} min={min} max={max} step={step} onValueChange={(values) => onChange(values[0] ?? value)} />
	</div>;
}
function CheckLine({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
	return <label className='mb-2 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground'><Checkbox checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />{label}</label>;
}
function PillButton({ active = false, onClick, children, disabled }: { active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
	return <Button type='button' variant={active ? 'secondary' : 'outline'} size='sm' disabled={disabled} onClick={onClick} className='h-7 px-2 text-xs'>{children}</Button>;
}
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
	return <ParamRow label={label}><div className='flex items-center gap-2'><Input aria-label={label} type='color' value={value || '#000000'} onChange={(event) => onChange(event.target.value)} className='h-8 w-12 cursor-pointer p-1' /><Input aria-label={`${label} hex`} value={value} onChange={(event) => onChange(event.target.value)} className='h-8 font-mono text-xs' /></div></ParamRow>;
}
function FilterShell({ title, enabled, onToggle, onRemove, children }: { title: string; enabled: boolean; onToggle: () => void; onRemove: () => void; children: ReactNode }) {
	return <section className='mb-2 overflow-hidden rounded-md border border-border bg-muted/30'>
		<div className='flex items-center gap-2 px-2 py-1.5'><Checkbox checked={enabled} onCheckedChange={onToggle} /><span className='flex-1 text-xs font-medium'>{title}</span><Button type='button' variant='ghost' size='sm' className='h-6 px-2 text-xs' onClick={onRemove} aria-label={`Remove ${title}`}>×</Button></div>
		{enabled && <div className='border-t border-border px-3 py-2'>{children}</div>}
	</section>;
}

function FrameBlock({ frame, onChange }: { frame: FrameSettings; onChange: (frame: FrameSettings) => void }) {
	const autoAspect = frame.width === 0 || frame.height === 0;
	return <section className='mb-3 rounded-md border border-border p-2'>
		<ParamRow label='Frame size'><div className='flex gap-1'><PillButton active={frame.mode === 'original'} onClick={() => onChange({ ...frame, mode: 'original' })}>Original</PillButton><PillButton active={frame.mode === 'fixed'} onClick={() => onChange({ ...frame, mode: 'fixed' })}>Fixed size</PillButton></div></ParamRow>
		{frame.mode === 'fixed' && <>
			<div className='mb-2 flex gap-1'>{([{ label: '16:9', w: 1920, h: 1080 }, { label: '9:16', w: 1080, h: 1920 }, { label: '1:1', w: 1080, h: 1080 }] as const).map((preset) => <PillButton key={preset.label} onClick={() => onChange({ ...frame, width: preset.w, height: preset.h })}>{preset.label}</PillButton>)}</div>
			<div className='grid grid-cols-2 gap-2'><NumberField label='W (0 auto)' value={frame.width} min={0} max={9999} onChange={(width) => onChange({ ...frame, width })} /><NumberField label='H (0 auto)' value={frame.height} min={0} max={9999} onChange={(height) => onChange({ ...frame, height })} /></div>
			<CheckLine label='Preserve proportions (0 = auto side)' checked={autoAspect} onChange={(next) => onChange(next ? { ...frame, width: 0, height: 0 } : { ...frame, width: frame.width || 1920, height: frame.height || 1080 })} />
		</>}
	</section>;
}

function VideoFilterBlock({ filter, onChange, onRemove, host }: { filter: VideoFilterItem; onChange: (filter: VideoFilterItem) => void; onRemove: () => void; host: PluginWindowHost }) {
	const enabled = filter.enabled !== false;
	let body: ReactNode = null;
	if (enabled) switch (filter.type) {
		case 'scale': body = <>
			<ParamRow label='Mode'><StyledSelect value={filter.mode} onChange={(mode) => onChange({ ...filter, mode })} options={['original', 'pct', 'fixed'] as const} getLabel={(m) => m === 'original' ? 'Original' : m === 'pct' ? 'Percentage' : 'Fixed size'} /></ParamRow>
			{filter.mode !== 'original' && <>
				{filter.mode === 'pct' ? <SliderField label='Width %' value={filter.widthPct} min={1} max={400} step={1} onChange={(widthPct) => onChange({ ...filter, widthPct: Math.round(widthPct) })} /> : <NumberField label='Width px' value={filter.fixedW} min={1} max={7680} onChange={(fixedW) => onChange({ ...filter, fixedW })} />}
				{!filter.lockAspect && (filter.mode === 'pct' ? <SliderField label='Height %' value={filter.heightPct} min={1} max={400} step={1} onChange={(heightPct) => onChange({ ...filter, heightPct: Math.round(heightPct) })} /> : <NumberField label='Height px' value={filter.fixedH} min={1} max={7680} onChange={(fixedH) => onChange({ ...filter, fixedH })} />)}
				<CheckLine label='Lock aspect ratio' checked={filter.lockAspect} onChange={(lockAspect) => onChange({ ...filter, lockAspect })} />
			</>}
		</>; break;
		case 'crop': body = <>
			<ParamRow label='Unit'><StyledSelect value={filter.unit} onChange={(unit) => onChange({ ...filter, unit })} options={['pct', 'px'] as const} getLabel={(u) => u === 'pct' ? 'Percentage' : 'Pixels'} /></ParamRow>
			{(['x', 'y', 'w', 'h'] as const).map((key) => <SliderField key={key} label={`${key.toUpperCase()} ${filter.unit === 'pct' ? '%' : 'px'}`} value={filter[key]} min={0} max={filter.unit === 'pct' ? 100 : 7680} step={filter.unit === 'pct' ? 0.1 : 1} onChange={(value) => onChange({ ...filter, [key]: value })} />)}
		</>; break;
		case 'blur': body = <SliderField label='Sigma' value={filter.sigma} min={0} max={40} step={0.5} onChange={(sigma) => onChange({ ...filter, sigma: round(sigma, 1) })} />; break;
		case 'deinterlace': body = <ParamRow label='Algorithm'><StyledSelect value={filter.mode} onChange={(mode) => onChange({ ...filter, mode })} options={['yadif', 'bwdif'] as const} getLabel={(m) => m === 'yadif' ? 'YADIF' : 'BWDIF (better quality)'} /></ParamRow>; break;
		case 'eq': body = <><SliderField label='Brightness' value={filter.brightness} min={-1} max={1} step={0.01} onChange={(brightness) => onChange({ ...filter, brightness: round(brightness, 3) })} /><SliderField label='Contrast' value={filter.contrast} min={0} max={3} step={0.01} onChange={(contrast) => onChange({ ...filter, contrast: round(contrast, 3) })} /><SliderField label='Saturation' value={filter.saturation} min={0} max={3} step={0.01} onChange={(saturation) => onChange({ ...filter, saturation: round(saturation, 3) })} /><SliderField label='Gamma' value={filter.gamma} min={0.1} max={10} step={0.01} onChange={(gamma) => onChange({ ...filter, gamma: round(gamma, 3) })} /></>; break;
		case 'hflip': case 'vflip': body = null; break;
		case 'fps': body = <><SliderField label='FPS' value={filter.value} min={1} max={120} step={0.5} onChange={(value) => onChange({ ...filter, value: round(value) })} /><CheckLine label='Smooth (motion interpolation)' checked={!!filter.smooth} onChange={(smooth) => onChange({ ...filter, smooth })} /></>; break;
		case 'unsharp': {
			const method = filter.method ?? 'cas';
			body = <><ParamRow label='Method'><StyledSelect value={method} onChange={(next) => onChange({ ...filter, method: next })} options={['cas', 'unsharp'] as const} getLabel={(m) => m === 'cas' ? 'CAS (adaptive)' : 'Unsharp mask'} /></ParamRow>{method === 'cas' ? <SliderField label='Strength' value={filter.strength ?? 0.4} min={0} max={1} step={0.05} onChange={(strength) => onChange({ ...filter, strength: round(strength) })} /> : <><SliderField label='Amount' value={filter.lumaAmount} min={-10} max={10} step={0.1} noClamp onChange={(lumaAmount) => onChange({ ...filter, lumaAmount: round(lumaAmount) })} /><SliderField label='Size (px)' value={filter.lumaSize} min={1} max={23} step={2} onChange={(lumaSize) => onChange({ ...filter, lumaSize: Math.round(lumaSize) })} /></>}</>;
			break;
		}
		case 'denoise': body = <><ParamRow label='Method'><StyledSelect value={filter.method ?? 'hqdn3d'} onChange={(method) => onChange({ ...filter, method })} options={['hqdn3d', 'fftdnoiz', 'nlmeans', 'atadenoise'] as const} getLabel={(m) => (m === 'hqdn3d' ? 'hqdn3d (light/fast)' : m === 'fftdnoiz' ? 'fftdnoiz (balanced)' : m === 'nlmeans' ? 'nlmeans (max, slow)' : 'atadenoise (static cam)')} /></ParamRow><SliderField label='Strength' value={filter.strength} min={0} max={10} step={0.5} onChange={(strength) => onChange({ ...filter, strength: round(strength, 1) })} /></>; break;
		case 'pixfmt': body = <ParamRow label='Format'><StyledSelect value={filter.value} onChange={(value) => onChange({ ...filter, value })} options={PIXEL_FORMATS} /></ParamRow>; break;
		case 'rotate': body = <ParamRow label='Angle'><StyledSelect value={filter.angle} onChange={(angle) => onChange({ ...filter, angle })} options={[0, 90, 180, 270] as const} getLabel={(a) => `${a}°`} /></ParamRow>; break;
		case 'position': body = <><p className='mb-2 text-xs italic text-muted-foreground'>Position the source inside the Frame canvas. Values outside 0–100 push the source past the frame edges.</p><SliderField label='X  (0 = left · 50 = center · 100 = right)' value={filter.xPct} min={-100} max={200} step={0.5} noClamp onChange={(xPct) => onChange({ ...filter, xPct: round(xPct, 1) })} /><SliderField label='Y  (0 = top · 50 = center · 100 = bottom)' value={filter.yPct} min={-100} max={200} step={0.5} noClamp onChange={(yPct) => onChange({ ...filter, yPct: round(yPct, 1) })} /></>; break;
		case 'hue': body = <><SliderField label='Hue (°)' value={filter.degrees} min={-180} max={180} step={1} onChange={(degrees) => onChange({ ...filter, degrees: Math.round(degrees) })} /><SliderField label='Saturation' value={filter.saturation} min={0} max={3} step={0.05} onChange={(saturation) => onChange({ ...filter, saturation: round(saturation) })} /></>; break;
		case 'curves': body = <ParamRow label='Preset'><StyledSelect value={filter.preset} onChange={(preset) => onChange({ ...filter, preset })} options={['none', 'increase_contrast', 'linear_contrast', 'medium_contrast', 'strong_contrast', 'vintage', 'cross_process', 'negative', 'color_negative', 'darker', 'lighter']} /></ParamRow>; break;
		case 'colormix': body = <ParamRow label='Preset'><StyledSelect value={filter.preset} onChange={(preset) => onChange({ ...filter, preset })} options={['grayscale', 'sepia', 'swapRB'] as const} getLabel={(p) => (p === 'grayscale' ? 'Grayscale (b/w)' : p === 'sepia' ? 'Sepia' : 'Swap R↔B')} /></ParamRow>; break;
		case 'colorbalance': body = <>{([['rs', 'Shadows R'], ['gs', 'Shadows G'], ['bs', 'Shadows B'], ['rm', 'Mids R'], ['gm', 'Mids G'], ['bm', 'Mids B'], ['rh', 'Highs R'], ['gh', 'Highs G'], ['bh', 'Highs B']] as const).map(([key, label]) => <SliderField key={key} label={label} value={filter[key]} min={-1} max={1} step={0.05} noClamp onChange={(value) => onChange({ ...filter, [key]: round(value) })} />)}</>; break;
		case 'lut3d': body = <ParamRow label='.cube path'><div className='flex items-center gap-2'><Button type='button' size='sm' variant='outline' className='h-8 shrink-0 px-2 text-xs' onClick={async () => { const file = await pickConvertLut(host); if (file) onChange({ ...filter, file }); }}>{filter.file ? 'Change .cube' : 'Select .cube…'}</Button><Input aria-label='LUT path' value={filter.file} onChange={(event) => onChange({ ...filter, file: event.target.value })} placeholder='/path/to/look.cube' className='h-8 font-mono text-xs' /></div></ParamRow>; break;
		case 'vignette': body = <SliderField label='Amount' value={filter.amount} min={0} max={100} step={1} onChange={(amount) => onChange({ ...filter, amount: Math.round(amount) })} />; break;
		case 'opacity': body = <><p className='mb-2 text-xs text-muted-foreground'>Multiplies alpha (100 = opaque) for PNG/TIFF/WebP and alpha-capable video codecs.</p><SliderField label='Opacity (%)' value={filter.alpha} min={0} max={100} step={1} onChange={(alpha) => onChange({ ...filter, alpha: Math.round(alpha) })} /></>; break;
		case 'deband': body = <SliderField label='Strength' value={filter.strength} min={1} max={50} step={1} onChange={(strength) => onChange({ ...filter, strength: Math.round(strength) })} />; break;
		case 'cleanup': body = <><CheckLine label='Deblock (macroblock artifacts)' checked={filter.deblock} onChange={(deblock) => onChange({ ...filter, deblock })} /><CheckLine label='Chroma denoise' checked={filter.chromaNr} onChange={(chromaNr) => onChange({ ...filter, chromaNr })} /></>; break;
		case 'bgcolor': body = <ColorField label='Color' value={filter.color} onChange={(color) => onChange({ ...filter, color })} />; break;
	}
	return <FilterShell title={VIDEO_FILTER_LABELS[filter.type] ?? filter.type} enabled={enabled} onToggle={() => onChange({ ...filter, enabled: !enabled } as VideoFilterItem)} onRemove={onRemove}>{body}</FilterShell>;
}

function AudioFilterBlock({ filter, onChange, onRemove }: { filter: AudioFilterItem; onChange: (filter: AudioFilterItem) => void; onRemove: () => void }) {
	const enabled = filter.enabled !== false;
	let body: ReactNode = null;
	if (enabled) switch (filter.type) {
		case 'loudnorm': body = <><SliderField label='Target LUFS' value={filter.target} min={-70} max={0} step={0.5} noClamp onChange={(target) => onChange({ ...filter, target: round(target, 1) })} /><SliderField label='Range LU' value={filter.range} min={1} max={20} step={0.5} onChange={(range) => onChange({ ...filter, range: round(range, 1) })} /><SliderField label='True Peak' value={filter.tp} min={-9} max={0} step={0.5} onChange={(tp) => onChange({ ...filter, tp: round(tp, 1) })} /></>; break;
		case 'volume': body = <SliderField label='Volume dB' value={filter.db} min={-40} max={40} step={0.5} noClamp onChange={(db) => onChange({ ...filter, db: round(db, 1) })} />; break;
		case 'highpass': body = <SliderField label='Freq Hz' value={filter.freq} min={10} max={2000} step={10} onChange={(freq) => onChange({ ...filter, freq: Math.round(freq) })} />; break;
		case 'lowpass': body = <SliderField label='Freq Hz' value={filter.freq} min={1000} max={20000} step={100} onChange={(freq) => onChange({ ...filter, freq: Math.round(freq) })} />; break;
		case 'acompressor': body = <><SliderField label='Threshold dB' value={filter.threshold} min={-60} max={0} step={1} onChange={(threshold) => onChange({ ...filter, threshold: Math.round(threshold) })} /><SliderField label='Ratio' value={filter.ratio} min={1} max={20} step={0.5} onChange={(ratio) => onChange({ ...filter, ratio: round(ratio, 1) })} /></>; break;
		case 'alimiter': body = <SliderField label='Limit dB' value={filter.limitDb} min={-12} max={0} step={0.5} noClamp onChange={(limitDb) => onChange({ ...filter, limitDb: round(limitDb, 1) })} />; break;
		case 'agate': body = <SliderField label='Threshold dB' value={filter.thresholdDb} min={-80} max={0} step={1} onChange={(thresholdDb) => onChange({ ...filter, thresholdDb: Math.round(thresholdDb) })} />; break;
		case 'afftdn': body = <SliderField label='Noise floor dB' value={filter.noiseFloor} min={-80} max={-10} step={1} onChange={(noiseFloor) => onChange({ ...filter, noiseFloor: Math.round(noiseFloor) })} />; break;
		case 'speechnorm': body = <SliderField label='Peak' value={filter.peak} min={0.1} max={1} step={0.05} onChange={(peak) => onChange({ ...filter, peak: round(peak) })} />; break;
		case 'dynaudnorm': body = <SliderField label='Strength' value={filter.strength} min={0} max={100} step={1} onChange={(strength) => onChange({ ...filter, strength: Math.round(strength) })} />; break;
		case 'equalizer': body = <><SliderField label='Freq Hz' value={filter.freq} min={20} max={20000} step={10} onChange={(freq) => onChange({ ...filter, freq: Math.round(freq) })} /><SliderField label='Gain dB' value={filter.gain} min={-20} max={20} step={0.5} noClamp onChange={(gain) => onChange({ ...filter, gain: round(gain, 1) })} /></>; break;
		case 'rubberband': body = <><SliderField label='Tempo' value={filter.tempo} min={0.5} max={2} step={0.01} onChange={(tempo) => onChange({ ...filter, tempo: round(tempo) })} /><SliderField label='Pitch' value={filter.pitch} min={0.5} max={2} step={0.01} onChange={(pitch) => onChange({ ...filter, pitch: round(pitch) })} /></>; break;
		case 'atempo': body = <SliderField label='Speed' value={filter.factor} min={0.5} max={2} step={0.05} onChange={(factor) => onChange({ ...filter, factor: round(factor) })} />; break;
	}
	return <FilterShell title={AUDIO_FILTER_LABELS[filter.type] ?? filter.type} enabled={enabled} onToggle={() => onChange({ ...filter, enabled: !enabled } as AudioFilterItem)} onRemove={onRemove}>{body}</FilterShell>;
}

function AddFilter<T extends string>({ labels, onAdd }: { labels: Record<string, string>; onAdd: (type: T) => void }) {
	return <Select value='' onValueChange={(value) => value && onAdd(value as T)}><SelectTrigger className='h-8 border-dashed bg-background text-xs'><SelectValue placeholder='+ Add filter…' /></SelectTrigger><SelectContent>{Object.entries(labels).map(([value, label]) => <SelectItem key={value} value={value} className='text-xs'>{label}</SelectItem>)}</SelectContent></Select>;
}
function SectionHeader({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
	return <div className='mb-3 flex items-center gap-2 border-b border-border pb-2'><Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} /><SectionLabel>{label}</SectionLabel></div>;
}
/** Подписи аудио-кодеков ConvertPanel 0.1. */
const audioCodecLabel = (codec: string) => (codec === 'aac' ? 'AAC' : codec === 'mp3' ? 'MP3 (libmp3lame)' : codec === 'opus' ? 'Opus' : codec === 'flac' ? 'FLAC (lossless)' : codec === 'pcm_s16le' ? 'PCM 16-bit (WAV)' : 'Copy (stream copy)');
const codecLabel = (codec: string) => ({ h264: 'H.264 (libx264)', h265: 'H.265 / HEVC (libx265)', vp9: 'VP9 (libvpx-vp9)', av1: 'AV1 (libsvtav1)', prores: 'ProRes (prores_ks)', dnxhd: 'DNxHD', hap: 'Hap (alpha)', hap_q: 'Hap Q (alpha, high quality)', copy: 'Copy (stream copy)' } as Record<string, string>)[codec] ?? codec;

export function ConvertPanel({ settings, mode, onChange, host, fileKinds, filePath, onSelectFile }: {
	settings: ConvertSettings;
	mode: ConvertOutputMode;
	onChange: (settings: ConvertSettings) => void;
	host: PluginWindowHost;
	fileKinds: Readonly<Record<string, readonly string[]>>;
	filePath: string;
	onSelectFile: () => void;
}) {
	const [hwCaps, setHwCaps] = useState<HwCaps | null>(null);
	const hostRef = useRef(host);
	hostRef.current = host;
	useEffect(() => {
		let alive = true;
		hostRef.current.hardware().then((caps) => { if (alive) setHwCaps(caps as HwCaps | null); }).catch(() => {});
		return () => { alive = false; };
	}, []);
	const ext = settings.outputExtension.toLowerCase();
	const video = settings.video;
	const audio = settings.audio;
	const image = settings.image;
	const setVideo = (next: typeof video) => onChange({ ...settings, video: next });
	const setAudio = (next: AudioConvertSettings) => onChange({ ...settings, audio: next });
	const setImage = (next: typeof image) => onChange({ ...settings, image: next });
	const videoCodecs = videoCodecsForContainer(ext);
	const audioCodecs = mode === 'audio' ? (AUDIO_CODECS_FOR_EXT[ext] ?? AUDIO_CODEC_LIST) : AUDIO_CODEC_LIST;
	const videoAlpha = alphaAvailable(ext, video.codec);
	const videoPixFmts = pixFmtsFor(video.codec, !!video.alpha);
	const hwEncoder = pickHwEncoder(video.codec, !!video.alpha, hwCaps);
	const hwCompatible = hwEncoder && (!video.pixFmt || video.pixFmt === 'yuv420p');
	const hwOn = video.hw === true && !!hwCompatible;
	const extensionGroups = convertExtensionGroups(fileKinds);
	const updateVideoFilter = (id: string, next: VideoFilterItem) => setVideo({ ...video, filters: video.filters.map((f) => f.id === id ? next : f) });
	const updateImageFilter = (id: string, next: VideoFilterItem) => setImage({ ...image, filters: image.filters.map((f) => f.id === id ? next as ImageFilterItem : f) });
	const updateAudioFilter = (id: string, next: AudioFilterItem) => setAudio({ ...audio, filters: audio.filters.map((f) => f.id === id ? next : f) });
	return <div className='flex flex-col gap-4'>
		<section><SectionLabel>Preview File</SectionLabel><Button type='button' variant='outline' size='sm' className='w-full justify-start truncate text-xs' title={filePath} onClick={onSelectFile}>{filePath.split(/[/\\]/).pop() || 'Select file…'}</Button></section>
		<section><SectionLabel>Output Format</SectionLabel>{extensionGroups.map((group) => <div key={group.key} className='mb-2'><div className='mb-1 text-[0.625rem] uppercase tracking-wide text-muted-foreground'>{group.key}</div><div className='flex flex-wrap gap-1'>{group.extensions.map((extension) => <PillButton key={extension} active={settings.outputExtension.toLowerCase() === extension.toLowerCase()} onClick={() => onChange(convertSettingsForExtension(settings, extension))}>{extension.toUpperCase()}</PillButton>)}</div></div>)}</section>
		<Separator />
		{mode === 'image' && <section><SectionLabel>Image Settings</SectionLabel><SliderField label='Quality' value={image.quality} min={0} max={100} step={1} onChange={(quality) => setImage({ ...image, quality: Math.round(quality) })} />{image.filters.map((filter) => <VideoFilterBlock key={filter.id} host={host} filter={filter as VideoFilterItem} onChange={(next) => updateImageFilter(filter.id, next)} onRemove={() => setImage({ ...image, filters: image.filters.filter((f) => f.id !== filter.id) })} />)}<AddFilter<VideoFilterType> labels={IMAGE_FILTER_LABELS as Record<string, string>} onAdd={(type) => setImage({ ...image, filters: [...image.filters, defaultVideoFilter(type) as ImageFilterItem] })} /></section>}
		{mode === 'video' && <section><SectionHeader label='Video' checked={video.enabled} onChange={(enabled) => setVideo({ ...video, enabled })} />{video.enabled && <>
			<FrameBlock frame={video.frame} onChange={(frame) => setVideo({ ...video, frame })} />
			<ParamRow label='Codec'><StyledSelect value={video.codec} onChange={(codec) => setVideo({ ...video, codec })} options={videoCodecs} getLabel={codecLabel} /></ParamRow>
			{PRESET_CODECS.has(video.codec) && <ParamRow label='Preset'><StyledSelect value={video.preset} onChange={(preset) => setVideo({ ...video, preset })} options={VIDEO_PRESETS} /></ParamRow>}
			{CRF_CODECS.has(video.codec) && <SliderField label={`CRF (0=lossless, ${crfMax(video.codec)}=worst)`} value={video.crf} min={0} max={crfMax(video.codec)} step={1} onChange={(crf) => setVideo({ ...video, crf: Math.round(crf) })} />}
			{videoAlpha && <CheckLine label='Alpha (transparency)' checked={!!video.alpha} onChange={(alpha) => { const formats = pixFmtsFor(video.codec, alpha); setVideo({ ...video, alpha, pixFmt: formats[0] }); }} />}
			{videoPixFmts.length > 0 && <ParamRow label='Pixel fmt'><StyledSelect value={video.pixFmt && videoPixFmts.includes(video.pixFmt) ? video.pixFmt : videoPixFmts[0]} onChange={(pixFmt) => setVideo({ ...video, pixFmt })} options={videoPixFmts} /></ParamRow>}
			{hwEncoder && <><CheckLine label={`Hardware encoder (${hwEncoder.backend})`} checked={hwOn} disabled={!hwCompatible} onChange={(hw) => setVideo({ ...video, hw })} /><p className='-mt-1 mb-2 text-[0.625rem] text-muted-foreground'>{hwCompatible ? `${hwEncoder.id}; quality_mode=${hwEncoder.quality_mode ?? 'unknown'}` : 'Hardware encoding requires 8-bit yuv420p; this setting falls back to CPU.'}</p>{hwOn && hwEncoder.quality_mode === 'bitrate' && <NumberField label='HW bitrate, Mbit/s' value={video.hwBitrateMbps ?? HW_DEFAULT_BITRATE_MBPS} min={1} max={200} onChange={(hwBitrateMbps) => setVideo({ ...video, hwBitrateMbps })} />}</>}
			{video.filters.map((filter) => <VideoFilterBlock key={filter.id} host={host} filter={filter} onChange={(next) => updateVideoFilter(filter.id, next)} onRemove={() => setVideo({ ...video, filters: video.filters.filter((f) => f.id !== filter.id) })} />)}
			<AddFilter<VideoFilterType> labels={VIDEO_FILTER_LABELS} onAdd={(type) => setVideo({ ...video, filters: [...video.filters, defaultVideoFilter(type)] })} />
		</>}</section>}
		{(mode === 'video' || mode === 'audio') && <section><Separator className='mb-4' />{mode === 'video' ? <SectionHeader label='Audio' checked={audio.enabled} onChange={(enabled) => setAudio({ ...audio, enabled })} /> : <SectionLabel>Audio Settings</SectionLabel>}{(mode === 'audio' || audio.enabled) && <>
			<ParamRow label='Codec'><StyledSelect value={audio.codec} onChange={(codec) => setAudio({ ...audio, codec })} options={audioCodecs} getLabel={audioCodecLabel} /></ParamRow>
			{audio.codec !== 'copy' && audio.codec !== 'flac' && audio.codec !== 'pcm_s16le' && <ParamRow label='Bitrate'><StyledSelect value={audio.bitrate} onChange={(bitrate) => setAudio({ ...audio, bitrate })} options={AUDIO_BITRATES} /></ParamRow>}
			<ParamRow label='Sample rate'><StyledSelect value={audio.sampleRate} onChange={(sampleRate) => setAudio({ ...audio, sampleRate })} options={AUDIO_SAMPLE_RATES} getLabel={(rate) => `${rate} Hz`} /></ParamRow>
			<ParamRow label='Channels'><StyledSelect value={audio.channels} onChange={(channels) => setAudio({ ...audio, channels })} options={[1, 2, 6] as const} getLabel={(channels) => channels === 1 ? 'Mono (1ch)' : channels === 2 ? 'Stereo (2ch)' : '5.1 (6ch)'} /></ParamRow>
			{audio.filters.map((filter) => <AudioFilterBlock key={filter.id} filter={filter} onChange={(next) => updateAudioFilter(filter.id, next)} onRemove={() => setAudio({ ...audio, filters: audio.filters.filter((f) => f.id !== filter.id) })} />)}
			<AddFilter<AudioFilterType> labels={AUDIO_FILTER_LABELS} onAdd={(type) => setAudio({ ...audio, filters: [...audio.filters, defaultAudioFilter(type)] })} />
		</>}</section>}
	</div>;
}

/** Сохранённое публичное имя помощника; реализация живёт в чистом windowModel. */
export function codecsForExtension(settings: ConvertSettings, extension: string): ConvertSettings {
	return convertSettingsForExtension(settings, extension);
}
