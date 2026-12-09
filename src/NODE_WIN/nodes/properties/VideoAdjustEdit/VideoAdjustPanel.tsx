// src/NODE_WIN/nodes/properties/VideoAdjustEdit/VideoAdjustPanel.tsx
//
// Right settings panel. Three sections:
//   1. File & Format — FG/BG file selection, final format
//   2. FG Layer — copies, fitPercent, drop shadow
//   3. BG Layer — copies, blur/brightness/contrast/saturation/hFlip
//
// Настройки кодирования (контейнер/кодек/CRF) здесь НЕТ намеренно: это параметр выхода
// ноды, а не картинки — он живёт в попапе в шапке ноды (NodeEncodeSettings) и пишется
// в тот же JSON (ключ `encode`).

import { memo } from 'react';
import { unwrap } from '@/Utils/specta';
import { Separator } from '@kit/ui/separator';
import PanelSlider from '../PanelSlider';
import { MyPopoverColor } from '@/components/MyPopoverColor';
import { SectionLabel, CheckboxRow, FilePickerButton } from '../PanelUI';
import { VideoAdjustSettings, defaultFgShadow } from './types';
import { NumInput } from '@/components/NumInput';
import { useWindowHost } from '../host';

function fileBasename(p: string): string {
	return p.split(/[/\\]/).pop() ?? p;
}

interface VideoAdjustPanelProps {
	settings: VideoAdjustSettings;
	onChange: (s: VideoAdjustSettings) => void;
	width: number;
	fgFilePath: string;
	bgFilePath: string;
	onFgFile: (p: string) => void;
	onBgFile: (p: string) => void;
}

