import { Edge, Node, Viewport } from '@xyflow/react';
import type { NumericFormat } from '@/Utils/numericFormat';
import type { FieldCondition } from '@kit/plugin/contract';

export enum HandlerType {
	TARGET = 'target',
	SOURCE = 'source',
}

export interface OutputConfig {
	functionName?: string; // legacy: нужен только built-in search-нодам (mainSearch); плагинам — нет

	execute?: {
		functionName?: string;
		arguments?: string[];
	};
	sourceProperty: string;
	/**
	 * Свойство-автокомплит с типом файла, которое переопределяет тип выхода: если в нём
	 * что-то выбрано — выход этого типа, если пусто — тип как обычно (по sourceProperty).
	 */
	typeFromProperty?: string;
	/**
	 * Тип выхода, когда в `typeFromProperty` ничего не выбрано (метки «Виды файлов» у
	 * mergeToArray пусты — «всё подряд» → `files`). Без него — тип как обычно.
	 */
	typeFallback?: string;
}

export interface Handler {
	id: string;
	color: any;
	type: HandlerType;
	maxConnections: number;
	data: any[];
	isValid: boolean;
	isError: boolean;
	allowedTypes?: string[];
	[key: string]: unknown;
}

export interface CustomNodeData {
	isUnique?: boolean;

	// Нода, которой во флоу положено быть в ЕДИНСТВЕННОМ экземпляре.
	//
	// Не путать с `isUnique` выше: тот про шапку (нет кнопки удаления и переключателя,
	// так помечены корневые `mainSearch` и `description`), а этот про количество на
	// холсте. Проверка — `utils/singletonGuard.ts`, стоит на обоих путях добавления
	// ноды и ещё раз при сборке сайдкара для сайта.
	singleton?: boolean;
	required?: boolean;
	colorType: string;
	label: string;
	comment: string;
	inheritedValue?: string;
	properties: Property[];
	output?: OutputConfig;
	isValid: boolean;

	// Нода выключена пользователем — не исполняется, downstream остаётся без входа.
	// Отсутствие поля = false (старые флоу).
	disabled?: boolean;

	// Результат ноды считается результатом витка: её выходы идут в outFiles, заливку
	// и статистику. Задаётся галочкой в шапке; у ноды с исходящим ребром игнорируется.
	//
	// ВНИМАНИЕ, здесь отсутствие поля НЕ равно false: это флоу, сохранённый до введения
	// флага, и он считается по старому правилу «нет исходящих рёбер = финал». Иначе
	// постинг-флоу, где терминал это Poster, молча потеряли бы статистику и заливку.
	// Поэтому у всех ui.json плагинов и у встроенных нод стоит ЯВНЫЙ false — только так
	// новая нода отличима от старой. См. ideasAndTest/PROJECT_CHAINS_LOCAL_PLAN.md §1.
	isFinal?: boolean;

	// 🔥 НОВЫЕ ПОЛЯ ДЛЯ ПЛАГИНОВ
	pluginId?: string; // ID плагина (если нода из плагина)
	pluginVersion?: string; // Версия плагина (если нода из плагина)

	[key: string]: unknown;
}

export interface CustomNode extends Node {
	type: string;
	data: CustomNodeData;
}

export interface NodeOptions {
	type: string;
	bounds: {
		x: number;
		y: number;
		width?: number;
		height?: number;
	};
	data: CustomNodeData;
}

export interface PropertyBase<CT extends string, CP> {
	id: string;
	controlType: CT;
	controlProps: CP;
	isInput?: boolean;
	isOutput?: boolean;
	acceptedTypes?: string[];
	outputType: 'array' | 'path' | 'boolean' | 'accepted' | 'string' | 'timecode' | 'typeByExtension' | 'audio';
	outputTypeMap?: Record<string, string>;
	outputMarker?: string;
	required?: boolean;
	output?: OutputConfig;
	/**
	 * Пометка «показать этот параметр на сайте».
	 * Сериализуется в options.json как есть (через reactFlow.toObject()).
	 * Будущий сайт читает options.json и рендерит свойства с exposedToSite===true
	 * теми же property-компонентами в виде стека настроек для пользователя.
	 */
	exposedToSite?: boolean;
	/**
	 * Условие показа — только у свойств нод плагинов v2 (из `node.json`, грамматика
	 * `FieldCondition` договора). Пока условие ложно, `GenericProperty` свойство не рисует,
	 * а движок обработки не передаёт его значение в `run`. У нод v1 поля нет.
	 */
	showIf?: FieldCondition;
	/**
	 * Свойство рисуется не своей строкой, а в строке свойства с этим id, перед его контролом:
	 * «[ 3 ] [Random ▾]» (`NodeField.inlineBefore` плагинов v2, plugin-list-by-reference).
	 * Рисует `GenericNode`; цели нет — своей строкой, как обычно.
	 */
	inlineBefore?: string;
	/**
	 * Свойство добавлено пользователем на ноде через «+» (а не пришло из ui.json
	 * плагина): у него редактируется имя, оно удаляется корзиной и ему можно
	 * написать свой tooltip. См. `isDynamicProperty`.
	 */
	isDynamic?: boolean;
}

