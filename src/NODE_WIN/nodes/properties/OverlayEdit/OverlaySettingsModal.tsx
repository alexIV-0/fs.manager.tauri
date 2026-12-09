// src/NODE_WIN/nodes/properties/OverlayEdit/OverlaySettingsModal.tsx

import { useState, useRef, useEffect, useCallback } from 'react';
import { unwrap } from '@/Utils/specta';
import { Check, Copy } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Tabs, TabsList, TabsTrigger } from '@kit/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { OverlaySettings, OverlayFormatSettings, VideoFormat, defaultOverlaySettings, transferOverlayFormat } from './types';
import { DEFAULT_MODAL_SIZE, MIN_MODAL_WIDTH, MIN_MODAL_HEIGHT, DEFAULT_PANEL_WIDTH, MIN_PANEL_WIDTH, MAX_PANEL_WIDTH } from './constants';
import ModalShell from '../ModalShell';
import OverlayCanvas from './OverlayCanvas';
import OverlaySettingsPanel from './OverlaySettingsPanel';
import { useWindowHost } from '../host';
import { useUpstreamPreview } from '@/NODE_WIN/hooks/useUpstreamFile';
import { toAbsolutePath, toStoredPath } from '@/Utils/projectPath';

const FORMAT_TABS: { value: VideoFormat; label: string }[] = [
	{ value: 'landscape', label: 'Landscape' },
	{ value: 'portrait', label: 'Portrait' },
	{ value: 'square', label: 'Square' },
];

const SHELL_CONFIG = {
	defaultSize: DEFAULT_MODAL_SIZE,
	minWidth: MIN_MODAL_WIDTH,
	minHeight: MIN_MODAL_HEIGHT,
	defaultPanelWidth: DEFAULT_PANEL_WIDTH,
	minPanelWidth: MIN_PANEL_WIDTH,
	maxPanelWidth: MAX_PANEL_WIDTH,
};

interface OverlaySettingsModalProps {
	value: string;
	onSave: (value: string) => void;
	onClose: () => void;
}