function VideoAdjustPanel({ settings, onChange, width, fgFilePath, bgFilePath, onFgFile, onBgFile }: VideoAdjustPanelProps) {
	const host = useWindowHost();

	const selectFile = (cb: (path: string) => void) => {
		host.files
			.pick({
				multiSelect: false,
				filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp'] }],
			})
			.then((r) => { const paths = unwrap(r); if (paths?.length > 0) cb(paths[0]); })
			.catch(() => {});
	};

	const { finalFormat, autoFormat, useFgAsBg, fg, bg: bgS } = settings;
	const shadow = fg.shadow ?? defaultFgShadow();
	const [fw, fh] = finalFormat;

	const numInputStyle: React.CSSProperties = {
		width: '100%',
		fontSize: 11,
		fontFamily: 'monospace',
		textAlign: 'center',
		// NumInput принимает только style — цвета через переменные темы (node-win.css).
		backgroundColor: 'hsl(var(--ws-control))',
		color: 'hsl(var(--ws-text-2))',
		border: '1px solid hsl(var(--border))',
		borderRadius: 3,
		padding: '3px 6px',
		outline: 'none',
		boxSizing: 'border-box',
	};

	return (
		<div
			className='nodrag flex shrink-0 flex-col overflow-y-auto overflow-x-hidden border-l border-border bg-ws-panel'
			style={{ width, minWidth: width, maxWidth: width }}
		>
			{/* ══ File & Format ═════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<SectionLabel>File &amp; Format</SectionLabel>

				{/* FG file */}
				<div className='mb-1'>
					<FilePickerButton filePath={fgFilePath} onClick={() => selectFile(onFgFile)} tooltipTitle='Выбрать FG видео для превью'>
						FG: {fgFilePath ? fileBasename(fgFilePath) : 'Select FG file…'}
					</FilePickerButton>
				</div>

				{/* Use FG as BG */}
				<CheckboxRow
					label='Use FG as Background'
					checked={useFgAsBg}
					onChange={() => onChange({ ...settings, useFgAsBg: !useFgAsBg })}
				/>

				{/* BG file */}
				<FilePickerButton
					filePath={bgFilePath}
					onClick={() => selectFile(onBgFile)}
					disabled={useFgAsBg}
					tooltipTitle={useFgAsBg ? 'Отключён: используется FG-файл' : 'Выбрать BG видео для превью'}
				>
					BG: {!useFgAsBg && bgFilePath ? fileBasename(bgFilePath) : useFgAsBg ? '← same as FG' : 'Select BG file…'}
				</FilePickerButton>

				{/* BG color fill — when no file and not useFgAsBg */}
				{!useFgAsBg && !bgFilePath && (
					<div className='mt-1 flex items-center gap-2'>
						<span className='shrink-0 text-[0.6875rem] text-ws-4'>BG Color</span>
						<MyPopoverColor color={settings.bgColor || '#000000'} onChange={(c) => onChange({ ...settings, bgColor: c })} size={22} />
						<span className='font-mono text-[0.625rem] text-ws-4'>{settings.bgColor || '#000000'}</span>
					</div>
				)}

				{/* Final format */}
				<div className='mt-2'>
					<CheckboxRow
						label='Auto (opposite format)'
						checked={autoFormat ?? true}
						onChange={() => onChange({ ...settings, autoFormat: !autoFormat })}
					/>

					<p className='mb-1 text-[0.625rem] text-ws-4'>
						Final Format (px){(autoFormat ?? true) ? ' — auto' : ''}
					</p>
					<div className='flex items-center gap-1'>
						<NumInput
							value={fw}
							min={1}
							integer
							disabled={autoFormat ?? true}
							style={{ ...numInputStyle, opacity: (autoFormat ?? true) ? 0.4 : 1 }}
							onChange={(v) => onChange({ ...settings, finalFormat: [v, fh] })}
						/>
						<span className='shrink-0 text-[0.6875rem] text-ws-4'>×</span>
						<NumInput
							value={fh}
							min={1}
							integer
							disabled={autoFormat ?? true}
							style={{ ...numInputStyle, opacity: (autoFormat ?? true) ? 0.4 : 1 }}
							onChange={(v) => onChange({ ...settings, finalFormat: [fw, v] })}
						/>
					</div>
				</div>
			</div>

			<Separator />

			{/* ══ FG Layer ══════════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<SectionLabel>FG Layer</SectionLabel>

				<PanelSlider
					label='Copies'
					value={fg.copies}
					min={1}
					max={5}
					step={1}
					onChange={(v) => onChange({ ...settings, fg: { ...fg, copies: Math.round(v) } })}
				/>
				<PanelSlider
					label='Fill %'
					value={fg.fitPercent}
					min={0}
					max={100}
					step={1}
					onChange={(v) => onChange({ ...settings, fg: { ...fg, fitPercent: Math.round(v) } })}
				/>
				<p className='-mt-1 mb-1 text-[0.625rem] text-ws-4'>0 = fit (bars visible) · 100 = fill (crop)</p>

				<Separator className='my-2' />

				<p className='mb-1.5 text-[0.625rem] text-ws-4'>Drop Shadow</p>

				<CheckboxRow
					label='Enable Shadow'
					checked={shadow.enabled}
					onChange={() => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, enabled: !shadow.enabled } } })}
				/>

				{shadow.enabled && (
					<>
						<PanelSlider
							label='Blur (px)'
							value={shadow.blur}
							min={0}
							max={60}
							step={1}
							noClamp
							onChange={(v) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, blur: Math.max(0, v) } } })}
						/>
						<PanelSlider
							label='Spread (px)'
							value={shadow.spread ?? 0}
							min={0}
							max={200}
							step={1}
							noClamp
							onChange={(v) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, spread: Math.max(0, Math.round(v)) } } })}
						/>
						<p className='-mt-1 mb-1 text-[0.625rem] text-ws-4'>
							раздувает тень во все стороны · с Blur 0 и нулевым смещением = цветная рамка
						</p>
						<PanelSlider
							label='Offset X'
							value={shadow.offsetX}
							min={-100}
							max={100}
							step={1}
							noClamp
							onChange={(v) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, offsetX: Math.round(v) } } })}
						/>
						<PanelSlider
							label='Offset Y'
							value={shadow.offsetY}
							min={-100}
							max={100}
							step={1}
							noClamp
							onChange={(v) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, offsetY: Math.round(v) } } })}
						/>
						<PanelSlider
							label='Opacity'
							value={shadow.opacity}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, opacity: parseFloat(v.toFixed(2)) } } })}
						/>
						<div className='mt-1 flex items-center gap-2'>
							<span className='shrink-0 text-[0.6875rem] text-ws-4'>Color</span>
							<MyPopoverColor
								color={shadow.color || '#000000'}
								onChange={(c) => onChange({ ...settings, fg: { ...fg, shadow: { ...shadow, color: c } } })}
								size={22}
							/>
							<span className='font-mono text-[0.625rem] text-ws-4'>{shadow.color || '#000000'}</span>
						</div>
					</>
				)}
			</div>

			<Separator />

			{/* ══ BG Layer ══════════════════════════════════════════════════════ */}
			<div className='p-3'>
				<SectionLabel>BG Layer</SectionLabel>

				<PanelSlider
					label='Copies'
					value={bgS.copies}
					min={1}
					max={5}
					step={1}
					onChange={(v) => onChange({ ...settings, bg: { ...bgS, copies: Math.round(v) } })}
				/>

				<Separator className='my-2' />

				<p className='mb-1.5 text-[0.625rem] text-ws-4'>Adjustments</p>

				<PanelSlider
					label='Blur (px)'
					value={bgS.adjust.blur}
					min={0}
					max={50}
					step={0.5}
					onChange={(v) => onChange({ ...settings, bg: { ...bgS, adjust: { ...bgS.adjust, blur: v } } })}
				/>
				<PanelSlider
					label='Brightness'
					value={bgS.adjust.brightness}
					min={-1}
					max={1}
					step={0.01}
					onChange={(v) => onChange({ ...settings, bg: { ...bgS, adjust: { ...bgS.adjust, brightness: parseFloat(v.toFixed(2)) } } })}
				/>
				<PanelSlider
					label='Contrast'
					value={bgS.adjust.contrast}
					min={0}
					max={3}
					step={0.01}
					onChange={(v) => onChange({ ...settings, bg: { ...bgS, adjust: { ...bgS.adjust, contrast: parseFloat(v.toFixed(2)) } } })}
				/>
				<PanelSlider
					label='Saturation'
					value={bgS.adjust.saturation}
					min={0}
					max={3}
					step={0.01}
					onChange={(v) => onChange({ ...settings, bg: { ...bgS, adjust: { ...bgS.adjust, saturation: parseFloat(v.toFixed(2)) } } })}
				/>

				<CheckboxRow
					label='Horizontal Flip'
					checked={bgS.adjust.hFlip}
					onChange={() => onChange({ ...settings, bg: { ...bgS, adjust: { ...bgS.adjust, hFlip: !bgS.adjust.hFlip } } })}
					mb={0}
				/>
			</div>

		</div>
	);
}

export default memo(VideoAdjustPanel);
