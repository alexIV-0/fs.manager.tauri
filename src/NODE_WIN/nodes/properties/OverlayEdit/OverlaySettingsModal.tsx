// src/NODE_WIN/nodes/properties/OverlayEdit/OverlaySettingsModal.tsx

import { useState, useRef, useEffect, useCallback } from 'react';
import { commands, unwrap } from '@/Utils/specta';
import { Box, Tabs, Tab, Tooltip, Typography } from '@mui/material';
import { Check, Copy } from 'lucide-react';
import { greyColor } from '@/Store/Color/grayColor';
import { OverlaySettings, OverlayFormatSettings, VideoFormat, defaultOverlaySettings, transferOverlayFormat } from './types';
import { DEFAULT_MODAL_SIZE, MIN_MODAL_WIDTH, MIN_MODAL_HEIGHT, DEFAULT_PANEL_WIDTH, MIN_PANEL_WIDTH, MAX_PANEL_WIDTH } from './constants';
import ModalShell from '../ModalShell';
import OverlayCanvas from './OverlayCanvas';
import OverlaySettingsPanel from './OverlaySettingsPanel';
import { usePathStore } from '@/Store/Node/usePathStore';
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
	const projectPath = usePathStore((s) => s.path);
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
		commands
			.readMediaPreview(p)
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
		commands.readMediaPreview(p).then((rp) => setBgDataUrl(unwrap(rp))).catch(() => {});
	});

	useEffect(() => {
		const fgAbs = settings.fgFilePath ? toAbsolutePath(settings.fgFilePath, projectPath) : '';
		const bgAbs = settings.bgFilePath ? toAbsolutePath(settings.bgFilePath, projectPath) : '';
		if (fgAbs) {
			commands.checkFilePath(fgAbs, null).then((r) => {
				if (!unwrap(r) || fgUp.upstreamWins()) return;
				setEffectiveFgPath(fgAbs);
				commands.readMediaPreview(fgAbs).then((rp) => setFgDataUrl(unwrap(rp))).catch(() => {});
			}).catch(() => {});
		}
		if (bgAbs) {
			commands.checkFilePath(bgAbs, null).then((r) => {
				if (!unwrap(r) || bgUp.upstreamWins()) return;
				setEffectiveBgPath(bgAbs);
				commands.readMediaPreview(bgAbs).then((rp) => setBgDataUrl(unwrap(rp))).catch(() => {});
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
		const dataUrl: string = await commands.readMediaPreview(p).then(unwrap).catch(() => '');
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
	}, [projectPath]);

	const handleBgFile = useCallback((p: string) => {
		bgUp.markManual();
		setEffectiveBgPath(p);
		setSettings((prev) => ({ ...prev, bgFilePath: toStoredPath(p, projectPath) }));
		commands.readMediaPreview(p).then((r) => setBgDataUrl(unwrap(r))).catch(() => {});
	}, [projectPath]);

	const defColor = greyColor(80);
	const labelColor = greyColor(55);
	const activeLabel = FORMAT_TABS.find((t) => t.value === activeFormat)?.label ?? '';

	return (
		<ModalShell
			title='Overlay & Offset'
			onClose={onClose}
			onSave={handleSave}
			config={SHELL_CONFIG}
			headerCenter={
				<Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
					<Typography fontSize={13} fontWeight={500} color={defColor} sx={{ whiteSpace: 'nowrap' }}>
						Overlay &amp; Offset
					</Typography>
					<Tabs
						value={activeFormat}
						onChange={(_, v) => handleFormatChange(v)}
						sx={{
							minHeight: 32,
							'& .MuiTabs-indicator': { height: 2, backgroundColor: greyColor(70) },
							'& .MuiTab-root': {
								minHeight: 32, py: 0, px: 1.5, fontSize: 11,
								color: labelColor, textTransform: 'none',
								'&.Mui-selected': { color: defColor },
							},
						}}
					>
						{FORMAT_TABS.map((tab) => (
							<Tab key={tab.value} value={tab.value} label={tab.label} disableRipple />
						))}
					</Tabs>
				</Box>
			}
			headerExtra={
				<Tooltip title={`Перенести слой из «${activeLabel}» в остальные форматы: размер — по короткой стороне кадра, положение — от того же угла или центра`}>
					<Box
						component='button'
						onClick={handleCopyToAll}
						sx={{
							display: 'inline-flex',
							alignItems: 'center',
							gap: '4px',
							px: 1,
							py: '3px',
							borderRadius: '3px',
							fontSize: 11,
							cursor: 'pointer',
							whiteSpace: 'nowrap',
							border: `1px solid ${greyColor(28)}`,
							backgroundColor: 'transparent',
							color: justCopied ? defColor : labelColor,
							'&:hover': { color: defColor, backgroundColor: greyColor(25) },
						}}
					>
						{justCopied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
						{justCopied ? 'Copied' : 'Copy to all formats'}
					</Box>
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
