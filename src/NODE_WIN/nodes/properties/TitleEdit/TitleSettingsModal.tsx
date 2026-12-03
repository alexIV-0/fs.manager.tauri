// src/NODE_WIN/nodes/properties/TitleEdit/TitleSettingsModal.tsx

import { useState, useRef, useCallback, useEffect } from 'react';
import { Check, Copy, LayoutList } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@kit/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { TitleSettings, TitleFormatSettings, VideoFormat, defaultTitleSettings } from './types';
import { normalizeTitleSettings } from '@/Utils/titleAss';
import { DEFAULT_MODAL_SIZE, MIN_MODAL_WIDTH, MIN_MODAL_HEIGHT, DEFAULT_SETTINGS_WIDTH, MIN_SETTINGS_WIDTH, MAX_SETTINGS_WIDTH } from './constants';
import ModalShell from '../ModalShell';
import { useWindowHost } from '../host';
import TitlePreviewPane from './TitlePreviewPane';
import TitleSettingsPanel from './TitleSettingsPanel';
import PresetsPanel from './PresetsPanel';

const FORMAT_TABS: { value: VideoFormat; label: string }[] = [
	{ value: 'landscape', label: 'Landscape' },
	{ value: 'portrait', label: 'Portrait' },
	{ value: 'square', label: 'Square' },
];

const DEFAULT_PLACEHOLDER = 'The quick brown fox jumps over the lazy dog';

const SHELL_CONFIG = {
	defaultSize: DEFAULT_MODAL_SIZE,
	minWidth: MIN_MODAL_WIDTH,
	minHeight: MIN_MODAL_HEIGHT,
	defaultPanelWidth: DEFAULT_SETTINGS_WIDTH,
	minPanelWidth: MIN_SETTINGS_WIDTH,
	maxPanelWidth: MAX_SETTINGS_WIDTH,
};

/** Размер кадра — определение самого формата, общим он быть не может. */
const withFrameOf = (fmt: TitleFormatSettings, frame: TitleFormatSettings): TitleFormatSettings => ({
	...fmt,
	videoWidth: frame.videoWidth,
	videoHeight: frame.videoHeight,
});

interface TitleSettingsModalProps {
	value: string;
	onSave: (value: string) => void;
	onClose: () => void;
}

