// Все шесть прежних секций TitleEdit, включая поиск/FontFace проектных и системных шрифтов.

import type React from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { PluginWindowHost, WindowFont } from '../../kit/plugin/contract';
import type { TitleFormatSettings } from '../../kit/media/titleAss';
import { cn } from '../../kit/ui/cn';
import { Input } from '../../kit/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../../kit/ui/popover';
import { ColorRow, Row, SectionAccordion, SectionSelect, SliderRow, SwitchRow } from './windowUi';

export const ANIMATION_TYPES = [
	{ value: 'none', label: 'None' }, { value: 'word_highlight', label: 'Word Highlight' },
	{ value: 'word_fade', label: 'Word Fade' }, { value: 'bg_reveal', label: 'Background Reveal' },
] as const;
export const H_ALIGN_OPTIONS = [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }] as const;
export const V_ALIGN_OPTIONS = [{ value: 'top', label: 'Top' }, { value: 'middle', label: 'Middle' }, { value: 'bottom', label: 'Bottom' }] as const;

type SectionKey = 'text' | 'position' | 'background' | 'outline' | 'shadow' | 'animation';
interface SectionProps { settings: TitleFormatSettings; expanded: boolean; onToggle: () => void; onChange: (settings: TitleFormatSettings) => void; }
interface FontListItem extends WindowFont { path: string; loadable: boolean; }
const loadedFontNames = new Set<string>();
const LOADABLE = new Set(['ttf', 'otf', 'woff', 'woff2']);
const loadable = (path: string) => LOADABLE.has(path.split('.').pop()?.toLowerCase() ?? '');

async function loadFont(host: PluginWindowHost, font: FontListItem): Promise<boolean> {
	if (!font.loadable) return false;
	if (loadedFontNames.has(font.name)) return true;
	try {
		const loaded = await host.fontFiles.load(font.path);
		if (!loaded || typeof FontFace === 'undefined') return false;
		const face = new FontFace(font.name, `url("${loaded.url}")`);
		await face.load();
		document.fonts.add(face);
		loadedFontNames.add(font.name);
		return true;
	} catch { return false; }
}

const FontSearch = memo(function FontSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
	const inputRef = useRef<HTMLInputElement>(null);
	useEffect(() => { const timer = setTimeout(() => inputRef.current?.focus(), 80); return () => clearTimeout(timer); }, []);
	return <div className='relative flex items-center'><Search size={12} className='pointer-events-none absolute left-2 text-ws-4' /><Input ref={inputRef} variant='box' placeholder='Search fonts...' value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onChange(''); }} className='h-7 rounded border-0 bg-ws-control py-0 pl-6 pr-2 text-[0.75rem] text-ws-2 focus-visible:ring-0 focus-visible:ring-offset-0 md:text-[0.75rem]' /></div>;
});

