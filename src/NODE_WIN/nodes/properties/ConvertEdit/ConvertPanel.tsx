// src/NODE_WIN/nodes/properties/ConvertEdit/ConvertPanel.tsx

import { memo, useRef, useCallback } from 'react';
import { unwrap } from '@/Utils/specta';
import { X as XIcon } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { NumberInput as KitNumberInput } from '@kit/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Separator } from '@kit/ui/separator';
import { cn } from '@kit/ui/cn';
import { MyPopoverColor } from '@/components/MyPopoverColor';
import PanelSlider from '../PanelSlider';
import { FilePickerButton, SectionLabel } from '../PanelUI';
import { useWindowHost } from '../host';
import {
	ConvertSettings,
	FrameSettings,
	ImageConvertSettings,
	VideoConvertSettings,
	AudioConvertSettings,
	VideoFilterItem,
	AudioFilterItem,
	ImageFilterItem,
	VideoFilterType,
	AudioFilterType,
	VideoCodec,
	AudioCodec,
	FALLBACK_IMAGE_FORMATS,
	FALLBACK_VIDEO_CONTAINERS,
	VIDEO_CODECS,
	VIDEO_PRESETS,
	AUDIO_CODECS,
	AUDIO_BITRATES,
	AUDIO_SAMPLE_RATES,
	PIXEL_FORMATS,
	VIDEO_FILTER_LABELS,
	IMAGE_FILTER_LABELS,
	AUDIO_FILTER_LABELS,
	defaultVideoFilter,
	defaultAudioFilter,
} from './types';
import { alphaAvailable, pixFmtsFor, type VideoCodecId } from '@kit/media/ffmpegCaps';
import { CONVERT_THEME_FULL, type ConvertTheme } from './convertThemes';

// ─────────────────────────────────────────────────────────────────────────────
// Codec capability maps
// ─────────────────────────────────────────────────────────────────────────────

const PRESET_CODECS = new Set(['h264', 'h265', 'av1']);
const CRF_CODECS = new Set(['h264', 'h265', 'vp9', 'av1']);

function crfMax(codec: string): number {
	return codec === 'vp9' ? 63 : 51;
}

// ── Format ↔ Codec compatibility ────────────────────────────────────────────

const VIDEO_CODECS_FOR_CONTAINER: Record<string, readonly VideoCodec[]> = {
	mp4: ['h264', 'h265', 'av1', 'copy'],
	mkv: ['h264', 'h265', 'vp9', 'av1', 'copy'],
	avi: ['h264', 'h265', 'copy'],
	mov: ['h264', 'h265', 'prores', 'dnxhd', 'hap', 'hap_q', 'copy'],
	webm: ['vp9', 'av1', 'copy'],
	mxf: ['dnxhd', 'h264', 'copy'],
	ts: ['h264', 'h265', 'copy'],
};

const DEFAULT_VIDEO_CODEC_FOR_CONTAINER: Record<string, VideoCodec> = {
	mp4: 'h264',
	mkv: 'h264',
	avi: 'h264',
	mov: 'h264',
	webm: 'vp9',
	mxf: 'dnxhd',
	ts: 'h264',
};

const AUDIO_CODECS_FOR_EXT: Record<string, readonly AudioCodec[]> = {
	mp3: ['mp3', 'copy'],
	aac: ['aac', 'copy'],
	m4a: ['aac', 'copy'],
	flac: ['flac', 'copy'],
	wav: ['pcm_s16le', 'copy'],
	opus: ['opus', 'copy'],
	ogg: ['opus', 'flac', 'copy'],
};

const DEFAULT_AUDIO_CODEC_FOR_EXT: Record<string, AudioCodec> = {
	mp3: 'mp3',
	aac: 'aac',
	m4a: 'aac',
	flac: 'flac',
	wav: 'pcm_s16le',
	opus: 'opus',
	ogg: 'opus',
};

