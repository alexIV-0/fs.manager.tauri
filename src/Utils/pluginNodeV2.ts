// pluginNodeV2.ts
//
// Переходник: описание ноды плагина v2 (`node.json`, `NodeDescription` из
// kit/plugin/contract.ts) → прежний вид UI-ноды, который понимает NODE_WIN
// (`data.properties` с `controlType`, `data.output.sourceProperty`). Так холст,
// каскадная проверка, сохранение графа и сборка очереди обработки работают без
// отдельной ветки для v2 (openspec/changes/add-portable-plugins, спека plugin-hosts).
//
// Модуль чистый — без сторов и IPC: его гоняет и `plugins:check` вне программы.
//
// Как раскладывается (таблица — openspec/changes/move-plugins-to-v2, design, решение 1):
//   вход (порт)          → `link` + `isInput`, типы — словарь программы (text → string, file → любые файлы)
//   вход с `repeat`      → тот же `link` и под ним «+» (`addLink`, только Link): копии — свойства-связи,
//                          которые добавляет «+»; в исполнении они лежат по подписи, как у v1
//                          (раскладывает runPluginV2: `inputs[id]` и `inputs['<id>#n']`)
//   выбор / кнопки       → `ddm` (подпись варианта, отличная от значения, — серой подсказкой справа)
//   выбор с `optionsFrom` / `free` → `autocomplete` с одним значением (`ddm` не умеет словарь и свой ввод);
//                          учётки, сервисы, модели whisper/TTS, сообщества VK — `ddm` с токеном словаря:
//                          его рисуют прежние выпадашки (`TgAccountDDM`, `ServiceAccountDDM`…)
//   метки (`tags`)       → `autocomplete` с `multiSelect`; `free` — свой ввод
//                          (словарь — токен перед вариантами: `fileKinds` → `#typeOfFile`, остальные — `#<имя>`)
//   галочка              → `checkbox`
//   число / ползунок     → `slider` с ручным вводом
//   таймкод              → `timecode` (секунды)
//   диапазон             → `valueRange` (`format`: `integer` / `timecode`, без него — числа как есть)
//   «Куда сохранить»     → `autocomplete` с `#pathPattern`, `Custom Folder...`, `#historyValue(<id>)`,
//                          как `targetPath` у v1; со `input` — вход типа `path`
//   путь на машине       → `pathNavigator`
//   текст / многострочный → `textedit`
//   цвет / шрифт         → `textedit` (своих контролов у NODE_WIN под v2 пока нет)
//   окно                 → `pluginWindow` (кнопка «Настроить», window.js грузит PluginWindowProperty)
//   `showIf`             → то же поле у свойства; прячет его `GenericProperty`
//   `inlineBefore`       → то же поле у свойства: `GenericNode` рисует его в строке свойства-цели,
//                          перед ним («[ 3 ] [Random ▾]»); своей строки у него нет
//   `countLabel` варианта → `optionCountLabels` у `ddm`: подпись выбранного варианта по числу из
//                          поля в его строке (`countLabelFor`)
//   `fromFile` у `text`  → вход поля принимает и файлы (их имя без расширения подставляет runPluginV2)
//   `site: true`         → `exposedToSite` (показ в «Настройках» папки на сайте)
//   выход                → один (первый); его тип ставится свойству-источнику выхода
//
// Подписи — на языке интерфейса программы (en), подсказки — на языке подсказок (ru), как у `ui.json` v1.

import { localText, type CustomInputKind, type NodeCustomInputs, type NodeDescription, type NodeField, type NodePort, type OptionsSource, type PortType } from '../../kit/plugin/contract';
import { DEFAULT_FILE_KINDS } from '../../kit/utils/fileName';

/** Пометка в `data` UI-ноды: нода из сборки v2. По ней движок обработки выбирает путь исполнения. */
export const PLUGIN_API_V2 = 2;

/** Язык подписей и подсказок — как у плагинов v1 (`AppLang_store`: UI en, подсказки ru). */
const LABEL_LANG = 'en' as const;
const HINT_LANG = 'ru' as const;

