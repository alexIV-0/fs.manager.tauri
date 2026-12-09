/**
 * Упрощённый редактор markdown для ПОДСКАЗОК свойств нод. Tailwind-версия
 * src/components/markdown/MarkdownMiniEditor.tsx (openspec/changes/move-node-win-to-tailwind,
 * задача 6.1): логика та же, меняется обвязка.
 *
 * Зачем отдельный, а не `MarkdownEditor`: подсказка — две-три строки текста в
 * маленьком поповере, а большой редактор несёт таблицы, картинки, спойлеры,
 * выравнивание, блок-схемы и WYSIWYG на Tiptap. Показывать этот арсенал там,
 * где формат сознательно урезан до текста, цвета и списков
 * (`tooltipSanitizeSchema`), значило бы предлагать кнопки, чей результат
 * санитайзер выбросит при показе.
 *
 * Что переиспользуется, а не копируется:
 *   • операции над текстом — чистые функции `markdownCommands` через
 *     `createTextApi` (тот же код, что и у большого редактора в текстовом режиме);
 *   • отмена/возврат и синхронизация выделения — `useMarkdownHistory`;
 *   • палитра цветов — `ColorPalette` из `MarkdownToolbar`;
 *   • превью — `MarkdownView variant='tooltip'`, то есть ровно то, что увидит
 *     человек в подсказке. «Как вижу» и «как покажется» не должны расходиться.
 *
 * Кнопки объявлены на уровне модуля (`ToolBtn`) по той же причине, что и в
 * большом тулбаре: компонент, созданный внутри рендера, каждый раз новый тип →
 * React размонтирует поддерево и `anchorEl` поповера указывает в пустоту.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bold, Code, Eraser, Highlighter, Italic, Link2, List, ListOrdered, Palette, Redo2, Underline, Undo2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { Separator } from '@kit/ui/separator';
import { Textarea } from '@kit/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { createTextApi } from '@/components/markdown/editorApi';
import { useMarkdownHistory } from '@/components/markdown/useMarkdownHistory';
import type { TextState } from '@/components/markdown/markdownCommands';
import { ColorPalette } from './MarkdownToolbar';
import MarkdownView from './MarkdownView';
import { AnchoredPopover } from '@/components/AnchoredPopover';

interface MarkdownMiniEditorProps {
	value: string;
	onChange: (v: string) => void;
	minRows?: number;
	maxRows?: number;
	placeholder?: string;
	autoFocus?: boolean;
	/** ⌘/Ctrl+Enter — «сохранить» вызывающей стороны (у поповера это закрытие с записью). */
	onSubmit?: () => void;
	onCancel?: () => void;
}

interface ToolBtnProps {
	title: string;
	icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
	onClick: (e: React.MouseEvent<HTMLElement>) => void;
	disabled?: boolean;
}

function ToolBtn({ title, icon: Icon, onClick, disabled }: ToolBtnProps) {
	return (
		<Tooltip disableHoverableContent>
			<TooltipTrigger asChild>
				<span className='inline-flex'>
					<Button
						type='button'
						variant='ghost'
						size='icon'
						disabled={disabled}
						// onMouseDown+preventDefault: click уводит фокус из поля и теряет выделение.
						onMouseDown={(e) => e.preventDefault()}
						onClick={onClick}
						className='h-[23px] w-[23px] rounded-full p-[3px] text-ws-3 hover:bg-ws-hover hover:text-ws-2 active:scale-100 [&_svg]:size-[15px]'
					>
						<Icon size={15} strokeWidth={1.7} />
					</Button>
				</span>
			</TooltipTrigger>
			<TooltipContent className='z-[99999] text-xs'>{title}</TooltipContent>
		</Tooltip>
	);
}

/** Высота строки поля: 13px × 1.5. По ней считаются minRows / maxRows (как у MUI multiline). */
const LINE_PX = 19.5;
/** Вертикальные отступы и рамка поля — прибавляются к строкам. */
const FIELD_PAD_PX = 18;

