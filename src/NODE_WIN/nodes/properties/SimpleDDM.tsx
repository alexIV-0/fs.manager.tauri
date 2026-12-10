import { CustomNodeData, DDMProperty, Property, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { useResolveOptions } from '@/NODE_WIN/hooks/useResolveOptions';
import { cn } from '@kit/ui/cn';
import { Command, CommandItem, CommandList } from '@kit/ui/command';
import { Input } from '@kit/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@kit/ui/popover';
import { ChevronDown, Trash2 } from 'lucide-react';
import { useReactFlow, useStore } from '@xyflow/react';
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import InputHandle from '../components/InputHandle';
import PropertyLabelEditor from './PropertyLabelEditor';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { countLabelFor } from '@/Utils/pluginNodeV2';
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
	return <span className='shrink-0 text-[0.85rem] text-ws-4'>{text}</span>;
}

// Пункт списка. Подсветка наведения/клавиатуры — как у пунктов Select из kit/ui
// (мягкая заливка цветом выбора), а не яркий accent из CommandItem.
const ITEM_CLASS =
	"flex items-center gap-2 px-3 py-px text-[1.2rem] data-[selected='true']:bg-ws-select/35 data-[selected=true]:text-foreground";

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
	// Опционально: что стоит в строке перед полем выбора (`inlineBefore` плагинов v2 — число
	// «[ 3 ] [Random ▾]») и это число: по нему подписывается выбранный пункт (`optionCountLabels`).
	before?: ReactNode;
	count?: number | null;
}

