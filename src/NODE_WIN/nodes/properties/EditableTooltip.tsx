import { useMemo, useState } from 'react';
import { Box, Button, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material';
import { CircleQuestionMark, Pencil } from 'lucide-react';
import { useReactFlow } from '@xyflow/react';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { CustomNodeData, Property, isDynamicProperty } from '@/NODE_WIN/definitions/types';
import { greyColor } from '@/Store/Color/grayColor';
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
		<>
			<Tooltip title={tooltip ? 'Подсказка' : 'Добавить подсказку'} placement='top' arrow>
				<IconButton
					disableRipple
					size='small'
					className='nodrag'
					onClick={open}
					sx={{
						width: 28,
						padding: 0,
						// Пустая подсказка — притушенная иконка: видно, что её можно завести.
						color: tooltip ? greyColor(50) : greyColor(28),
						'&:hover': { color: greyColor(70) },
					}}
				>
					<CircleQuestionMark size={18} strokeWidth={1} />
				</IconButton>
			</Tooltip>

			<Popover
				open={Boolean(anchorEl)}
				anchorEl={anchorEl}
				onClose={close}
				anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
				transformOrigin={{ vertical: 'top', horizontal: 'right' }}
				slotProps={{ paper: { className: 'nodrag', sx: { p: 1.5, width: 420, bgcolor: greyColor(12) } } }}
			>
				{editing ? (
					<Stack gap={1}>
						<Typography variant='caption' sx={{ color: greyColor(60), fontFamily: 'monospace' }}>
							// своя подсказка (Markdown)
						</Typography>
						<MarkdownMiniEditor
							autoFocus
							value={draft}
							onChange={setDraft}
							minRows={4}
							maxRows={12}
							onSubmit={save}
							onCancel={close}
						/>
						<Stack direction='row' alignItems='center' gap={1}>
							<Button size='small' variant='contained' onClick={save} sx={{ textTransform: 'none' }}>
								Сохранить
							</Button>
							<Button size='small' onClick={close} sx={{ textTransform: 'none', color: greyColor(60) }}>
								Отмена
							</Button>
							{authoredTooltip && authoredTooltip !== draft && (
								<Button
									size='small'
									onClick={() => setDraft(authoredTooltip)}
									sx={{ textTransform: 'none', color: greyColor(50) }}
								>
									вернуть авторскую
								</Button>
							)}
							<Box component='span' sx={{ ml: 'auto', color: greyColor(40), fontFamily: 'monospace', fontSize: 10 }}>
								⌘/Ctrl+Enter
							</Box>
						</Stack>
					</Stack>
				) : (
					<Stack gap={1}>
						<Box sx={{ color: greyColor(70), fontSize: 13, lineHeight: 1.6, maxHeight: 320, overflowY: 'auto' }}>
							<TooltipBody tooltip={tooltip} />
						</Box>
						<Stack direction='row' alignItems='center' gap={0.5}>
							<Button
								size='small'
								startIcon={<Pencil size={14} strokeWidth={1.5} />}
								onClick={() => setEditing(true)}
								sx={{ textTransform: 'none', color: greyColor(60) }}
							>
								править
							</Button>
						</Stack>
					</Stack>
				)}
			</Popover>
		</>
	);
}