/**
 * Свойство добавлено пользователем через «+»?
 *
 * Раньше это выводилось из `editLabel && !tooltip` — то есть «динамическое» и
 * «без подсказки» были одним и тем же признаком, и стоило написать свой tooltip,
 * как свойство перестало бы считаться динамическим и потеряло бы корзину.
 * Теперь признак явный (`isDynamic`), а старая эвристика осталась фолбэком для
 * уже сохранённых флоу, где флага в options.json ещё нет.
 */
export function isDynamicProperty(property: {
	isDynamic?: boolean;
	controlProps?: { editLabel?: boolean; tooltip?: string };
}): boolean {
	if (typeof property.isDynamic === 'boolean') return property.isDynamic;
	return !!property.controlProps?.editLabel && !property.controlProps?.tooltip;
}

/**
 * controlType'ы «простых» контролов, которым в редакторе доступна галочка
 * «показать на сайте» (рядом с tooltip/корзиной). Этот же набор переиспользует
 * сайт, чтобы понять, какие свойства он умеет отрисовать.
 */
export const EXPOSABLE_CONTROL_TYPES: ReadonlySet<string> = new Set([
	'checkbox',
	'slider',
	'timecode',
	'ddm',
	'autocomplete',
	'textedit',
	'valueRange',
	// Путь к файлу: на сайте это не «выбор пути на моей машине», а загрузка
	// пользовательского файла в облако — значение приезжает уже как ссылка на него.
	'pathNavigator',
]);

/**
 * controlType'ы «модальных» контролов — тех, у которых значение это целый JSON
 * настроек, а на ноде стоит только кнопка «Open … Settings». Набор держим отдельно
 * от простых контролов, потому что сайт рисует их по-разному: простой контрол —
 * одним полем, модальный — своим редактором.
 *
 * А вот правка имени и подсказки (`isPropertyTextEditable`) на них распространяется
 * — с 2026-09-21. Раньше не распространялась, и это было ошибкой: на ноде у такого
 * свойства нет ничего, кроме имени и кнопки, то есть объяснить клиенту, что за
 * «Video Adjust Settings» он видит, было нечем вообще.
 */
export const EXPOSABLE_MODAL_CONTROL_TYPES: ReadonlySet<string> = new Set([
	'titleSettings',
	'overlaySettings',
	'videoAdjustment',
	'keying',
	'convertSettings',
	'pluginWindow',
	'collectScheme',
	// Значение — дерево требований к папке. Своим редактором рисует и нода, и сайт:
	// сайт разворачивает это дерево в форму сбора файлов, поэтому ему нужны и имя
	// свойства, и подсказка, и галочка «на сайт».
	'folderRequirements',
]);

/** Свойству доступна галочка «показать на сайте» по его типу контрола. */
export function isExposableControlType(controlType: string): boolean {
	return EXPOSABLE_CONTROL_TYPES.has(controlType) || EXPOSABLE_MODAL_CONTROL_TYPES.has(controlType);
}

