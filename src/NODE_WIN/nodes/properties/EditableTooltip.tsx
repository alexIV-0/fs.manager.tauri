import { useMemo, useState } from 'react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { TooltipPortal } from '@radix-ui/react-tooltip';
import { CircleQuestionMark, Pencil } from 'lucide-react';
import { useReactFlow } from '@xyflow/react';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { CustomNodeData, Property, isDynamicProperty } from '@/NODE_WIN/definitions/types';
import { MarkdownMiniEditor } from '@/components/markdown/MarkdownMiniEditor';
import { TooltipBody } from './CustomTooltip';
import { getAuthoredPropertyText } from '@/NODE_WIN/utils/authoredPropertyText';

interface EditableTooltipProps {
	property: Property;
}

/**
 * Своя подсказка для свойства: «?» здесь и показывает, и правит.
 *
 * Кому её дают, решает `isPropertyTextEditable` (см. `TooltipOrDelete`): свойствам,
 * добавленным через «+» (автора у них нет вообще), и «сайтовым» контролам, где
 * авторский текст из `ui.json` — описание для того, кто собирает граф, а клиенту
 * на сайте нужна своя формулировка. Клик открывает поповер с текстом и кнопкой
 * «править», а если подсказки ещё нет — сразу ввод. Иконка пустой подсказки
 * притушена. Авторский текст не теряется: он лежит в `ui.json` плагина, и кнопка
 * «вернуть авторскую» достаёт его оттуда (`getAuthoredPropertyText`).
 *
 * Пишем в `controlProps.tooltip` → уходит в options.json как есть. Заодно
 * фиксируем вычисленный `isDynamic`: в старых флоу флага нет, а «динамическость»
 * там выводилась из пустого tooltip — без этой пометки динамическое свойство
 * с подсказкой потеряло бы корзину, а статическое — наоборот получило бы её и
 * стало удаляемым (см. `isDynamicProperty`).
 *
 * Редактор — общий `MarkdownMiniEditor` (он же в конструкторе плагинов): формат
 * подсказки один, значит и набор кнопок должен быть один. Раньше здесь было
 * голое текстовое поле, и цвет приходилось писать тегом руками.
 */
export default function EditableTooltip({ property }: EditableTooltipProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState('');

	const tooltip = ((property.controlProps as any)?.tooltip ?? '') as string;

	// Авторский текст из ui.json плагина — только чтобы предложить «вернуть». В проект
	// он не дублируется: нода знает свой тип и версию плагина, определение живо рядом.
	const authoredTooltip = useMemo(
		() => getAuthoredPropertyText(reactFlow.getNode(nodeId), property.id)?.tooltip ?? '',
		[reactFlow, nodeId, property.id],
	);

	const open = (e: React.MouseEvent<HTMLElement>) => {
		setDraft(tooltip);
		setEditing(!tooltip); // подсказки нет — открываем прямо на вводе
		setAnchorEl(e.currentTarget);
	};

	const close = () => {
		setAnchorEl(null);
		setEditing(false);
	};

	const save = () => {
		const text = draft.trim();
		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			const properties = nodeData.properties.map((p) =>
				p.id === property.id
					? { ...p, isDynamic: isDynamicProperty(p), controlProps: { ...p.controlProps, tooltip: text } }
					: p,
			) as Property[];
			return { ...node, data: { ...nodeData, properties } };
		});
		close();
	};

	return (
		<Popover
			// Модальный, как MUI Popover: клик снаружи только закрывает окно и не доходит до холста.
			modal
			open={Boolean(anchorEl)}
			onOpenChange={(next) => !next && close()}
		>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverAnchor asChild>
						<Button
							variant='ghost'
							size='icon'
							onClick={open}
							className={cn(
								// Без фона и масштаба на нажатие; фокус — обводкой (тени внутри ноды гасит node-win.css).
								'nodrag h-7 w-7 p-0 hover:bg-transparent hover:text-ws-3 active:scale-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring [&_svg]:size-auto',
								// Пустая подсказка — притушенная иконка: видно, что её можно завести.
								tooltip ? 'text-ws-4' : 'text-ws-5',
							)}
						>
							<CircleQuestionMark size={18} strokeWidth={1} />
						</Button>
					</PopoverAnchor>
				</TooltipTrigger>
				{/* Портал — подсказка не должна масштабироваться с холстом и прятаться под соседней нодой. */}
				<TooltipPortal>
					<TooltipContent side='top' className='text-xs'>
						{tooltip ? 'Подсказка' : 'Добавить подсказку'}
					</TooltipContent>
				</TooltipPortal>
			</Tooltip>

			<PopoverContent side='bottom' align='end' className='nodrag w-[420px] p-3'>
				{editing ? (
					<div className='flex flex-col gap-2'>
						<span className='font-mono text-xs text-ws-4'>// своя подсказка (Markdown)</span>
						<MarkdownMiniEditor
							autoFocus
							value={draft}
							onChange={setDraft}
							minRows={4}
							maxRows={12}
							onSubmit={save}
							onCancel={close}
						/>
						<div className='flex flex-row items-center gap-2'>
							<Button size='sm' className='h-8' onClick={save}>
								Сохранить
							</Button>
							<Button size='sm' variant='ghost' className='h-8 text-ws-4' onClick={close}>
								Отмена
							</Button>
							{authoredTooltip && authoredTooltip !== draft && (
								<Button size='sm' variant='ghost' className='h-8 text-ws-4' onClick={() => setDraft(authoredTooltip)}>
									вернуть авторскую
								</Button>
							)}
							<span className='ml-auto font-mono text-[0.625rem] text-ws-5'>⌘/Ctrl+Enter</span>
						</div>
					</div>
				) : (
					<div className='flex flex-col gap-2'>
						<div className='max-h-[320px] overflow-y-auto text-[0.8125rem] leading-[1.6] text-ws-3'>
							<TooltipBody tooltip={tooltip} />
						</div>
						<div className='flex flex-row items-center gap-1'>
							<Button size='sm' variant='ghost' className='h-8 gap-1.5 px-2 text-ws-4' onClick={() => setEditing(true)}>
								<Pencil size={14} strokeWidth={1.5} />
								править
							</Button>
						</div>
					</div>
				)}
			</PopoverContent>
		</Popover>
	);
}