function codecLabel(c: string): string {
	const map: Record<string, string> = {
		h264: 'H.264 (libx264)',
		h265: 'H.265 / HEVC (libx265)',
		vp9: 'VP9 (libvpx-vp9)',
		av1: 'AV1 (libsvtav1)',
		prores: 'ProRes (prores_ks)',
		dnxhd: 'DNxHD',
		hap: 'Hap (alpha)',
		hap_q: 'Hap Q (alpha, high quality)',
		copy: 'Copy (stream copy)',
	};
	return map[c] ?? c;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function fileBasename(p: string): string {
	return p.split(/[/\\]/).pop() ?? p;
}

/** Возвращает подмножество labels, разрешённое темой (allowed=undefined → все). */
function pickLabels<T extends string>(labels: Record<T, string>, allowed?: readonly string[]): Record<T, string> {
	if (!allowed) return labels;
	const out = {} as Record<T, string>;
	(Object.keys(labels) as T[]).forEach((k) => {
		if (allowed.includes(k)) out[k] = labels[k];
	});
	return out;
}

function ParamRow({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className='mb-1.5 flex items-center gap-1.5'>
			<span className='min-w-[72px] shrink-0 text-[0.6875rem] text-ws-4'>{label}</span>
			<div className='flex-1'>{children}</div>
		</div>
	);
}

// Выпадашки — над модалкой: ModalShell стоит на z-index 9999 (как MenuProps zIndex 10000 у MUI).
const POPUP_Z = 'z-[10000]';

function StyledSelect<T extends string | number>({
	value,
	onChange,
	options,
	getLabel,
}: {
	value: T;
	onChange: (v: T) => void;
	options: readonly T[];
	getLabel?: (v: T) => string;
}) {
	// Radix работает со строками — значение берём из options, чтобы число осталось числом.
	return (
		<Select
			value={String(value)}
			onValueChange={(v) => {
				const opt = options.find((o) => String(o) === v);
				if (opt !== undefined) onChange(opt);
			}}
		>
			<SelectTrigger className='h-7 w-full py-0 text-[0.6875rem] text-ws-2'>
				<SelectValue />
			</SelectTrigger>
			<SelectContent className={POPUP_Z}>
				{options.map((opt) => (
					<SelectItem key={String(opt)} value={String(opt)} className='py-1 text-[0.6875rem]'>
						{getLabel ? getLabel(opt) : String(opt)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

// Числа — только через NumberInput kit: границы min/max применяются при выходе из поля и по Enter.
function NumberInput({
	value,
	min,
	max,
	step = 1,
	onChange,
	suffix,
}: {
	value: number;
	min: number;
	max: number;
	step?: number;
	onChange: (v: number) => void;
	suffix?: string;
}) {
	return (
		<div className='flex items-center gap-1'>
			<KitNumberInput
				value={value}
				min={min}
				max={max}
				step={step}
				allowEmpty={false}
				onCommit={(v) => {
					if (v !== null) onChange(v);
				}}
				className='h-7 flex-1 text-[0.6875rem] text-ws-2'
				inputClassName='font-mono'
			/>
			{suffix && <span className='shrink-0 text-[0.6875rem] text-ws-5'>{suffix}</span>}
		</div>
	);
}

// Маленькая кнопка-переключатель (формат, режим рамки, пресет пропорций).
function PillButton({ active = false, onClick, children }: { active?: boolean; onClick: () => void; children: React.ReactNode }) {
	return (
		<button
			type='button'
			onClick={onClick}
			className={cn(
				'cursor-pointer whitespace-nowrap rounded-3 border px-1.5 py-0.5 text-[0.625rem] hover:border-ws-4 hover:text-ws-2',
				active ? 'border-ws-4 bg-ws-bubble text-ws-2' : 'border-border bg-ws-control text-ws-4',
			)}
		>
			{children}
		</button>
	);
}

/** Галочка в строке: снята — серая рамка, стоит — цвет акцента kit. */
const CHECK_CLASS = 'pointer-events-none border-ws-4 data-[state=checked]:border-primary';

// Галочка + подпись, кликабельна вся строка. Сама галочка клики не ловит — их ловит строка.
function CheckLine({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: React.ReactNode }) {
	return (
		<div className='flex cursor-pointer select-none items-center' onClick={onToggle}>
			<Checkbox checked={checked} className={cn(CHECK_CLASS, 'mr-1')} />
			<span className='text-[0.6875rem] text-ws-4'>{children}</span>
		</div>
	);
}

/** Кнопка «удалить фильтр» в шапке блока. */
function RemoveButton({ onClick }: { onClick: () => void }) {
	return (
		<button
			type='button'
			onClick={onClick}
			className='inline-flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded-3 border-none bg-ws-panel text-ws-4 hover:text-destructive'
		>
			<XIcon size={11} />
		</button>
	);
}

/** Шапка блока фильтра: галочка вкл/выкл + название + удалить. */
function FilterBlockShell({
	title,
	enabled,
	onToggle,
	onRemove,
	children,
}: {
	title: string;
	enabled: boolean;
	onToggle: () => void;
	onRemove: () => void;
	children: React.ReactNode;
}) {
	return (
		<div className='mb-1.5 overflow-hidden rounded border border-border bg-ws-well'>
			<div className={cn('flex items-center gap-1 px-2 py-[3px]', enabled && 'border-b border-border')}>
				{/* Enable/Disable toggle */}
				<div className='flex flex-1 cursor-pointer select-none items-center gap-1' onClick={onToggle}>
					<Checkbox checked={enabled} className={cn(CHECK_CLASS, 'border-ws-5')} />
					<span className={cn('text-[0.6875rem] font-medium', enabled ? 'text-ws-2' : 'text-ws-5')}>{title}</span>
				</div>
				<RemoveButton onClick={onRemove} />
			</div>
			{enabled && <div className='px-3 pb-1 pt-1.5'>{children}</div>}
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Output frame block
// ─────────────────────────────────────────────────────────────────────────────

function FrameBlock({
	frame,
	sourceW,
	sourceH,
	onChange,
}: {
	frame: FrameSettings;
	sourceW?: number;
	sourceH?: number;
	onChange: (f: FrameSettings) => void;
}) {
	// "Preserve proportions" is expressed as a 0 (auto) dimension: the non-zero field sets
	// that side and the other is derived from the source aspect ratio at conversion time.
	const autoAspect = frame.width === 0 || frame.height === 0;

	const setW = (v: number) => onChange({ ...frame, width: v });
	const setH = (v: number) => onChange({ ...frame, height: v });

	const toggleAuto = () =>
		autoAspect
			? onChange({ ...frame, width: frame.width || 1920, height: frame.height || 1080 }) // exit auto → fill defaults
			: onChange({ ...frame, width: 0, height: 0 }); // enter auto → clear both, user types one side

	return (
		<div className='mb-2.5 overflow-hidden rounded border border-border bg-ws-well'>
			{/* Header row */}
			<div className={cn('flex items-center gap-1.5 px-2 py-1', frame.mode === 'fixed' && 'border-b border-border')}>
				<span className='min-w-[72px] shrink-0 text-[0.6875rem] text-ws-4'>Frame size</span>
				<div className='flex gap-[3px]'>
					{(['original', 'fixed'] as const).map((m) => (
						<PillButton key={m} active={frame.mode === m} onClick={() => onChange({ ...frame, mode: m })}>
							{m === 'original' ? 'Original' : 'Fixed size'}
						</PillButton>
					))}
				</div>
			</div>

			{frame.mode === 'fixed' && (
				<div className='px-3 py-1.5'>
					{/* Aspect ratio presets */}
					<div className='mb-1.5 flex gap-1'>
						{([
							{ lbl: '16:9', w: 1920, h: 1080 },
							{ lbl: '9:16', w: 1080, h: 1920 },
							{ lbl: '1:1',  w: 1080, h: 1080 },
						] as const).map(({ lbl, w, h }) => (
							<PillButton key={lbl} onClick={() => onChange({ ...frame, width: w, height: h })}>
								{lbl}
							</PillButton>
						))}
					</div>

					{/* W and H on one row, no spinners */}
					<div className='mb-1.5 flex items-center gap-1.5'>
						<div className='flex shrink-0 items-center gap-1'>
							<span className='text-[0.6875rem] text-ws-4'>W</span>
							<div className='w-16'>
								<NumberInput value={frame.width} min={0} max={9999} onChange={setW} />
							</div>
							<span className={cn('text-[0.6875rem]', frame.width === 0 ? 'text-ws-2' : 'text-ws-4')}>
								{frame.width === 0 ? 'auto' : 'px'}
							</span>
						</div>
						<div className='ml-3 flex shrink-0 items-center gap-1'>
							<span className='text-[0.6875rem] text-ws-4'>H</span>
							<div className='w-16'>
								<NumberInput value={frame.height} min={0} max={9999} onChange={setH} />
							</div>
							<span className={cn('text-[0.6875rem]', frame.height === 0 ? 'text-ws-2' : 'text-ws-4')}>
								{frame.height === 0 ? 'auto' : 'px'}
							</span>
						</div>
					</div>

					{/* Preserve proportions — sets both sides to 0 (auto); type one side, the other follows the source aspect */}
					<CheckLine checked={autoAspect} onToggle={toggleAuto}>
						Preserve proportions <span className='text-ws-5'>(0 = auto side)</span>
					</CheckLine>
				</div>
			)}
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Video filter block
// ─────────────────────────────────────────────────────────────────────────────

function VideoFilterBlock({
	filter,
	onChange,
	onRemove,
}: {
	filter: VideoFilterItem;
	onChange: (u: VideoFilterItem) => void;
	onRemove: () => void;
}) {
	const host = useWindowHost();

	const enabled = filter.enabled !== false;
	const title = VIDEO_FILTER_LABELS[filter.type] ?? filter.type;

	const toggle = () => onChange({ ...filter, enabled: !enabled } as VideoFilterItem);

	const body = () => {
		if (!enabled) return null;
		switch (filter.type) {
			case 'scale':
				return (
					<>
						<ParamRow label='Mode'>
							<StyledSelect
								value={filter.mode}
								onChange={(m) => onChange({ ...filter, mode: m })}
								options={['original', 'pct', 'fixed'] as const}
								getLabel={(m) => (m === 'original' ? 'Original' : m === 'pct' ? 'Percentage' : 'Fixed size')}
							/>
						</ParamRow>
						{filter.mode !== 'original' && (
							<>
								{filter.mode === 'pct' ? (
									<PanelSlider
										label='Width %'
										value={filter.widthPct}
										min={1}
										max={400}
										step={1}
										onChange={(v) => onChange({ ...filter, widthPct: Math.round(v) })}
									/>
								) : (
									<ParamRow label='Width px'>
										<div className='w-[72px]'>
											<NumberInput value={filter.fixedW} min={1} max={7680} onChange={(v) => onChange({ ...filter, fixedW: v })} />
										</div>
									</ParamRow>
								)}
								{!filter.lockAspect &&
									(filter.mode === 'pct' ? (
										<PanelSlider
											label='Height %'
											value={filter.heightPct}
											min={1}
											max={400}
											step={1}
											onChange={(v) => onChange({ ...filter, heightPct: Math.round(v) })}
										/>
									) : (
										<ParamRow label='Height px'>
											<div className='w-[72px]'>
												<NumberInput
													value={filter.fixedH}
													min={1}
													max={7680}
													onChange={(v) => onChange({ ...filter, fixedH: v })}
												/>
											</div>
										</ParamRow>
									))}
								<CheckLine checked={filter.lockAspect} onToggle={() => onChange({ ...filter, lockAspect: !filter.lockAspect })}>
									Lock aspect ratio
								</CheckLine>
							</>
						)}
					</>
				);
			case 'crop':
				return (
					<>
						<ParamRow label='Unit'>
							<StyledSelect
								value={filter.unit}
								onChange={(u) => onChange({ ...filter, unit: u })}
								options={['pct', 'px'] as const}
								getLabel={(u) => (u === 'pct' ? 'Percentage' : 'Pixels')}
							/>
						</ParamRow>
						{(['x', 'y', 'w', 'h'] as const).map((k) => (
							<PanelSlider
								key={k}
								label={k.toUpperCase() + (filter.unit === 'pct' ? ' %' : ' px')}
								value={filter[k]}
								min={0}
								max={filter.unit === 'pct' ? 100 : 7680}
								step={filter.unit === 'pct' ? 0.1 : 1}
								onChange={(v) => onChange({ ...filter, [k]: v })}
							/>
						))}
					</>
				);
			case 'blur':
				return (
					<PanelSlider
						label='Sigma'
						value={filter.sigma}
						min={0}
						max={40}
						step={0.5}
						onChange={(v) => onChange({ ...filter, sigma: parseFloat(v.toFixed(1)) })}
					/>
				);
			case 'deinterlace':
				return (
					<ParamRow label='Algorithm'>
						<StyledSelect
							value={filter.mode}
							onChange={(m) => onChange({ ...filter, mode: m })}
							options={['yadif', 'bwdif'] as const}
							getLabel={(m) => (m === 'yadif' ? 'YADIF' : 'BWDIF (better quality)')}
						/>
					</ParamRow>
				);
			case 'eq':
				return (
					<>
						<PanelSlider
							label='Brightness'
							value={filter.brightness}
							min={-1}
							max={1}
							step={0.01}
							onChange={(v) => onChange({ ...filter, brightness: parseFloat(v.toFixed(3)) })}
						/>
						<PanelSlider
							label='Contrast'
							value={filter.contrast}
							min={0}
							max={3}
							step={0.01}
							onChange={(v) => onChange({ ...filter, contrast: parseFloat(v.toFixed(3)) })}
						/>
						<PanelSlider
							label='Saturation'
							value={filter.saturation}
							min={0}
							max={3}
							step={0.01}
							onChange={(v) => onChange({ ...filter, saturation: parseFloat(v.toFixed(3)) })}
						/>
						<PanelSlider
							label='Gamma'
							value={filter.gamma}
							min={0.1}
							max={10}
							step={0.01}
							onChange={(v) => onChange({ ...filter, gamma: parseFloat(v.toFixed(3)) })}
						/>
					</>
				);
			case 'hflip':
			case 'vflip':
				return null;
			case 'fps':
				return (
					<>
						<PanelSlider
							label='FPS'
							value={filter.value}
							min={1}
							max={120}
							step={0.5}
							onChange={(v) => onChange({ ...filter, value: parseFloat(v.toFixed(2)) })}
						/>
						<CheckLine checked={!!filter.smooth} onToggle={() => onChange({ ...filter, smooth: !filter.smooth })}>
							Smooth (motion interpolation)
						</CheckLine>
					</>
				);
			case 'unsharp': {
				const sharpMethod = filter.method ?? 'cas';
				return (
					<>
						<ParamRow label='Method'>
							<StyledSelect
								value={sharpMethod}
								onChange={(m) => onChange({ ...filter, method: m })}
								options={['cas', 'unsharp'] as const}
								getLabel={(m) => (m === 'cas' ? 'CAS (adaptive)' : 'Unsharp mask')}
							/>
						</ParamRow>
						{sharpMethod === 'cas' ? (
							<PanelSlider
								label='Strength'
								value={filter.strength ?? 0.4}
								min={0}
								max={1}
								step={0.05}
								onChange={(v) => onChange({ ...filter, strength: parseFloat(v.toFixed(2)) })}
							/>
						) : (
							<>
								<PanelSlider
									label='Amount'
									value={filter.lumaAmount}
									min={-10}
									max={10}
									step={0.1}
									noClamp
									onChange={(v) => onChange({ ...filter, lumaAmount: parseFloat(v.toFixed(2)) })}
								/>
								<PanelSlider
									label='Size (px)'
									value={filter.lumaSize}
									min={1}
									max={23}
									step={2}
									onChange={(v) => onChange({ ...filter, lumaSize: Math.round(v) })}
								/>
							</>
						)}
					</>
				);
			}
			case 'denoise':
				return (
					<>
						<ParamRow label='Method'>
							<StyledSelect
								value={filter.method ?? 'hqdn3d'}
								onChange={(m) => onChange({ ...filter, method: m })}
								options={['hqdn3d', 'fftdnoiz', 'nlmeans', 'atadenoise'] as const}
								getLabel={(m) =>
									m === 'hqdn3d' ? 'hqdn3d (light/fast)' : m === 'fftdnoiz' ? 'fftdnoiz (balanced)' : m === 'nlmeans' ? 'nlmeans (max, slow)' : 'atadenoise (static cam)'
								}
							/>
						</ParamRow>
						<PanelSlider
							label='Strength'
							value={filter.strength}
							min={0}
							max={10}
							step={0.5}
							onChange={(v) => onChange({ ...filter, strength: parseFloat(v.toFixed(1)) })}
						/>
					</>
				);
			case 'pixfmt':
				return (
					<ParamRow label='Format'>
						<StyledSelect value={filter.value} onChange={(v) => onChange({ ...filter, value: v })} options={PIXEL_FORMATS} />
					</ParamRow>
				);
			case 'rotate':
				return (
					<ParamRow label='Angle'>
						<StyledSelect
							value={filter.angle}
							onChange={(v) => onChange({ ...filter, angle: v })}
							options={[0, 90, 180, 270] as const}
							getLabel={(a) => `${a}°`}
						/>
					</ParamRow>
				);
			case 'position':
				return (
					<>
						<p className='mb-1.5 text-[0.625rem] italic text-ws-5'>
							Position the source inside the Frame canvas. Values outside 0–100 push the source past the frame edges.
						</p>
						<PanelSlider
							label='X  (0 = left · 50 = center · 100 = right)'
							value={filter.xPct}
							min={-100}
							max={200}
							step={0.5}
							noClamp
							onChange={(v) => onChange({ ...filter, xPct: parseFloat(v.toFixed(1)) })}
						/>
						<PanelSlider
							label='Y  (0 = top · 50 = center · 100 = bottom)'
							value={filter.yPct}
							min={-100}
							max={200}
							step={0.5}
							noClamp
							onChange={(v) => onChange({ ...filter, yPct: parseFloat(v.toFixed(1)) })}
						/>
					</>
				);
			case 'hue':
				return (
					<>
						<PanelSlider label='Hue (°)' value={filter.degrees} min={-180} max={180} step={1} onChange={(v) => onChange({ ...filter, degrees: Math.round(v) })} />
						<PanelSlider label='Saturation' value={filter.saturation} min={0} max={3} step={0.05} onChange={(v) => onChange({ ...filter, saturation: parseFloat(v.toFixed(2)) })} />
					</>
				);
			case 'curves':
				return (
					<ParamRow label='Preset'>
						<StyledSelect
							value={filter.preset}
							onChange={(p) => onChange({ ...filter, preset: p })}
							options={['none', 'increase_contrast', 'linear_contrast', 'medium_contrast', 'strong_contrast', 'vintage', 'cross_process', 'negative', 'color_negative', 'darker', 'lighter']}
						/>
					</ParamRow>
				);
			case 'colormix':
				return (
					<ParamRow label='Preset'>
						<StyledSelect
							value={filter.preset}
							onChange={(p) => onChange({ ...filter, preset: p })}
							options={['grayscale', 'sepia', 'swapRB'] as const}
							getLabel={(p) => (p === 'grayscale' ? 'Grayscale (b/w)' : p === 'sepia' ? 'Sepia' : 'Swap R↔B')}
						/>
					</ParamRow>
				);
			case 'colorbalance':
				return (
					<>
						{(
							[
								['rs', 'Shadows R'], ['gs', 'Shadows G'], ['bs', 'Shadows B'],
								['rm', 'Mids R'], ['gm', 'Mids G'], ['bm', 'Mids B'],
								['rh', 'Highs R'], ['gh', 'Highs G'], ['bh', 'Highs B'],
							] as const
						).map(([k, lbl]) => (
							<PanelSlider key={k} label={lbl} value={filter[k]} min={-1} max={1} step={0.05} noClamp onChange={(v) => onChange({ ...filter, [k]: parseFloat(v.toFixed(2)) })} />
						))}
					</>
				);
			case 'lut3d':
				return (
					<div className='flex items-center gap-2'>
						<Button
							size='sm'
							variant='outline'
							onClick={() =>
								host.files
									.pick({ multiSelect: false, filters: [{ name: 'LUT', extensions: ['cube', '3dl'] }] })
									.then((r) => {
										const p = unwrap(r);
										if (p?.length) onChange({ ...filter, file: p[0] });
									})
									.catch(() => {})
							}
							className='h-auto shrink-0 px-2 py-1 text-[0.6875rem] font-normal'
						>
							{filter.file ? 'Change .cube' : 'Select .cube…'}
						</Button>
						{filter.file && (
							<span className='truncate text-[0.625rem] text-ws-4'>
								{filter.file.split(/[/\\]/).pop()}
							</span>
						)}
					</div>
				);
			case 'vignette':
				return (
					<PanelSlider label='Amount' value={filter.amount} min={0} max={100} step={1} onChange={(v) => onChange({ ...filter, amount: Math.round(v) })} />
				);
			case 'opacity':
				return (
					<>
						<p className='mb-1.5 text-[0.625rem] italic text-ws-5'>
							Multiplies the alpha channel (100 = opaque). Visible only in formats that keep transparency:
							PNG / TIFF / WebP for images, alpha-capable codecs (ProRes 4444, Hap Alpha, VP9) for video.
						</p>
						<PanelSlider
							label='Opacity (%)'
							value={filter.alpha}
							min={0}
							max={100}
							step={1}
							onChange={(v) => onChange({ ...filter, alpha: Math.round(v) })}
						/>
					</>
				);
			case 'deband':
				return (
					<PanelSlider
						label='Strength'
						value={filter.strength}
						min={1}
						max={50}
						step={1}
						onChange={(v) => onChange({ ...filter, strength: Math.round(v) })}
					/>
				);
			case 'cleanup':
				return (
					<>
						<CheckLine checked={filter.deblock} onToggle={() => onChange({ ...filter, deblock: !filter.deblock })}>
							Deblock (macroblock artifacts)
						</CheckLine>
						<CheckLine checked={filter.chromaNr} onToggle={() => onChange({ ...filter, chromaNr: !filter.chromaNr })}>
							Chroma denoise
						</CheckLine>
					</>
				);
			case 'bgcolor':
				return (
					<div className='flex items-center gap-2'>
						<span className='shrink-0 text-[0.6875rem] text-ws-4'>Color</span>
						<MyPopoverColor color={filter.color} onChange={(c) => onChange({ ...filter, color: c })} size={22} />
						<span className='font-mono text-[0.625rem] text-ws-4'>{filter.color}</span>
					</div>
				);
			default:
				return null;
		}
	};

	return (
		<FilterBlockShell title={title} enabled={enabled} onToggle={toggle} onRemove={onRemove}>
			{body()}
		</FilterBlockShell>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Audio filter block
// ─────────────────────────────────────────────────────────────────────────────

function AudioFilterBlock({ filter, onChange, onRemove }: { filter: AudioFilterItem; onChange: (u: AudioFilterItem) => void; onRemove: () => void }) {
	const enabled = filter.enabled !== false;
	const title = AUDIO_FILTER_LABELS[filter.type] ?? filter.type;
	const toggle = () => onChange({ ...filter, enabled: !enabled } as AudioFilterItem);

	const body = () => {
		if (!enabled) return null;
		switch (filter.type) {
			case 'loudnorm':
				return (
					<>
						<PanelSlider
							label='Target LUFS'
							value={filter.target}
							min={-70}
							max={0}
							step={0.5}
							noClamp
							onChange={(v) => onChange({ ...filter, target: parseFloat(v.toFixed(1)) })}
						/>
						<PanelSlider
							label='Range LU'
							value={filter.range}
							min={1}
							max={20}
							step={0.5}
							onChange={(v) => onChange({ ...filter, range: parseFloat(v.toFixed(1)) })}
						/>
						<PanelSlider
							label='True Peak'
							value={filter.tp}
							min={-9}
							max={0}
							step={0.5}
							onChange={(v) => onChange({ ...filter, tp: parseFloat(v.toFixed(1)) })}
						/>
					</>
				);
			case 'volume':
				return (
					<PanelSlider
						label='Volume dB'
						value={filter.db}
						min={-40}
						max={40}
						step={0.5}
						noClamp
						onChange={(v) => onChange({ ...filter, db: parseFloat(v.toFixed(1)) })}
					/>
				);
			case 'highpass':
				return (
					<PanelSlider
						label='Freq Hz'
						value={filter.freq}
						min={10}
						max={2000}
						step={10}
						onChange={(v) => onChange({ ...filter, freq: Math.round(v) })}
					/>
				);
			case 'lowpass':
				return (
					<PanelSlider
						label='Freq Hz'
						value={filter.freq}
						min={1000}
						max={20000}
						step={100}
						onChange={(v) => onChange({ ...filter, freq: Math.round(v) })}
					/>
				);
			case 'acompressor':
				return (
					<>
						<PanelSlider label='Threshold dB' value={filter.threshold} min={-60} max={0} step={1} onChange={(v) => onChange({ ...filter, threshold: Math.round(v) })} />
						<PanelSlider label='Ratio' value={filter.ratio} min={1} max={20} step={0.5} onChange={(v) => onChange({ ...filter, ratio: parseFloat(v.toFixed(1)) })} />
					</>
				);
			case 'alimiter':
				return (
					<PanelSlider label='Limit dB' value={filter.limitDb} min={-12} max={0} step={0.5} noClamp onChange={(v) => onChange({ ...filter, limitDb: parseFloat(v.toFixed(1)) })} />
				);
			case 'agate':
				return (
					<PanelSlider label='Threshold dB' value={filter.thresholdDb} min={-80} max={0} step={1} onChange={(v) => onChange({ ...filter, thresholdDb: Math.round(v) })} />
				);
			case 'afftdn':
				return (
					<PanelSlider label='Noise floor dB' value={filter.noiseFloor} min={-80} max={-10} step={1} onChange={(v) => onChange({ ...filter, noiseFloor: Math.round(v) })} />
				);
			case 'speechnorm':
				return (
					<PanelSlider label='Peak' value={filter.peak} min={0.1} max={1} step={0.05} onChange={(v) => onChange({ ...filter, peak: parseFloat(v.toFixed(2)) })} />
				);
			case 'dynaudnorm':
				return (
					<PanelSlider label='Strength' value={filter.strength} min={0} max={100} step={1} onChange={(v) => onChange({ ...filter, strength: Math.round(v) })} />
				);
			case 'equalizer':
				return (
					<>
						<PanelSlider label='Freq Hz' value={filter.freq} min={20} max={20000} step={10} onChange={(v) => onChange({ ...filter, freq: Math.round(v) })} />
						<PanelSlider label='Gain dB' value={filter.gain} min={-20} max={20} step={0.5} noClamp onChange={(v) => onChange({ ...filter, gain: parseFloat(v.toFixed(1)) })} />
					</>
				);
			case 'rubberband':
				return (
					<>
						<PanelSlider label='Tempo' value={filter.tempo} min={0.5} max={2} step={0.01} onChange={(v) => onChange({ ...filter, tempo: parseFloat(v.toFixed(2)) })} />
						<PanelSlider label='Pitch' value={filter.pitch} min={0.5} max={2} step={0.01} onChange={(v) => onChange({ ...filter, pitch: parseFloat(v.toFixed(2)) })} />
					</>
				);
			case 'atempo':
				return (
					<PanelSlider
						label='Speed'
						value={filter.factor}
						min={0.5}
						max={2.0}
						step={0.05}
						onChange={(v) => onChange({ ...filter, factor: parseFloat(v.toFixed(2)) })}
					/>
				);
			default:
				return null;
		}
	};

	return (
		<FilterBlockShell title={title} enabled={enabled} onToggle={toggle} onRemove={onRemove}>
			{body()}
		</FilterBlockShell>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Add-filter select
// ─────────────────────────────────────────────────────────────────────────────

function AddFilterSelect<T extends string>({ labels, onAdd }: { labels: Record<T, string>; onAdd: (t: T) => void }) {
	const entries = Object.entries(labels) as [T, string][];
	// Значение всегда пустое: выбор пункта только добавляет фильтр, в поле остаётся «+ Add filter…».
	return (
		<Select
			value=''
			onValueChange={(v) => {
				if (v) onAdd(v as T);
			}}
		>
			<SelectTrigger variant='box' className='mt-1 h-7 w-full rounded-3 border-dashed border-border bg-ws-panel px-2 py-0 text-[0.6875rem] text-ws-3'>
				<SelectValue placeholder='+ Add filter…' />
			</SelectTrigger>
			<SelectContent className={POPUP_Z}>
				{entries.map(([type, lbl]) => (
					<SelectItem key={type} value={type} className='py-1 text-[0.6875rem]'>
						{lbl}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Section header with checkbox
// ─────────────────────────────────────────────────────────────────────────────

function SectionHeader({ label, checked, accentColor, onToggle }: { label: string; checked: boolean; accentColor: string; onToggle: () => void }) {
	return (
		<div className='mb-2 flex cursor-pointer select-none items-center' onClick={onToggle}>
			<Checkbox
				checked={checked}
				className={cn(CHECK_CLASS, 'mr-1')}
				style={checked ? { backgroundColor: accentColor, borderColor: accentColor } : undefined}
			/>
			<span
				className={cn('text-[0.6875rem] font-semibold uppercase tracking-[0.08em]', !checked && 'text-ws-4')}
				style={checked ? { color: accentColor } : undefined}
			>
				{label}
			</span>
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Main panel
// ─────────────────────────────────────────────────────────────────────────────

interface ConvertPanelProps {
	settings: ConvertSettings;
	onChange: (s: ConvertSettings) => void;
	width: number;
	filePath: string;
	onSelectFile: (p: string) => void;
	/** Source file dimensions — used to auto-fill canvas size in Position filter */
	sourceW?: number;
	sourceH?: number;
	/** Активная тема — ограничивает секции/фильтры. По умолчанию full. */
	theme?: ConvertTheme;
}

/** Цвета секций VIDEO / AUDIO — токены темы (раньше #4a9fd4 и #e0a850). */
const VIDEO_ACCENT = 'hsl(var(--primary))';
const AUDIO_ACCENT = 'hsl(var(--warning))';

function ConvertPanel({ settings, onChange, width, filePath, onSelectFile, sourceW, sourceH, theme = CONVERT_THEME_FULL }: ConvertPanelProps) {
	const host = useWindowHost();

	// ── Extension lists from store ─────────────────────────────────────────
	const fileTypes = host.useFileTypes();
	const videoExts: string[] = fileTypes.find((e) => e.id === 'video')?.path ?? FALLBACK_VIDEO_CONTAINERS;
	const filteredVideoExts = videoExts.filter((e) => !['ts', 'm2v', 'm4v'].includes(e));
	const audioExts: string[] = fileTypes.find((e) => e.id === 'audio')?.path ?? [];
	const imageExts: string[] = fileTypes.find((e) => e.id === 'image')?.path ?? FALLBACK_IMAGE_FORMATS;
	const filteredImageExts = imageExts.filter((e) => !['tga', 'pdf', 'pgf'].includes(e));

	// ── Output mode derived from selected extension ────────────────────────
	const ext = settings.outputExtension.toLowerCase();
	const outputMode: 'image' | 'audio' | 'video' = imageExts.includes(ext) ? 'image' : audioExts.includes(ext) ? 'audio' : 'video';

	const compatVideoCodecs = VIDEO_CODECS_FOR_CONTAINER[ext] ?? VIDEO_CODECS;
	const compatAudioCodecs = outputMode === 'audio' ? (AUDIO_CODECS_FOR_EXT[ext] ?? AUDIO_CODECS) : AUDIO_CODECS;

	const settingsRef = useRef(settings);
	settingsRef.current = settings;

	// Native Tauri file dialog — returns an absolute path. A web <input type=file>
	// can't: in WKWebView the File object has no `.path`, so the preview would get a
	// bare filename and fail to load. Mirrors VideoAdjustPanel.
	const selectPreviewFile = useCallback(() => {
		host.files
			.pick({
				multiSelect: false,
				filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff', 'mp3', 'wav', 'aac', 'flac'] }],
			})
			.then((r) => { const paths = unwrap(r); if (paths?.length > 0) onSelectFile(paths[0]); })
			.catch(() => {});
	}, [host, onSelectFile]);

	// ── Setters ────────────────────────────────────────────────────────────

	const setImage = useCallback(
		(image: ImageConvertSettings) => {
			onChange({ ...settingsRef.current, image });
		},
		[onChange],
	);

	const setVideo = useCallback(
		(video: VideoConvertSettings) => {
			onChange({ ...settingsRef.current, video });
		},
		[onChange],
	);

	const setAudio = useCallback(
		(audio: AudioConvertSettings) => {
			onChange({ ...settingsRef.current, audio });
		},
		[onChange],
	);

	// ── Video filter mutators ──────────────────────────────────────────────

	const addVideoFilter = useCallback(
		(type: VideoFilterType) => {
			const v = settingsRef.current.video;
			setVideo({ ...v, filters: [...v.filters, defaultVideoFilter(type)] });
		},
		[setVideo],
	);
	const updateVideoFilter = useCallback(
		(id: string, u: VideoFilterItem) => {
			const v = settingsRef.current.video;
			setVideo({ ...v, filters: v.filters.map((f) => (f.id === id ? u : f)) });
		},
		[setVideo],
	);
	const removeVideoFilter = useCallback(
		(id: string) => {
			const v = settingsRef.current.video;
			setVideo({ ...v, filters: v.filters.filter((f) => f.id !== id) });
		},
		[setVideo],
	);

	// ── Image filter mutators ──────────────────────────────────────────────

	const addImageFilter = useCallback(
		(type: VideoFilterType) => {
			const img = settingsRef.current.image;
			setImage({ ...img, filters: [...img.filters, defaultVideoFilter(type) as ImageFilterItem] });
		},
		[setImage],
	);
	const updateImageFilter = useCallback(
		(id: string, u: ImageFilterItem) => {
			const img = settingsRef.current.image;
			setImage({ ...img, filters: img.filters.map((f) => (f.id === id ? u : f)) });
		},
		[setImage],
	);
	const removeImageFilter = useCallback(
		(id: string) => {
			const img = settingsRef.current.image;
			setImage({ ...img, filters: img.filters.filter((f) => f.id !== id) });
		},
		[setImage],
	);

	// ── Audio filter mutators ──────────────────────────────────────────────

	const addAudioFilter = useCallback(
		(type: AudioFilterType) => {
			const a = settingsRef.current.audio;
			setAudio({ ...a, filters: [...a.filters, defaultAudioFilter(type)] });
		},
		[setAudio],
	);
	const updateAudioFilter = useCallback(
		(id: string, u: AudioFilterItem) => {
			const a = settingsRef.current.audio;
			setAudio({ ...a, filters: a.filters.map((f) => (f.id === id ? u : f)) });
		},
		[setAudio],
	);
	const removeAudioFilter = useCallback(
		(id: string) => {
			const a = settingsRef.current.audio;
			setAudio({ ...a, filters: a.filters.filter((f) => f.id !== id) });
		},
		[setAudio],
	);

	const { image, video, audio } = settings;

	// Alpha/pix_fmt из общего ffmpegCaps (mp4 → нет альфы → тумблер скрыт).
	const videoAlphaAvail = alphaAvailable(ext, video.codec as VideoCodecId);
	const videoPixFmts = pixFmtsFor(video.codec as VideoCodecId, !!video.alpha);

	// Тема ограничивает секции/фильтры (full → всё разрешено).
	const allowV = (t: VideoFilterType) => !theme.allowedVideoFilters || theme.allowedVideoFilters.includes(t);
	const allowImg = (t: VideoFilterType) => !theme.allowedImageFilters || (theme.allowedImageFilters as readonly string[]).includes(t);
	const allowAud = (t: AudioFilterType) => !theme.allowedAudioFilters || theme.allowedAudioFilters.includes(t);
	const videoLabels = pickLabels(VIDEO_FILTER_LABELS, theme.allowedVideoFilters);
	const imageLabels = pickLabels(IMAGE_FILTER_LABELS as Record<string, string>, theme.allowedImageFilters);
	const audioLabels = pickLabels(AUDIO_FILTER_LABELS, theme.allowedAudioFilters);

	return (
		<div
			className='nodrag flex shrink-0 flex-col overflow-y-auto overflow-x-hidden border-l border-border bg-ws-panel'
			style={{ width, minWidth: width, maxWidth: width }}
		>
			{/* ── FILE ───────────────────────────────────────────────── */}
			<div className='p-3 pb-2'>
				<SectionLabel>Preview File</SectionLabel>
				<FilePickerButton filePath={filePath} onClick={selectPreviewFile} tooltipTitle='Select file for conversion preview'>
					{filePath ? fileBasename(filePath) : 'Select file…'}
				</FilePickerButton>
			</div>

			<Separator />

			{/* ── OUTPUT EXTENSION (buttons) ─────────────────────────── */}
			<div className='p-3 pb-2'>
				<SectionLabel>Output Format</SectionLabel>
				{[
					{ key: 'video', exts: filteredVideoExts },
					{ key: 'audio', exts: audioExts },
					{ key: 'image', exts: filteredImageExts },
				]
					.filter(({ key, exts }) => exts.length > 0 && (!theme.sections || theme.sections.includes(key as 'video' | 'audio' | 'image')))
					.map(({ key, exts }) => (
						<div key={key} className='mb-1.5'>
							<div className='mb-[3px] text-[0.5625rem] uppercase tracking-[0.08em] text-ws-4'>{key}</div>
							<div className='flex flex-wrap gap-[3px]'>
								{exts.map((e) => (
									<PillButton
										key={e}
										active={settings.outputExtension === e}
										onClick={() => {
											const newCompatVideo = VIDEO_CODECS_FOR_CONTAINER[e] ?? VIDEO_CODECS;
											const newMode = imageExts.includes(e) ? 'image' : audioExts.includes(e) ? 'audio' : 'video';
											const newCompatAudio = newMode === 'audio' ? (AUDIO_CODECS_FOR_EXT[e] ?? AUDIO_CODECS) : AUDIO_CODECS;
											const fixedVideoCodec = newCompatVideo.includes(settings.video.codec)
												? settings.video.codec
												: (DEFAULT_VIDEO_CODEC_FOR_CONTAINER[e] ?? ('h264' as VideoCodec));
											const fixedAudioCodec = newCompatAudio.includes(settings.audio.codec)
												? settings.audio.codec
												: (DEFAULT_AUDIO_CODEC_FOR_EXT[e] ?? ('aac' as AudioCodec));
											onChange({
												...settings,
												outputExtension: e,
												video: fixedVideoCodec !== settings.video.codec ? { ...settings.video, codec: fixedVideoCodec } : settings.video,
												audio: fixedAudioCodec !== settings.audio.codec ? { ...settings.audio, codec: fixedAudioCodec } : settings.audio,
											});
										}}
									>
										{e.toUpperCase()}
									</PillButton>
								))}
							</div>
						</div>
					))}
			</div>

			<Separator />

			{/* ── IMAGE mode ────────────────────────────────────────────── */}
			{outputMode === 'image' && (
				<div className='p-3 pb-2'>
					<SectionLabel>Image Settings</SectionLabel>
					<PanelSlider
						label='Quality'
						value={image.quality}
						min={0}
						max={100}
						step={1}
						onChange={(v) => setImage({ ...image, quality: Math.round(v) })}
					/>
					{image.filters.filter((f) => allowImg(f.type)).map((f) => (
						<VideoFilterBlock
							key={f.id}
							filter={f as VideoFilterItem}
							onChange={(u) => updateImageFilter(f.id, u as ImageFilterItem)}
							onRemove={() => removeImageFilter(f.id)}
						/>
					))}
					{Object.keys(imageLabels).length > 0 && <AddFilterSelect labels={imageLabels} onAdd={(t) => addImageFilter(t as VideoFilterType)} />}
				</div>
			)}

			{/* ── VIDEO section ─────────────────────────────────────────── */}
			{outputMode === 'video' && (
				<>
					<div className='p-3 pb-2'>
						<SectionHeader
							label='VIDEO'
							checked={video.enabled}
							accentColor={VIDEO_ACCENT}
							onToggle={() => setVideo({ ...video, enabled: !video.enabled })}
						/>
						{video.enabled && (
							<>
								<FrameBlock
									frame={video.frame ?? { mode: 'original', width: 1920, height: 1080, lockAspect: false }}
									sourceW={sourceW}
									sourceH={sourceH}
									onChange={(f) => setVideo({ ...video, frame: f })}
								/>
								<ParamRow label='Codec'>
									<StyledSelect
										value={video.codec}
										onChange={(c) => setVideo({ ...video, codec: c })}
										options={compatVideoCodecs}
										getLabel={codecLabel}
									/>
								</ParamRow>
								{PRESET_CODECS.has(video.codec) && (
									<ParamRow label='Preset'>
										<StyledSelect
											value={video.preset}
											onChange={(p) => setVideo({ ...video, preset: p })}
											options={VIDEO_PRESETS}
										/>
									</ParamRow>
								)}
								{CRF_CODECS.has(video.codec) && (
									<PanelSlider
										label={`CRF (0=lossless, ${crfMax(video.codec)}=worst)`}
										value={video.crf}
										min={0}
										max={crfMax(video.codec)}
										step={1}
										onChange={(v) => setVideo({ ...video, crf: Math.round(v) })}
									/>
								)}
								{videoAlphaAvail && (
										<ParamRow label='Alpha'>
											<Checkbox
												checked={!!video.alpha}
												onCheckedChange={(c) => {
													const alpha = c === true;
													const pfs = pixFmtsFor(video.codec as VideoCodecId, alpha);
													setVideo({ ...video, alpha, pixFmt: pfs[0] });
												}}
												className='border-ws-4 data-[state=checked]:border-primary'
											/>
										</ParamRow>
									)}
									{videoPixFmts.length > 0 && (
										<ParamRow label='Pixel fmt'>
											<StyledSelect
												value={video.pixFmt && videoPixFmts.includes(video.pixFmt) ? video.pixFmt : videoPixFmts[0]}
												onChange={(p) => setVideo({ ...video, pixFmt: p })}
												options={videoPixFmts}
											/>
										</ParamRow>
									)}
									{video.filters.filter((f) => allowV(f.type)).map((f) => (
									<VideoFilterBlock
										key={f.id}
										filter={f}
										onChange={(u) => updateVideoFilter(f.id, u)}
										onRemove={() => removeVideoFilter(f.id)}
									/>
								))}
								{Object.keys(videoLabels).length > 0 && <AddFilterSelect labels={videoLabels} onAdd={addVideoFilter} />}
							</>
						)}
					</div>
					<Separator />
				</>
			)}

			{/* ── AUDIO section ─────────────────────────────────────────── */}
			{(outputMode === 'video' || outputMode === 'audio') && (
				<div className='p-3'>
					{outputMode === 'audio' ? (
						<div className='mb-2 text-[0.625rem] uppercase tracking-[0.05em] text-ws-4'>
							Audio
						</div>
					) : (
						<SectionHeader
							label='AUDIO'
							checked={audio.enabled}
							accentColor={AUDIO_ACCENT}
							onToggle={() => setAudio({ ...audio, enabled: !audio.enabled })}
						/>
					)}
					{(outputMode === 'audio' || audio.enabled) && (
						<>
							<ParamRow label='Codec'>
								<StyledSelect
									value={audio.codec}
									onChange={(c) => setAudio({ ...audio, codec: c })}
									options={compatAudioCodecs}
									getLabel={(c) =>
										c === 'aac'
											? 'AAC'
											: c === 'mp3'
												? 'MP3 (libmp3lame)'
												: c === 'opus'
													? 'Opus'
													: c === 'flac'
														? 'FLAC (lossless)'
														: c === 'pcm_s16le'
															? 'PCM 16-bit (WAV)'
															: 'Copy (stream copy)'
									}
								/>
							</ParamRow>
							{audio.codec !== 'copy' && audio.codec !== 'flac' && audio.codec !== 'pcm_s16le' && (
								<ParamRow label='Bitrate'>
									<StyledSelect
										value={audio.bitrate}
										onChange={(b) => setAudio({ ...audio, bitrate: b })}
										options={AUDIO_BITRATES}
									/>
								</ParamRow>
							)}
							<ParamRow label='Sample rate'>
								<StyledSelect
									value={audio.sampleRate}
									onChange={(r) => setAudio({ ...audio, sampleRate: r })}
									options={AUDIO_SAMPLE_RATES}
									getLabel={(r) => `${r} Hz`}
								/>
							</ParamRow>
							<ParamRow label='Channels'>
								<StyledSelect
									value={audio.channels}
									onChange={(ch) => setAudio({ ...audio, channels: ch })}
									options={[1, 2, 6] as const}
									getLabel={(ch) => (ch === 1 ? 'Mono (1ch)' : ch === 2 ? 'Stereo (2ch)' : '5.1 (6ch)')}
								/>
							</ParamRow>
							{audio.filters.filter((f) => allowAud(f.type)).map((f) => (
								<AudioFilterBlock
									key={f.id}
									filter={f}
									onChange={(u) => updateAudioFilter(f.id, u)}
									onRemove={() => removeAudioFilter(f.id)}
								/>
							))}
							{Object.keys(audioLabels).length > 0 && <AddFilterSelect labels={audioLabels} onAdd={addAudioFilter} />}
						</>
					)}
				</div>
			)}
		</div>
	);
}

export default memo(ConvertPanel);