/** Типы программы, в которые превращается тип порта v2. */
export function programTypesOf(type: PortType | PortType[]): string[] {
	const list = Array.isArray(type) ? type : [type];
	const out = new Set<string>();
	for (const t of list) {
		switch (t) {
			case 'image':
			case 'video':
			case 'audio':
			case 'path':
			case 'timecode':
			case 'title':
				out.add(t);
				break;
			case 'folder':
				out.add('folders');
				break;
			case 'all':
				out.add('all');
				break;
			// Текст и JSON на сайте — значения, а не файлы; у программы это `string`.
			case 'text':
			case 'json':
				out.add('string');
				break;
			// Любой файл: виды файлов по умолчанию плюс `files` (файл незнакомого вида).
			case 'file':
				out.add('files');
				for (const kind of Object.keys(DEFAULT_FILE_KINDS)) out.add(kind);
				break;
		}
	}
	return [...out];
}

/** Тип выхода программы по типу порта v2 (выход один, тип один). */
export function programOutputType(type: PortType | PortType[]): string {
	const first = Array.isArray(type) ? type[0] : type;
	if (first === 'text' || first === 'json') return 'string';
	if (first === 'file') return 'files';
	if (first === 'folder') return 'folders';
	return first ?? 'string';
}

const FILE_LIKE: ReadonlySet<PortType> = new Set(['image', 'video', 'audio', 'file', 'path', 'title', 'folder', 'all']);
/** Порты-файлы: от такого входа выход может брать его тип (`accepted`). */
const MEDIA_FILE: ReadonlySet<PortType> = new Set(['image', 'video', 'audio', 'file']);

type UIProperty = Record<string, unknown> & { id: string; controlType: string; controlProps: Record<string, unknown> };

function portProperty(port: NodePort): UIProperty {
	return {
		id: port.id,
		controlType: 'link',
		controlProps: {
			label: localText(port.label, LABEL_LANG),
			value: '',
		},
		isInput: true,
		acceptedTypes: programTypesOf(port.type),
		outputType: 'accepted',
		required: port.required === true,
	};
}

/**
 * Id кнопки «+» повторяемого входа. По нему исполнение находит копии входа: «+» вставляет
 * их прямо перед собой, поэтому в `execObj` (свойства идут по порядку) копии лежат между
 * ключом входа и ключом его «+» (runPluginV2.ts, `repeatCopies`).
 */
export function repeatAddId(portId: string): string {
	return `${portId}__add`;
}

/**
 * «+» повторяемого входа — тот же `addLink`, что у v1 (`mergeToArray`). Только связи:
 * копия входа — свойство-связь с подписью, по которой её значение лежит в `import`.
 */
function repeatProperty(port: NodePort): UIProperty {
	return {
		id: repeatAddId(port.id),
		controlType: 'addLink',
		controlProps: {
			label: `Add ${localText(port.label, LABEL_LANG)}`,
			value: [],
			allowedTypes: ['Link'],
		},
		outputType: 'string',
		required: false,
	};
}

/** Виды независимых свойств, которые добавляет человек кнопкой «+» (9.2). */
const ADDABLE_BY_KIND: Record<Exclude<CustomInputKind, 'jsonPath'>, string> = {
	link: 'Link',
	text: 'TextEdit',
	number: 'Slider',
	range: 'NumberRange',
	checkbox: 'Checkbox',
	timecode: 'Timecode',
	timeRange: 'TimeRange',
};

/** Группа независимых свойств — прежняя кнопка `addLink` / `addPathLink`. */
function customProperty(group: NodeCustomInputs): UIProperty {
	const json = group.kinds.includes('jsonPath');
	return {
		id: group.id,
		controlType: json ? 'addPathLink' : 'addLink',
		controlProps: {
			label: localText(group.label, LABEL_LANG),
			tooltip: group.hint ? localText(group.hint, HINT_LANG) : '',
			value: group.defaultType ? [group.defaultType] : [],
			...(json
				? { jsonSourcePropertyId: group.sourceField }
				: { allowedTypes: group.kinds.map((kind) => ADDABLE_BY_KIND[kind as Exclude<CustomInputKind, 'jsonPath'>]) }),
		},
		isInput: false,
		outputType: 'array',
		required: false,
	};
}

/** Токен словаря в `options` прежних свойств NODE_WIN (по нему их рисуют и проверяют). */
function sourceToken(source: OptionsSource): string {
	return source === 'fileKinds' ? '#typeOfFile' : `#${source}`;
}

/**
 * Словари, которые в NODE_WIN — выпадашка (`ddm`), а не `autocomplete`: учётки (`TgAccountDDM`,
 * `VkAccountDDM`, `YoutubeAccountDDM`, `ServiceAccountDDM`), модели whisper и сообщества VK
 * (`useResolveOptions`). Проверки графа ищут эти токены именно у `ddm`.
 */