export default function TitleSettingsModal({ value, onSave, onClose }: TitleSettingsModalProps) {
	const [settings, setSettings] = useState<TitleSettings>(() => {
		if (value) {
			try {
				// Приводим старые записи к текущей форме (общий padding плашки → X/Y и т.п.).
				return normalizeTitleSettings(JSON.parse(value) as TitleSettings);
			} catch {}
		}
		return defaultTitleSettings();
	});

	const host = useWindowHost();
	const projectPath = host.useProjectPath();

	const [activeFormat, setActiveFormat] = useState<VideoFormat>('landscape');
	const [placeholderText, setPlaceholderText] = useState(DEFAULT_PLACEHOLDER);
	const [presetsOpen, setPresetsOpen] = useState(false);
	const canvasRef = useRef<HTMLCanvasElement>(null);

	const currentFormatSettings = settings[activeFormat];

	const handleFormatChange = useCallback((format: VideoFormat) => setActiveFormat(format), []);

	// Правка всегда уходит только в открытый формат.
	const handleSettingsChange = useCallback(
		(next: TitleFormatSettings) => setSettings((prev) => ({ ...prev, [activeFormat]: next })),
		[activeFormat],
	);

	// Разовое действие: раскатать открытый формат на остальные два. Дальше форматы
	// живут независимо — связи с источником копирования не остаётся.
	const [justCopied, setJustCopied] = useState(false);
	useEffect(() => {
		if (!justCopied) return;
		const t = setTimeout(() => setJustCopied(false), 1400);
		return () => clearTimeout(t);
	}, [justCopied]);

	const handleCopyToAll = useCallback(() => {
		setSettings((prev) => {
			const base = prev[activeFormat];
			return {
				...prev,
				landscape: withFrameOf(base, prev.landscape),
				portrait: withFrameOf(base, prev.portrait),
				square: withFrameOf(base, prev.square),
			};
		});
		setJustCopied(true);
	}, [activeFormat]);

	const handleVideoSizeChange = useCallback(
		(width: number, height: number) =>
			setSettings((prev) => ({
				...prev,
				[activeFormat]: { ...prev[activeFormat], videoWidth: width, videoHeight: height },
			})),
		[activeFormat],
	);

	// Шрифты выбранных форматов кладём в проект ЗДЕСЬ — пока мы на машине, где они
	// есть (их только что рисовали в превью). Дальше проект едет между машинами
	// целиком, и нода на воркере возьмёт шрифт оттуда, а не будет искать в системе.
	// Сбой копирования сохранение не отменяет: настройки — работа пользователя.
	const handleSave = useCallback(async () => {
		await host.fonts.stashInProject(
			projectPath,
			FORMAT_TABS.map((t) => settings[t.value]?.text?.font).filter(Boolean),
		);
		onSave(JSON.stringify(settings));
		onClose();
	}, [settings, projectPath, onSave, onClose, host]);

	const activeLabel = FORMAT_TABS.find((t) => t.value === activeFormat)?.label ?? '';

	return (
		<ModalShell
			title='Title Settings'
			onClose={onClose}
			onSave={handleSave}
			config={SHELL_CONFIG}
			// Подсказки в шапке — снизу: подсказка kit/ui не в портале, а окно режет всё, что за его краем.
			headerLeft={
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							onClick={() => setPresetsOpen((prev) => !prev)}
							className={cn(
								'h-[30px] w-[30px] rounded hover:text-ws-2 [&_svg]:size-[18px]',
								presetsOpen ? 'bg-ws-raised text-ws-2 hover:bg-ws-raised' : 'text-ws-4 hover:bg-ws-hover',
							)}
						>
							<LayoutList size={18} strokeWidth={1.5} />
						</Button>
					</TooltipTrigger>
					<TooltipContent side='bottom'>Presets</TooltipContent>
				</Tooltip>
			}
			headerCenter={
				<div className='flex flex-1 items-center justify-center gap-4'>
					<span className='whitespace-nowrap text-[0.8125rem] font-medium text-ws-2'>Title Settings</span>
					{/* activationMode='manual': стрелки только двигают фокус, формат меняется по клику/Enter — как у Tabs MUI. */}
					<Tabs value={activeFormat} onValueChange={(v) => handleFormatChange(v as VideoFormat)} activationMode='manual'>
						<TabsList className='h-8 gap-0 rounded-none bg-transparent p-0'>
							{FORMAT_TABS.map((tab) => (
								<TabsTrigger
									key={tab.value}
									value={tab.value}
									className='h-8 rounded-none border-b-2 border-transparent px-3 py-0 text-[0.6875rem] font-normal text-ws-4 hover:text-ws-2 data-[state=active]:border-ws-3 data-[state=active]:bg-transparent data-[state=active]:text-ws-2 data-[state=active]:shadow-none'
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
						<button
							type='button'
							onClick={handleCopyToAll}
							className={cn(
								'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-3 border border-border bg-transparent px-2 py-[3px] text-[0.6875rem] hover:bg-ws-raised hover:text-ws-2',
								justCopied ? 'text-ws-2' : 'text-ws-4',
							)}
						>
							{justCopied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
							{justCopied ? 'Copied' : 'Copy to all formats'}
						</button>
					</TooltipTrigger>
					<TooltipContent side='bottom'>
						{`Скопировать настройки «${activeLabel}» в остальные форматы (размер кадра у каждого свой)`}
					</TooltipContent>
				</Tooltip>
			}
			canvasSlot={
				<>
					<PresetsPanel
						isOpen={presetsOpen}
						currentSettings={settings}
						onLoad={(newSettings) => {
							// Пресет описывает ВИД титров, а `encode` в том же JSON — настройка выхода
							// ноды (попап в шапке). Загрузка пресета заменяет настройки целиком, и без
							// этой строки выбранный кодек молча возвращался бы к дефолту.
							// Базу сравнения берём из пресета: старая описывала уже не эти форматы.
							setSettings((prev) => ({ ...newSettings, encode: prev.encode }));
							setPresetsOpen(false);
						}}
						onClose={() => setPresetsOpen(false)}
						canvasRef={canvasRef}
					/>
					<TitlePreviewPane
						settings={currentFormatSettings}
						format={activeFormat}
						placeholderText={placeholderText}
						onPlaceholderTextChange={setPlaceholderText}
						onVideoSizeChange={handleVideoSizeChange}
						canvasRef={canvasRef}
					/>
				</>
			}
			panelSlot={(panelWidth) => (
				<TitleSettingsPanel settings={currentFormatSettings} onChange={handleSettingsChange} width={panelWidth} />
			)}
		/>
	);
}
