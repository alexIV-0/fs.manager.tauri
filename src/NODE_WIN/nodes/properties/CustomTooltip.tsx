import * as React from 'react';
import { Button } from '@kit/ui/button';
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '@kit/ui/popover';

import { CircleQuestionMark } from 'lucide-react';
import MarkdownView from '@/components/markdown/MarkdownView';

/** Положение подсказки — те же значения, что были у MUI `Tooltip` (`'right'`, `'top-start'`, …). */
type TooltipPlacement =
	| 'top'
	| 'top-start'
	| 'top-end'
	| 'bottom'
	| 'bottom-start'
	| 'bottom-end'
	| 'left'
	| 'left-start'
	| 'left-end'
	| 'right'
	| 'right-start'
	| 'right-end';

interface MyToolTipProps extends React.HTMLAttributes<HTMLDivElement> {
	placement?: TooltipPlacement;
	/** Markdown (новый формат) либо HTML — легаси из старого RichTextEditor. */
	tooltip: string;
	/** Отступ слева, как у MUI `Box` (`ml='auto'`; число — в шагах по 8px). */
	ml?: number | string;
}

/** Строка похожа на HTML: подсказки, написанные старым RichTextEditor, приходят тегами. */
function isHtml(s: string): boolean {
	return /<[a-z][^>]*>/i.test(s);
}

/**
 * Отрисовка текста подсказки.
 *
 * Формат подсказок — markdown того же контракта, что и описание проекта, но в
 * урезанном профиле (`MarkdownView variant='tooltip'`): текст, цвет, списки,
 * ссылки; таблицы, картинки и блок-схемы в поповере вырезаются санитайзером.
 * Цвет размечается классами `fg-*`/`bg-*` — поэтому подсказка выглядит
 * одинаково здесь, в редакторе подсказки и на сайте.
 *
 * HTML-ветка остаётся навсегда: тултипы в `ui.json` у 45 плагинов (и у уже
 * установленных у людей бандлов) написаны тегами, и переписать их разово
 * нельзя — конвертер не догонит чужие копии. Отсюда правило: РЕДАКТОР пишет
 * только markdown, ПОКАЗ понимает оба формата.
 *
 * Вынесено отдельным экспортом, чтобы редактор своей подсказки
 * (`EditableTooltip`) показывал ровно то же, что и обычный тултип.
 */
export function TooltipBody({ tooltip }: { tooltip: string }) {
	if (!tooltip) return null;

	return isHtml(tooltip) ? (
		<div
			// eslint-disable-next-line react/no-danger
			dangerouslySetInnerHTML={{ __html: tooltip }}
			style={{ fontSize: 13, lineHeight: 1.6 }}
		/>
	) : (
		<MarkdownView variant='tooltip'>{tooltip}</MarkdownView>
	);
}

/**
 * Подсказка по клику на «?» (не по наведению). Закрывается кликом снаружи и Esc;
 * повторный клик по «?» её не закрывает — как было с MUI `ClickAwayListener`.
 */
export default function MyToolTip({ tooltip, placement = 'right', ml, className, style, ...props }: MyToolTipProps) {
	const [open, setOpen] = React.useState(false);
	const anchorRef = React.useRef<HTMLButtonElement>(null);

	const handleTooltipClose = () => setOpen(false);
	const handleTooltipOpen = () => setOpen(true);

	const [side, align = 'center'] = placement.split('-') as [
		'top' | 'bottom' | 'left' | 'right',
		('start' | 'end')?,
	];
	const marginLeft = typeof ml === 'number' ? ml * 8 : ml;

	return (
		<div {...props} className={className} style={marginLeft === undefined ? style : { marginLeft, ...style }}>
			<Popover open={open} onOpenChange={(next) => !next && handleTooltipClose()}>
				<PopoverAnchor asChild>
					<Button
						ref={anchorRef}
						variant='ghost'
						size='icon'
						onClick={handleTooltipOpen}
						// Без фона и масштаба на нажатие; фокус — обводкой (тени внутри ноды гасит node-win.css).
						className='h-7 w-7 cursor-pointer p-0 text-ws-4 hover:bg-transparent hover:text-ws-3 active:scale-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring [&_svg]:size-auto'
					>
						<CircleQuestionMark size={18} strokeWidth={1} />
					</Button>
				</PopoverAnchor>
				<PopoverContent
					side={side}
					align={align}
					className='w-auto min-w-[200px] max-w-[600px] whitespace-normal px-3 py-2 text-[0.8125rem] leading-[1.6] text-ws-3'
					// Это подсказка, а не форма: фокус остаётся на «?», как у прежнего тултипа.
					onOpenAutoFocus={(e) => e.preventDefault()}
					// Клик по самому «?» — не «снаружи»: подсказка остаётся открытой.
					onPointerDownOutside={(e) => {
						if (anchorRef.current?.contains(e.target as Node)) e.preventDefault();
					}}
				>
					<TooltipBody tooltip={tooltip} />
					<PopoverArrow />
				</PopoverContent>
			</Popover>
		</div>
	);
}
