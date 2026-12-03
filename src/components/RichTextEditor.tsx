// Редактор комментария ноды (contentEditable + execCommand). Tailwind-версия
// src/components/RichTextEditor.tsx (openspec/changes/move-node-win-to-tailwind, задача 6.1):
// логика та же, панель и окно цвета — на kit/ui.
import { useRef, useState, useCallback, useEffect } from 'react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { AnchoredPopover } from '@/components/AnchoredPopover';

// Цвета текста комментария — значения, которые пишутся в HTML (`foreColor`), а не оформление окна.
const PRESET_COLORS = [
	'#ffffff',
	'#cdd6f4',
	'#89b4fa',
	'#a6e3a1',
	'#fab387',
	'#f38ba8',
	'#f9e2af',
	'#94e2d5',
	'#cba6f7',
	'#74c7ec',
	'#ffff00',
	'#ff6b6b',
	'#4ecdc4',
	'#ff9900',
	'#e879f9',
];

interface RichTextEditorProps {
	value: string;
	onChange: (v: string) => void;
	minHeight?: number;
}

/** Кнопка панели: 26×26, без собственного отступа. */
const TOOL = 'h-[26px] w-[26px] shrink-0 rounded-sm p-0 text-ws-2 hover:bg-ws-1/10 hover:text-ws-2 active:scale-100';