/**
 * Имя и подсказку свойства правит сам пользователь прямо на ноде?
 *
 * Два разных «переименования», которые легко перепутать:
 *   - у динамического свойства (`editLabel: true`) label — это КЛЮЧ, по которому
 *     плагин получает значение (`getNeededPropsFromNode`, `createProcessQueue`);
 *     там переименование меняет контракт с плагином;
 *   - у свойства из `ui.json` ключ — всегда `id`, а label только показывается.
 *     Его правка нужна, чтобы на сайте параметр назывался понятно клиенту, поэтому
 *     разрешена ровно тем контролам, которые сайт умеет рисовать
 *     (`isExposableControlType` — простые И модальные) — остальным переименование
 *     некуда девать.
 *
 * Правка живёт в `options.json` конкретного проекта: загруженный флоу не
 * пере-мержится с `ui.json` (см. `NODE_WIN/CLAUDE.md`), поэтому обновление плагина
 * ни имя не вернёт, ни новое авторское не привезёт. Авторский оригинал для
 * «вернуть» берётся из определения ноды (`utils/authoredPropertyText.ts`), в
 * проект он не дублируется.
 */
export function isPropertyTextEditable(property: {
	controlType: string;
	// label/tooltip тут не ради чтения, а ради TS: без общих полей `controlProps`
	// становится «слабым типом» и контролы без `editLabel` (ddm, loop) не проходят.
	controlProps?: { editLabel?: boolean; label?: string; tooltip?: string };
}): boolean {
	return !!property.controlProps?.editLabel || isExposableControlType(property.controlType);
}

/**
 * controlType'ы, у которых рядом с tooltip показывается шестерёнка «дефолтные
 * настройки» — per-flow override настроек уровня pluginBuilder (имя/label не меняется).
 * Числовые контролы: формат/границы/шаг (см. `Utils/numericFormat.ts`).
 */
export const GEAR_CONTROL_TYPES: ReadonlySet<string> = new Set(['valueRange', 'slider']);

/**
 * controlType'ы, чьи настройки несут блок `encode` (контейнер/кодек/preset/CRF/pix_fmt).
 * Для таких нод в ШАПКЕ появляется попап «настройки кодирования»: это параметр выхода
 * ноды, а не картинки, поэтому он не в окне превью. Значение лежит внутри JSON самого
 * свойства (ключ `encode`), плагин читает его через `settings.encode`.
 *
 * Здесь перечислены ffmpeg-плагины, которые ПЕРЕКОДИРУЮТ видео и до этого держали
 * кодек зашитым в код (`libx264 -crf 22`, `hap -format hap_q`). Дефолт у каждого свой —
 * тот, которым он кодировал раньше (`ENCODE_PROFILES` в Utils/ffmpegCaps), поэтому
 * появление попапа само по себе ничего не меняет в результате.
 *
 * Кого здесь нет и почему:
 *   • `convertSettings` (convertFile_v2) — у конвертера выходной формат и есть его работа,
 *     он живёт в его собственном окне; второй источник истины сломал бы оба;
 *   • `join`, `merge2files`, `retimeVA` — у них перекодирование не выбор, а fallback:
 *     они копируют поток, когда могут, а `retimeVA` намеренно повторяет кодек источника
 *     (включая альфу). Навязанный h264 сломал бы там ровно то, ради чего эта логика есть.
 *
 * `encodeSettings` — ОТДЕЛЬНЫЙ случай: у ноды нет своего окна настроек, и это свойство
 * существует только ради попапа. В теле ноды оно не рисуется вовсе (GenericProperty →
 * null), значение = сами настройки кодирования без обёртки, а какой профиль считать
 * дефолтом, объявлено в `ui.json` плагина (`controlProps.profile`).
 */
export const ENCODE_CONTROL_TYPES: ReadonlySet<string> = new Set([
	'videoAdjustment',
	'keying',
	'overlaySettings',
	'titleSettings',
	'encodeSettings',
]);

/**
 * controlType, чьё значение — САМИ настройки кодирования, а не объект настроек ноды с
 * ключом `encode` внутри. Развилка нужна и попапу (куда писать), и плагину (что читать).
 */
export const BARE_ENCODE_CONTROL_TYPE = 'encodeSettings';

/**
 * Общие поля чекбокса — вместо MUI `CheckboxProps` (переезд NODE_WIN на kit/ui).
 * Из MUI-набора не читалось ни одно поле — ни в коде, ни в ui.json плагинов (там у
 * чекбокса только label/tooltip/value), поэтому здесь только два общих флага.
 */
interface CheckboxBaseProps {
	checked?: boolean;
	disabled?: boolean;
}

export interface CheckboxPropertyControlProps extends CheckboxBaseProps {
	label?: string;
	tooltip?: string;
	value: boolean;
	editLabel?: boolean; // если true — двойной клик по label позволяет его редактировать
}