export function MarkdownMiniEditor({
	value,
	onChange,
	minRows = 5,
	maxRows = 14,
	placeholder,
	autoFocus,
	onSubmit,
	onCancel,
}: MarkdownMiniEditorProps) {
	const history = useMarkdownHistory(value);
	const taRef = useRef<HTMLTextAreaElement | null>(null);
	const [colorAnchor, setColorAnchor] = useState<HTMLElement | null>(null);
	const [bgAnchor, setBgAnchor] = useState<HTMLElement | null>(null);
	const [linkAnchor, setLinkAnchor] = useState<HTMLElement | null>(null);
	const [linkText, setLinkText] = useState('');
	const [linkUrl, setLinkUrl] = useState('');
	const linkId = useId();

	const md = history.state.value;

	useEffect(() => {
		onChange(md);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [md]);

	// После команды или отмены возвращаем выделение в поле — иначе следующая
	// кнопка сработает по нулевой позиции.
	useEffect(() => {
		const ta = taRef.current;
		if (!ta) return;
		ta.focus();
		ta.setSelectionRange(history.state.selStart, history.state.selEnd);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [history.syncKey]);

	// Высота поля по тексту в пределах minRows…maxRows (замена MUI TextareaAutosize).
	useLayoutEffect(() => {
		const ta = taRef.current;
		if (!ta) return;
		ta.style.height = 'auto';
		const min = minRows * LINE_PX + FIELD_PAD_PX;
		const max = maxRows * LINE_PX + FIELD_PAD_PX;
		ta.style.height = `${Math.min(max, Math.max(min, ta.scrollHeight + 2))}px`;
	}, [md, minRows, maxRows]);

	const readState = useCallback((): TextState => {
		const ta = taRef.current;
		return {
			value: history.state.value,
			selStart: ta ? ta.selectionStart : history.state.selStart,
			selEnd: ta ? ta.selectionEnd : history.state.selEnd,
		};
	}, [history.state]);

	const applyText = useCallback(
		(fn: (s: TextState) => TextState) => {
			history.commit(fn(readState()));
		},
		[history, readState],
	);

	const api = useMemo(() => createTextApi(applyText, readState), [applyText, readState]);

	const openLink = (e: React.MouseEvent<HTMLElement>) => {
		setLinkText(api.selection());
		setLinkUrl('');
		setLinkAnchor(e.currentTarget);
	};

	const insertLink = () => {
		const url = linkUrl.trim();
		if (url) api.link(linkText.trim() || url, url);
		setLinkAnchor(null);
	};

	const sep = <Separator orientation='vertical' className='mx-1 my-1 h-auto self-stretch' />;

	return (
		<div className='flex flex-col gap-1.5'>
			<div className='flex flex-wrap items-center'>
				<ToolBtn title='Жирный' icon={Bold} onClick={api.bold} />
				<ToolBtn title='Курсив' icon={Italic} onClick={api.italic} />
				<ToolBtn title='Подчёркнутый' icon={Underline} onClick={api.underline} />
				<ToolBtn title='Код' icon={Code} onClick={api.inlineCode} />

				{sep}

				<ToolBtn title='Цвет текста' icon={Palette} onClick={(e) => setColorAnchor(e.currentTarget)} />
				<ToolBtn title='Заливка' icon={Highlighter} onClick={(e) => setBgAnchor(e.currentTarget)} />

				{sep}

				<ToolBtn title='Список' icon={List} onClick={() => api.list('ul')} />
				<ToolBtn title='Нумерованный список' icon={ListOrdered} onClick={() => api.list('ol')} />
				<ToolBtn title='Ссылка' icon={Link2} onClick={openLink} />
				<ToolBtn title='Убрать форматирование' icon={Eraser} onClick={api.clearFormat} />

				<div className='ml-auto flex'>
					<ToolBtn title='Отменить' icon={Undo2} onClick={history.undo} disabled={!history.canUndo} />
					<ToolBtn title='Вернуть' icon={Redo2} onClick={history.redo} disabled={!history.canRedo} />
				</div>
			</div>

			<Textarea
				variant='box'
				autoFocus={autoFocus}
				value={md}
				ref={taRef}
				onChange={(e) =>
					history.commit({
						value: e.target.value,
						selStart: e.target.selectionStart ?? 0,
						selEnd: e.target.selectionEnd ?? 0,
					})
				}
				onKeyDown={(e) => {
					if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit?.();
					if (e.key === 'Escape') onCancel?.();
				}}
				placeholder={placeholder ?? 'Что делает это поле.\n\n**жирный**, `код`, - список'}
				className='min-h-0 resize-none bg-transparent font-mono text-[0.8125rem] leading-normal text-ws-2 md:text-[0.8125rem]'
			/>

			{md.trim() ? (
				<div>
					<div className='mb-0.5 font-mono text-[0.625rem] text-ws-5'>как покажется</div>
					<div className='max-h-[180px] overflow-y-auto rounded border border-border bg-ws-well p-2'>
						<MarkdownView variant='tooltip'>{md}</MarkdownView>
					</div>
				</div>
			) : null}

			<AnchoredPopover anchor={colorAnchor} onClose={() => setColorAnchor(null)}>
				<ColorPalette
					kind='fg'
					onPick={(key) => {
						api.color('fg', key);
						setColorAnchor(null);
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

			<AnchoredPopover anchor={linkAnchor} onClose={() => setLinkAnchor(null)}>
				<div className='flex w-[280px] flex-col gap-2 p-3'>
					<div className='flex flex-col gap-1'>
						<Label htmlFor={`${linkId}-text`} className='text-xs text-muted-foreground'>
							текст
						</Label>
						<Input id={`${linkId}-text`} value={linkText} onChange={(e) => setLinkText(e.target.value)} className='h-8 text-[0.8125rem] md:text-[0.8125rem]' />
					</div>
					<div className='flex flex-col gap-1'>
						<Label htmlFor={`${linkId}-url`} className='text-xs text-muted-foreground'>
							ссылка
						</Label>
						<Input
							id={`${linkId}-url`}
							placeholder='https://'
							value={linkUrl}
							onChange={(e) => setLinkUrl(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === 'Enter') insertLink();
							}}
							className='h-8 text-[0.8125rem] md:text-[0.8125rem]'
						/>
					</div>
					<Button size='sm' onClick={insertLink}>
						Вставить
					</Button>
				</div>
			</AnchoredPopover>
		</div>
	);
}

export default MarkdownMiniEditor;
