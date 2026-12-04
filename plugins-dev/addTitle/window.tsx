// Полное переносимое окно addTitle 0.2: прежние TitleEdit-панели, canvas, форматы,
// подложки, проектные/системные шрифты, пресеты и ASS render-bar. Только WindowProps/host.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, LayoutList } from 'lucide-react';
import type { WindowProps } from '../../kit/plugin/contract';
import { defaultTitleSettings, normalizeTitleSettings, type TitleFormatSettings, type TitleSettings, type VideoFormat } from '../../kit/media/titleAss';
import { Button } from '../../kit/ui/button';
import { Tabs, TabsList, TabsTrigger } from '../../kit/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../kit/ui/tooltip';
import { cn } from '../../kit/ui/cn';
import TitlePreviewPane from './TitlePreviewPane';
import TitleSettingsPanel from './TitleSettingsPanel';
import PresetsPanel from './PresetsPanel';

const FORMAT_TABS: { value: VideoFormat; label: string }[] = [
	{ value: 'landscape', label: 'Landscape' }, { value: 'portrait', label: 'Portrait' }, { value: 'square', label: 'Square' },
];
const DEFAULT_PLACEHOLDER = 'The quick brown fox jumps over the lazy dog';
const withFrameOf = (format: TitleFormatSettings, frame: TitleFormatSettings): TitleFormatSettings => ({ ...format, videoWidth: frame.videoWidth, videoHeight: frame.videoHeight });

function windowSettings(value: Record<string, unknown>): TitleSettings {
	if (Object.keys(value).length > 0) {
		try { return normalizeTitleSettings(value as unknown as TitleSettings); } catch {}
	}
	return defaultTitleSettings();
}

