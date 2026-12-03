// src/NODE_WIN/nodes/properties/TitleEdit/PresetsPanel.tsx

import { useState, useEffect, useRef, useCallback } from 'react';
import { Search, Plus, Trash2, Check, X } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { useWindowHost } from '../host';
import { TitlePresetItem, TitleSettings } from './types';
import { loadPresetIndex, loadPresetData, saveNewPreset, deletePreset, savePresetIndex } from './presetUtils';
import { DEFAULT_PRESETS_WIDTH, MIN_PRESETS_WIDTH, MAX_PRESETS_WIDTH } from './constants';

interface PresetsPanelProps {
	isOpen: boolean;
	currentSettings: TitleSettings;
	onLoad: (settings: TitleSettings) => void;
	onClose: () => void;
	canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

export default function PresetsPanel({ isOpen, currentSettings, onLoad, onClose, canvasRef }: PresetsPanelProps) {
	// Файлы пресетов — через host окна (presetUtils получает `files` первым аргументом).
	const { files } = useWindowHost();
	const [presets, setPresets] = useState<TitlePresetItem[]>([]);
	const [search, setSearch] = useState('');
	const [width, setWidth] = useState(DEFAULT_PRESETS_WIDTH);
	const [isSaving, setIsSaving] = useState(false);
	const [newPresetName, setNewPresetName] = useState('');
	const [hoveredId, setHoveredId] = useState<string | null>(null);

	const panelRef = useRef<HTMLDivElement>(null);
	const isResizing = useRef(false);
	const startX = useRef(0);
	const startWidth = useRef(0);

	// ── Загрузка пресетов ─────────────────────────────────────────────────────

	const loadPresets = useCallback(async () => {
		const index = await loadPresetIndex(files);
		setPresets(index);
	}, [files]);

	useEffect(() => {
		if (isOpen) loadPresets();
	}, [isOpen, loadPresets]);

	// ── Закрытие по клику вне панели ──────────────────────────────────────────

	useEffect(() => {
		if (!isOpen) return;

		const handleClickOutside = (e: MouseEvent) => {
			if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
				onClose();
			}
		};

		// Небольшая задержка чтобы не закрылось сразу при открытии
		const timer = setTimeout(() => {
			document.addEventListener('mousedown', handleClickOutside);
		}, 100);

		return () => {
			clearTimeout(timer);
			document.removeEventListener('mousedown', handleClickOutside);
		};
	}, [isOpen, onClose]);

	// ── Resize панели ─────────────────────────────────────────────────────────

	const handleResizeMouseDown = useCallback(
		(e: React.MouseEvent) => {
			e.preventDefault();
			isResizing.current = true;
			startX.current = e.clientX;
			startWidth.current = width;
		},
		[width],
	);

	useEffect(() => {
		const handleMouseMove = (e: MouseEvent) => {
			if (!isResizing.current) return;
			const delta = e.clientX - startX.current;
			const newWidth = Math.min(MAX_PRESETS_WIDTH, Math.max(MIN_PRESETS_WIDTH, startWidth.current + delta));
			setWidth(newWidth);
		};

		const handleMouseUp = () => {
			isResizing.current = false;
		};

		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('mouseup', handleMouseUp);
		return () => {
			window.removeEventListener('mousemove', handleMouseMove);
			window.removeEventListener('mouseup', handleMouseUp);
		};
	}, []);

	// ── Сохранение нового пресета ─────────────────────────────────────────────

	const handleSavePreset = useCallback(async () => {
		if (!newPresetName.trim()) return;

		// Генерируем превью из canvas
		let previewBase64 = '';
		if (canvasRef.current) {
			const previewCanvas = document.createElement('canvas');
			previewCanvas.width = 200;
			previewCanvas.height = 112;
			const ctx = previewCanvas.getContext('2d');
			if (ctx) {
				ctx.drawImage(canvasRef.current, 0, 0, 200, 112);
				previewBase64 = previewCanvas.toDataURL('image/png');
			}
		}

		await saveNewPreset(files, newPresetName.trim(), '', currentSettings, previewBase64);

		setNewPresetName('');
		setIsSaving(false);
		await loadPresets();
	}, [newPresetName, currentSettings, canvasRef, loadPresets, files]);

	// ── Загрузка пресета ──────────────────────────────────────────────────────

	const handleLoadPreset = useCallback(
		async (item: TitlePresetItem) => {
			const data = await loadPresetData(files, item.id);
			if (data) onLoad(data);
		},
		[onLoad, files],
	);

	// ── Удаление пресета ──────────────────────────────────────────────────────

	const handleDeletePreset = useCallback(
		async (e: React.MouseEvent, item: TitlePresetItem) => {
			e.stopPropagation();
			await deletePreset(files, item.id);
			const index = await loadPresetIndex(files);
			await savePresetIndex(files, index.filter((p) => p.id !== item.id));
			await loadPresets();
		},
		[loadPresets, files],
	);

	// ── Фильтрация ────────────────────────────────────────────────────────────

