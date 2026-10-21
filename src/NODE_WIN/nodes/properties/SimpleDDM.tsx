import { CustomNodeData, DDMProperty, Property, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { useResolveOptions } from '@/NODE_WIN/hooks/useResolveOptions';
import { defGray, greyColor } from '@/Store/Color/grayColor';
import { Box, Divider, IconButton, InputBase, MenuItem, Select, Stack, Typography } from '@mui/material';
import { Trash2 } from 'lucide-react';
import { useReactFlow, useStore } from '@xyflow/react';
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import InputHandle from '../components/InputHandle';
import PropertyLabelEditor from './PropertyLabelEditor';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import TooltipOrDelete from './TooltipOrDelete';

// Опция считается разделителем если начинается с ТРЁХ+ тире («---» = линия, «---текст» =
// заголовок). Порог 3+, а не 1, чтобы реальные имена с одиночным «-» в начале
// (напр. чат «-=archiv_m1=-») НЕ принимались за разделитель.
const isDivider = (opt: string): boolean => /^-{3,}/.test(opt.trim());
// Текст после тире (пустая строка → просто линия)
const getDividerText = (opt: string): string =>
	opt
		.trim()
		.replace(/^-+\s*/, '')
		.trim();

// Мини-описание пункта справа серым — из `controlProps.optionHints` в ui.json
// (`{ "First": "только первый" }`). Тот же вид, что у подсказок масок в автокомплите.
function OptionHint({ text }: { text?: string }) {
	if (!text) return null;
	return (
		<Typography component='span' sx={{ flexShrink: 0, fontSize: '0.85rem', color: greyColor(50) }}>
			{text}
		</Typography>
	);
}

interface SimpleDDMProps {
	property: DDMProperty;
	onChange: (value: string) => void;
	// Опционально: per-item удаление (для vk-account ddm). При наведении на удаляемую
	// опцию показывается корзина; клик зовёт onOptionDelete и НЕ выбирает пункт.
	onOptionDelete?: (option: string) => void;
	isOptionDeletable?: (option: string) => boolean;
	// Опционально: значок справа от пункта (откуда учётка, протухла ли). Возвращаем
	// узел, а не строку с суффиксом: значение пункта — это то, что ляжет в свойство
	// ноды, и дописывать в него пометку нельзя.
	optionAdornment?: (option: string) => ReactNode;
}

function SimpleDDM({ property, onChange, onOptionDelete, isOptionDeletable, optionAdornment }: SimpleDDMProps) {
	const { controlProps } = property;
	// useViewport() ре-рендерит на каждый pan-tick. Подписываемся только на zoom.
	const zoom = useStore((s) => s.transform[2]);
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();

	// Имя параметра правит пользователь: ddm уходит на сайт, и там «Account» клиенту
	// ничего не говорит. Ключ для плагина — всегда `property.id`, его это не трогает.
	const canRename = isPropertyTextEditable(property);

	const handleSaveLabel = useCallback(
		(newLabel: string) => {
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const updatedProperties = nodeData.properties.map((p) =>
					p.id === property.id ? { ...p, controlProps: { ...p.controlProps, label: newLabel } } : p,
				) as Property[];
				return { ...node, data: { ...nodeData, properties: updatedProperties } };
			});
		},
		[nodeId, property.id, reactFlow],
	);
	const { resolveOptions } = useResolveOptions();

	const defColor = defGray;
	const borderColor = greyColor(30);
	const searchBg = greyColor(18);

	// Нормализуем value — может прийти массив
	const normalizeValue = (v: string | string[]): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? ''));

	const [selectValue, setSelectValue] = useState<string>(normalizeValue(controlProps.value));
	const [resolvedOptions, setResolvedOptions] = useState<string[]>(() => {
		const currentValue = normalizeValue(controlProps.value);
		return currentValue ? [currentValue] : [];
	});
	const [searchQuery, setSearchQuery] = useState('');
	const [open, setOpen] = useState(false);

	const searchRef = useRef<HTMLInputElement>(null);

	// Синхронизация value снаружи
	useEffect(() => {
		setSelectValue(normalizeValue(controlProps.value));
	}, [controlProps.value]);

	// Резолвим опции при монтировании и при изменении списка
	useEffect(() => {
		const currentValue = normalizeValue(controlProps.value);
		resolveOptions(controlProps.options ?? []).then((resolved) => {
			if (currentValue && !resolved.includes(currentValue)) {
				setResolvedOptions([currentValue, ...resolved]);
			} else {
				setResolvedOptions(resolved);
			}
		});
	}, [controlProps.options, controlProps.value, resolveOptions]);

	// Фильтрация по поисковому запросу — разделители не фильтруются
	const filteredOptions = resolvedOptions.filter((opt) => isDivider(opt) || opt.toLowerCase().includes(searchQuery.toLowerCase()));
	const hasRealOptions = filteredOptions.some((opt) => !isDivider(opt));

	const handleChange = (val: string) => {
		setSelectValue(val);
		onChange(val);
	};

	const handleOpen = () => {
		setSearchQuery('');
		setOpen(true);
		// Ре-резолв динамических опций (#tokens) при открытии — данные могли измениться
		// с момента монтирования. Напр. #vkGroups зависит от выбранного выше аккаунта,
		// а #folders — от текущего пути. Статические опции просто возвращаются как есть.
		const currentValue = normalizeValue(controlProps.value);
		resolveOptions(controlProps.options ?? []).then((resolved) => {
			if (currentValue && !resolved.includes(currentValue)) {
				setResolvedOptions([currentValue, ...resolved]);
			} else {
				setResolvedOptions(resolved);
			}
		});
		// Фокус на поиск после открытия
		setTimeout(() => searchRef.current?.focus(), 50);
	};

	const handleClose = () => {
		setOpen(false);
		setSearchQuery('');
	};

	return (
		<Stack direction='column' px='12px' gap={0.5}>
			{/* Label + tooltip */}
			<Stack direction='row' alignItems='center' gap={1}>
				{property.isInput && <InputHandle property={property} />}
				<PropertyLabelEditor label={controlProps.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />
				<TooltipOrDelete isDynamic={false} tooltip={controlProps.tooltip ?? ''} onDelete={() => {}} property={property} />
			</Stack>

			{/* Select */}
			<Select
				value={selectValue}
				onChange={(e) => handleChange(e.target.value as string)}
				// В закрытом виде показываем ТОЛЬКО значение.
				//
				// По умолчанию Select рисует детей выбранного MenuItem, а там кроме текста
				// живут корзина и значок «откуда учётка». Корзину это не выдавало — она
				// прозрачна до наведения, — а значок вылезал в поле и ломал его в две строки.
				// Пометки нужны при ВЫБОРЕ, то есть в раскрытом списке, и там они остаются.
				renderValue={(v) => (v as string) ?? ''}
				open={open}
				onOpen={handleOpen}
				onClose={handleClose}
				variant='standard'
				disableUnderline
				fullWidth
				className='nodrag'
				sx={{
					fontSize: '1.2rem',
					color: greyColor(80),
					borderBottom: `1px solid ${borderColor}`,
					'.MuiSelect-select': { py: 0 },
				}}
				MenuProps={{
					disablePortal: false,
					anchorOrigin: { vertical: 'bottom', horizontal: 'left' },
					transformOrigin: { vertical: 'top', horizontal: 'left' },
					// Отключаем авто-фокус на пункты меню — фокус уходит на search
					autoFocus: false,
					PaperProps: {
						sx: {
							transform: `scale(${zoom}) !important`,
							transformOrigin: 'top left',
							marginTop: `${-(1 - zoom) * 0}px`,
						},
					},
				}}
			>
				{/* Поле поиска — только если freeInput или список длинный */}
				{(controlProps.freeInput || resolvedOptions.length > 10) && (
					<Box sx={{ px: 1, pt: 1, pb: 0.5, backgroundColor: searchBg }} onKeyDown={(e) => e.stopPropagation()}>
						<InputBase
							inputRef={searchRef}
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder='Поиск...'
							fullWidth
							sx={{
								fontSize: '1.2rem',
								color: defColor,
								borderBottom: `1px solid ${borderColor}`,
								pb: '2px',
							}}
						/>
					</Box>
				)}

				{(controlProps.freeInput || resolvedOptions.length > 10) && <Divider />}

				{/* Если freeInput и есть текст поиска — показываем опцию ввода произвольного значения */}
				{controlProps.freeInput && searchQuery && !resolvedOptions.includes(searchQuery) && (
					<MenuItem value='__free_input__' sx={{ fontSize: '1.2rem', fontStyle: 'italic', color: greyColor(60) }}>
						Использовать: «{searchQuery}»
					</MenuItem>
				)}

				{/* Основные опции */}
				{hasRealOptions ? (
					filteredOptions.map((opt, i) =>
						isDivider(opt) ? (
							<Box key={`div-${i}`} sx={{ px: 1.5, py: 0.25, pointerEvents: 'none', userSelect: 'none' }}>
								<Divider textAlign='center' sx={{ my: 0.25, borderColor: 'rgba(255,255,255,0.12)' }}>
									{getDividerText(opt) && (
										<Typography sx={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', lineHeight: 1 }}>
											{getDividerText(opt)}
										</Typography>
									)}
								</Divider>
							</Box>
						) : (
							<MenuItem
								key={opt}
								value={opt}
								sx={{
									fontSize: '1.2rem',
									p: '1px 12px',
									display: 'flex',
									alignItems: 'center',
									gap: 1,
									'&:hover .ddm-del': { opacity: 1 },
								}}
							>
								<Box component='span' sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
									{opt}
								</Box>
								{optionAdornment ? optionAdornment(opt) : <OptionHint text={controlProps.optionHints?.[opt]} />}
								{onOptionDelete && isOptionDeletable?.(opt) && (
									<IconButton
										className='ddm-del'
										size='small'
										onMouseDown={(e) => e.stopPropagation()}
										onClick={(e) => {
											e.stopPropagation();
											e.preventDefault();
											onOptionDelete(opt);
										}}
										sx={{ opacity: 0, p: '2px', color: greyColor(55), '&:hover': { color: '#ff6b6b' } }}
									>
										<Trash2 size={14} />
									</IconButton>
								)}
							</MenuItem>
						),
					)
				) : (
					<MenuItem disabled sx={{ fontSize: 13, p: '1px 12px', color: greyColor(45) }}>
						Ничего не найдено
					</MenuItem>
				)}
			</Select>
		</Stack>
	);
}

export default memo(SimpleDDM);
