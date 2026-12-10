import { AutocompletePropertyControlProps, CustomNodeData, Property, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@kit/ui/tooltip';
import { X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useResolveOptions } from '@/NODE_WIN/hooks/useResolveOptions';
import { userInputHistory_store } from '@/Store/Node/userInputHistory_store';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import InputHandle from '../components/InputHandle';
import ChipAutocompleteContainer from './ChipAutocompleteContainer';
import ControlledChip from './ControlledChip';
import TooltipOrDelete from './TooltipOrDelete';
import PropertyLabelEditor from './PropertyLabelEditor';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useReactFlow } from '@xyflow/react';
import { MaskHint, maskHintOf } from '@kit/utils/masks';
import { caretAfterClean, safePathText } from '@kit/utils/safeFileName';
import { pathPattern_store, typeOfFile_store } from '@/Store/MainWin/pathPattern_store';
import { CHIP_DROPDOWN_CLASS, ChipOptionRow } from '@kit/ui/chip-field';

const WORD_SPLIT_REGEX = /[\s\[\]\{\}\(\)"'`.,\-_/\\:;!?]+/;
const EMPTY_ARRAY: string[] = [];

// Текст в "режиме пути": начинается с ./ ../ или содержит разделитель.
// В этом режиме автокомплит показывает только папки (#folders) и навигирует по ним.
const isPathLike = (t: string) => /[\\/]/.test(t) || /^\s*\.\.?/.test(t);

// Опция-разделитель: «---текст» (3+ тире) → заголовок группы, невыбираемый. Порог 3+,
// чтобы реальные значения с одиночным «-» (имена/история) не принимались за разделитель.
const isDivider = (opt: string): boolean => /^-{3,}/.test(opt.trim());

/**
 * Пояснение к пункту выпадашки: расширения типа файла (поле с `#typeOfFile`), описание маски
 * или путь пользовательского шаблона пути.
 */
const optionHintOf = (opt: string, typeHints: ReadonlyMap<string, string> | null): MaskHint | undefined => {
	const exts = typeHints?.get(opt);
	if (exts) return { short: exts, full: exts };
	const mask = maskHintOf(opt);
	if (mask) return mask;
	if (!opt.startsWith('$')) return undefined;
	const custom = pathPattern_store.getState().patternStore.find((p) => `$${p.name}` === opt);
	if (!custom?.path?.length) return undefined;
	const path = custom.path.join('/');
	return { short: path, full: path };
};

const getDividerText = (opt: string): string =>
	opt
		.trim()
		.replace(/^-+\s*/, '')
		.trim();

function getActiveWord(value: string, cursor: number) {
	let start = cursor;
	let end = cursor;

	while (start > 0 && !WORD_SPLIT_REGEX.test(value[start - 1])) start--;
	while (end < value.length && !WORD_SPLIT_REGEX.test(value[end])) end++;

	return { word: value.slice(start, end), start, end };
}

interface ChipAutocompletePropertyProps {
	onChange: (value: string[]) => void;
	property?: Property;
	controlProps?: AutocompletePropertyControlProps;
}

function ChipAutocompleteProperty(props: ChipAutocompletePropertyProps) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();

	// Имя параметра правит пользователь: autocomplete уходит на сайт, и авторское
	// «Target Path» клиенту ничего не говорит. Ключ для плагина — `property.id`.
	const canRename = !!props.property && isPropertyTextEditable(props.property);

	const propertyId = props.property?.id;
	const handleSaveLabel = useCallback(
		(newLabel: string) => {
			if (!propertyId) return;
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const updatedProperties = nodeData.properties.map((p) =>
					p.id === propertyId ? { ...p, controlProps: { ...p.controlProps, label: newLabel } } : p,
				) as Property[];
				return { ...node, data: { ...nodeData, properties: updatedProperties } };
			});
		},
		[nodeId, propertyId, reactFlow],
	);

	const settings = props.controlProps ?? (props.property?.controlProps as AutocompletePropertyControlProps);
	// Поддерживает оба формата: #historyValue и #historyValue(customKey)
	const historyOption = settings?.options?.find((o) => /^#historyValue(\(.+\))?$/.test(o)) ?? null;
	const historyKey: string | null = (() => {
		if (!historyOption) return null;
		const m = historyOption.match(/^#historyValue\((.+)\)$/);
		return m ? m[1] : (props.property?.id ?? null);
	})();

	// Поле пути (маски путей `#pathPattern`: «Куда сохранить» v2, `targetPath` v1) — запрещённые для
	// файловых систем знаки заменяются по ходу ввода (`19:30` → `19.30`, kit/utils/safeFileName.ts).
	// Папка из окна («Custom Folder…») не трогается: она уже существует под своим именем.
	const isPathField = settings?.options?.includes('#pathPattern') ?? false;
	/** Набранный текст поля пути — без запрещённых знаков; курсор остаётся у набранного места. */
	const cleanTyped = (input: HTMLInputElement): { value: string; cursor: number } => {
		const raw = input.value;
		const caretNow = input.selectionStart ?? raw.length;
		if (!isPathField) return { value: raw, cursor: caretNow };
		const clean = safePathText(raw);
		if (clean === raw) return { value: raw, cursor: caretNow };
		const pos = caretAfterClean(raw, clean, caretNow);
		requestAnimationFrame(() => input.setSelectionRange(pos, pos));
		return { value: clean, cursor: pos };
	};

	// Поле выбирает типы файлов (`#typeOfFile`) — справа у пункта его расширения, как на сайте.
	const listsFileTypes = settings?.options?.includes('#typeOfFile') ?? false;
	const fileTypeElements = typeOfFile_store((s) => s.patternStore);
	const typeHints = useMemo(
		() =>
			listsFileTypes
				? new Map(fileTypeElements.map((t) => [t.name, (Array.isArray(t.path) ? t.path : []).join(', ')] as const))
				: null,
		[listsFileTypes, fileTypeElements],
	);

	const { resolveOptions } = useResolveOptions(historyKey ?? undefined);
	const addToHistory = userInputHistory_store((s) => s.addToHistory);
	const removeFromHistory = userInputHistory_store((s) => s.removeFromHistory);
	const historyItems = userInputHistory_store((s) => (historyKey ? (s.history[historyKey] ?? EMPTY_ARRAY) : EMPTY_ARRAY));

	// Системные опции (без #historyValue) — их значения не нужно сохранять в историю
	const systemOptionsRef = useRef<Set<string>>(new Set());

	const [inheritedChips, setInheritedChips] = useState<string[]>(
		Array.isArray(settings?.inheritedValue)
			? settings.inheritedValue
			: settings?.inheritedValue != null
				? [settings.inheritedValue]
				: [],
	);

	const [chips, setChips] = useState<string[]>(Array.isArray(settings?.value) ? settings.value : []);
	const [inputValue, setInputValue] = useState('');
	/**
	 * Куда встаёт поле ввода среди меток; `null` — в конец. Вставка в середину — как на сайте
	 * (innovation-hub PathInput): между метками узкий промежуток, под мышью он раздвигается,
	 * щелчок ставит туда поле, новая метка встаёт на это место.
	 */
	const [caret, setCaret] = useState<number | null>(null);
	const [editingChipIndex, setEditingChipIndex] = useState<number | null>(null);
	const [editingChipValue, setEditingChipValue] = useState('');

	// Состояние для dropdown
	const [filteredOptions, setFilteredOptions] = useState<string[]>([]);
	const [deletableOptionsSet, setDeletableOptionsSet] = useState<Set<string>>(new Set());
	const [highlightedIndex, setHighlightedIndex] = useState(-1);
	const highlightedIndexRef = useRef(-1); // Используем ref для мгновенного доступа к индексу
	const [showDropdown, setShowDropdown] = useState(false);
	const [dropdownType, setDropdownType] = useState<'input' | 'chip' | null>(null);

	const boxRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const editingChipRef = useRef<HTMLDivElement | null>(null);
	const itemRefs = useRef<(HTMLElement | null)[]>([]);

	// При навигации стрелками подкручиваем список так, чтобы выделенный пункт был виден.
	useEffect(() => {
		if (highlightedIndex >= 0) itemRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
	}, [highlightedIndex]);

	useEffect(() => {
		if (!settings) return;
		const newInherited = Array.isArray(settings.inheritedValue)
			? settings.inheritedValue
			: settings.inheritedValue != null
				? [settings.inheritedValue]
				: [];

		setInheritedChips(newInherited);
	}, [settings?.inheritedValue]);

	useEffect(() => {
		if (!settings) return;
		setChips(Array.isArray(settings.value) ? settings.value : []);
	}, [settings?.value]);

	if (!settings) {
		console.error('ChipAutocompleteProperty: settings is undefined');
		return null;
	}

	/** Позиция поля ввода среди меток (0…chips.length). */
	const caretAt = () => (caret === null ? chips.length : Math.min(caret, chips.length));

	/** Поставить поле ввода перед меткой `index` и отдать ему фокус. */
	const placeCaret = (index: number) => {
		setCaret(index >= chips.length ? null : index);
		setEditingChipIndex(null);
		requestAnimationFrame(() => inputRef.current?.focus());
	};

	// Синхронизируем ref с состоянием
	const updateHighlightedIndex = (index: number) => {
		setHighlightedIndex(index);
		highlightedIndexRef.current = index;
	};

	/** Универсальная фильтрация */
	const filterOptions = useCallback(
		async (text: string, cursor: number) => {
			// Режим навигации по пути: как только пользователь вводит ./ ../ или любой '/',
			// показываем ТОЛЬКО папки (через #folders), скрывая токены, Custom Folder... и историю —
			// как файловый автокомплит в VSCode.
			const isPathMode = isPathLike(text);
			const rawOpts = settings.options ?? [];
			const optsToResolve = isPathMode ? rawOpts.filter((o) => o === '#folders') : rawOpts;

			// #historyValue резолвится через useResolveOptions (с переданным propertyId).
			// text прокидываем для относительной навигации #folders (../ от папки проекта).
			const options = await resolveOptions(optsToResolve, chips, text);

			// Обновляем кэш системных опций (без #historyValue) для проверки при сохранении
			const sysOnlyOpts = rawOpts.filter((o) => !/^#historyValue(\(.+\))?$/.test(o));
			const sysResolved = await resolveOptions(sysOnlyOpts, chips, text);
			systemOptionsRef.current = new Set(sysResolved);

			// В режиме пути историю не показываем. Иначе — элементы из истории могут уже присутствовать
			// среди resolved options (через #historyValue); добавляем недостающие для deletableSet.
			const optionsSet = new Set(options);
			const historyOnly = isPathMode ? [] : historyItems.filter((h) => !optionsSet.has(h));
			const allOptions = [...historyOnly, ...options];
			const historySet = new Set(historyItems);

			if (!text.trim()) {
				setFilteredOptions(allOptions);
				setDeletableOptionsSet(new Set(allOptions.filter((o) => historySet.has(o))));
				updateHighlightedIndex(-1);
				setShowDropdown(allOptions.length > 0);
				return;
			}

			const { word } = getActiveWord(text, cursor);
			const searchWord = word.toLowerCase();

			const filtered = allOptions.filter((opt) => opt.toLowerCase().includes(searchWord));
			setFilteredOptions(filtered);
			setDeletableOptionsSet(new Set(filtered.filter((o) => historySet.has(o))));
			updateHighlightedIndex(-1);
			setShowDropdown(filtered.length > 0);
		},
		[settings.options, historyItems, resolveOptions, chips],
	);

	/** Добавление чипа */
	const addChip = (raw: string) => {
		// Набранная часть пути — итоговая чистка (хвостовые точки, `CON`); абсолютный путь — как есть:
		// это папка из окна выбора или путь, уже очищенный по ходу ввода.
		const value = isPathField && !/^([\\/]|[A-Za-z]:[\\/])/.test(raw) ? safePathText(raw, { final: true }) : raw;
		if (!value.trim()) return;
		const at = caretAt();
		const next = settings.multiSelect ? [...chips.slice(0, at), value, ...chips.slice(at)] : [value];
		setChips(next);
		props.onChange(next);
		// Курсор остаётся сразу за вставленной меткой; дошёл до конца — снова «в конец».
		setCaret(caret === null || at + 1 >= next.length ? null : at + 1);
		setInputValue('');
		setShowDropdown(false);
		setDropdownType(null);
		if (historyKey && !systemOptionsRef.current.has(value)) addToHistory(historyKey, value);
	};

	/** Универсальная замена слова/значения */
	const handleSelectOption = async (replacement: string, commit = false) => {
		// Разделитель-заголовок — не выбирается.
		if (isDivider(replacement)) return;
		// Обработка специальных опций.
		// Канонический формат из PluginBuilder (SPECIAL_OPTIONS) — без пробела: 'CustomFolder...'.
		// Пробельную форму оставляем для совместимости со старыми конфигами.
		if (replacement === 'CustomFolder...' || replacement === 'Custom Folder...') {
			const singleFolderPath = unwrap(await commands.selectFolders({ multiSelect: false }));
			if (Array.isArray(singleFolderPath) && singleFolderPath.length > 0) {
				// Добавляем выбранную папку как чип
				singleFolderPath.forEach((path) => addChip(path));
			}
			setShowDropdown(false);
			setDropdownType(null);
			return;
		}

		if (replacement === 'CustomFile...' || replacement === 'Custom File...') {
			const singleFilePath = unwrap(await commands.selectFiles({ multiSelect: false }));
			if (Array.isArray(singleFilePath) && singleFilePath.length > 0) {
				// Добавляем выбранный файл как чип
				singleFilePath.forEach((path) => addChip(path));
			}
			setShowDropdown(false);
			setDropdownType(null);
			return;
		}

		// В режиме пути Tab (commit=false) «заходит» в папку: дописываем '/' к имени,
		// чтобы следующее разрешение показало её содержимое. Enter (commit=true) фиксирует
		// чип как есть (../folderName). '../' уже оканчивается на '/'.
		const withNavSlash = (baseText: string, repl: string) =>
			!commit && isPathLike(baseText) && !repl.endsWith('/') ? `${repl}/` : repl;

		// Обычная обработка для остальных опций
		if (dropdownType === 'input') {
			if (!inputRef.current) return;
			const cursor = inputRef.current.selectionStart ?? inputValue.length;
			const { start, end } = getActiveWord(inputValue, cursor);
			const repl = withNavSlash(inputValue, replacement);
			const newValue = inputValue.slice(0, start) + repl + inputValue.slice(end);

			if (commit) {
				addChip(newValue);
			} else {
				setInputValue(newValue);
				filterOptions(newValue, start + repl.length);
				requestAnimationFrame(() => {
					const pos = start + repl.length;
					inputRef.current?.setSelectionRange(pos, pos);
				});
			}
		} else if (dropdownType === 'chip' && editingChipIndex !== null) {
			const chipInput = editingChipRef.current?.querySelector('input');
			if (!chipInput) return;

			const cursor = chipInput.selectionStart ?? editingChipValue.length;
			const { start, end } = getActiveWord(editingChipValue, cursor);
			const repl = withNavSlash(editingChipValue, replacement);
			const newValue = editingChipValue.slice(0, start) + repl + editingChipValue.slice(end);

			const next = [...chips];
			next[editingChipIndex] = newValue;
			setChips(next);
			props.onChange(next);
			setEditingChipValue(newValue);

			if (commit) {
				if (historyKey && !systemOptionsRef.current.has(newValue)) addToHistory(historyKey, newValue);
				setEditingChipIndex(null);
				setShowDropdown(false);
				setDropdownType(null);
			} else {
				filterOptions(newValue, start + repl.length);
				requestAnimationFrame(() => {
					const pos = start + repl.length;
					chipInput.setSelectionRange(pos, pos);
				});
			}
		}
	};

	/** Обработка изменения input */
	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const { value, cursor } = cleanTyped(e.target);
		setInputValue(value);
		setDropdownType('input');
		filterOptions(value, cursor);
	};

	/** Обработка изменения редактируемого чипа */
	const handleEditingChipChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const { value, cursor } = cleanTyped(e.target);
		setEditingChipValue(value);

		if (editingChipIndex !== null) {
			const next = [...chips];
			next[editingChipIndex] = value;
			setChips(next);
			props.onChange(next);
		}

		setDropdownType('chip');
		// Дропдаун у редактируемого чипа показываем только когда введён хотя бы один символ.
		// На пустом значении список не открываем (в отличие от инпута по пустому месту).
		if (value.trim()) {
			filterOptions(value, cursor);
		} else {
			setShowDropdown(false);
		}
	};

	/** Универсальная обработка клавиш */
	const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === 'Escape') {
			setShowDropdown(false);
			if (dropdownType === 'chip') setEditingChipIndex(null);
			setDropdownType(null);
			return;
		}

		// Если список закрыт и нажат Enter в режиме чипа - выходим из редактирования
		if (e.key === 'Enter' && dropdownType === 'chip' && !showDropdown) {
			if (historyKey && editingChipValue.trim() && !systemOptionsRef.current.has(editingChipValue)) addToHistory(historyKey, editingChipValue);
			setEditingChipIndex(null);
			setDropdownType(null);
			return;
		}

		// Если список закрыт и нажат Enter в инпуте - создаем чип
		if (e.key === 'Enter' && dropdownType === 'input' && !showDropdown && inputValue.trim()) {
			addChip(inputValue);
			return;
		}

		// Пустое поле ввода: стрелки водят его между метками, Backspace снимает метку перед ним
		// (как на сайте). Только для списка меток и только в поле ввода, не в правке метки.
		if (settings.multiSelect && dropdownType !== 'chip' && !inputValue) {
			const at = caretAt();
			if (e.key === 'ArrowLeft' && at > 0) {
				e.preventDefault();
				setCaret(at - 1);
				return;
			}
			if (e.key === 'ArrowRight' && caret !== null) {
				e.preventDefault();
				setCaret(at + 1 >= chips.length ? null : at + 1);
				return;
			}
			if (e.key === 'Backspace' && at > 0) {
				e.preventDefault();
				handleRemoveChip(at - 1);
				setCaret(caret === null || at - 1 >= chips.length - 1 ? null : at - 1);
				return;
			}
		}

		if (!showDropdown || !filteredOptions.length) return;

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			const cur = highlightedIndexRef.current;
			if (cur === -1) {
				updateHighlightedIndex(0);
			} else if (cur === filteredOptions.length - 1) {
				updateHighlightedIndex(-1);
			} else {
				updateHighlightedIndex(cur + 1);
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			const cur = highlightedIndexRef.current;
			if (cur === -1) {
				updateHighlightedIndex(filteredOptions.length - 1);
			} else if (cur === 0) {
				updateHighlightedIndex(-1);
			} else {
				updateHighlightedIndex(cur - 1);
			}
		} else if (e.key === 'Tab') {
			e.preventDefault();
			const currentOption = filteredOptions[highlightedIndexRef.current];
			if (currentOption) handleSelectOption(currentOption, false);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const currentOption = filteredOptions[highlightedIndexRef.current];
			if (currentOption) {
				handleSelectOption(currentOption, true);
			} else {
				// Нет выделенного элемента — применяем введённый текст
				if (dropdownType === 'input' && inputValue.trim()) {
					addChip(inputValue);
				} else if (dropdownType === 'chip' && editingChipIndex !== null) {
					setEditingChipIndex(null);
					setShowDropdown(false);
					setDropdownType(null);
				}
			}
		}
	};

	const handleInputFocus = () => {
		setDropdownType('input');
		filterOptions(inputValue, inputRef.current?.selectionStart ?? inputValue.length);
	};

	const handleClickAway = (event: MouseEvent | TouchEvent) => {
		const target = event.target as Node | null;
		if (boxRef.current?.contains(target)) return;

		setShowDropdown(false);
		setDropdownType(null);
		setEditingChipIndex(null);
		// Ушли из поля, ничего не набрав, — поле ввода возвращается в конец.
		if (!inputValue) setCaret(null);
	};

	const handleRemoveChip = (index: number) => {
		const next = [...chips];
		next.splice(index, 1);
		setChips(next);
		props.onChange(next);
		setEditingChipIndex(null);
		setShowDropdown(false);
		setDropdownType(null);
	};

	const handleChipDoubleClick = (index: number) => {
		if (settings.optionsOnly) return;
		setEditingChipIndex(index);
		setEditingChipValue(chips[index]);
		setDropdownType('chip');
		// Только входим в режим редактирования. Дропдаун появится лишь после того,
		// как пользователь начнёт вводить (см. handleEditingChipChange).
		setShowDropdown(false);
	};

	const handleChipBlur = () => {
		setTimeout(() => {
			setEditingChipIndex(null);
			setShowDropdown(false);
			setDropdownType(null);
		}, 200);
	};

	// Создаем виртуальный элемент для Popover: по горизонтали — вся рамка поля,
	// по вертикали — строка ввода (или правимая метка). Новый объект на каждый рендер —
	// выпадашка пересчитывает место, когда метки переносятся на новую строку (как Popper MUI).
	// contextElement — рамка: по ней Radix следит за прокруткой, размером и сдвигом поля.
	const getAnchorEl = () => {
		const targetRef = dropdownType === 'chip' ? editingChipRef : inputRef;
		if (!boxRef.current || !targetRef.current) return null;

		return {
			contextElement: boxRef.current,
			getBoundingClientRect: () => {
				const boxRect = boxRef.current!.getBoundingClientRect();
				const targetRect = targetRef.current!.getBoundingClientRect();

				return {
					top: targetRect.top,
					bottom: targetRect.bottom,
					left: boxRect.left,
					right: boxRect.right,
					width: boxRect.width,
					height: targetRect.height,
					x: boxRect.left,
					y: targetRect.top,
				} as DOMRect;
			},
		};
	};

	return (
		<div className='flex flex-col gap-2 px-3' style={{ color: colorTypes.default as string }}>
			<div className='relative flex items-center gap-2'>
				{props.property?.isInput && <InputHandle property={props.property} />}
				<PropertyLabelEditor
					label={props.property?.controlProps?.label ?? ''}
					canRename={canRename}
					onSave={handleSaveLabel}
				/>
				<TooltipOrDelete isDynamic={false} tooltip={props.property?.controlProps?.tooltip || ''} onDelete={() => {}} property={props.property} />
			</div>

			<ChipAutocompleteContainer
				boxRef={boxRef}
				onClickAway={handleClickAway}
				onClick={(e) => {
					// Реагируем только на клик по пустому месту контейнера, а не по чипам/инпуту.
					// e.target === e.currentTarget => кликнули сам Box, а не его потомок (чип).
					if (e.target !== e.currentTarget) return;
					if (editingChipIndex === null) inputRef.current?.focus();
				}}
				isFocused={showDropdown}
			>
				{inheritedChips.map((c, i) => (
					<ControlledChip key={`inherited-${i}`} label={c} disabled isEditing={false} />
				))}

				{(() => {
					const at = caretAt();
					const inMiddle = settings.multiSelect && at < chips.length;
					const field = (
						<Input
							key='input'
							ref={inputRef}
							value={inputValue}
							onChange={handleInputChange}
							onKeyDown={handleKeyDown}
							placeholder={chips.length === 0 ? 'Выберите...' : ''}
							onFocus={handleInputFocus}
							// В середине — по ширине набранного: метки справа не уезжают на новую строку.
							style={inMiddle ? { width: `${Math.max(4, [...inputValue].length + 1)}ch` } : undefined}
							className={cn(
								'h-7 border-0 bg-transparent p-0 text-sm text-ws-1 placeholder:text-ws-5 md:text-sm',
								inMiddle ? 'min-w-[1rem]' : 'w-auto min-w-[120px] flex-1',
							)}
						/>
					);
					// Промежуток перед меткой `index`: под мышью раздвигается (внутри — черта курсора),
					// щелчок ставит сюда поле ввода. Анимации внутри нод выключены (мерцание полотна),
					// поэтому раскрывается сразу.
					const gap = (index: number) =>
						settings.multiSelect ? (
							<button
								key={`gap-${index}`}
								type='button'
								tabIndex={-1}
								aria-label='Вставить сюда'
								title='Вставить сюда'
								onMouseDown={(e) => e.preventDefault()}
								onClick={(e) => {
									e.stopPropagation();
									placeCaret(index);
								}}
								className={cn(
									'group/gap relative flex h-7 w-1 shrink-0 cursor-text items-center justify-center rounded-sm',
									'hover:w-5 hover:bg-ws-1/[0.06]',
									// Узкий промежуток трудно поймать мышью — ловим и по краям соседей.
									"before:absolute before:inset-y-0 before:-inset-x-1 before:content-['']",
								)}
							>
								<span className='h-3.5 w-px bg-ws-action opacity-0 group-hover/gap:opacity-100' />
							</button>
						) : null;

					const items: React.ReactNode[] = [];
					chips.forEach((c, i) => {
						if (i === at && inMiddle) items.push(field);
						else items.push(gap(i));
						items.push(
							<ControlledChip
								key={`chip-${i}`}
								label={c}
								isEditing={editingChipIndex === i}
								editingValue={editingChipValue}
								chipRef={editingChipRef as any}
								onDelete={() => handleRemoveChip(i)}
								onDoubleClick={() => handleChipDoubleClick(i)}
								onChange={handleEditingChipChange}
								onKeyDown={handleKeyDown}
								onBlur={handleChipBlur}
							/>,
						);
					});
					if (!inMiddle) items.push(field);
					return items;
				})()}

				{/* Закрытие по клику снаружи — в ChipAutocompleteContainer, Escape — в handleKeyDown,
				    поэтому свои закрытия Radix здесь выключены. Фокус остаётся в поле ввода. */}
				<Popover open={showDropdown && filteredOptions.length > 0}>
					<PopoverAnchor virtualRef={{ current: getAnchorEl() as any }} />
					<PopoverContent
						side='bottom'
						align='start'
						sideOffset={4}
						className={CHIP_DROPDOWN_CLASS}
						onOpenAutoFocus={(e) => e.preventDefault()}
						onCloseAutoFocus={(e) => e.preventDefault()}
						onInteractOutside={(e) => e.preventDefault()}
						onEscapeKeyDown={(e) => e.preventDefault()}
					>
						{/* Подсказки строк — с задержкой 600 мс и на каждую строку заново (как было в MUI). */}
						<TooltipProvider delayDuration={600} skipDelayDuration={0}>
							{filteredOptions.map((opt, i) => {
								if (isDivider(opt)) {
									const text = getDividerText(opt);
									return (
										<div key={`div-${i}`} className='pointer-events-none flex select-none items-center gap-2 px-3 py-1'>
											<Separator className='w-auto flex-1' />
											{text && <span className='text-[0.625rem] leading-none text-ws-4'>{text}</span>}
											{text && <Separator className='w-auto flex-1' />}
										</div>
									);
								}

								const hint = optionHintOf(opt, typeHints);
								const row = (
									<ChipOptionRow
										key={opt}
										rowRef={(el) => {
											itemRefs.current[i] = el;
										}}
										label={opt}
										hint={hint?.short}
										highlighted={i === highlightedIndex}
										onSelect={() => handleSelectOption(opt, true)}
										trailing={deletableOptionsSet.has(opt) && (
											<button
												type='button'
												tabIndex={-1}
												aria-label='Удалить из истории'
												className='ml-1 flex shrink-0 items-center justify-center rounded-sm p-0.5 text-ws-4 opacity-0 hover:text-ws-1 group-hover:opacity-100'
												onMouseDown={(e) => {
													e.preventDefault();
													e.stopPropagation();
													removeFromHistory(historyKey!, opt);
													setFilteredOptions((prev) => prev.filter((o) => o !== opt));
													setDeletableOptionsSet((prev) => {
														const next = new Set(prev);
														next.delete(opt);
														return next;
													});
												}}
											>
												<X size={12} />
											</button>
										)}
									/>
								);

								// Полное пояснение — по задержке курсора над ВСЕЙ строкой; справа в строке — короткое.
								if (!hint?.full) return row;
								return (
									<Tooltip key={opt} disableHoverableContent>
										<TooltipTrigger asChild>{row}</TooltipTrigger>
										<TooltipContent side='right' className='z-[1500] max-w-[300px] break-words text-xs'>
											{hint.full}
										</TooltipContent>
									</Tooltip>
								);
							})}
						</TooltipProvider>
					</PopoverContent>
				</Popover>
			</ChipAutocompleteContainer>
		</div>
	);
}

export default memo(ChipAutocompleteProperty);