	const filtered = presets.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));

	// ── Рендер ───────────────────────────────────────────────────────────────

	if (!isOpen) return null;

	return (
		<div
			ref={panelRef}
			// Ширина — своя, её тянут мышью. Тень — стилем: в nodes/ классы shadow-* запрещены
			// проверкой node-win:check. Выезд слева (анимация MUI) не переносили — kit/ui без анимаций.
			style={{ width, boxShadow: '4px 0 20px rgba(0,0,0,0.4)' }}
			className='absolute inset-y-0 left-0 z-10 flex flex-col border-r border-border bg-ws-well'
		>
			{/* ── Поиск + кнопка добавления ─────────────────────────────────── */}
			<div className='flex shrink-0 items-center gap-1 border-b border-border p-2'>
				<div className='relative flex flex-1 items-center'>
					<Search size={14} className='pointer-events-none absolute left-1 text-ws-4' />
					<Input
						placeholder='Search...'
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className='h-7 py-0 pl-6 text-[0.75rem] text-ws-2 md:text-[0.75rem]'
					/>
				</div>

				<Separator orientation='vertical' className='h-auto self-stretch' />

				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							onClick={() => setIsSaving(true)}
							className='h-7 w-7 text-ws-4 hover:bg-ws-hover hover:text-ws-2 [&_svg]:size-[18px]'
						>
							<Plus size={18} />
						</Button>
					</TooltipTrigger>
					<TooltipContent side='bottom'>Save current settings as preset</TooltipContent>
				</Tooltip>
			</div>

			{/* ── Форма сохранения нового пресета ──────────────────────────── */}
			{isSaving && (
				<div className='shrink-0 border-b border-border bg-ws-raised p-2'>
					<p className='mb-1 text-[0.6875rem] text-ws-4'>Preset name:</p>
					<div className='flex gap-1'>
						<Input
							autoFocus
							placeholder='My preset...'
							value={newPresetName}
							onChange={(e) => setNewPresetName(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === 'Enter') handleSavePreset();
								if (e.key === 'Escape') {
									setIsSaving(false);
									setNewPresetName('');
								}
							}}
							className='h-7 flex-1 py-0 text-[0.75rem] text-ws-2 md:text-[0.75rem]'
						/>
						<Button
							variant='ghost'
							size='icon'
							onClick={handleSavePreset}
							disabled={!newPresetName.trim()}
							className='h-7 w-7 text-success hover:bg-ws-hover hover:text-success'
						>
							<Check size={16} />
						</Button>
						<Button
							variant='ghost'
							size='icon'
							onClick={() => {
								setIsSaving(false);
								setNewPresetName('');
							}}
							className='h-7 w-7 text-ws-4 hover:bg-ws-hover hover:text-ws-2'
						>
							<X size={16} />
						</Button>
					</div>
				</div>
			)}

			{/* ── Список пресетов ───────────────────────────────────────────── */}
			<div className='flex-1 overflow-y-auto p-2 [&::-webkit-scrollbar-thumb]:rounded-[2px] [&::-webkit-scrollbar-thumb]:bg-ws-bubble [&::-webkit-scrollbar]:w-1'>
				{filtered.length === 0 && (
					<p className='mt-6 text-center text-[0.6875rem] text-ws-4'>{search ? 'Nothing found' : 'No presets yet'}</p>
				)}

				{filtered.map((item) => (
					<div
						key={item.id}
						onClick={() => handleLoadPreset(item)}
						onMouseEnter={() => setHoveredId(item.id)}
						onMouseLeave={() => setHoveredId(null)}
						className={cn(
							'relative mb-2 cursor-pointer overflow-hidden rounded border border-border hover:border-ws-4',
							hoveredId === item.id ? 'bg-ws-panel' : 'bg-ws-well',
						)}
					>
						{/* Превью */}
						{item.preview ? (
							<img src={item.preview} alt={item.name} className='block aspect-video w-full object-cover' />
						) : (
							// Чёрный — как фон холста, с которого снимается превью.
							<div className='flex aspect-video w-full items-center justify-center bg-black'>
								<span className='text-[0.625rem] text-ws-4'>No preview</span>
							</div>
						)}

						{/* Название */}
						<div className='px-2 py-1'>
							<p className='truncate text-[0.6875rem] text-ws-2'>{item.name}</p>
						</div>

						{/* Кнопка удаления — при наведении */}
						{hoveredId === item.id && (
							<Button
								variant='ghost'
								size='icon'
								onClick={(e) => handleDeletePreset(e, item)}
								className='absolute right-1 top-1 h-[22px] w-[22px] rounded-full bg-black/60 text-destructive hover:bg-black/80 hover:text-destructive [&_svg]:size-3'
							>
								<Trash2 size={12} />
							</Button>
						)}
					</div>
				))}
			</div>

			{/* ── Resize handle (правый край) ───────────────────────────────── */}
			<div onMouseDown={handleResizeMouseDown} className='absolute inset-y-0 -right-[3px] z-[11] w-1.5 cursor-ew-resize hover:bg-ws-bubble' />
		</div>
	);
}