function isDdmSource(source: OptionsSource | undefined): boolean {
	if (!source) return false;
	return source.startsWith('services:') || ['tgAccounts', 'vkAccounts', 'vkGroups', 'youtubeAccounts', 'whisperModels', 'ttsModels'].includes(source);
}

/** Варианты: словарь хозяина (токен) перед вариантами описания. */
function autocompleteOptions(field: NodeField): string[] {
	return [...(field.optionsFrom ? [sourceToken(field.optionsFrom)] : []), ...(field.options ?? []).map((o) => o.value)];
}

/** Список строк из умолчания (`tags`, `saveTo`). */
function stringList(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Какие типы принимает поле со связью (`input`). Типы — словарь программы: таймкод
 * отдают ноды-таймкоды, путь — `path` (как `targetPath` у v1), файлы — их виды.
 */
function fieldAcceptedTypes(field: NodeField): string[] {
	switch (field.kind) {
		case 'checkbox':
			return ['boolean', 'string'];
		case 'timecode':
			// Видео и звук — их длительность (runPluginV2, openspec/changes/timecode-field-from-media).
			return ['timecode', 'string', 'video', 'audio'];
		case 'range':
			return ['valueRange', 'string', ...(field.format === 'timecode' ? ['timecode'] : [])];
		case 'saveTo':
			return ['path'];
		case 'tags':
			// Папка поиска: связь — папка (`folders`) или путь, как `inputFolder` у v1.
			return field.linkList ? ['path', 'folders', 'string'] : ['string'];
		case 'path':
			// `linkList` (selectFile): выбор и вход — одна строка, как `pathNavigator` у v1;
			// на вход приходит и папка от предыдущей ноды (`folders`), и файлы, и путь.
			if (field.linkList) return ['path', 'folders', 'string', ...programTypesOf('file')];
			return field.pick === 'folder' ? ['path', 'folders', 'string'] : ['path', 'string', ...programTypesOf('file')];
		case 'text':
			// Файл связью — его имя без расширения (runPluginV2, openspec/changes/plugin-list-by-reference).
			return field.fromFile === 'name' ? ['string', ...programTypesOf('file')] : ['string'];
		default:
			return ['string'];
	}
}

/**
 * Раскладка свойств ноды по строкам (`inlineBefore`): какие рисуются своей строкой, а какие — в
 * строке другого свойства, перед ним. В чужую строку уходит только число (`slider`) без своего
 * входа (хендл входа — у края ноды на высоте своей строки) и только перед выбором (`ddm`), который
 * сам ни в чью строку не встроен. Остальное — своей строкой, как раньше: сломанное описание
 * (цели нет, цепочка) не прячет поле.
 */
export function inlineLayout<P extends { id: string; controlType: string; isInput?: boolean; inlineBefore?: string }>(
	properties: readonly P[],
): { rows: P[]; inlineOf: Map<string, P[]> } {
	const byId = new Map(properties.map((p) => [p.id, p]));
	const inlineOf = new Map<string, P[]>();
	const rows: P[] = [];
	for (const p of properties) {
		const target = p.inlineBefore ? byId.get(p.inlineBefore) : undefined;
		const fits = target && target !== p && !target.inlineBefore && target.controlType === 'ddm' && p.controlType === 'slider' && !p.isInput;
		if (!fits) {
			rows.push(p);
			continue;
		}
		const list = inlineOf.get(target.id) ?? [];
		list.push(p);
		inlineOf.set(target.id, list);
	}
	return { rows, inlineOf };
}

/**
 * Подпись варианта по числу перед выбором (`FieldOption.countLabel`, поле `inlineBefore`):
 * `one` — для 1, 21, 31… (кроме 11, 111…), `many` — для остальных: русское правило, как у сайта
 * (`Intl.PluralRules('ru-RU')`: «one» — одна форма, остальные — другая). Подписи NODE_WIN — en,
 * у `elementFromArray` обе формы там одинаковы («Random»).
 */
export function countLabelFor(labels: { one: string; many: string }, n: number): string {
	const k = Math.abs(Math.trunc(n));
	return k % 10 === 1 && k % 100 !== 11 ? labels.one : labels.many;
}

function fieldProperty(field: NodeField, windowMeta: { pluginId: string; pluginVersion: string }): UIProperty | null {
	const base = {
		id: field.id,
		...(field.showIf ? { showIf: field.showIf } : {}),
		// В строке другого свойства, перед ним (`GenericNode`); своей строки нет.
		...(field.inlineBefore ? { inlineBefore: field.inlineBefore } : {}),
		// «Показывать в настройках папки на сайте» — у v2 это признак поля в описании
		// (add-portable-plugins, решение 5); в ноде он становится прежней пометкой.
		...(field.site ? { exposedToSite: true } : {}),
		...(field.input ? { isInput: true, acceptedTypes: fieldAcceptedTypes(field) } : {}),
		required: field.required === true,
	};
	const common = {
		label: localText(field.label, LABEL_LANG),
		...(field.hint ? { tooltip: localText(field.hint, HINT_LANG) } : {}),
	};
	switch (field.kind) {
		case 'select':
		case 'segmented': {
			// Учётки, сервисы, модели — прежние выпадашки NODE_WIN по токену словаря.
			if (field.kind === 'select' && isDdmSource(field.optionsFrom) && !field.free) {
				return {
					...base,
					controlType: 'ddm',
					controlProps: {
						...common,
						options: autocompleteOptions(field),
						freeInput: false,
						value: typeof field.default === 'string' ? field.default : '',
					},
					outputType: 'string',
				};
			}
			// Словарь хозяина и свой ввод `ddm` не умеет — тогда это `autocomplete` с одним значением.
			if (field.kind === 'select' && (field.optionsFrom || field.free)) {
				const first = field.options?.[0]?.value;
				const value = typeof field.default === 'string' && field.default !== '' ? [field.default] : first !== undefined ? [first] : [];
				return {
					...base,
					controlType: 'autocomplete',
					controlProps: { ...common, options: autocompleteOptions(field), multiSelect: false, optionsOnly: !field.free, allowDuplicates: false, value },
					outputType: 'string',
				};
			}

			const options = field.options ?? [];
			const optionHints: Record<string, string> = {};
			// Подпись по числу перед выбором: «1 Random» / «3 Random» (ru — «Случайный» / «Случайных»).
			const optionCountLabels: Record<string, { one: string; many: string }> = {};
			for (const o of options) {
				const label = localText(o.label, LABEL_LANG);
				if (label && label !== o.value) optionHints[o.value] = label;
				if (o.countLabel) optionCountLabels[o.value] = { one: localText(o.countLabel.one, LABEL_LANG), many: localText(o.countLabel.many, LABEL_LANG) };
			}
			return {
				...base,
				controlType: 'ddm',
				controlProps: {
					...common,
					options: options.map((o) => o.value),
					...(Object.keys(optionHints).length ? { optionHints } : {}),
					...(Object.keys(optionCountLabels).length ? { optionCountLabels } : {}),
					// Условия у вариантов (options[].showIf) список в ноде пока не сужают: выбор
					// вне доступных исправляет исполнение (`effectiveParams` — умолчанием).
					freeInput: false,
					value: typeof field.default === 'string' ? field.default : (options[0]?.value ?? ''),
				},
				outputType: 'string',
			};
		}
		case 'checkbox':
			return {
				...base,
				controlType: 'checkbox',
				controlProps: { ...common, value: field.default === true },
				outputType: 'boolean',
			};
		case 'number':
		case 'slider': {
			const hasRange = typeof field.min === 'number' && typeof field.max === 'number';
			return {
				...base,
				controlType: 'slider',
				controlProps: {
					...common,
					value: typeof field.default === 'number' ? field.default : (field.min ?? 0),
					minValue: field.min ?? 0,
					maxValue: field.max ?? 100,
					...(field.step !== undefined ? { step: field.step } : {}),
					// Только целые (`format: 'integer'`) — формат числовых контролов программы.
					...(field.format === 'integer' ? { format: 'integer' } : {}),
					isTextInput: true,
					// Без явных границ «число» — не ползунок: ввод за пределами 0…100 разрешён.
					allowManualOverride: field.kind === 'number' && !hasRange,
				},
				outputType: 'string',
			};
		}
		case 'text':
		case 'textarea':
		case 'color':
		case 'font':
			return {
				...base,
				controlType: 'textedit',
				controlProps: {
					...common,
					value: typeof field.default === 'string' ? field.default : '',
					language: field.language ?? 'plaintext',
					...(field.runnable ? { runnable: true } : {}),
				},
				outputType: 'string',
			};
		case 'tags':
			// `linkList` (папка поиска): тот же `autocomplete`, что и `inputFolder` у v1 — связь
			// пишется каскадом в `inheritedValue` рядом с собственным `value`, его не затирая.
			return {
				...base,
				controlType: 'autocomplete',
				controlProps: {
					...common,
					options: autocompleteOptions(field),
					multiSelect: true,
					optionsOnly: !field.free,
					allowDuplicates: false,
					value: stringList(field.default),
				},
				outputType: 'string',
			};
		case 'timecode':
			// Значение — секунды числом, как у `timecode` v1 (`TimeCode` показывает ЧЧ:ММ:СС).
			return {
				...base,
				controlType: 'timecode',
				controlProps: { ...common, value: typeof field.default === 'number' ? field.default : 0 },
				outputType: 'string',
			};
		case 'range': {
			// Формат и границы — как у `valueRange` v1; без `format` числа идут как есть (`auto`),
			// иначе `ValueRange` показал бы их таймкодом (его умолчание).
			const format = field.format ?? 'auto';
			const lo = field.min ?? 0;
			const hi = field.max ?? (format === 'timecode' ? 3600 : 100);
			const d = field.default;
			const value: [number, number] =
				Array.isArray(d) && d.length === 2 && typeof d[0] === 'number' && typeof d[1] === 'number' ? [d[0], d[1]] : [lo, hi];
			return {
				...base,
				controlType: 'valueRange',
				controlProps: {
					...common,
					value,
					format,
					range: [lo, hi],
					...(field.step !== undefined ? { step: field.step } : {}),
					allowManualOverride: true,
				},
				outputType: 'string',
			};
		}
		case 'saveTo':
			// Как `targetPath` у v1: маски путей, своя папка и история значений этого поля.
			// Части разбирает хозяин (`ctx.output`), плагину они приходят как есть.
			return {
				...base,
				controlType: 'autocomplete',
				controlProps: {
					...common,
					options: ['#pathPattern', 'Custom Folder...', `#historyValue(${field.id})`],
					multiSelect: true,
					allowDuplicates: true,
					value: stringList(field.default),
				},
				outputType: 'path',
			};
		case 'path':
			// Относительный путь — от папки проекта (`projectPathGD`), как у v1: его
			// разворачивает исполнение (runPluginV2), плагину приходит полный путь.
			return {
				...base,
				controlType: 'pathNavigator',
				controlProps: { ...common, value: typeof field.default === 'string' ? field.default : '' },
				outputType: 'path',
			};
		case 'window':
			return {
				...base,
				controlType: 'pluginWindow',
				controlProps: {
					...common,
					value: field.default && typeof field.default === 'object' && !Array.isArray(field.default) ? field.default : {},
					...windowMeta,
				},
				outputType: 'string',
			};
	}
}

/**
 * Свойство, к которому привязан выход ноды. NODE_WIN считает тип выхода по свойству
 * (`data.output.sourceProperty`): для файлов разумнее первый вход (значение — путь со
 * входа), для текста — первое поле выбора или текста (как у `fileInfo` 0.1).
 */
function pickOutputSource(props: UIProperty[], outputType: PortType | PortType[] | undefined): UIProperty | undefined {
	const first = Array.isArray(outputType) ? outputType[0] : outputType;
	const inputs = props.filter((p) => p.isInput && p.controlType === 'link');
	// Выбор (и `autocomplete`-выбор/метки) или текст; «Куда сохранить» (`path`) источником не бывает.
	const valueFields = props.filter(
		(p) => !p.isInput && (p.controlType === 'ddm' || p.controlType === 'textedit' || (p.controlType === 'autocomplete' && p.outputType === 'string')),
	);
	const order = first && FILE_LIKE.has(first) ? [...inputs, ...valueFields] : [...valueFields, ...inputs];
	return order[0] ?? props[0];
}

export interface V2UINode {
	type: string;
	width: number;
	height: number;
	data: Record<string, unknown> & { label: string; colorType?: string; properties: UIProperty[] };
}

/**
 * UI-нода NODE_WIN из описания v2. `colorType` — группа (из `node.json` или
 * `plugin.json`); подмена группы пользователем накладывается позже, в `loadAllUINodes`.
 */
export function uiNodeFromDescription(desc: NodeDescription, opts: { colorType?: string; cost?: string; costUnit?: string } = {}): V2UINode {
	const properties: UIProperty[] = [];
	for (const port of desc.inputs) {
		properties.push(portProperty(port));
		if (port.repeat) properties.push(repeatProperty(port));
	}
	for (const field of desc.fields) {
		const prop = fieldProperty(field, { pluginId: desc.id, pluginVersion: desc.line });
		if (prop) properties.push(prop);
	}
	for (const group of desc.customInputs ?? []) properties.push(customProperty(group));

	const output = desc.outputs[0];
	let outputConfig: { sourceProperty: string; typeFromProperty?: string; typeFallback?: string } | undefined;
	if (output) {
		const typeFrom = typeof output.typeFrom === 'string' ? { field: output.typeFrom } : output.typeFrom;
		// Метки (`tags`, «Виды файлов» у mergeToArray) задают только ТИП выхода: хендл выхода
		// остаётся на обычном источнике (входе) — его id у уже соединённых нод не меняется.
		const tagsTypeFrom = !!typeFrom && !typeFrom.by && !typeFrom.map && desc.fields.find((f) => f.id === typeFrom.field)?.kind === 'tags';
		const dynamicSource = typeFrom && !tagsTypeFrom ? properties.find((p) => p.id === typeFrom.field) : undefined;
		const source = dynamicSource ?? pickOutputSource(properties, output.type);
		if (source) {
			if (dynamicSource && typeFrom?.by === 'extension') {
				// selectFile: тип определяет расширение выбранного пути, как у v1 pathNavigator.
				source.outputType = 'typeByExtension';
			} else if (dynamicSource && typeFrom?.map) {
				// promptUpdater: галочка выбирает между строкой и текстовым файлом.
				source.outputTypeMap = { ...typeFrom.map };
			} else if (dynamicSource) {
				// Выбор или выпадашка у «+»: один источник типа для пина и каскада связей.
				outputConfig = { sourceProperty: source.id, typeFromProperty: source.id };
			} else {
				// Выход нескольких типов или «любой файл» от входа-связи (склейка видео или звука,
				// сортировка, выбор из массива) — тип по входу, как `outputType: 'accepted'` у v1:
				// иначе выход звука считался бы видео, а «файл» — `files`, и вход, который берёт
				// только звук или видео, такую связь не принял бы.
				// Только если и сам вход — файлы (не папка, путь или текст): у «файлов из папки»
				// выход — файлы, а не тип входа.
				const outTypes = Array.isArray(output.type) ? output.type : [output.type];
				const port = desc.inputs.find((p) => p.id === source.id);
				const portTypes = port ? (Array.isArray(port.type) ? port.type : [port.type]) : [];
				const fileInput = portTypes.length > 0 && portTypes.every((t) => MEDIA_FILE.has(t));
				const passThrough = outTypes.includes('all') && source.isInput === true && source.controlType === 'link';
				const fromInput = passThrough || (fileInput && source.isInput === true && source.controlType === 'link' && (outTypes.length > 1 || outTypes.includes('file')));
				if (!fromInput) source.outputType = programOutputType(output.type);
			}
			outputConfig ??= { sourceProperty: source.id };
			// Метки: выход несёт все выбранные типы (первый — основной), ничего не выбрано —
			// объявленный тип выхода («любой файл» → `files`).
			if (tagsTypeFrom && typeFrom) {
				outputConfig.typeFromProperty = typeFrom.field;
				outputConfig.typeFallback = programOutputType(output.type);
			}
		}
	}

	// Высота — по числу строк: шапка, свойства, комментарий и выход. «+» — две строки (подпись и кнопка);
	// поле в строке другого (`inlineBefore`) своей строки не занимает.
	const layout = inlineLayout(properties as (UIProperty & { isInput?: boolean; inlineBefore?: string })[]);
	const rows = layout.rows.reduce((n, p) => n + (p.controlType === 'addLink' || p.controlType === 'addPathLink' ? 2 : 1), 0);
	const height = 90 + rows * 34;

	return {
		type: desc.id,
		width: 320,
		height,
		data: {
			label: localText(desc.title, LABEL_LANG),
			colorType: desc.colorType ?? opts.colorType ?? 'helpers',
			isFinal: desc.isFinal === true,
			comment: '',
			properties,
			...(outputConfig ? { output: outputConfig } : {}),
			isValid: properties.filter((p) => p.required).length === 0,
			apiVersion: PLUGIN_API_V2,
			...(opts.cost !== undefined ? { cost: opts.cost } : {}),
			...(opts.costUnit !== undefined ? { costUnit: opts.costUnit } : {}),
		},
	};
}