export interface AutocompletePropertyControlProps {
	label?: string;
	tooltip?: string;
	options: string[];
	multiSelect?: boolean;
	optionsOnly?: boolean;
	allowDuplicates?: boolean;
	value: string[];
	inheritedValue?: string[];
	onChange?: (value: string[]) => void;
	editLabel?: boolean;
}

export interface LinkPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string;
	editLabel?: boolean; // если true — двойной клик по label позволяет его редактировать
}

export interface SliderPropertyControlProps {
	label?: string;
	tooltip?: string;
	value?: number;
	minValue?: number;
	maxValue?: number;
	step?: number;
	// Формат значения — общий с valueRange (`Utils/numericFormat.ts`).
	// По умолчанию 'auto' (значение как есть): у старых слайдеров format не задан.
	format?: NumericFormat;
	decimals?: number; // кол-во знаков после запятой для float
	allowManualOverride?: boolean; // разрешить ручной ввод за пределами диапазона слайдера
	useValuesAsLabels?: boolean; // true = разрешить ручной ввод, false = только просмотр
	minMaxValueVisible?: boolean; // true = показывать min/max метки, false = скрывать
	isTextInput?: boolean;
	initValue?: number;
	minLabelWidth?: string;
	editLabel?: boolean; // если true — двойной клик по label позволяет его редактировать
	onChange?: (value: number) => void;
}

export interface TimeCodePropertyControlProps {
	label?: string;
	tooltip?: string;
	value?: number; // значение в секундах
	editLabel?: boolean; // если true — двойной клик по label позволяет его редактировать
}

export interface LoopPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string;
}

export type TextEditLanguage = 'plaintext' | 'javascript' | 'typescript' | 'json' | 'python';

export interface TextEditPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string;
	inheritedValue?: string;
	language?: TextEditLanguage;
	editLabel?: boolean; // если true — двойной клик по label позволяет его редактировать
	runnable?: boolean; // если true — в модалке редактора появляется ▶ Run + панель результата (нода jsCode)
}

export type AddableType = 'Link' | 'TextEdit' | 'Timecode' | 'Slider' | 'Checkbox' | 'TimeRange' | 'NumberRange';
export const ALL_ADDABLE_TYPES: AddableType[] = ['Link', 'TextEdit', 'Timecode', 'Slider', 'Checkbox', 'TimeRange', 'NumberRange'];

export interface AddNewPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string[];
	allowedTypes?: AddableType[];
}

export interface AddPatchPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string[]; // путь в json: ["21", "widgets_values", "0"]
	editLabel?: boolean;
}

export interface DDMItem {
	value: string | string[];
	label?: string;
	color?: string;
}

export interface DDMPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string;
	options: string[];
	freeInput?: boolean;
	placeholder?: string;
	/** Мини-описание пункта справа серым: `{ "First": "только первый" }`. */
	optionHints?: Record<string, string>;
	/**
	 * Подпись выбранного пункта по числу из свойства в строке перед ним (`inlineBefore`):
	 * `{ "Random": { one: "Случайный", many: "Случайных" } }` (`FieldOption.countLabel` v2).
	 */
	optionCountLabels?: Record<string, { one: string; many: string }>;
}

export interface TitleSettingsPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string; // JSON string с полными настройками титров (TitleSettings)
}

// Добавить после TextEditPropertyControlProps:

export interface PathNavigatorControlProps {
	label?: string;
	tooltip?: string;
	value: string; // итоговый путь: "folder/subfolder/file.json"
	editLabel?: boolean;
	/** Пути, пришедшие с подключённого входа (свойство с `isInput`). */
	inheritedValue?: string | string[];
	/**
	 * Выбрана папка, а не файл. Пишется в момент выбора — по настоящему признаку
	 * (isDir из листинга либо тип системного диалога), а не угадывается из имени:
	 * точка в имени папки ("aeProject.v2") и файл без расширения ("README")
	 * ломали прежнюю эвристику `name.includes('.')`.
	 */
	isFolder?: boolean;
}

export interface JsonNavigatorControlProps {
	label?: string;
	tooltip?: string;
	value: string; // путь по ключам: "key.subkey:video"
	jsonSourcePropertyId?: string; // id property в этой же ноде, где лежит путь до json файла
	editLabel?: boolean;
}

