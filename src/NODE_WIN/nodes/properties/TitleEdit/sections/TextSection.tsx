// src/NODE_WIN/nodes/properties/TitleEdit/sections/TextSection.tsx

import { memo, useCallback, useState, useEffect, useRef } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Input } from '@kit/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@kit/ui/popover';
import { cn } from '@kit/ui/cn';
import { SectionAccordion, Row, ColorRow, SliderRow, SwitchRow, SECTION_POPUP_Z } from './SectionUI';
import { SectionProps } from './sectionTypes';
import { unwrap } from '@/Utils/specta';
import { normalizeFontName } from '@/Utils/projectFonts';
import { useWindowHost, type WindowHost } from '../../host';

interface FontListItem {
	name: string;
	path: string;
	loadable: boolean; // false для .ttc
}

const loadedFontNames = new Set<string>();

// Файл шрифта подгружает хозяин окна (`host`; на машине — `fontsLoadOne`).
async function loadFont(host: WindowHost, font: FontListItem): Promise<boolean> {
	if (!font.loadable) return false;
	if (loadedFontNames.has(font.name)) return true;
	try {
		// Шрифт проекта может лежать в облаке и не быть скачанным — `fontsLoadOne`
		// читает диск. Вне зеркала вызов ничего не делает.
		const dataUrl = unwrap(await host.fonts.load(await host.files.ensureLocal(font.path)));
		if (!dataUrl) return false;
		const face = new FontFace(font.name, `url("${dataUrl}")`);
		await face.load();
		document.fonts.add(face);
		loadedFontNames.add(font.name);
		return true;
	} catch {
		return false;
	}
}

// ── Поиск — стабильный компонент, не перемонтируется при фильтрации ──────────

interface FontSearchProps {
	value: string;
	onChange: (v: string) => void;
}

const FontSearch = memo(function FontSearch({ value, onChange }: FontSearchProps) {
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const t = setTimeout(() => inputRef.current?.focus(), 80);
		return () => clearTimeout(t);
	}, []);

	return (
		<div className='relative flex items-center'>
			<Search size={12} className='pointer-events-none absolute left-2 text-ws-4' />
			<Input
				ref={inputRef}
				variant='box'
				placeholder='Search fonts...'
				value={value}
				onChange={(e) => onChange(e.target.value)}
				onKeyDown={(e) => {
					e.stopPropagation();
					if (e.key === 'Escape') onChange('');
				}}
				className='h-7 rounded border-0 bg-ws-control py-0 pl-6 pr-2 text-[0.75rem] text-ws-2 focus-visible:ring-0 focus-visible:ring-offset-0 md:text-[0.75rem]'
			/>
		</div>
	);
});

// ── Основной компонент ────────────────────────────────────────────────────────