export default function AddTitleWindow({ value, onChange, inputs, host }: WindowProps<Record<string, unknown>>) {
	const [settings, setSettings] = useState<TitleSettings>(() => windowSettings(value));
	const settingsRef = useRef(settings); settingsRef.current = settings;
	const [activeFormat, setActiveFormat] = useState<VideoFormat>('landscape');
	const [placeholderText, setPlaceholderText] = useState(DEFAULT_PLACEHOLDER);
	const [presetsOpen, setPresetsOpen] = useState(false); const [justCopied, setJustCopied] = useState(false);
	const [panelWidth, setPanelWidth] = useState(280); const [commitVersion, setCommitVersion] = useState(0);
	const canvasRef = useRef<HTMLCanvasElement>(null); const committedRef = useRef(false);
	const valueKey = JSON.stringify(value);
	useEffect(() => { setSettings(windowSettings(value)); }, [valueKey]);
	useEffect(() => { if (!justCopied) return; const timer = setTimeout(() => setJustCopied(false), 1400); return () => clearTimeout(timer); }, [justCopied]);
	const commit = useCallback((next: TitleSettings) => {
		committedRef.current = true; setSettings(next); setCommitVersion((version) => version + 1);
		onChange(next as unknown as Record<string, unknown>);
	}, [onChange]);
	const current = settings[activeFormat];
	const updateCurrent = useCallback((next: TitleFormatSettings) => commit({ ...settingsRef.current, [activeFormat]: next }), [activeFormat, commit]);
	const copyToAll = useCallback(() => {
		const previous = settingsRef.current; const base = previous[activeFormat];
		commit({ ...previous, landscape: withFrameOf(base, previous.landscape), portrait: withFrameOf(base, previous.portrait), square: withFrameOf(base, previous.square) });
		setJustCopied(true);
	}, [activeFormat, commit]);
	// В v2 каждая правка уже onChange/Ctrl+Z, отдельного Save нет. Поэтому прежний
	// stash из handleSave выполняется после изменений (debounce) и при закрытии окна.
	useEffect(() => {
		if (!committedRef.current) return;
		const timer = setTimeout(() => { void host.fontFiles.stashInProject(FORMAT_TABS.map((tab) => settingsRef.current[tab.value].text.font).filter(Boolean)); }, 350);
		return () => clearTimeout(timer);
	}, [host, commitVersion]);
	useEffect(() => () => {
		if (committedRef.current) void host.fontFiles.stashInProject(FORMAT_TABS.map((tab) => settingsRef.current[tab.value].text.font).filter(Boolean));
	}, [host]);
	// Прежняя перетаскиваемая граница панели настроек.
	const resizingRef = useRef(false); const resizeStart = useRef({ x: 0, width: 280 });
	useEffect(() => {
		const move = (event: MouseEvent) => { if (resizingRef.current) setPanelWidth(Math.min(420, Math.max(200, Math.round(resizeStart.current.width + resizeStart.current.x - event.clientX)))); };
		const up = () => { resizingRef.current = false; };
		window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
		return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
	}, []);
	const activeLabel = FORMAT_TABS.find((tab) => tab.value === activeFormat)?.label ?? '';
	return <TooltipProvider><div className='flex h-full min-h-[520px] flex-col overflow-hidden bg-background text-foreground' data-testid='add-title-full-window'>
		<div className='flex h-10 shrink-0 items-center gap-2 border-b border-border bg-card px-3'>
			<Tooltip><TooltipTrigger asChild><Button variant='ghost' size='icon' data-testid='presets-toggle' onClick={() => setPresetsOpen((open) => !open)} className={cn('h-[30px] w-[30px] rounded hover:text-ws-2 [&_svg]:size-[18px]', presetsOpen ? 'bg-ws-raised text-ws-2 hover:bg-ws-raised' : 'text-ws-4 hover:bg-ws-hover')}><LayoutList size={18} strokeWidth={1.5} /></Button></TooltipTrigger><TooltipContent side='bottom'>Presets</TooltipContent></Tooltip>
			<div className='flex flex-1 items-center justify-center gap-4'><span className='whitespace-nowrap text-[0.8125rem] font-medium text-ws-2'>Title Settings</span><Tabs value={activeFormat} onValueChange={(next) => setActiveFormat(next as VideoFormat)} activationMode='manual'><TabsList className='h-8 gap-0 rounded-none bg-transparent p-0'>{FORMAT_TABS.map((tab) => <TabsTrigger key={tab.value} value={tab.value} data-testid={`format-${tab.value}`} className='h-8 rounded-none border-b-2 border-transparent px-3 py-0 text-[0.6875rem] font-normal text-ws-4 hover:text-ws-2 data-[state=active]:border-ws-3 data-[state=active]:bg-transparent data-[state=active]:text-ws-2 data-[state=active]:shadow-none'>{tab.label}</TabsTrigger>)}</TabsList></Tabs></div>
			<Tooltip><TooltipTrigger asChild><button type='button' data-testid='copy-all-formats' onClick={copyToAll} className={cn('inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-3 border border-border bg-transparent px-2 py-[3px] text-[0.6875rem] hover:bg-ws-raised hover:text-ws-2', justCopied ? 'text-ws-2' : 'text-ws-4')}>{justCopied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}{justCopied ? 'Copied' : 'Copy to all formats'}</button></TooltipTrigger><TooltipContent side='bottom'>{`Скопировать настройки «${activeLabel}» в остальные форматы (размер кадра у каждого свой)`}</TooltipContent></Tooltip>
		</div>
		<div className='relative flex min-h-0 flex-1 overflow-hidden'>
			<div className='relative min-w-0 flex-1 overflow-hidden'>
				<PresetsPanel isOpen={presetsOpen} currentSettings={settings} onLoad={(loaded) => { const normalized = windowSettings(loaded as unknown as Record<string, unknown>); commit({ ...normalized, encode: settingsRef.current.encode }); setPresetsOpen(false); }} onClose={() => setPresetsOpen(false)} canvasRef={canvasRef} host={host} />
				<TitlePreviewPane settings={current} format={activeFormat} placeholderText={placeholderText} onPlaceholderTextChange={setPlaceholderText} onVideoSizeChange={(width, height) => commit({ ...settingsRef.current, [activeFormat]: { ...settingsRef.current[activeFormat], videoWidth: width, videoHeight: height } })} canvasRef={canvasRef} inputs={inputs} host={host} />
			</div>
			<div onMouseDown={(event) => { event.preventDefault(); resizingRef.current = true; resizeStart.current = { x: event.clientX, width: panelWidth }; }} className='w-1.5 shrink-0 cursor-ew-resize hover:bg-ws-bubble' />
			<TitleSettingsPanel settings={current} onChange={updateCurrent} width={panelWidth} host={host} />
		</div>
	</div></TooltipProvider>;
}