export function RichTextEditor({ value, onChange, minHeight = 140 }: RichTextEditorProps) {
	const editorRef = useRef<HTMLDivElement>(null);
	const savedRangeRef = useRef<Range | null>(null);
	// use ref for color to avoid re-render lag while dragging color picker
	const colorInputRef = useRef<HTMLInputElement>(null);
	const [activeColor, setActiveColor] = useState('#89b4fa');
	const [colorAnchor, setColorAnchor] = useState<HTMLElement | null>(null);

	useEffect(() => {
		if (editorRef.current) editorRef.current.innerHTML = value || '';
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Save selection before focus leaves the editor (e.g. clicking toolbar)
	const saveSelection = useCallback(() => {
		const sel = window.getSelection();
		if (sel && sel.rangeCount > 0) {
			savedRangeRef.current = sel.getRangeAt(0).cloneRange();
		}
	}, []);

	const restoreSelection = useCallback(() => {
		const editor = editorRef.current;
		if (!editor) return;
		editor.focus();
		const sel = window.getSelection();
		if (sel && savedRangeRef.current) {
			sel.removeAllRanges();
			sel.addRange(savedRangeRef.current);
		}
	}, []);

	const exec = useCallback(
		(cmd: string, val?: string) => {
			restoreSelection();
			document.execCommand(cmd, false, val);
			const html = editorRef.current?.innerHTML ?? '';
			onChange(html === '<br>' ? '' : html);
			saveSelection();
		},
		[onChange, restoreSelection, saveSelection],
	);

	const applyColor = useCallback(
		(color: string) => {
			setActiveColor(color);
			setColorAnchor(null);
			exec('foreColor', color);
		},
		[exec],
	);

	const handleInput = useCallback(() => {
		const html = editorRef.current?.innerHTML ?? '';
		onChange(html === '<br>' ? '' : html);
	}, [onChange]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			// Предотвращаем всплытие Enter, чтобы родительские обработчики
			// не перехватывали его при редактировании текста
			if (e.key === 'Enter') {
				e.stopPropagation();
			}
			if (e.key === 'b' && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				exec('bold');
			}
			if (e.key === 'i' && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				exec('italic');
			}
			if (e.key === 'u' && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				exec('underline');
			}
		},
		[exec],
	);

	const divider = <div className='mx-1 w-px shrink-0 self-stretch bg-border' />;

	return (
		<div>
			{/* ── Toolbar — single row ── */}
			<div className='flex items-center gap-0.5 overflow-hidden rounded-t-md border border-b-0 border-border bg-ws-raised px-1.5 py-[3px]'>
				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						exec('bold');
					}}
					title='Bold (Ctrl+B)'
					className={TOOL}
				>
					<span className='text-[0.8125rem] font-extrabold leading-none'>B</span>
				</Button>
				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						exec('italic');
					}}
					title='Italic (Ctrl+I)'
					className={TOOL}
				>
					<span className='text-[0.8125rem] italic leading-none'>I</span>
				</Button>
				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						exec('underline');
					}}
					title='Underline (Ctrl+U)'
					className={TOOL}
				>
					<span className='text-[0.8125rem] underline leading-none'>U</span>
				</Button>

				{divider}

				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						exec('insertUnorderedList');
					}}
					title='Bullet list'
					className={TOOL}
				>
					<span className='text-xs leading-none'>•—</span>
				</Button>
				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						exec('insertOrderedList');
					}}
					title='Numbered list'
					className={TOOL}
				>
					<span className='text-xs leading-none'>1.</span>
				</Button>

				{divider}

				{/* Color button — save selection first, then open popover */}
				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						saveSelection();
					}}
					onClick={(e) => setColorAnchor(e.currentTarget)}
					title='Text color'
					className={TOOL}
				>
					{/* Полоска — выбранный цвет текста (значение из палитры, не токен темы) */}
					<span className='border-b-[3px] pb-px text-sm leading-none' style={{ borderBottomColor: activeColor }}>
						A
					</span>
				</Button>

				<div className='flex-1' />

				<Button
					type='button'
					variant='ghost'
					onMouseDown={(e) => {
						e.preventDefault();
						exec('removeFormat');
					}}
					title='Remove formatting'
					className={cn(TOOL, 'w-auto px-1 text-[0.6875rem] opacity-50')}
				>
					<span className='text-[0.6875rem]'>✕fmt</span>
				</Button>
			</div>

			{/* ── Editable area ── */}
			{/* Сброс Tailwind снимает маркеры списков — возвращаем их здесь. */}
			<div
				ref={editorRef}
				contentEditable
				suppressContentEditableWarning
				onInput={handleInput}
				onKeyDown={handleKeyDown}
				className={cn(
					'max-h-[320px] cursor-text overflow-y-auto rounded-b-md border border-border bg-ws-panel p-3 text-[0.8125rem] leading-[1.7] text-ws-2 outline-none',
					'[&_b]:font-bold [&_strong]:font-bold [&_i]:italic [&_em]:italic [&_u]:underline',
					'[&_ul]:my-0.5 [&_ul]:list-disc [&_ul]:pl-[1.2em] [&_ol]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-[1.2em]',
					'[&_li]:mb-px [&_div]:min-h-[1.4em]',
				)}
				style={{ minHeight }}
			/>

			{/* ── Color popover ── */}
			<AnchoredPopover anchor={colorAnchor} onClose={() => setColorAnchor(null)} className='rounded-md bg-ws-panel p-3'>
				{/* Preset swatches */}
				<div className='mb-2 flex max-w-[200px] flex-wrap gap-1'>
					{PRESET_COLORS.map((c) => (
						<div
							key={c}
							onMouseDown={(e) => e.preventDefault()} // don't lose editor focus via pointer
							onClick={() => applyColor(c)}
							className={cn(
								'h-[22px] w-[22px] cursor-pointer rounded-sm border-2 transition-transform duration-100 hover:scale-[1.2]',
								activeColor === c ? 'border-ws-1' : 'border-border',
							)}
							style={{ backgroundColor: c }}
						/>
					))}
				</div>

				{/* Custom color — use ref to avoid re-render lag */}
				<div className='flex items-center gap-1.5'>
					<span className='whitespace-nowrap text-[0.6875rem] text-ws-3'>Свой:</span>
					<input ref={colorInputRef} type='color' defaultValue={activeColor} className='h-6 w-8 cursor-pointer border-none bg-transparent p-0' />
					<Button
						type='button'
						size='sm'
						variant='ghost'
						onMouseDown={(e) => e.preventDefault()}
						onClick={() => {
							const c = colorInputRef.current?.value ?? activeColor;
							applyColor(c);
						}}
						className='h-auto min-w-0 px-1.5 py-0.5 text-[0.625rem] text-primary'
					>
						OK
					</Button>
				</div>
			</AnchoredPopover>
		</div>
	);
}