export const TextSection = memo(function TextSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const host = useWindowHost();
	const projectPath = host.useProjectPath();
	const [fonts, setFonts] = useState<FontListItem[]>([]);
	const [search, setSearch] = useState('');
	const [menuOpen, setMenuOpen] = useState(false);
	const [menuWidth, setMenuWidth] = useState<number | undefined>(undefined);
	const selectRef = useRef<HTMLButtonElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [, setTick] = useState(0);
	const bump = useCallback(() => setTick((t) => t + 1), []);

	// ── Загрузка списка ───────────────────────────────────────────────────────

	useEffect(() => {
		let alive = true;
		(async () => {
			// Шрифты ПРОЕКТА идут первыми и перебивают системных тёзок: именно их
			// возьмёт нода на прогоне (`ctx.fonts.ensure`), и панель обязана
			// показывать то же самое. На машине, где системного шрифта нет вовсе,
			// это единственный источник — список читается из каталога зеркала,
			// поэтому шрифт виден и до того, как файл скачан.
			const own = await host.fonts.projectList(projectPath);
			const system: FontListItem[] = await host.fonts.systemList()
				.then(unwrap)
				.catch(() => [] as FontListItem[]);
			const seen = new Set(own.map((f) => normalizeFontName(f.name)));
			const list = [...own, ...system.filter((f) => !seen.has(normalizeFontName(f.name)))];
			if (!alive) return;

			setFonts(list);
			const current = list.find((f) => f.name === settings.text.font);
			if (current) {
				await loadFont(host, current);
				if (alive) bump();
			}
		})();
		return () => {
			alive = false;
		};
	}, [projectPath]); // eslint-disable-line react-hooks/exhaustive-deps

	// ── Фиксируем ширину при первом открытии ─────────────────────────────────

	const handleOpen = useCallback(() => {
		if (menuWidth === undefined && selectRef.current) {
			const canvas = document.createElement('canvas');
			const ctx = canvas.getContext('2d');
			if (ctx) {
				ctx.font = '14px sans-serif';
				const maxW = fonts.reduce((m, f) => Math.max(m, ctx.measureText(f.name).width), 0);
				const selectW = selectRef.current.offsetWidth;
				setMenuWidth(Math.min(420, Math.max(selectW, Math.ceil(maxW) + 64)));
			}
		}
		setMenuOpen(true);
	}, [fonts, menuWidth]);

	const handleClose = useCallback(() => {
		setSearch('');
		setMenuOpen(false);
	}, []);

	// ── Фильтрация ────────────────────────────────────────────────────────────

	// Пока список не загружен — текущий шрифт как заглушка чтобы не было MUI warning
	// (MUI больше нет, заглушка осталась: список до загрузки выглядит как раньше)
	const fontsReady = fonts.length > 0;
	const filteredFonts = !fontsReady
		? [{ name: settings.text.font, path: '', loadable: false }]
		: search.trim()
			? fonts.filter((f) => f.name.toLowerCase().includes(search.toLowerCase()))
			: fonts;

	// ── Настройки ────────────────────────────────────────────────────────────

	const update = useCallback(
		(key: string, value: any) => {
			onChange({ ...settings, text: { ...settings.text, [key]: value } });
		},
		[settings, onChange],
	);

	const handleFontChange = useCallback(
		async (fontName: string) => {
			update('font', fontName);
			const font = fonts.find((f) => f.name === fontName);
			if (font) {
				await loadFont(host, font);
				bump();
			}
		},
		[fonts, update, bump, host],
	);

	const handleHover = useCallback(
		async (font: FontListItem) => {
			if (!font.loadable || loadedFontNames.has(font.name)) return;
			await loadFont(host, font);
			bump();
		},
		[bump, host],
	);

	return (
		<SectionAccordion title='Text' expanded={expanded} onToggle={onToggle}>
			<Row label='Font'>
				{/* Список шрифтов — поповер с поиском сверху: у Select из kit поля ввода внутри нет. */}
				<Popover open={menuOpen} onOpenChange={(open) => (open ? handleOpen() : handleClose())}>
					<PopoverTrigger asChild>
						<button
							ref={selectRef}
							type='button'
							className='flex h-7 w-full items-center justify-between gap-1 border-b border-input bg-transparent px-1 text-left text-[0.75rem] text-ws-2 outline-none hover:border-ws-4 focus-visible:border-ring'
						>
							<span
								className='truncate'
								style={{ fontFamily: loadedFontNames.has(settings.text.font) ? settings.text.font : 'inherit' }}
							>
								{settings.text.font}
							</span>
							<ChevronDown className='h-4 w-4 shrink-0 opacity-50' />
						</button>
					</PopoverTrigger>
					<PopoverContent
						align='start'
						sideOffset={2}
						className={cn(SECTION_POPUP_Z, 'flex max-h-[320px] flex-col overflow-hidden bg-ws-panel p-0')}
						style={{ width: menuWidth, minWidth: menuWidth }}
						// Фокус в поиск ставит сам FontSearch (с задержкой, как раньше); здесь —
						// только прокрутка к выбранному шрифту, как делал Select MUI.
						onOpenAutoFocus={(e) => {
							e.preventDefault();
							listRef.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' });
						}}
						// Esc в поиске только очищает строку (FontSearch), список не закрывает.
						onEscapeKeyDown={(e) => {
							if ((e.target as HTMLElement | null)?.tagName === 'INPUT') e.preventDefault();
						}}
					>
						{/* Поиск sticky — отдельный memo, не теряет фокус при фильтрации */}
						<div className='shrink-0 border-b border-border p-1'>
							<FontSearch value={search} onChange={setSearch} />
						</div>

						<div ref={listRef} className='min-h-0 flex-1 overflow-y-auto py-1'>
							{filteredFonts.length === 0 ? (
								<div className='px-3 py-1.5 text-[0.75rem] italic text-ws-4'>No fonts found</div>
							) : (
								filteredFonts.map((f) => {
									const selected = f.name === settings.text.font;
									return (
										<button
											key={f.path}
											type='button'
											data-selected={selected || undefined}
											onClick={() => {
												// Как у Select MUI: тот же шрифт повторно не «меняется», список просто закрывается.
												if (f.name !== settings.text.font) handleFontChange(f.name);
												handleClose();
											}}
											onMouseEnter={() => handleHover(f)}
											className={cn(
												'flex w-full items-center px-3 py-1.5 text-left text-[0.875rem] outline-none hover:bg-ws-hover focus-visible:bg-ws-hover',
												f.loadable ? 'text-ws-2' : 'text-ws-4',
												selected && 'bg-ws-select/20',
											)}
											// Для .ttc — не показываем в своём шрифте (не загружается)
											style={{ fontFamily: f.loadable && loadedFontNames.has(f.name) ? f.name : 'inherit' }}
										>
											{f.name}
											{!f.loadable && <span className='ml-1.5 text-[0.625rem] opacity-40'>.ttc</span>}
										</button>
									);
								})
							)}
						</div>
					</PopoverContent>
				</Popover>
			</Row>

			<SliderRow label='Size px' value={settings.text.size} min={10} max={200} onChange={(v) => update('size', v)} />
			<ColorRow label='Color' value={settings.text.color} onChange={(v) => update('color', v)} />

			<div className='mb-2 flex flex-row gap-4'>
				<SwitchRow label='Bold' checked={settings.text.bold} onChange={(checked) => update('bold', checked)} />
				<SwitchRow label='Italic' checked={settings.text.italic} onChange={(checked) => update('italic', checked)} />
			</div>

			<SliderRow label='Wrap Width %' value={settings.text.wrapWidth} min={20} max={100} onChange={(v) => update('wrapWidth', v)} />
			<SliderRow label='Max Lines' value={settings.text.maxLines} min={1} max={10} onChange={(v) => update('maxLines', v)} />
			<SliderRow
				label='Line Spacing px'
				value={settings.text.lineSpacing ?? 0}
				min={-20}
				max={100}
				onChange={(v) => update('lineSpacing', v)}
			/>
		</SectionAccordion>
	);
});