const TextSection = memo(function TextSection({ settings, expanded, onToggle, onChange, host }: SectionProps & { host: PluginWindowHost }) {
	const [fonts, setFonts] = useState<FontListItem[]>([]);
	const [search, setSearch] = useState(''); const [menuOpen, setMenuOpen] = useState(false); const [menuWidth, setMenuWidth] = useState<number>();
	const selectRef = useRef<HTMLButtonElement>(null); const listRef = useRef<HTMLDivElement>(null);
	const settingsRef = useRef(settings); settingsRef.current = settings;
	const [, setTick] = useState(0); const bump = useCallback(() => setTick((tick) => tick + 1), []);
	useEffect(() => {
		let alive = true;
		(async () => {
			const all = await host.fonts().catch(() => [] as WindowFont[]);
			const list = all.filter((font) => font.path).map((font) => ({ ...font, path: font.path!, loadable: loadable(font.path!) }));
			if (!alive) return;
			setFonts(list);
			const current = list.find((font) => font.name === settingsRef.current.text.font);
			if (current) { await loadFont(host, current); if (alive) bump(); }
		})();
		return () => { alive = false; };
	}, [host, bump]);
	const handleOpen = useCallback(() => {
		if (menuWidth === undefined && selectRef.current) {
			const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d');
			if (ctx) { ctx.font = '14px sans-serif'; const max = fonts.reduce((width, font) => Math.max(width, ctx.measureText(font.name).width), 0); setMenuWidth(Math.min(420, Math.max(selectRef.current.offsetWidth, Math.ceil(max) + 64))); }
		}
		setMenuOpen(true);
	}, [fonts, menuWidth]);
	const handleClose = useCallback(() => { setSearch(''); setMenuOpen(false); }, []);
	const update = useCallback((key: string, value: unknown) => onChange({ ...settings, text: { ...settings.text, [key]: value } }), [settings, onChange]);
	const filtered = fonts.length === 0
		? [{ name: settings.text.font, family: settings.text.font, path: '', loadable: false }]
		: search.trim() ? fonts.filter((font) => font.name.toLowerCase().includes(search.toLowerCase())) : fonts;
	return (
		<SectionAccordion title='Text' expanded={expanded} onToggle={onToggle}>
			<Row label='Font'>
				<Popover open={menuOpen} onOpenChange={(open) => open ? handleOpen() : handleClose()}>
					<PopoverTrigger asChild><button ref={selectRef} type='button' data-testid='font-picker' className='flex h-7 w-full items-center justify-between gap-1 border-b border-input bg-transparent px-1 text-left text-[0.75rem] text-ws-2 outline-none hover:border-ws-4 focus-visible:border-ring'><span className='truncate' style={{ fontFamily: loadedFontNames.has(settings.text.font) ? settings.text.font : 'inherit' }}>{settings.text.font}</span><ChevronDown className='h-4 w-4 shrink-0 opacity-50' /></button></PopoverTrigger>
					<PopoverContent align='start' sideOffset={2} className='z-[10001] flex max-h-[320px] flex-col overflow-hidden bg-ws-panel p-0' style={{ width: menuWidth, minWidth: menuWidth }} onOpenAutoFocus={(e) => { e.preventDefault(); listRef.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' }); }} onEscapeKeyDown={(e) => { if ((e.target as HTMLElement)?.tagName === 'INPUT') e.preventDefault(); }}>
						<div className='shrink-0 border-b border-border p-1'><FontSearch value={search} onChange={setSearch} /></div>
						<div ref={listRef} className='min-h-0 flex-1 overflow-y-auto py-1'>
							{filtered.length === 0 ? <div className='px-3 py-1.5 text-[0.75rem] italic text-ws-4'>No fonts found</div> : filtered.map((font) => {
								const selected = font.name === settings.text.font;
								return <button key={`${font.name}|${font.path}`} type='button' data-testid={`font-${font.name}`} data-selected={selected || undefined} onClick={() => { if (font.name !== settings.text.font) { update('font', font.name); const found = fonts.find((item) => item.name === font.name); if (found) void loadFont(host, found).then(bump); } handleClose(); }} onMouseEnter={() => { const found = fonts.find((item) => item.name === font.name); if (found && found.loadable && !loadedFontNames.has(found.name)) void loadFont(host, found).then(bump); }} className={cn('flex w-full items-center px-3 py-1.5 text-left text-[0.875rem] outline-none hover:bg-ws-hover focus-visible:bg-ws-hover', font.loadable ? 'text-ws-2' : 'text-ws-4', selected && 'bg-ws-select/20')} style={{ fontFamily: font.loadable && loadedFontNames.has(font.name) ? font.name : 'inherit' }}>{font.name}{!font.loadable && <span className='ml-1.5 text-[0.625rem] opacity-40'>.ttc</span>}</button>;
							})}
						</div>
					</PopoverContent>
				</Popover>
			</Row>
			<SliderRow label='Size px' value={settings.text.size} min={10} max={200} onChange={(value) => update('size', value)} />
			<ColorRow label='Color' value={settings.text.color} onChange={(value) => update('color', value)} />
			<div className='mb-2 flex flex-row gap-4'><SwitchRow label='Bold' checked={settings.text.bold} onChange={(value) => update('bold', value)} /><SwitchRow label='Italic' checked={settings.text.italic} onChange={(value) => update('italic', value)} /></div>
			<SliderRow label='Wrap Width %' value={settings.text.wrapWidth} min={20} max={100} onChange={(value) => update('wrapWidth', value)} />
			<SliderRow label='Max Lines' value={settings.text.maxLines} min={1} max={10} onChange={(value) => update('maxLines', value)} />
			<SliderRow label='Line Spacing px' value={settings.text.lineSpacing ?? 0} min={-20} max={100} onChange={(value) => update('lineSpacing', value)} />
		</SectionAccordion>
	);
});

const PositionSection = memo(function PositionSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = (key: string, value: unknown) => onChange({ ...settings, position: { ...settings.position, [key]: value } });
	return <SectionAccordion title='Position' expanded={expanded} onToggle={onToggle}>
		<SliderRow label='X %' value={settings.position.x} min={0} max={100} onChange={(value) => update('x', value)} /><SliderRow label='Y %' value={settings.position.y} min={0} max={100} onChange={(value) => update('y', value)} />
		<Row label='Horizontal Align'><SectionSelect label='Horizontal Align' value={settings.position.hAlign} options={H_ALIGN_OPTIONS} onChange={(value) => update('hAlign', value)} /></Row>
		<Row label='Vertical Align'><SectionSelect label='Vertical Align' value={settings.position.vAlign} options={V_ALIGN_OPTIONS} onChange={(value) => update('vAlign', value)} /></Row>
		<SliderRow label='Padding px' value={settings.position.padding} min={0} max={100} onChange={(value) => update('padding', value)} />
	</SectionAccordion>;
});

const BackgroundSection = memo(function BackgroundSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = (key: string, value: unknown) => onChange({ ...settings, background: { ...settings.background, [key]: value } });
	return <SectionAccordion title='Background' expanded={expanded} onToggle={onToggle}>
		<SwitchRow label='Enabled' checked={settings.background.enabled} onChange={(value) => update('enabled', value)} className='mb-2' /><ColorRow label='Color' value={settings.background.color} onChange={(value) => update('color', value)} />
		<SliderRow label='Opacity %' value={Math.round(settings.background.opacity * 100)} min={0} max={100} onChange={(value) => update('opacity', value / 100)} />
		<SliderRow label='Padding X px' value={settings.background.paddingX} min={0} max={120} onChange={(value) => update('paddingX', value)} /><SliderRow label='Padding Y px' value={settings.background.paddingY} min={0} max={120} onChange={(value) => update('paddingY', value)} /><SliderRow label='Border Radius px' value={settings.background.borderRadius} min={0} max={40} onChange={(value) => update('borderRadius', value)} />
	</SectionAccordion>;
});