function SimpleDDM({ property, onChange, onOptionDelete, isOptionDeletable, optionAdornment, before, count = null }: SimpleDDMProps) {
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
	const listRef = useRef<HTMLDivElement>(null);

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

	const showSearch = controlProps.freeInput || resolvedOptions.length > 10;

	// В закрытом виде — значение, а у пункта с подписью по числу и числом перед ним — подпись
	// («Случайный» / «Случайных»): строка читается «[ 3 ] [Random ▾]».
	const countLabels = selectValue ? controlProps.optionCountLabels?.[selectValue] : undefined;
	const shownValue = countLabels && count !== null ? countLabelFor(countLabels, count) : selectValue;

	// Выбор пункта закрывает список; onChange — только если значение другое (как у MUI Select).
	const choose = (val: string) => {
		if (val !== selectValue) handleChange(val);
		handleClose();
	};

	return (
		<div className='flex flex-col gap-1 px-3'>
			{/* Label + tooltip */}
			<div className='relative flex flex-row items-center gap-2'>
				{property.isInput && <InputHandle property={property} />}
				<PropertyLabelEditor label={controlProps.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />
				<TooltipOrDelete isDynamic={false} tooltip={controlProps.tooltip ?? ''} onDelete={() => {}} property={property} />
			</div>

			{/* Select: поле + выпадающий список (поиск, разделители, пометки, корзина у пункта);
			    перед полем — встроенные свойства (`before`), в одной строке. Без них обёртка
			    бокса не даёт (`contents`) — вид прежний. */}
			<div className={before ? 'flex w-full min-w-0 items-center gap-2' : 'contents'}>
				{before}
				<Popover open={open} onOpenChange={(next) => (next ? handleOpen() : handleClose())}>
					<PopoverTrigger asChild>
						<button
							type='button'
							// В закрытом виде показываем ТОЛЬКО значение.
							//
							// По умолчанию Select рисует детей выбранного MenuItem, а там кроме текста
							// живут корзина и значок «откуда учётка». Корзину это не выдавало — она
							// прозрачна до наведения, — а значок вылезал в поле и ломал его в две строки.
							// Пометки нужны при ВЫБОРЕ, то есть в раскрытом списке, и там они остаются.
							className='nodrag flex w-full min-w-0 items-center gap-1 border-b border-border text-left text-[1.2rem] text-ws-2 outline-none focus-visible:border-ring'
						>
							<span className='min-w-0 flex-1 truncate'>{shownValue ?? ''}</span>
							<ChevronDown className='h-4 w-4 shrink-0 opacity-50' />
						</button>
					</PopoverTrigger>
					<PopoverContent
						align='start'
						className='nodrag w-auto max-w-[480px] overflow-hidden p-0'
						// Масштабируем список под текущий zoom канваса. Ширину поля Radix меряет на экране —
						// уже с зумом, — поэтому делим её на zoom: иначе scale применялся к ней второй раз,
						// и при зуме меньше 100% список был уже поля (при большем — шире).
						style={{
							transform: `scale(${zoom})`,
							transformOrigin: 'top left',
							minWidth: `calc(var(--radix-popover-trigger-width) / ${zoom || 1})`,
						}}
						// Фокус — в поиск (его ставит handleOpen); без поиска — в список, чтобы работали стрелки.
						onOpenAutoFocus={(e) => {
							if (showSearch) return;
							e.preventDefault();
							listRef.current?.focus();
						}}
					>
						<Command ref={listRef} shouldFilter={false} loop defaultValue={selectValue} tabIndex={-1} className='outline-none'>
							{/* Поле поиска — только если freeInput или список длинный */}
							{showSearch && (
								<div className='bg-ws-control px-2 pb-1 pt-2' onKeyDown={(e) => e.stopPropagation()}>
									<Input
										ref={searchRef}
										value={searchQuery}
										onChange={(e) => setSearchQuery(e.target.value)}
										placeholder='Поиск...'
										className='h-auto px-0 pb-0.5 pt-0 text-[1.2rem] text-ws-2 md:text-[1.2rem]'
									/>
								</div>
							)}

							{showSearch && <div className='h-px bg-border' />}

							<CommandList className='max-h-[60vh] py-1'>
								{/* Если freeInput и есть текст поиска — показываем опцию ввода произвольного значения */}
								{controlProps.freeInput && searchQuery && !resolvedOptions.includes(searchQuery) && (
									<CommandItem
										value='__free_input__'
										onSelect={() => choose('__free_input__')}
										className={cn(ITEM_CLASS, 'italic text-ws-4')}
									>
										Использовать: «{searchQuery}»
									</CommandItem>
								)}

								{/* Основные опции */}
								{hasRealOptions ? (
									filteredOptions.map((opt, i) =>
										isDivider(opt) ? (
											<div key={`div-${i}`} className='pointer-events-none select-none px-3 py-0.5'>
												<div className='my-0.5 flex items-center gap-2'>
													<div className='h-px flex-1 bg-border' />
													{getDividerText(opt) && (
														<span className='text-[0.625rem] leading-none text-ws-5'>{getDividerText(opt)}</span>
													)}
													{getDividerText(opt) && <div className='h-px flex-1 bg-border' />}
												</div>
											</div>
										) : (
											<CommandItem
												key={opt}
												value={opt}
												onSelect={() => choose(opt)}
												className={cn(ITEM_CLASS, 'group', opt === selectValue && 'bg-ws-select/15')}
											>
												<span className='min-w-0 flex-1 truncate'>{opt}</span>
												{optionAdornment ? optionAdornment(opt) : <OptionHint text={controlProps.optionHints?.[opt]} />}
												{onOptionDelete && isOptionDeletable?.(opt) && (
													<button
														type='button'
														className='shrink-0 rounded-sm p-0.5 text-ws-4 opacity-0 hover:text-destructive group-hover:opacity-100'
														onPointerDown={(e) => e.stopPropagation()}
														onMouseDown={(e) => e.stopPropagation()}
														onClick={(e) => {
															e.stopPropagation();
															e.preventDefault();
															onOptionDelete(opt);
														}}
													>
														<Trash2 size={14} />
													</button>
												)}
											</CommandItem>
										),
									)
								) : (
									<div className='px-3 py-px text-[0.8125rem] text-ws-5'>Ничего не найдено</div>
								)}
							</CommandList>
						</Command>
					</PopoverContent>
				</Popover>
			</div>
		</div>
	);
}

export default memo(SimpleDDM);
