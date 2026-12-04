// Прежняя выезжающая панель пресетов: поиск, CRUD, index.json, canvas preview и resize.

import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Plus, Search, Trash2, X } from 'lucide-react';
import type { PluginWindowHost } from '../../kit/plugin/contract';
import type { TitleSettings } from '../../kit/media/titleAss';
import { Button } from '../../kit/ui/button';
import { Input } from '../../kit/ui/input';
import { Separator } from '../../kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../kit/ui/tooltip';
import { cn } from '../../kit/ui/cn';
import { deletePreset, loadPresetData, loadPresetIndex, saveNewPreset, savePresetIndex, type TitlePresetItem } from './presets';

export default function PresetsPanel({ isOpen, currentSettings, onLoad, onClose, canvasRef, host }: {
	isOpen: boolean; currentSettings: TitleSettings; onLoad: (settings: TitleSettings) => void; onClose: () => void;
	canvasRef: React.RefObject<HTMLCanvasElement | null>; host: PluginWindowHost;
}) {
	const [presets, setPresets] = useState<TitlePresetItem[]>([]); const [search, setSearch] = useState(''); const [width, setWidth] = useState(220);
	const [isSaving, setIsSaving] = useState(false); const [newPresetName, setNewPresetName] = useState(''); const [hoveredId, setHoveredId] = useState<string | null>(null); const [error, setError] = useState('');
	const panelRef = useRef<HTMLDivElement>(null); const isResizing = useRef(false); const startX = useRef(0); const startWidth = useRef(0);
	const loadPresets = useCallback(async () => { setPresets(await loadPresetIndex(host.presets)); }, [host]);
	useEffect(() => { if (isOpen) void loadPresets(); }, [isOpen, loadPresets]);
	useEffect(() => {
		if (!isOpen) return;
		const outside = (e: MouseEvent) => { if (panelRef.current && !panelRef.current.contains(e.target as Node)) onClose(); };
		const timer = setTimeout(() => document.addEventListener('mousedown', outside), 100);
		return () => { clearTimeout(timer); document.removeEventListener('mousedown', outside); };
	}, [isOpen, onClose]);
	useEffect(() => {
		const move = (e: MouseEvent) => { if (isResizing.current) setWidth(Math.min(350, Math.max(160, startWidth.current + e.clientX - startX.current))); };
		const up = () => { isResizing.current = false; };
		window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
		return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
	}, []);
	const handleSave = useCallback(async () => {
		if (!newPresetName.trim()) return;
		let preview = '';
		if (canvasRef.current) {
			const small = document.createElement('canvas'); small.width = 200; small.height = 112;
			const ctx = small.getContext('2d'); if (ctx) { ctx.drawImage(canvasRef.current, 0, 0, 200, 112); preview = small.toDataURL('image/png'); }
		}
		try { await saveNewPreset(host.presets, newPresetName.trim(), '', currentSettings, preview); setNewPresetName(''); setIsSaving(false); setError(''); await loadPresets(); }
		catch (e) { setError(e instanceof Error ? e.message : String(e)); }
	}, [newPresetName, currentSettings, canvasRef, host, loadPresets]);
	const filtered = presets.filter((preset) => preset.name.toLowerCase().includes(search.toLowerCase()));
	if (!isOpen) return null;
	return <div ref={panelRef} data-testid='presets-panel' style={{ width, boxShadow: '4px 0 20px rgba(0,0,0,0.4)' }} className='absolute inset-y-0 left-0 z-10 flex flex-col border-r border-border bg-ws-well'>
		<div className='flex shrink-0 items-center gap-1 border-b border-border p-2'><div className='relative flex flex-1 items-center'><Search size={14} className='pointer-events-none absolute left-1 text-ws-4' /><Input placeholder='Search...' value={search} onChange={(e) => setSearch(e.target.value)} className='h-7 py-0 pl-6 text-[0.75rem] text-ws-2 md:text-[0.75rem]' /></div><Separator orientation='vertical' className='h-auto self-stretch' /><Tooltip><TooltipTrigger asChild><Button variant='ghost' size='icon' data-testid='preset-add' onClick={() => setIsSaving(true)} className='h-7 w-7 text-ws-4 hover:bg-ws-hover hover:text-ws-2 [&_svg]:size-[18px]'><Plus size={18} /></Button></TooltipTrigger><TooltipContent side='bottom'>Save current settings as preset</TooltipContent></Tooltip></div>
		{isSaving && <div className='shrink-0 border-b border-border bg-ws-raised p-2'><p className='mb-1 text-[0.6875rem] text-ws-4'>Preset name:</p><div className='flex gap-1'><Input autoFocus placeholder='My preset...' value={newPresetName} onChange={(e) => setNewPresetName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleSave(); if (e.key === 'Escape') { setIsSaving(false); setNewPresetName(''); } }} className='h-7 flex-1 py-0 text-[0.75rem] text-ws-2 md:text-[0.75rem]' /><Button variant='ghost' size='icon' data-testid='preset-save' onClick={() => void handleSave()} disabled={!newPresetName.trim()} className='h-7 w-7 text-success hover:bg-ws-hover hover:text-success'><Check size={16} /></Button><Button variant='ghost' size='icon' onClick={() => { setIsSaving(false); setNewPresetName(''); }} className='h-7 w-7 text-ws-4 hover:bg-ws-hover hover:text-ws-2'><X size={16} /></Button></div></div>}
		{error && <div className='p-2 text-[0.6875rem] text-destructive'>{error}</div>}
		<div className='flex-1 overflow-y-auto p-2 [&::-webkit-scrollbar-thumb]:rounded-[2px] [&::-webkit-scrollbar-thumb]:bg-ws-bubble [&::-webkit-scrollbar]:w-1'>
			{filtered.length === 0 && <p className='mt-6 text-center text-[0.6875rem] text-ws-4'>{search ? 'Nothing found' : 'No presets yet'}</p>}
			{filtered.map((item) => <div key={item.id} data-testid={`preset-${item.name}`} onClick={async () => { const data = await loadPresetData(host.presets, item.id); if (data) onLoad(data); }} onMouseEnter={() => setHoveredId(item.id)} onMouseLeave={() => setHoveredId(null)} className={cn('relative mb-2 cursor-pointer overflow-hidden rounded border border-border hover:border-ws-4', hoveredId === item.id ? 'bg-ws-panel' : 'bg-ws-well')}>
				{item.preview ? <img src={item.preview} alt={item.name} className='block aspect-video w-full object-cover' /> : <div className='flex aspect-video w-full items-center justify-center bg-black'><span className='text-[0.625rem] text-ws-4'>No preview</span></div>}
				<div className='px-2 py-1'><p className='truncate text-[0.6875rem] text-ws-2'>{item.name}</p></div>
				{hoveredId === item.id && <Button variant='ghost' size='icon' data-testid={`preset-delete-${item.name}`} onClick={async (e) => { e.stopPropagation(); await deletePreset(host.presets, item.id); const index = await loadPresetIndex(host.presets); await savePresetIndex(host.presets, index.filter((preset) => preset.id !== item.id)); await loadPresets(); }} className='absolute right-1 top-1 h-[22px] w-[22px] rounded-full bg-black/60 text-destructive hover:bg-black/80 hover:text-destructive [&_svg]:size-3'><Trash2 size={12} /></Button>}
			</div>)}
		</div>
		<div onMouseDown={(e) => { e.preventDefault(); isResizing.current = true; startX.current = e.clientX; startWidth.current = width; }} className='absolute inset-y-0 -right-[3px] z-[11] w-1.5 cursor-ew-resize hover:bg-ws-bubble' />
	</div>;
}