export default function OverlaySettingsModal({ value, onSave, onClose }: OverlaySettingsModalProps) {
	const host = useWindowHost();
	const [settings, setSettings] = useState<OverlaySettings>(() => {
		if (value) {
			try {
				return JSON.parse(value) as OverlaySettings;
			} catch {}
		}
		return defaultOverlaySettings();
	});

	const [activeFormat, setActiveFormat] = useState<VideoFormat>('landscape');
	const [lockAspect, setLockAspect] = useState(true);

	// Пути в settings.fg/bgFilePath хранятся в stored-форме (relative к проекту если внутри,
	// иначе absolute). UI получает absolute и только после подтверждения существования файла.
	const projectPath = host.useProjectPath();
	const [effectiveFgPath, setEffectiveFgPath] = useState('');
	const [effectiveBgPath, setEffectiveBgPath] = useState('');
	const [fgDataUrl, setFgDataUrl] = useState('');
	const [bgDataUrl, setBgDataUrl] = useState('');

	const canvasRef = useRef<HTMLCanvasElement>(null);

	// Результаты нод на входах FG/BG — в превью, пока файл не выбран руками (в настройки не пишем).
	// Пропорции слоя FG подгоняем под файл: ширина и центр слоя остаются, меняется высота.
	// Иначе файл растягивается в рамку прежних пропорций — и в превью, и в рендере (он берёт
	// scaleW/scaleH из настроек). Пишется в настройки как любая правка — до Save не сохраняется.
	const fgUp = useUpstreamPreview(['inputFG'], (p) => {
		setEffectiveFgPath(p);
		host.files
			.mediaPreview(p)
			.then(unwrap)
			.then((dataUrl) => {
				setFgDataUrl(dataUrl);
				const img = new Image();
				img.onload = () => {
					if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
					const ratio = img.naturalWidth / img.naturalHeight;
					setSettings((prev) => {
						const next = { ...prev };
						for (const fmt of ['landscape', 'portrait', 'square'] as VideoFormat[]) {
							const f = prev[fmt];
							if (f.scaleH > 0 && Math.abs(f.scaleW / f.scaleH - ratio) < 0.01) continue;
							// Ширина прежняя, высота по файлу; не влезает в кадр — уменьшаем оба размера.
							let scaleW = f.scaleW;
							let scaleH = scaleW / ratio;
							const fit = Math.min(1, f.bgWidth / scaleW, f.bgHeight / scaleH);
							scaleW *= fit;
							scaleH *= fit;
							const cx = f.posX + f.scaleW / 2;
							const cy = f.posY + f.scaleH / 2;
							const r2 = (v: number) => parseFloat(v.toFixed(2));
							next[fmt] = { ...f, scaleW: r2(scaleW), scaleH: r2(scaleH), posX: r2(cx - scaleW / 2), posY: r2(cy - scaleH / 2) };
						}
						return next;
					});
				};
				img.src = dataUrl;
			})
			.catch(() => {});
	});
	const bgUp = useUpstreamPreview(['inputBG'], (p) => {
		setEffectiveBgPath(p);
		host.files.mediaPreview(p).then((rp) => setBgDataUrl(unwrap(rp))).catch(() => {});
	});

	useEffect(() => {
		const fgAbs = settings.fgFilePath ? toAbsolutePath(settings.fgFilePath, projectPath) : '';
		const bgAbs = settings.bgFilePath ? toAbsolutePath(settings.bgFilePath, projectPath) : '';
		if (fgAbs) {
			host.files.check(fgAbs, null).then((r) => {
				if (!unwrap(r) || fgUp.upstreamWins()) return;
				setEffectiveFgPath(fgAbs);
				host.files.mediaPreview(fgAbs).then((rp) => setFgDataUrl(unwrap(rp))).catch(() => {});
			}).catch(() => {});
		}
		if (bgAbs) {
			host.files.check(bgAbs, null).then((r) => {
				if (!unwrap(r) || bgUp.upstreamWins()) return;
				setEffectiveBgPath(bgAbs);
				host.files.mediaPreview(bgAbs).then((rp) => setBgDataUrl(unwrap(rp))).catch(() => {});
			}).catch(() => {});
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const currentFormatSettings = settings[activeFormat];

	const handleFormatChange = useCallback((format: VideoFormat) => setActiveFormat(format), []);

	const handleFormatSettingsChange = useCallback(
		(newFmt: OverlayFormatSettings) => setSettings((prev) => ({ ...prev, [activeFormat]: newFmt })),
		[activeFormat],
	);

	// Разовое действие, как в титрах: раскатать открытый формат на остальные два с
	// пересчётом под их кадр (`transferOverlayFormat`). Дальше форматы живут независимо.
	const [justCopied, setJustCopied] = useState(false);
	useEffect(() => {
		if (!justCopied) return;
		const t = setTimeout(() => setJustCopied(false), 1400);
		return () => clearTimeout(t);
	}, [justCopied]);

	const handleCopyToAll = useCallback(() => {
		setSettings((prev) => {
			const base = prev[activeFormat];
			const next = { ...prev };
			for (const fmt of ['landscape', 'portrait', 'square'] as VideoFormat[]) {
				if (fmt !== activeFormat) next[fmt] = transferOverlayFormat(base, prev[fmt]);
			}
			return next;
		});
		setJustCopied(true);
	}, [activeFormat]);

	const handleSave = useCallback(() => {
		onSave(JSON.stringify(settings));
		onClose();
	}, [settings, onSave, onClose]);

	const handleFgFile = useCallback(async (p: string) => {
		fgUp.markManual();
		setEffectiveFgPath(p);
		const stored = toStoredPath(p, projectPath);
		const dataUrl: string = await host.files.mediaPreview(p).then(unwrap).catch(() => '');
		if (!dataUrl) {
			setSettings((prev) => ({ ...prev, fgFilePath: stored }));
			return;
		}
		setFgDataUrl(dataUrl);
		const dims = await new Promise<{ w: number; h: number } | null>((resolve) => {
			const img = new Image();
			img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
			img.onerror = () => resolve(null);
			img.src = dataUrl;
		});
		setSettings((prev) => {
			const next: OverlaySettings = { ...prev, fgFilePath: stored };
			if (!dims || dims.w <= 0 || dims.h <= 0) return next;
			const formats: VideoFormat[] = ['landscape', 'portrait', 'square'];
			for (const fmt of formats) {
				const { bgWidth, bgHeight } = prev[fmt];
				const ratio = dims.w / dims.h;
				let sw = dims.w, sh = dims.h;
				if (sw > bgWidth || sh > bgHeight) {
					if (bgWidth / bgHeight < ratio) {
						sw = bgWidth; sh = Math.round(bgWidth / ratio);
					} else {
						sh = bgHeight; sw = Math.round(bgHeight * ratio);
					}
				}
				const posX = parseFloat(((bgWidth - sw) / 2).toFixed(2));
				const posY = parseFloat(((bgHeight - sh) / 2).toFixed(2));
				next[fmt] = { ...prev[fmt], scaleW: sw, scaleH: sh, posX, posY };
			}
			return next;
		});
	}, [projectPath, host]);

	const handleBgFile = useCallback((p: string) => {
		bgUp.markManual();
		setEffectiveBgPath(p);
		setSettings((prev) => ({ ...prev, bgFilePath: toStoredPath(p, projectPath) }));
		host.files.mediaPreview(p).then((r) => setBgDataUrl(unwrap(r))).catch(() => {});
	}, [projectPath, host]);

	const activeLabel = FORMAT_TABS.find((t) => t.value === activeFormat)?.label ?? '';

	return (
		<ModalShell
			title='Overlay & Offset'
			onClose={onClose}
			onSave={handleSave}
			config={SHELL_CONFIG}
			headerCenter={
				<div className='flex flex-1 items-center justify-center gap-4'>
					<span className='whitespace-nowrap text-[0.8125rem] font-medium text-ws-2'>Overlay &amp; Offset</span>
					<Tabs value={activeFormat} onValueChange={(v) => handleFormatChange(v as VideoFormat)}>
						<TabsList className='h-8 gap-0 rounded-none bg-transparent p-0'>
							{FORMAT_TABS.map((tab) => (
								<TabsTrigger
									key={tab.value}
									value={tab.value}
									className='h-8 rounded-none border-b-2 border-transparent px-3 py-0 text-[0.6875rem] text-ws-4 hover:text-ws-2 data-[state=active]:border-ws-3 data-[state=active]:bg-transparent data-[state=active]:text-ws-2 data-[state=active]:shadow-none'
								>
									{tab.label}
								</TabsTrigger>
							))}
						</TabsList>
					</Tabs>
				</div>
			}
			headerExtra={
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							size='sm'
							onClick={handleCopyToAll}
							className={cn(
								'h-auto gap-1 rounded-[3px] border border-border bg-transparent px-2 py-[3px] text-[0.6875rem] font-normal hover:bg-ws-hover hover:text-ws-2 [&_svg]:size-3.5',
								justCopied ? 'text-ws-2' : 'text-ws-4',
							)}
						>
							{justCopied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
							{justCopied ? 'Copied' : 'Copy to all formats'}
						</Button>
					</TooltipTrigger>
					{/* Окно настроек лежит поверх всего (z 9999) — подсказка должна быть выше. */}
					<TooltipContent className='z-[10000] max-w-[300px] px-2 py-1 text-[0.6875rem]'>
						{`Перенести слой из «${activeLabel}» в остальные форматы: размер — по короткой стороне кадра, положение — от того же угла или центра`}
					</TooltipContent>
				</Tooltip>
			}
			canvasSlot={
				<OverlayCanvas
					settings={currentFormatSettings}
					onSettingsChange={handleFormatSettingsChange}
					bgImageSrc={bgDataUrl || undefined}
					fgImageSrc={fgDataUrl || undefined}
					canvasRef={canvasRef}
					lockAspect={lockAspect}
					allFormats={settings}
					fgFilePath={effectiveFgPath}
					bgFilePath={effectiveBgPath}
				/>
			}
			panelSlot={(panelWidth) => (
				<OverlaySettingsPanel
					settings={currentFormatSettings}
					onChange={handleFormatSettingsChange}
					width={panelWidth}
					bgFilePath={effectiveBgPath}
					fgFilePath={effectiveFgPath}
					onBgFile={handleBgFile}
					onFgFile={handleFgFile}
					lockAspect={lockAspect}
					onLockAspectChange={setLockAspect}
				/>
			)}
		/>
	);
}