const OutlineSection = memo(function OutlineSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = (key: string, value: unknown) => onChange({ ...settings, outline: { ...settings.outline, [key]: value } });
	return <SectionAccordion title='Outline' expanded={expanded} onToggle={onToggle}><SwitchRow label='Enabled' checked={settings.outline.enabled} onChange={(value) => update('enabled', value)} className='mb-2' /><ColorRow label='Color' value={settings.outline.color} onChange={(value) => update('color', value)} /><SliderRow label='Width px' value={settings.outline.width} min={1} max={20} onChange={(value) => update('width', value)} /></SectionAccordion>;
});

const ShadowSection = memo(function ShadowSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = (key: string, value: unknown) => onChange({ ...settings, shadow: { ...settings.shadow, [key]: value } });
	return <SectionAccordion title='Shadow' expanded={expanded} onToggle={onToggle}><SwitchRow label='Enabled' checked={settings.shadow.enabled} onChange={(value) => update('enabled', value)} className='mb-2' /><ColorRow label='Color' value={settings.shadow.color} onChange={(value) => update('color', value)} /><SliderRow label='Offset X px' value={settings.shadow.offsetX} min={-20} max={20} onChange={(value) => update('offsetX', value)} /><SliderRow label='Offset Y px' value={settings.shadow.offsetY} min={-20} max={20} onChange={(value) => update('offsetY', value)} /><SliderRow label='Blur px' value={settings.shadow.blur} min={0} max={30} onChange={(value) => update('blur', value)} /></SectionAccordion>;
});

const AnimationSection = memo(function AnimationSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = (key: string, value: unknown) => onChange({ ...settings, animation: { ...settings.animation, [key]: value } });
	return <SectionAccordion title='Animation' expanded={expanded} onToggle={onToggle}><Row label='Type'><SectionSelect label='Animation Type' value={settings.animation.type} options={ANIMATION_TYPES} onChange={(value) => update('type', value)} /></Row>{settings.animation.type !== 'none' && <><ColorRow label='Word Color' value={settings.animation.wordColor} onChange={(value) => update('wordColor', value)} /><ColorRow label='Highlight Color' value={settings.animation.highlightColor} onChange={(value) => update('highlightColor', value)} /><SliderRow label='Fade Duration s' value={settings.animation.duration} min={0.05} max={1} step={0.05} onChange={(value) => update('duration', value)} /></>}</SectionAccordion>;
});

export default function TitleSettingsPanel({ settings, onChange, width, host }: { settings: TitleFormatSettings; onChange: (settings: TitleFormatSettings) => void; width: number; host: PluginWindowHost }) {
	const [expanded, setExpanded] = useState<SectionKey[]>(['text', 'position']);
	const toggle = useCallback((key: SectionKey) => setExpanded((prev) => prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]), []);
	const open = (key: SectionKey) => expanded.includes(key);
	return <div style={{ width }} className='box-border h-full overflow-y-auto overflow-x-hidden border-l border-border p-2 [&::-webkit-scrollbar-thumb]:rounded-[3px] [&::-webkit-scrollbar-thumb]:bg-ws-bubble [&::-webkit-scrollbar]:w-1.5' data-testid='title-settings-panel'>
		<TextSection settings={settings} expanded={open('text')} onToggle={() => toggle('text')} onChange={onChange} host={host} />
		<PositionSection settings={settings} expanded={open('position')} onToggle={() => toggle('position')} onChange={onChange} />
		<BackgroundSection settings={settings} expanded={open('background')} onToggle={() => toggle('background')} onChange={onChange} />
		<OutlineSection settings={settings} expanded={open('outline')} onToggle={() => toggle('outline')} onChange={onChange} />
		<ShadowSection settings={settings} expanded={open('shadow')} onToggle={() => toggle('shadow')} onChange={onChange} />
		<AnimationSection settings={settings} expanded={open('animation')} onToggle={() => toggle('animation')} onChange={onChange} />
	</div>;
}
