// src/NODE_WIN/nodes/properties/KeyingEdit/KeyingPanel.tsx

import { memo, useRef, useCallback } from 'react';
import { unwrap } from '@/Utils/specta';
import { Pipette } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import PanelSlider from '../PanelSlider';
import { MyPopoverColor } from '@/components/MyPopoverColor';
import { SectionLabel, CheckboxRow, FilePickerButton } from '../PanelUI';
import { KeyingSettings } from './types';
import { type PixelInfo } from './KeyingPreview';
import { useWindowHost } from '../host';

function fileBasename(p: string): string {
	return p.split(/[/\\]/).pop() ?? p;
}

interface KeyingPanelProps {
	settings: KeyingSettings;
	onChange: (s: KeyingSettings) => void;
	width: number;
	filePath: string;
	onSelectFile: (p: string) => void;
	onEyedropperStart: (target: 'chromakey' | 'colorkey' | 'despill') => void;
	hoveredPixel?: PixelInfo | null;
}

function KeyingPanel({ settings, onChange, width, filePath, onSelectFile, onEyedropperStart, hoveredPixel }: KeyingPanelProps) {
	const host = useWindowHost();

	const settingsRef = useRef(settings);
	settingsRef.current = settings;

	// Native Tauri file dialog — returns an absolute path. A web <input type=file>
	// can't: in WKWebView the File object has no `.path`, so the preview would get a
	// bare filename and fail to load. Mirrors VideoAdjustPanel.
	const selectPreviewFile = useCallback(() => {
		host.files
			.pick({
				multiSelect: false,
				filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff'] }],
			})
			.then((r) => { const paths = unwrap(r); if (paths?.length > 0) onSelectFile(paths[0]); })
			.catch(() => {});
	}, [onSelectFile, host]);

	const { chromakey, colorkey, lumakey, despill, edge } = settings;

	const onChromakeyColorChange = useCallback(
		(c: string) => {
			const s = settingsRef.current;
			onChange({ ...s, chromakey: { ...s.chromakey, color: c } });
		},
		[onChange],
	);

	const onColorkeyColorChange = useCallback(
		(c: string) => {
			const s = settingsRef.current;
			onChange({ ...s, colorkey: { ...s.colorkey, color: c } });
		},
		[onChange],
	);

	const onDespillColorChange = useCallback(
		(c: string) => {
			const s = settingsRef.current;
			onChange({ ...s, despill: { ...s.despill, color: c } });
		},
		[onChange],
	);

	// Eyedropper color row is Keying-specific — kept inline
	const renderColorRow = (currentColor: string, onColorChange: (c: string) => void, eyedropperTarget: 'chromakey' | 'colorkey' | 'despill') => (
		<div className='mb-1 flex items-center gap-2'>
			<span className='shrink-0 text-[0.6875rem] text-ws-4'>Color</span>
			<MyPopoverColor color={currentColor} onChange={onColorChange} size={22} />
			<span className='font-mono text-[0.625rem] text-ws-4'>{currentColor}</span>
			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						variant='ghost'
						size='icon'
						onClick={() => onEyedropperStart(eyedropperTarget)}
						className='ml-auto h-6 w-6 rounded border border-border bg-ws-control text-ws-4 hover:bg-ws-bubble hover:text-ws-2 [&_svg]:size-[13px]'
					>
						<Pipette size={13} />
					</Button>
				</TooltipTrigger>
				{/* Окно настроек лежит поверх всего (z 9999) — подсказка должна быть выше. */}
				<TooltipContent side='top' className='z-[10000] px-2 py-1 text-[0.6875rem]'>
					Pick color from preview
				</TooltipContent>
			</Tooltip>
		</div>
	);

	return (
		<div
			className='nodrag flex shrink-0 flex-col overflow-y-auto overflow-x-hidden border-l border-border bg-ws-panel'
			style={{ width, minWidth: width, maxWidth: width }}
		>
			{/* ══ FILE ══════════════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<SectionLabel>File</SectionLabel>

				<FilePickerButton filePath={filePath} onClick={selectPreviewFile} tooltipTitle='Select video/image for keying preview'>
					{filePath ? fileBasename(filePath) : 'Select file...'}
				</FilePickerButton>
			</div>

			{/* ── RGBA info — updates on hover over keyed preview ────────────── */}
			<div className='mx-3 mb-2 flex min-h-[26px] items-center gap-1 rounded border border-border bg-ws-well px-2 py-[5px]'>
				{hoveredPixel ? (
					<>
						<div
							className='h-3.5 w-3.5 shrink-0 rounded-2 border border-border'
							style={{ backgroundColor: `rgba(${hoveredPixel.r},${hoveredPixel.g},${hoveredPixel.b},1)` }}
						/>
						{[
							{ label: 'R', value: hoveredPixel.r, color: 'text-destructive' },
							{ label: 'G', value: hoveredPixel.g, color: 'text-success' },
							{ label: 'B', value: hoveredPixel.b, color: 'text-info' },
							{ label: 'A', value: hoveredPixel.a, color: 'text-violet' },
						].map(({ label, value, color }) => (
							<div key={label} className='flex items-baseline gap-0.5'>
								<span className={`font-mono text-[0.5625rem] leading-none ${color}`}>{label}</span>
								<span className='min-w-6 text-right font-mono text-[0.625rem] leading-none text-ws-2'>
									{value}
								</span>
							</div>
						))}
						<span className='ml-1 font-mono text-[0.5625rem] text-ws-5'>
							{Math.round((hoveredPixel.a / 255) * 100)}%α
						</span>
					</>
				) : (
					<span className='font-mono text-[0.625rem] text-ws-5'>hover keying preview → RGBA</span>
				)}
			</div>

			<Separator />

			{/* ══ CHROMAKEY ═════════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<CheckboxRow
					label='Chromakey'
					checked={chromakey.enabled}
					onChange={() => onChange({ ...settings, chromakey: { ...chromakey, enabled: !chromakey.enabled } })}
					accentColor='hsl(var(--success))'
				/>

				{chromakey.enabled && (
					<>
						{renderColorRow(chromakey.color, onChromakeyColorChange, 'chromakey')}
						<PanelSlider
							label='Similarity'
							value={chromakey.similarity}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, chromakey: { ...s.chromakey, similarity: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<PanelSlider
							label='Blend'
							value={chromakey.blend}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, chromakey: { ...s.chromakey, blend: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<CheckboxRow
							label='YUV color space'
							checked={chromakey.yuv}
							onChange={() => onChange({ ...settings, chromakey: { ...chromakey, yuv: !chromakey.yuv } })}
						/>
					</>
				)}
			</div>

			<Separator />

			{/* ══ COLORKEY ══════════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<CheckboxRow
					label='Colorkey'
					checked={colorkey.enabled}
					onChange={() => onChange({ ...settings, colorkey: { ...colorkey, enabled: !colorkey.enabled } })}
					accentColor='hsl(var(--warning))'
				/>

				{colorkey.enabled && (
					<>
						{renderColorRow(colorkey.color, onColorkeyColorChange, 'colorkey')}
						<PanelSlider
							label='Similarity'
							value={colorkey.similarity}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, colorkey: { ...s.colorkey, similarity: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<PanelSlider
							label='Blend'
							value={colorkey.blend}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, colorkey: { ...s.colorkey, blend: parseFloat(v.toFixed(2)) } });
							}}
						/>
					</>
				)}
			</div>

			<Separator />

			{/* ══ LUMAKEY ═══════════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<CheckboxRow
					label='Lumakey'
					checked={lumakey.enabled}
					onChange={() => onChange({ ...settings, lumakey: { ...lumakey, enabled: !lumakey.enabled } })}
					accentColor='hsl(var(--violet))'
				/>

				{lumakey.enabled && (
					<>
						<PanelSlider
							label='Threshold'
							value={lumakey.threshold}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, lumakey: { ...s.lumakey, threshold: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<PanelSlider
							label='Tolerance'
							value={lumakey.tolerance}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, lumakey: { ...s.lumakey, tolerance: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<PanelSlider
							label='Softness'
							value={lumakey.softness}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, lumakey: { ...s.lumakey, softness: parseFloat(v.toFixed(2)) } });
							}}
						/>
					</>
				)}
			</div>

			<Separator />

			{/* ══ DESPILL ═══════════════════════════════════════════════════════ */}
			<div className='p-3 pb-2'>
				<CheckboxRow
					label='Despill'
					checked={despill.enabled}
					onChange={() => onChange({ ...settings, despill: { ...despill, enabled: !despill.enabled } })}
					accentColor='hsl(var(--info))'
				/>

				{despill.enabled && (
					<>
						{renderColorRow(despill.color, onDespillColorChange, 'despill')}
						<PanelSlider
							label='Mix'
							value={despill.mix}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, despill: { ...s.despill, mix: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<PanelSlider
							label='Expand'
							value={despill.expand}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, despill: { ...s.despill, expand: parseFloat(v.toFixed(2)) } });
							}}
						/>
						<PanelSlider
							label='Brightness'
							value={despill.brightness}
							min={0}
							max={1}
							step={0.01}
							onChange={(v) => {
								const s = settingsRef.current;
								onChange({ ...s, despill: { ...s.despill, brightness: parseFloat(v.toFixed(2)) } });
							}}
						/>
					</>
				)}
			</div>

			<Separator />

			{/* ══ EDGE REFINEMENT ═══════════════════════════════════════════════ */}
			<div className='p-3'>
				<SectionLabel>Edge Refinement</SectionLabel>

				<PanelSlider
					label='Erosion'
					value={edge.erosion}
					min={0}
					max={5}
					step={1}
					onChange={(v) => {
						const s = settingsRef.current;
						onChange({ ...s, edge: { ...s.edge, erosion: Math.round(v) } });
					}}
				/>
				<PanelSlider
					label='Dilation'
					value={edge.dilation}
					min={0}
					max={5}
					step={1}
					onChange={(v) => {
						const s = settingsRef.current;
						onChange({ ...s, edge: { ...s.edge, dilation: Math.round(v) } });
					}}
				/>
				<PanelSlider
					label='Edge Blur'
					value={edge.blur}
					min={0}
					max={3}
					step={0.1}
					onChange={(v) => {
						const s = settingsRef.current;
						onChange({ ...s, edge: { ...s.edge, blur: parseFloat(v.toFixed(1)) } });
					}}
				/>
			</div>
		</div>
	);
}

export default memo(KeyingPanel);