export interface AutocompletePathPropertyControlProps {
	label?: string;
	tooltip?: string;
	multiSelect?: boolean;
	allowDuplicates?: boolean;
	value: string[];
	inheritedValue?: string[];
	onChange?: (value: string[]) => void;
	editLabel?: boolean;
}

export interface AddPathPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string[]; // выбранный тип файла
}

export type AddNewProperty = PropertyBase<'addLink', AddNewPropertyControlProps>;

export type CheckboxProperty = PropertyBase<'checkbox', CheckboxPropertyControlProps>;

export type AutocompleteProperty = PropertyBase<'autocomplete', AutocompletePropertyControlProps>;

export type LinkProperty = PropertyBase<'link', LinkPropertyControlProps>;

export type SliderProperty = PropertyBase<'slider', SliderPropertyControlProps>;

export type TimeCodeProperty = PropertyBase<'timecode', TimeCodePropertyControlProps>;

export type LoopProperty = PropertyBase<'loop', LoopPropertyControlProps>;

export type TextEditProperty = PropertyBase<'textedit', TextEditPropertyControlProps>;

export type DDMProperty = PropertyBase<'ddm', DDMPropertyControlProps>;

export type TitleSettingsProperty = PropertyBase<'titleSettings', TitleSettingsPropertyControlProps>;

export type AddPatchProperty = PropertyBase<'addPatch', AddPatchPropertyControlProps>;

export type PathNavigatorProperty = PropertyBase<'pathNavigator', PathNavigatorControlProps>;
export type JsonNavigatorProperty = PropertyBase<'jsonNavigator', JsonNavigatorControlProps>;

export type AddPathProperty = PropertyBase<'addPathLink', AddPathPropertyControlProps>;

export interface OverlaySettingsPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string; // JSON string с настройками наложения (OverlaySettings)
}

export type OverlaySettingsProperty = PropertyBase<'overlaySettings', OverlaySettingsPropertyControlProps>;

export interface PluginWindowPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: Record<string, unknown>;
	pluginId: string;
	pluginVersion: string;
}

export type PluginWindowProperty = PropertyBase<'pluginWindow', PluginWindowPropertyControlProps>;

export interface VideoAdjustmentPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string; // JSON string с настройками VideoAdjustSettings
}

export type VideoAdjustmentProperty = PropertyBase<'videoAdjustment', VideoAdjustmentPropertyControlProps>;

export interface KeyingPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string; // JSON string с настройками KeyingSettings
}

export type KeyingProperty = PropertyBase<'keying', KeyingPropertyControlProps>;

export interface ConvertSettingsPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string; // JSON string с настройками ConvertSettings
	inheritedValue?: string[]; // file paths from upstream connection
	theme?: string; // id темы модалки (convertThemes.ts); пусто → 'full'
}

export type ConvertSettingsProperty = PropertyBase<'convertSettings', ConvertSettingsPropertyControlProps>;

export interface ValueRangePropertyControlProps {
	label?: string;
	tooltip?: string;
	value: [number, number];
	editLabel?: boolean;
	format?: NumericFormat; // формат отображения (по умолчанию 'timecode'); таймкод хранится в СЕКУНДАХ
	step?: number; // шаг слайдера
	range?: [number, number]; // [min, max] диапазон слайдера
	decimals?: number; // кол-во знаков после запятой для float
	allowManualOverride?: boolean; // разрешить ручной ввод за пределами диапазона слайдера
}

export type ValueRangeProperty = PropertyBase<'valueRange', ValueRangePropertyControlProps>;

export interface CollectSchemePropertyControlProps {
	label?: string;
	tooltip?: string;
	value: { type?: string }; // MVP: { type }; фаза 2: + taskName/steps визарда
}

export type CollectSchemeProperty = PropertyBase<'collectScheme', CollectSchemePropertyControlProps>;

/**
 * Одна строка требования к содержимому папки: «чего и сколько должно лежать».
 *
 * `type` — имя типа файла из настроек проекта (`typeOfFile_store`, он же
 * `_description.typeOfFile`), либо служебное `folder` — «должна быть подпапка».
 * Для `folder` у строки появляются `children`: требования уже к содержимому той
 * подпапки, и так на любую глубину.
 *
 * Дерево живёт ЦЕЛИКОМ внутри значения одного свойства, а не отдельными
 * Property на ноде (как у `addLink`), ровно из-за вложенности: плоский список
 * свойств ноды её не выражает, и «папка внутри папки» всё равно потребовала бы
 * дерева внутри значения. Значит лучше одно дерево, чем дерево, склеенное с
 * плоским списком.
 *
 * Поэтому имя/подсказка/«на сайте» у строки — её собственные поля, а не
 * `controlProps.label` / `exposedToSite` свойства: у строки нет своего Property,
 * которому эта машинерия принадлежит.
 */
