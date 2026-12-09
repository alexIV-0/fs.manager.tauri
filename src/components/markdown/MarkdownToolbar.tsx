/**
 * Панель кнопок редактора описания — по образцу формы ответа на форуме.
 * Tailwind-версия src/components/markdown/MarkdownToolbar.tsx
 * (openspec/changes/move-node-win-to-tailwind, задача 6.1): набор и порядок кнопок те же,
 * меню и палитры — всплывающие окна @kit/ui/popover (`AnchoredPopover`).
 *
 * Набор зафиксирован в `ideasAndTest/+PROJECT_DESCRIPTION_EDITOR_PLAN.md` §2.
 * Панель одна на два режима (WYSIWYG и правка текстом) и не знает, какой из них
 * активен: она дёргает `EditorApi`, реализаций две.
 *
 * Размер и семейство шрифта в РАЗМЕТКУ не пишутся намеренно: формат их не
 * выражает, и это ровно те жёсткие размеры, из-за которых вёрстка рассыпается на
 * узком экране — их работу делает «стиль абзаца». Кнопка «размер текста» — это
 * настройка ПРОСМОТРА (`useDescriptionFontSize`): она меняет базовый размер, от
 * которого в `em` считается вся типографика, и в файл не попадает.
 *
 * ⚠️ `ToolButton` и `ColorPalette` объявлены НА УРОВНЕ МОДУЛЯ, а не внутри
 * компонента. Когда они были внутри, каждый рендер создавал новый тип
 * компонента → React размонтировал поддерево при любом изменении состояния, и
 * сохранённый `anchorEl` указывал на элемент, которого в DOM уже нет: MUI не мог
 * посчитать позицию и клал попап в левый верхний угол экрана.
 */

import { useState } from 'react';
import {
	ALargeSmall,
	AlignCenter,
	AlignJustify,
	AlignLeft,
	AlignRight,
	Baseline,
	Bold,
	Code,
	Eye,
	Heading,
	Highlighter,
	Image as ImageIcon,
	IndentDecrease,
	IndentIncrease,
	Italic,
	Link as LinkIcon,
	List,
	ListCollapse,
	ListOrdered,
	ListTodo,
	Minus,
	Monitor,
	Pilcrow,
	Redo2,
	RemoveFormatting,
	Smartphone,
	Smile,
	SquareCode,
	Strikethrough,
	Table as TableIcon,
	TextQuote,
	Type,
	Underline,
	Undo2,
	Workflow,
} from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { colorForKey, MARKDOWN_GRAYS, MARKDOWN_HUES, MARKDOWN_TONES, type AlignKind } from '@/components/markdown/markdownFormat';
import type { EditorApi } from '@/components/markdown/editorApi';
import { FONT_SIZES } from '@/components/markdown/useDescriptionFontSize';
import { AnchoredPopover } from '@/components/AnchoredPopover';

/** `rich` — правка в отрисованном виде, `md` — текст с превью. */
export type ViewMode = 'rich' | 'md';

interface ToolButtonProps {
	title: string;
	icon: typeof Bold;
	onClick: (e: React.MouseEvent<HTMLElement>) => void;
	disabled?: boolean;
	active?: boolean;
}

function ToolButton({ title, icon: Icon, onClick, disabled, active }: ToolButtonProps) {
	return (
		<Tooltip disableHoverableContent>
			<TooltipTrigger asChild>
				{/* span — чтобы подсказка работала и у выключенной кнопки */}
				<span className='inline-flex'>
					<Button
						type='button'
						variant='ghost'
						size='icon'
						disabled={disabled}
						// mousedown вместо click: click сначала уводит фокус из поля ввода,
						// и выделение теряется до того, как команда его прочитает.
						onMouseDown={(e) => {
							e.preventDefault();
							onClick(e);
						}}
						className={cn(
							'h-6 w-6 rounded p-1 text-ws-2 hover:bg-ws-hover hover:text-ws-1 active:scale-100',
							active && 'bg-ws-raised text-primary hover:text-primary',
						)}
					>
						<Icon size={16} strokeWidth={1.8} />
					</Button>
				</span>
			</TooltipTrigger>
			<TooltipContent className='z-[99999] text-xs'>{title}</TooltipContent>
		</Tooltip>
	);
}