export interface FolderRequirementRow {
	id: string;
	/** Имя поля формы на сайте. */
	label?: string;
	/** Подсказка для того, кто заполняет папку на сайте (Markdown). */
	tooltip?: string;
	/**
	 * Имена типов файла из настроек проекта — подходит файл ЛЮБОГО из них; либо ровно
	 * `['folder']` (подпапка). `folder` в паре с типом файла — ошибка: слот либо файл,
	 * либо папка. Старые графы хранят `type: string` — читать через `rowTypes()`.
	 */
	types: string[];
	/** @deprecated формат v1, один тип. Только для чтения старых графов, см. `rowTypes()`. */
	type?: string;
	/** Только эти два: «ровно столько» и «не меньше». Остальные сравнения тут бессмысленны. */
	op: '=' | '>=';
	/** Сколько штук, >= 0. Ноль — слот необязателен, `op` тогда всегда `>=`. */
	count: number;
	/** Показывать это поле в форме на сайте. */
	exposed?: boolean;
	/** Требования к содержимому подпапки — только при `types = ['folder']`. */
	children?: FolderRequirementRow[];
}

/** Служебное значение `type`, означающее «подпапка», а не тип файла. */
export const FOLDER_REQUIREMENT_FOLDER_TYPE = 'folder';

/**
 * Типы строки с учётом старого формата: `types` приоритетнее, иначе `type` → `[type]`.
 * Повторы и пустые имена убираются.
 */
export function rowTypes(row: { types?: unknown; type?: unknown }): string[] {
	const raw = Array.isArray(row?.types) ? row.types : typeof row?.type === 'string' ? [row.type] : [];
	return [...new Set(raw.filter((t): t is string => typeof t === 'string' && t !== ''))];
}

export interface FolderRequirementsPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: { rows: FolderRequirementRow[] };
}

export type FolderRequirementsProperty = PropertyBase<'folderRequirements', FolderRequirementsPropertyControlProps>;

/**
 * Невидимое свойство «настройки кодирования» — для ffmpeg-нод БЕЗ своего окна настроек
 * (`splitFile` и подобные). В теле ноды не рисуется, правится шестерёнкой в шапке.
 *
 * `value` — JSON самих `EncodeSettings` (без обёртки), пустая строка = «дефолт профиля».
 * `profile` — какой набор дефолтов считать своим (`ENCODE_PROFILES` в Utils/ffmpegCaps):
 * объявляется в `ui.json` плагина, чтобы приложение не держало список плагинов в коде.
 */
export interface EncodeSettingsPropertyControlProps {
	label?: string;
	tooltip?: string;
	value: string;
	profile?: string;
}

export type EncodeSettingsProperty = PropertyBase<'encodeSettings', EncodeSettingsPropertyControlProps>;

export type Property =
	| CheckboxProperty
	| AutocompleteProperty
	| LinkProperty
	| SliderProperty
	| TimeCodeProperty
	| LoopProperty
	| TextEditProperty
	| AddNewProperty
	| DDMProperty
	| TitleSettingsProperty
	| AddPatchProperty
	| PathNavigatorProperty
	| JsonNavigatorProperty
	| AddPathProperty
	| OverlaySettingsProperty
	| PluginWindowProperty
	| VideoAdjustmentProperty
	| KeyingProperty
	| ConvertSettingsProperty
	| EncodeSettingsProperty
	| ValueRangeProperty
	| CollectSchemeProperty
	| FolderRequirementsProperty;

// export enum SearchType {
// 	IMAGE = 'image',
// 	VIDEO = 'video',
// 	AUDIO = 'audio',
// 	TEXT = 'text',
// 	AEP = 'aep',
// 	MOHO = 'moho',
// 	FILES = 'files',
// 	FOLDERS = 'folders',
// 	ALL = 'all',
// }

export type NodeComponent = React.ComponentType<any>;
export type NodeRegistry = Partial<Record<string, NodeComponent>>;

export interface SavedState {
	nodes: Node[];
	edges: Edge[];
	viewport: Viewport;
}