interface ColorPaletteProps {
	kind: 'fg' | 'bg';
	onPick: (key: string | null) => void;
}

/** Сетка: строка на ступень насыщенности, отдельная строка — серая шкала. */
export function ColorPalette({ kind, onPick }: ColorPaletteProps) {
	const swatch = (key: string, label: string) => (
		<Tooltip key={key} disableHoverableContent>
			<TooltipTrigger asChild>
				<div
					onMouseDown={(e) => {
						e.preventDefault();
						onPick(key);
					}}
					className='h-[22px] w-[22px] cursor-pointer rounded border border-border hover:outline hover:outline-2 hover:outline-ws-3'
					// Цвет — из словаря палитры описания (markdownFormat), не токен темы.
					style={{ backgroundColor: colorForKey(key, kind) }}
				/>
			</TooltipTrigger>
			<TooltipContent className='z-[99999] text-xs'>{label}</TooltipContent>
		</Tooltip>
	);

	return (
		<div className='flex flex-col gap-1 p-2'>
			{MARKDOWN_TONES.map((tone) => (
				<div key={tone.suffix || 'base'} className='flex gap-1'>
					{MARKDOWN_HUES.map((hue) => swatch(`${hue.key}${tone.suffix}`, `${hue.label}, ${tone.label}`))}
				</div>
			))}

			<Separator className='my-0.5' />

			<div className='flex gap-1'>{MARKDOWN_GRAYS.map((g) => swatch(g.key, g.label))}</div>

			<span
				onMouseDown={(e) => {
					e.preventDefault();
					onPick(null);
				}}
				className='mt-0.5 cursor-pointer text-xs text-ws-3 hover:text-destructive'
			>
				Убрать {kind === 'fg' ? 'цвет' : 'заливку'}
			</span>
		</div>
	);
}

interface MarkdownToolbarProps {
	api: EditorApi;
	onLink: () => void;
	onImage: () => void;
	onTable: () => void;
	onCodeBlock: () => void;
	undo: () => void;
	redo: () => void;
	canUndo: boolean;
	canRedo: boolean;
	mode: ViewMode;
	setMode: (m: ViewMode) => void;
	narrow: boolean;
	setNarrow: (v: boolean) => void;
	/** Базовый размер шрифта: от него в `em` считается вся типографика. */
	fontSize: number;
	setFontSize: (size: number) => void;
	sizeText: string;
	sizeWarn: boolean;
}

const EMOJI = [
	'✅','❌','⚠️','❗','❓','💡','🔥','⭐','🎯','📌',
	'📎','📁','📄','🎬','🎞️','🖼️','🎵','🎧','🔊','🕐',
	'⏱️','🚀','🔧','🔨','⚙️','🧩','📊','📈','📉','💰',
	'🤖','🧠','👍','👎','🙂','😀','😅','😐','😢','🎉',
	'✨','🔒','🔑','🌐','📝','🗑️','♻️','🆗',
];

const HEADINGS: Array<{ level: 0 | 1 | 2 | 3 | 4; label: string }> = [
	{ level: 0, label: 'Обычный текст' },
	{ level: 1, label: 'Заголовок 1' },
	{ level: 2, label: 'Заголовок 2' },
	{ level: 3, label: 'Заголовок 3' },
	{ level: 4, label: 'Заголовок 4' },
];

const ALIGNS: Array<{ kind: AlignKind; label: string; icon: typeof Bold }> = [
	{ kind: 'left', label: 'По левому краю', icon: AlignLeft },
	{ kind: 'center', label: 'По центру', icon: AlignCenter },
	{ kind: 'right', label: 'По правому краю', icon: AlignRight },
	{ kind: 'justify', label: 'По ширине', icon: AlignJustify },
];

/** Строка меню (вместо MUI MenuItem): как пункт @kit/ui/dropdown-menu. */
const MENU_ITEM =
	'relative flex w-full cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-left outline-none hover:bg-ws-select/35 hover:text-foreground';

export function MarkdownToolbar(props: MarkdownToolbarProps) {
	const { api, onLink, onImage, onTable, onCodeBlock, undo, redo, canUndo, canRedo } = props;
	const { mode, setMode, narrow, setNarrow, fontSize, setFontSize, sizeText, sizeWarn } = props;

	const [headingAnchor, setHeadingAnchor] = useState<HTMLElement | null>(null);
	const [alignAnchor, setAlignAnchor] = useState<HTMLElement | null>(null);
	const [fgAnchor, setFgAnchor] = useState<HTMLElement | null>(null);
	const [bgAnchor, setBgAnchor] = useState<HTMLElement | null>(null);
	const [emojiAnchor, setEmojiAnchor] = useState<HTMLElement | null>(null);
	const [fontAnchor, setFontAnchor] = useState<HTMLElement | null>(null);

	const sep = <Separator orientation='vertical' className='mx-1 my-1 h-auto self-stretch' />;

	return (
		<div className='flex flex-wrap items-center gap-0.5 border-b border-border bg-ws-panel px-2 py-1'>
			{/* 1. История */}
			<ToolButton title='Отменить (⌘/Ctrl+Z)' icon={Undo2} onClick={undo} disabled={!canUndo} />
			<ToolButton title='Вернуть (⌘⇧Z / Ctrl+Y)' icon={Redo2} onClick={redo} disabled={!canRedo} />
			{sep}

			{/* 2. Символ */}
			<ToolButton title='Жирный (⌘/Ctrl+B)' icon={Bold} active={api.isActive('bold')} onClick={api.bold} />
			<ToolButton title='Курсив (⌘/Ctrl+I)' icon={Italic} active={api.isActive('italic')} onClick={api.italic} />
			<ToolButton title='Подчёркнутый (⌘/Ctrl+U)' icon={Underline} active={api.isActive('underline')} onClick={api.underline} />
			<ToolButton title='Зачёркнутый' icon={Strikethrough} active={api.isActive('strike')} onClick={api.strike} />
			<ToolButton title='Цвет текста' icon={Baseline} active={api.isActive('textColor')} onClick={(e) => setFgAnchor(e.currentTarget)} />
			<ToolButton title='Заливка фона' icon={Highlighter} onClick={(e) => setBgAnchor(e.currentTarget)} />
			<ToolButton title='Инлайн-код (⌘/Ctrl+E)' icon={Code} active={api.isActive('code')} onClick={api.inlineCode} />
			<ToolButton title='Убрать форматирование' icon={RemoveFormatting} onClick={api.clearFormat} />
			{sep}

			{/* 3. Абзац */}
			<ToolButton title='Стиль абзаца' icon={Heading} active={api.isActive('heading')} onClick={(e) => setHeadingAnchor(e.currentTarget)} />
			<ToolButton title='Красная строка' icon={Pilcrow} onClick={api.indentParagraph} />
			<ToolButton title='Выравнивание' icon={AlignLeft} onClick={(e) => setAlignAnchor(e.currentTarget)} />
			<ToolButton title='Цитата' icon={TextQuote} active={api.isActive('blockquote')} onClick={api.quote} />
			<ToolButton title='Разделитель' icon={Minus} onClick={api.hr} />
			<ToolButton title='Спойлер' icon={ListCollapse} active={api.isActive('details')} onClick={api.details} />
			{sep}

			{/* 4. Списки */}
			<ToolButton title='Список' icon={List} active={api.isActive('bulletList')} onClick={() => api.list('ul')} />
			<ToolButton title='Нумерованный список' icon={ListOrdered} active={api.isActive('orderedList')} onClick={() => api.list('ol')} />
			<ToolButton title='Чеклист' icon={ListTodo} active={api.isActive('taskList')} onClick={() => api.list('check')} />
			<ToolButton title='Увеличить отступ' icon={IndentIncrease} onClick={() => api.indent(1)} />
			<ToolButton title='Уменьшить отступ' icon={IndentDecrease} onClick={() => api.indent(-1)} />
			{sep}

			{/* 5. Вставка */}
			<ToolButton title='Ссылка (⌘/Ctrl+K)' icon={LinkIcon} active={api.isActive('link')} onClick={onLink} />
			<ToolButton title='Картинка — выбрать файл (или вставить из буфера через ⌘/Ctrl+V)' icon={ImageIcon} onClick={onImage} />
			<ToolButton title='Таблица' icon={TableIcon} onClick={onTable} />
			<ToolButton title='Блок кода' icon={SquareCode} active={api.isActive('codeBlock')} onClick={onCodeBlock} />
			<ToolButton title='Блок-схема (mermaid — рисует сайт)' icon={Workflow} onClick={api.mermaid} />
			<ToolButton title='Эмодзи' icon={Smile} onClick={(e) => setEmojiAnchor(e.currentTarget)} />

			{/* 6. Вид */}
			<div className='ml-auto flex items-center gap-0.5'>
				<span className={cn('mr-1 text-[0.6875rem]', sizeWarn ? 'text-warning' : 'text-ws-4')}>{sizeText}</span>
				<ToolButton title={`Размер текста: ${fontSize} px`} icon={ALargeSmall} onClick={(e) => setFontAnchor(e.currentTarget)} />
				<ToolButton title='Правка в обычном виде' icon={Eye} active={mode === 'rich'} onClick={() => setMode('rich')} />
				<ToolButton title='Правка текстом (markdown) с превью' icon={Type} active={mode === 'md'} onClick={() => setMode('md')} />
				{sep}
				<ToolButton
					title={narrow ? 'Ширина: узкий экран' : 'Ширина: широкий экран'}
					icon={narrow ? Smartphone : Monitor}
					onClick={() => setNarrow(!narrow)}
				/>
			</div>

			{/* Размер шрифта — настройка просмотра, в файл не попадает */}
			<AnchoredPopover anchor={fontAnchor} onClose={() => setFontAnchor(null)} className='min-w-[8rem] p-1'>
				<div role='menu'>
					{FONT_SIZES.map((size) => (
						<button
							key={size}
							type='button'
							role='menuitem'
							onMouseDown={(e) => {
								e.preventDefault();
								setFontSize(size);
								setFontAnchor(null);
							}}
							className={cn(MENU_ITEM, size === fontSize && 'bg-ws-select/20')}
							style={{ fontSize: size }}
						>
							{size} px
						</button>
					))}
				</div>
			</AnchoredPopover>

			{/* Меню «стиль абзаца» */}
			<AnchoredPopover anchor={headingAnchor} onClose={() => setHeadingAnchor(null)} className='min-w-[8rem] p-1'>
				<div role='menu'>
					{HEADINGS.map((h) => (
						<button
							key={h.level}
							type='button'
							role='menuitem'
							onMouseDown={(e) => {
								e.preventDefault();
								api.heading(h.level);
								setHeadingAnchor(null);
							}}
							className={cn(MENU_ITEM, 'text-[0.8125rem]')}
						>
							{h.label}
						</button>
					))}
				</div>
			</AnchoredPopover>

			{/* Меню выравнивания */}
			<AnchoredPopover anchor={alignAnchor} onClose={() => setAlignAnchor(null)} className='min-w-[8rem] p-1'>
				<div role='menu'>
					{ALIGNS.map((a) => (
						<button
							key={a.kind}
							type='button'
							role='menuitem'
							onMouseDown={(e) => {
								e.preventDefault();
								api.align(a.kind);
								setAlignAnchor(null);
							}}
							className={cn(MENU_ITEM, 'text-[0.8125rem]')}
						>
							<a.icon size={15} /> {a.label}
						</button>
					))}
				</div>
			</AnchoredPopover>

			{/* Палитры */}
			<AnchoredPopover anchor={fgAnchor} onClose={() => setFgAnchor(null)}>
				<ColorPalette
					kind='fg'
					onPick={(key) => {
						api.color('fg', key);
						setFgAnchor(null);
					}}
				/>
			</AnchoredPopover>
			<AnchoredPopover anchor={bgAnchor} onClose={() => setBgAnchor(null)}>
				<ColorPalette
					kind='bg'
					onPick={(key) => {
						api.color('bg', key);
						setBgAnchor(null);
					}}
				/>
			</AnchoredPopover>

			{/* Эмодзи */}
			<AnchoredPopover anchor={emojiAnchor} onClose={() => setEmojiAnchor(null)}>
				<div className='flex w-60 flex-wrap gap-0.5 p-2'>
					{EMOJI.map((e) => (
						<div
							key={e}
							onMouseDown={(ev) => {
								ev.preventDefault();
								api.insert(e);
								setEmojiAnchor(null);
							}}
							className='flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded text-base hover:bg-ws-hover'
						>
							{e}
						</div>
					))}
				</div>
			</AnchoredPopover>
		</div>
	);
}

export default MarkdownToolbar;
