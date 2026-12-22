/**
 * Договор плагина v2 — ОБЩИЙ для программы и сайта (openspec/changes/add-portable-plugins).
 *
 * Один плагин работает и на машине (программа), и на сервере сайта, и его описание ноды
 * и окно настроек одинаковы в NODE_WIN и в «Плейграунде». Этот файл — единственное
 * место, где записано, как плагин выглядит снаружи.
 *
 * КОПИЯ на сайте: innovation-hub/lib/plugins/contract.ts. Меняется здесь — копируется
 * туда без правок (сайт сверяет копию проверкой). Здесь только типы и константы, без
 * импортов: файл должен собираться и в Vite программы, и в Next сайта.
 */

/** Версия формата. Программа 0.4 понимает 1 и 2; сайт — только 2. */
export const PLUGIN_API_VERSION = 2 as const;

/** Где нода может выполняться. `site` — только то, чему хватает `SiteContext`. */
export type PluginHost = 'machine' | 'site';
export type PluginPlatform = 'mac' | 'win' | 'linux';

/** Подпись: строка (одна на всех) или ru/en. */
export type LocalText = string | { ru: string; en?: string };

// ── Метки машины (add-machine-passport) ─────────────────────────────────────

/**
 * Что есть на машине — метки её паспорта. Ставит программа при запуске; сайт отдаёт задачу
 * только машине, у которой есть все метки, нужные плагинам задачи.
 */
export const MACHINE_LABELS = ['ffmpeg', 'ae', 'moho', 'whisper', 'stream'] as const;
export type MachineLabel = (typeof MACHINE_LABELS)[number];

/**
 * Плагин уже говорит, с чем работает, своим `colorType`: эти группы требуют внешнюю программу.
 * Чего `colorType` не говорит (модели whisper у ноды `ai`), — в `PluginManifestV2.needs`.
 */
export const COLOR_TYPE_LABEL: Readonly<Record<string, MachineLabel>> = {
	afterEffect: 'ae',
	moho: 'moho',
	ffmpeg: 'ffmpeg',
	ffprobe: 'ffmpeg',
};

export function isMachineLabel(value: unknown): value is MachineLabel {
	return typeof value === 'string' && (MACHINE_LABELS as readonly string[]).includes(value);
}

/** Метки, нужные плагину: по `colorType` плюс `needs`, без повторов и без чужих меток. */
export function pluginLabels(colorType: string | null | undefined, needs?: readonly unknown[] | null): MachineLabel[] {
	const out = new Set<MachineLabel>();
	const byColor = colorType ? COLOR_TYPE_LABEL[colorType] : undefined;
	if (byColor) out.add(byColor);
	for (const label of needs ?? []) if (isMachineLabel(label)) out.add(label);
	return MACHINE_LABELS.filter((label) => out.has(label));
}

// ── Состав сборки ───────────────────────────────────────────────────────────

/**
 * Файлы собранного плагина v2 (папка `<id>@<линия>[.<сборка>]/`):
 *   plugin.json — PluginManifestV2
 *   node.json   — NodeDescription (данные, без кода)
 *   run.js      — export default RunFn; export poll — PollFn (необязательный, долгая работа сервиса)
 *   node.js     — export function upgrade(params, fromLine)   (необязательный)
 *   graph.js    — сборщик команды ffmpeg                       (необязательный)
 *   window.js   — export default окно настроек (React)          (необязательный)
 *   window.css  — стили окна внутри `.ffw-window`                  (необязательный)
 *   layer.js    — export default LayerModule — слой сцены           (необязательный)
 *   scene.js    — export default CreateScene — сцена эфира          (необязательный)
 *   <имя>.part.js — часть слоя, ESM без импортов, `files.parts`     (необязательный, add-chart-3d)
 *
 * Плагин — нода (`node.json` + `run.js`), слой (`layer.js`), сцена (`scene.js`) или нода вместе
 * со слоем (openspec/changes/add-chart-plugin, add-stream-runner): слой рисует кадр по времени,
 * сцена собирает из слоёв кадр и звук эфира. Слой и сцена работают и на сайте (предпросмотр,
 * ролик в браузере, редактор стрима), и в программе (скрытое окно эфира) — только веб-API.
 */
export const PLUGIN_FILES = {
	manifest: 'plugin.json',
	node: 'node.json',
	run: 'run.js',
	upgrade: 'node.js',
	graph: 'graph.js',
	window: 'window.js',
	windowCss: 'window.css',
	layer: 'layer.js',
	scene: 'scene.js',
} as const;

export type PluginManifestV2 = {
	id: string;
	name: string;
	/** Линия: `0.2`. Номер сборки дописывает сборщик/каталог. */
	version: string;
	build?: number;
	/** sha256 содержимого — ставит сборщик. */
	hash?: string;
	apiVersion: 2;
	hosts: PluginHost[];
	/** Нет — любые. Плагины After Effects / Moho — только mac/win. */
	platforms?: PluginPlatform[];
	/** Наименьшая версия программы. */
	minApp?: string;
	/** Группа ноды (ffmpeg, helpers, ai…) — цвет шапки из общих словарей. */
	colorType?: string;
	description?: string;
	/**
	 * Есть ли необязательные файлы сборки. Без `node.json` и `run.js`, но с `layer` — плагин-слой,
	 * со `scene` — плагин «Сцена»; ни тот ни другой не нода.
	 */
	files: { upgrade?: boolean; graph?: boolean; window?: boolean; windowCss?: boolean; layer?: boolean; scene?: boolean; /** Части сборки слоя: `<имя>.part.js` (add-chart-3d Д4), грузит `LayerEnv.loadPart`. */ parts?: string[] };
	/** Окно настроек: размер по умолчанию. */
	window?: { width: number; height: number };
	/** Стоимость запуска на машине (как в v1): число строкой и единица (`run`, `fromSite`…). Сайт не читает. */
	cost?: string;
	costUnit?: string;
	/** Пул ресурсов машины, в котором идёт нода (как в v1). Сайт не читает. */
	resourcePool?: string;
	/** Метки машины сверх тех, что следуют из `colorType` (`COLOR_TYPE_LABEL`): `["whisper"]` у транскрибации. */
	needs?: MachineLabel[];
};

// ── Описание ноды ───────────────────────────────────────────────────────────

/**
 * Типы портов — те же, что у «Плейграунда», плюс `path` (строка-путь на машине) и
 * `timecode` (секунды или таймкод строкой; связывается с полями вида `timecode`).
 * На сайте `path` и `timecode` — текст.
 */
export type PortType = 'image' | 'video' | 'audio' | 'text' | 'json' | 'file' | 'path' | 'timecode' | 'title' | 'folder' | 'all';

export type OutputTypeFrom =
	| string
	| {
			field: string;
			/** Тип по расширению/пути строкового поля; у `window` — по его `outputExtension`. */
			by?: 'extension';
			/** Тип по значению галочки, например `{ true: 'text', false: 'string' }`. */
			map?: Record<string, string>;
	  };

export type NodePort = {
	id: string;
	/** Несколько типов — вход принимает любой из них. */
	type: PortType | PortType[];
	label: LocalText;
	required?: boolean;
	/** Список значений, а не одно. */
	list?: boolean;
	/**
	 * Повторяемый вход: человек добавляет копии кнопкой «+». В `run` значения всех копий
	 * приходят одним списком `inputs[id]` (по порядку копий), а каждой копии отдельно —
	 * `inputs['<id>#1']`, `inputs['<id>#2']`…
	 */
	repeat?: boolean;
	/**
	 * Вычисляемый тип выхода (только машина): имя выбора/группы `customInputs`, либо
	 * `{ field, by: 'extension' }` для пути, либо `{ field, map }` для галочки. Имя поля
	 * меток (`tags`) — выход несёт все выбранные типы; так можно и с `site` (сайт оставляет
	 * объявленный тип).
	 */
	typeFrom?: OutputTypeFrom;
	/**
	 * Только вход: файлы ПО ССЫЛКЕ (openspec/changes/plugin-list-by-reference). Хозяин их
	 * не скачивает. В `inputs.<id>` — пути, из которых берут имя и расширение (`baseName`,
	 * `extName`), подпись — `ctx.files.label(path)`. Читать содержимое (`files.readText`,
	 * `ffmpeg`, `probe`) нельзя: на сайте это ошибка. Путь со входа `ref`, возвращённый
	 * на выход как есть, хозяин передаёт дальше ТЕМ ЖЕ файлом: без копии, с подписью и
	 * связью с библиотекой. На машине пути — настоящие; облачные файлы зеркала и так
	 * скачиваются только при чтении. Для нод, которые выбирают, сортируют и собирают списки.
	 */
	ref?: boolean;
};

/**
 * Условие показа поля — та же грамматика, что `ParamCondition` «Плейграунда»
 * (innovation-hub/lib/playground/types.ts): сайт перекладывает его без перевода.
 */
export type FieldCondition =
	| { param: string; in: (string | boolean)[] }
	| { param: string; notIn: (string | boolean)[] }
	| { any: FieldCondition[] }
	| { all: FieldCondition[] }
	| { not: FieldCondition };

/**
 * Виды полей. Рисуют обе стороны:
 *   text, textarea, number, slider, select, segmented, checkbox, color, font
 *   tags     — несколько значений чипами: из `options` / `optionsFrom` и свои (`free`); значение — string[]
 *   timecode — момент или длительность в секундах (число); показывается как 00:00:00.000.
 *              Со `input` связь — таймкод или медиафайл (видео, звук): за файл хозяин
 *              подставляет его длительность, плагин всегда получает секунды
 *              (openspec/changes/timecode-field-from-media)
 *   range    — пара [от, до] (числа); `format: 'timecode'` — секунды таймкодом, `integer` — целые
 *   window   — кнопка «Настроить», открывает `window.js`; значение — объект окна
 * Про место результата и машину:
 *   saveTo   — «Куда сохранить»: маска пути результата (string[] — части: папки, маски
 *              вроде `$clearName`, свой путь). Её разбирает хозяин в `ctx.output`, не плагин.
 *              Сайт поле не показывает: результат там кладёт сам «Плейграунд».
 *              Со `input` пришедший путь — папка перед маской.
 *   path     — путь на машине (файл или папка, `pick`); только у нод без `site`.
 */
export type FieldKind =
	| 'text'
	| 'textarea'
	| 'number'
	| 'slider'
	| 'select'
	| 'segmented'
	| 'checkbox'
	| 'color'
	| 'font'
	| 'tags'
	| 'timecode'
	| 'range'
	| 'saveTo'
	| 'path'
	| 'window';

export type FieldOption = {
	value: string;
	label?: LocalText;
	showIf?: FieldCondition;
	/**
	 * Подпись по числу из поля, стоящего перед выбором (`inlineBefore`): «1 Случайный»,
	 * «3 Случайных». `one` — для 1, 21, 31…; `many` — для остальных. Без числа — `label`.
	 */
	countLabel?: { one: LocalText; many: LocalText };
};

/**
 * Словари хозяина для вариантов поля (`optionsFrom`). Значение поля — выбранный элемент
 * словаря (строка), как у прежних нод программы.
 *   fileKinds        — виды файлов (`ctx.fileKinds`); есть у обоих хозяев
 * Дальше — только машина (нода без `site` в `hosts`), списки из настроек программы:
 *   folders          — папки проекта (метки-путь от папки проекта)
 *   whisperModels    — модели whisper из папок моделей
 *   tgAccounts       — боты/аккаунты Telegram;  tgChannels — каналы выбранного аккаунта
 *   vkAccounts       — аккаунты VK;             vkGroups   — сообщества выбранного аккаунта
 *   youtubeAccounts  — каналы YouTube
 *   services:<слаг>  — учётка внешнего сервиса (`services:comfyui`), как в «Ключах» программы
 */
export type OptionsSource =
	| 'fileKinds'
	| 'folders'
	| 'whisperModels'
	| 'tgAccounts'
	| 'tgChannels'
	| 'vkAccounts'
	| 'vkGroups'
	| 'youtubeAccounts'
	| `services:${string}`;

/** Словари, которые есть и у сайта. Остальные `OptionsSource` — только у нод без `site`. */
export const SITE_OPTIONS_SOURCES: readonly OptionsSource[] = ['fileKinds'];
/**
 * Словари-семейства, которые есть и у сайта: `services:<слаг>` — учётка внешнего сервиса
 * (openspec/changes/add-plugin-service-calls). Сайт показывает учётки сценария, машина — свои.
 */
export const SITE_OPTIONS_PREFIXES: readonly string[] = ['services:'];

/** Словарь известен сайту: имя из `SITE_OPTIONS_SOURCES` или семейство из `SITE_OPTIONS_PREFIXES`. */
export function isSiteOptionsSource(source: unknown): source is OptionsSource {
	if (typeof source !== 'string') return false;
	if ((SITE_OPTIONS_SOURCES as readonly string[]).includes(source)) return true;
	return SITE_OPTIONS_PREFIXES.some((prefix) => source.startsWith(prefix) && /^[a-z0-9][a-z0-9_-]*$/.test(source.slice(prefix.length)));
}

/** Слаг сервиса из словаря `services:<слаг>`; другой словарь — `null`. */
export function serviceSlugOf(source: unknown): string | null {
	return typeof source === 'string' && /^services:[a-z0-9][a-z0-9_-]*$/.test(source) ? source.slice('services:'.length) : null;
}

export type FieldValue = string | number | boolean | null | string[] | number[] | Record<string, unknown>;

export type NodeField = {
	id: string;
	kind: FieldKind;
	label: LocalText;
	/** Видимое поле обязательно для запуска: прежняя проверка required у свойств NODE_WIN. */
	required?: boolean;
	hint?: LocalText;
	default?: FieldValue;
	min?: number;
	max?: number;
	step?: number;
	options?: FieldOption[];
	/**
	 * Варианты из словаря хозяина (`select`, `tags`) — перед вариантами из `options`.
	 * Словари — `OptionsSource`; машинные — только у нод без `site`.
	 */
	optionsFrom?: OptionsSource;
	/** `tags` / `select`: можно вписать своё значение, не из вариантов. */
	free?: boolean;
	/** `range` (и `number`): `integer` — только целые, `timecode` — секунды таймкодом. */
	format?: 'integer' | 'timecode';
	/** `path`: что выбирают. */
	pick?: 'file' | 'folder';
	/** `text` / `textarea`: язык редактора кода в NODE_WIN (`javascript`, `plaintext`). */
	language?: string;
	/** `textarea`: показать ▶ Run и проверять синтаксис как у пользовательского JS. */
	runnable?: boolean;
	showIf?: FieldCondition;
	/** Значение может прийти связью (вход `param:<id>`). */
	input?: boolean;
	/**
	 * Только `text` с `input`: связью можно подать и файл — хозяин подставит его имя без
	 * расширения (машина — из пути, сайт — имя элемента). Текст связью — как есть.
	 * (openspec/changes/plugin-list-by-reference)
	 */
	fromFile?: 'name';
	/**
	 * Поле рисуется не своей строкой, а в строке поля с этим id, перед ним: число перед
	 * выбором — «[ 3 ] [Случайных ▾]». Обычно вместе с `showIf`. Обе стороны.
	 */
	inlineBefore?: string;
	/**
	 * Только с `input`: связь приходит СПИСКОМ и идёт ОТДЕЛЬНО от собственного значения
	 * поля, а не заменяет его (как `import.<id>` у v1). Для полей-частей пути: папка
	 * поиска, «Куда сохранить». В `run` пути со связи приходят в `inputs.<id>`
	 * (`string[]`), а собственное значение поля остаётся в `params.<id>` как есть.
	 * Хозяин пути не склеивает: это делает плагин — связь перед частями поля.
	 */
	linkList?: boolean;
	/** Показывать в «Настройках» папки на сайте (замена `exposedToSite`). */
	site?: boolean;
};

export type CustomInputKind = 'link' | 'text' | 'number' | 'range' | 'checkbox' | 'timecode' | 'timeRange' | 'jsonPath';

/**
 * Кнопка «+», которая добавляет независимые свойства с именами человека (только машина).
 * `jsonPath` — отдельная группа с `sourceField`; остальные виды можно сочетать.
 */
export type NodeCustomInputs = {
	id: string;
	label: LocalText;
	hint?: LocalText;
	kinds: CustomInputKind[];
	/** Выбранный тип в выпадашке кнопки (если она — источник типа выхода). */
	defaultType?: string;
	/** Для `jsonPath`: поле `path`, из которого навигатор читает workflow JSON. */
	sourceField?: string;
};

export type NodeDescription = {
	id: string;
	/** Линия плагина, которой принадлежит описание. */
	line: string;
	title: LocalText;
	description?: LocalText;
	colorType?: string;
	/** Умолчание флага «финальная» для НОВОЙ ноды; upgrade существующего графа его не переписывает. */
	isFinal?: boolean;
	hosts: PluginHost[];
	platforms?: PluginPlatform[];
	inputs: NodePort[];
	outputs: NodePort[];
	fields: NodeField[];
	customInputs?: NodeCustomInputs[];
};

// ── Исполнение ──────────────────────────────────────────────────────────────

/**
 * Входы: порт → значения. Файл — путь: на машине локальный, на сайте — во временной
 * папке задачи (хозяин скачал его туда заранее). Строки (текст, путь-маска) — как есть.
 */
export type RunInputs = Record<string, string[]>;
/** Только видимые поля (скрытые условием в исполнение не попадают). */
export type RunParams = Record<string, FieldValue>;
/** Выход → значения (пути файлов в `ctx.tmp` или строки). */
export type RunOutputs = Record<string, string[]>;

/** Сведения о медиафайле — общий минимум обеих сторон. */
export type MediaInfo = {
	hasVideo: boolean;
	hasAudio: boolean;
	/** Стороны кадра с учётом поворота. */
	width: number;
	height: number;
	durationSec: number;
	fps: number;
	codec?: string;
	pixFmt?: string;
};

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

// ── Слой сцены (`layer.js`, add-chart-plugin) ───────────────────────────────

/** Ссылка на файл для слоя — идентичность, не URL (как в задачах конвейера). */
export type LayerFileRef =
	| { kind: 'library-card'; cardId: string; field: string }
	| { kind: 'project-file'; projectId: string; fileId: string };

/** Ответ сети хозяина — то немногое, что нужно слою. */
export type LayerFetchResponse = { ok: boolean; status: number; text(): Promise<string> };

/** Что даёт слою хозяин. */
export type LayerEnv = {
	/** `site` — браузер (инструмент, редактор стрима); `machine` — скрытое окно программы. */
	host: 'site' | 'machine';
	/** Сеть хозяина: у программы — без CORS (через Rust), у сайта — fetch браузера или прокси сайта. */
	fetch: (url: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<LayerFetchResponse>;
	/** Живое соединение; нет — слой работает опросом. */
	openSocket?: (url: string) => WebSocket;
	/** Живой режим: хозяин рисует «сейчас». Нет — хозяин сам задаёт `t` (ролик). */
	live: boolean;
	/** Адрес файла по ссылке (картинка фона и т. п.). */
	fileUrl?: (ref: LayerFileRef) => Promise<string>;
	/**
	 * Часть своей сборки (`<имя>.part.js` из `files.parts`, ESM без импортов; add-chart-3d Д4): один
	 * модуль на имя; части нет — отказ. Нет у хозяина — слой рисует без неё (сообщением).
	 */
	loadPart?: (name: string) => Promise<Readonly<Record<string, unknown>>>;
	log: (level: LogLevel, text: string) => void;
	signal: AbortSignal;
};

/** Кадр, который просит нарисовать хозяин. */
export type LayerFrame = {
	/** Секунды от начала ролика (или от начала эфира в живом режиме). */
	t: number;
	/** Время на стене, мс (живой режим). */
	now: number;
	/** Размер прямоугольника слоя в пикселях холста. */
	width: number;
	height: number;
	/** Плотность пикселей: холст уже увеличен хозяином. */
	pixelRatio: number;
};

/** Двумерный контекст холста: обычный или внеэкранный. */
export type LayerContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Элемент кадра слоя — для подсветки и выбора в редакторе (add-chart-tool). Координаты кадра. */
export type LayerElement = { id: string; x: number; y: number; w: number; h: number };

/** Экземпляр слоя. */
export type LayerInstance = {
	/** Нарисовать кадр. Для одного и того же `t` и тех же данных — один и тот же кадр. */
	draw: (ctx: LayerContext2D, frame: LayerFrame) => void;
	/** Длительность содержимого, с (ролик за интервал). */
	duration?: number;
	/** Новые настройки без пересоздания (стиль поменяли в эфире, «Применить»). Нет — хозяин пересоздаёт слой. */
	update?: (props: Record<string, unknown>) => Promise<void> | void;
	/** Прямоугольники элементов последнего нарисованного кадра (подсветка и щелчок в редакторе). */
	elements?: () => LayerElement[];
	/** Подготовить кадр (перемотать видео фона и т. п.). Хозяин ждёт его перед `draw` при сборке ролика; в живом режиме не ждёт. */
	prepare?: (frame: LayerFrame) => Promise<void>;
	dispose?: () => void;
};

// ── 3D-мир `World3DV1` (add-chart-3d, design Д1; движок — kit/world3d/) ──

/** Цвет `#RRGGBB` или `#RRGGBBAA` (как `SceneColor` договора). */
export type World3DColor = string;

export type Vec3 = [number, number, number];

export type World3DTransformV1 = { position: Vec3; rotation: Vec3 /* градусы */; scale: number | Vec3 };

/** К чему привязан объект: к миру, к части другого объекта (у графика — 'liveCandle'), к уровню цены графика. */
export type World3DAnchorV1 =
	| { kind: 'world' }
	| { kind: 'object'; object: string; part?: string }
	| { kind: 'price'; object: string; price: 'last' | number };

export type World3DObjectTypeV1 = 'chart' | 'model' | 'plane' | 'text3d' | 'particles';

export type World3DObjectV1 = {
	/** `^[a-z][a-z0-9-]{0,31}$`, уникален в мире; цель правил стрима. */
	id: string;
	/** Незнакомый тип движок пропускает с предупреждением. */
	type: World3DObjectTypeV1 | (string & {});
	name: string;
	visible: boolean;
	transform: World3DTransformV1;
	anchor?: World3DAnchorV1;
	/** Свойства типа. */
	props: Record<string, unknown>;
};

export type World3DCameraV1 = {
	/** Угол обзора по вертикали, градусы. */
	fov: number;
	/** На что смотрит камера: у графика — его живая свеча. */
	target: { object?: string; part?: string; point?: Vec3 };
	/** Азимут, рад (0 — камера на оси +Z, смотрит вдоль −Z). */
	azimuth: number;
	/** Высота камеры над точкой взгляда. */
	height: number;
	distance: number;
	/** Сдвиг точки взгляда от цели (мировые единицы). */
	lookOffset: Vec3;
	/** `amount` 1 — формула образца: sin(t·0,05)·0,05 + sin(t·0,019)·0,03 рад, высота ± 0,2. */
	sway: { amount: number; stormFactor: number };
	/** Доля, на которую взгляд по высоте следует за целью (остальное — середина объекта). */
	follow: number;
	kick: { zoom: number; decaySec: number };
	/** Части объектов, которые не должны вылезать за кадр (у графика — `priceScale`). */
	keepInFrame?: string[];
};

export type World3DLightKind = 'directional' | 'hemisphere' | 'ambient' | 'point';

export type World3DLightV1 = {
	id: string;
	kind: World3DLightKind;
	color: World3DColor;
	intensity: number;
	position?: Vec3;
	groundColor?: World3DColor;
};

export type World3DBackgroundKind = 'transparent' | 'color' | 'radial';

export type World3DV1 = {
	version: 1;
	camera: World3DCameraV1;
	/** ≤ 6. */
	lights: World3DLightV1[];
	environment: {
		reflections: 'room' | 'none';
		intensity: number;
		/**
		 * Фон под миром: рисует хозяин в 2D. `colors[0]` — цвет фона (у пятна — края), `colors[1]` —
		 * центр пятна (70 %/40 %, как у страницы образца).
		 */
		background: { kind: World3DBackgroundKind; colors: World3DColor[] };
		toneMapping: 'aces' | 'none';
		exposure: number;
	};
	floor: {
		visible: boolean;
		grid: boolean;
		repeat: [number, number];
		color: World3DColor;
		/**
		 * Непрозрачность тела пола, 0…1 (сетка и свечение под объектом — своей непрозрачностью). С фоном
		 * «Прозрачный» сквозь пол видно слои сцены ниже.
		 */
		opacity: number;
		gridColor: World3DColor;
		gridOpacity: number;
		/** Свечение пола под объектом (id) цветом его тренда; нет — без свечения. */
		glowUnder?: string;
		glow: number;
	};
	fog: { visible: boolean; color: World3DColor; near: number; far: number };
	post: {
		bloom: { enabled: boolean; strength: number; radius: number; threshold: number };
		msaa: 0 | 2 | 4;
		vignette: number;
		leftShade: number;
		mood?: { object: string; sec: number; strength: number };
	};
	quality: 'high' | 'medium' | 'low';
	/** ≤ 16. */
	objects: World3DObjectV1[];
};

/** Пределы формата (design Д1, Д16). */
export const WORLD3D_LIMITS = { lights: 6, objects: 16 } as const;

/** Формат id объекта и источника света. */
export const WORLD3D_ID = /^[a-z][a-z0-9-]{0,31}$/;

/** `export default` файла `layer.js`. Именованные экспорты сверх него — дело плагина. */
export type LayerModule = {
	/** Тип слоя — совпадает с id плагина. */
	type: string;
	create: (props: Record<string, unknown>, env: LayerEnv) => Promise<LayerInstance>;
};

// ── Сцена эфира (add-stream-runner; сайт — add-stream-tool, design Д3, Д14) ──

/**
 * Сцена эфира v1 — один JSON на стрим: его правит редактор сайта, рисует `scene.js` плагина
 * «Сцена» (`streamScene`) и в превью сайта, и в скрытом окне программы. Для людей —
 * innovation-hub/docs/STREAM_SCENE.md и пример `docs/stream-scene.example.json` (копия —
 * scripts/plugin-cases/fixtures/stream-scene.example.json). Правка формата — сначала здесь.
 *
 * Слои рисуются по порядку массива: первый — самый нижний. Координаты и размеры — пиксели
 * холста (`canvas`), `opacity` 0…1. Цвета — `#RRGGBB` или `#RRGGBBAA`. Файлы — ссылкой на
 * источник (`LayerFileRef`), не адресом: адрес даёт хозяин сцены.
 *
 * Свободное преобразование слоя (add-stream-tool, правки владельца 2026-12-21) — необязательные
 * `corners` (перспектива: смещения четырёх углов рамки) и `rotation` (поворот вокруг середины рамки):
 * слой рисуется в своей рамке как обычно, а нарисованное переносится на четырёхугольник
 * `sceneLayerQuad` проективным преобразованием `sceneLayerHomography`. Нет полей — без
 * преобразования, сцены без них остаются верными.
 */

/** Плагин «Сцена»: id и линия для сцены версии 1. Новая линия «Сцены» = новая версия формата. */
export const STREAM_SCENE_PLUGIN_ID = 'streamScene' as const;
export const STREAM_SCENE_LINE = '0.1' as const;

/** Пределы v1 — одни у сайта и программы (сайт проверяет при сохранении и запуске, программа — при разборе задачи). */
export const STREAM_SCENE_LIMITS_V1 = {
	/** Холст новой сцены (16:9); на выходе кадр масштабируется до пресета качества (`output.video`). */
	canvas: { width: 1920, height: 1080, fps: 30 },
	/**
	 * Какие холсты v1 бывают (правка владельца 2026-12-21): 16:9 и 9:16 (вертикальный эфир, YouTube
	 * Shorts); частота — всегда `canvas.fps`. Холст идущей сцены меняется только перезапуском эфира.
	 */
	canvases: [
		{ width: 1920, height: 1080 },
		{ width: 1080, height: 1920 },
	],
	maxLayers: 50,
	/** JSON сцены (`JSON.stringify`), байты UTF-8. */
	maxSceneBytes: 64 * 1024,
	/** `text.props.text`, знаки. */
	maxTextLength: 2000,
	/** `output.video.kbps`. */
	videoKbps: { min: 1500, max: 9000 },
	/** Звук эфира — всегда AAC 44,1 кГц стерео: звук идёт в FLV как PCM, 48 кГц FLV не несёт. */
	audio: { codec: 'aac', sampleRate: 44100, channels: 2 },
} as const;

/** `#RRGGBB` или `#RRGGBBAA` — данные сцены, не оформление сайта. */
export type SceneColor = string;

export const SCENE_LAYER_TYPES = ['video', 'image', 'text', 'audio', 'plugin', 'camera'] as const;
export type SceneLayerType = (typeof SCENE_LAYER_TYPES)[number];

/** Общие поля слоя. `id` уникален в сцене; по нему `apply` сопоставляет слои и зерно случайности звука. */
export type SceneLayerBaseV1<T extends SceneLayerType, P> = {
	id: string;
	type: T;
	/** Имя в списке слоёв редактора. */
	name: string;
	x: number;
	y: number;
	w: number;
	h: number;
	/** 0…1. */
	opacity: number;
	visible: boolean;
	/**
	 * Перспектива: куда сдвинуты углы рамки (`SceneCornersV1`). Нет или все нули — прямоугольник.
	 * Применяется до поворота, в осях рамки.
	 */
	corners?: SceneCornersV1;
	/** Поворот вокруг середины рамки `x + w/2, y + h/2`, градусы по часовой стрелке, −180…180. Нет или 0 — без поворота. */
	rotation?: number;
	props: P;
};

/** Смещение угла рамки, пиксели холста: `[dx, dy]` в осях рамки (до поворота). */
export type SceneCornerV1 = [number, number];

/**
 * Перспектива слоя («булавки» углов): смещения углов рамки — левый верхний `tl`, правый верхний `tr`,
 * правый нижний `br`, левый нижний `bl`. Угол `tl` рамки `x, y, w, h` встаёт в `(x + tl[0], y + tl[1])`
 * и т. д., потом всё поворачивается на `rotation` вокруг середины рамки. Нарисованное в рамке
 * переносится на этот четырёхугольник проективно (как «Искажение» / corner pin), а не наклоном.
 * Четырёхугольник должен быть выпуклым (редактор держит его таким); невыпуклый `scene.js` не рисует,
 * у слоя — предупреждение.
 */
export type SceneCornersV1 = { tl: SceneCornerV1; tr: SceneCornerV1; br: SceneCornerV1; bl: SceneCornerV1 };

/** Порядок углов во всех расчётах: по часовой стрелке от левого верхнего. */
export const SCENE_CORNER_KEYS = ['tl', 'tr', 'br', 'bl'] as const;

/** Точка холста `[x, y]`. */
export type ScenePoint = [number, number];

/**
 * Проективная матрица 3×3 по строкам: `[X·W, Y·W, W] = H · [x, y, 1]`, точка холста — `X, Y`.
 * Без перспективы (`H[6] = H[7] = 0`, `H[8] = 1`) — аффинная, её можно поставить холсту как
 * `setTransform(H[0], H[3], H[1], H[4], H[2], H[5])`.
 */
export type SceneHomography = [number, number, number, number, number, number, number, number, number];

/** Геометрия слоя для расчётов: рамка и преобразование. */
export type SceneLayerGeometry = { x: number; y: number; w: number; h: number; rotation?: number; corners?: SceneCornersV1 };

const sceneNum = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Смещения углов по порядку `SCENE_CORNER_KEYS`; нет или все нули — `null`. Негодное — как 0. */
export function sceneCornerOffsets(corners: unknown): ScenePoint[] | null {
	if (!corners || typeof corners !== 'object' || Array.isArray(corners)) return null;
	const c = corners as Record<string, unknown>;
	const out = SCENE_CORNER_KEYS.map((key): ScenePoint => {
		const p = c[key];
		return Array.isArray(p) ? [sceneNum(p[0]), sceneNum(p[1])] : [0, 0];
	});
	return out.some(([dx, dy]) => dx !== 0 || dy !== 0) ? out : null;
}

/** Есть ли у слоя поворот или перспектива. */
export function sceneLayerTransformed(layer: SceneLayerGeometry): boolean {
	return sceneNum(layer.rotation) % 360 !== 0 || sceneCornerOffsets(layer.corners) !== null;
}

/**
 * Углы слоя на холсте по порядку `tl, tr, br, bl`: углы рамки со смещениями `corners`, повёрнутые на
 * `rotation` вокруг середины рамки. Без преобразования — углы рамки.
 */
export function sceneLayerQuad(layer: SceneLayerGeometry): ScenePoint[] {
	const { x, y, w, h } = layer;
	const off = sceneCornerOffsets(layer.corners);
	const base: ScenePoint[] = [
		[x, y],
		[x + w, y],
		[x + w, y + h],
		[x, y + h],
	];
	const r = (sceneNum(layer.rotation) * Math.PI) / 180;
	const cos = Math.cos(r);
	const sin = Math.sin(r);
	const cx = x + w / 2;
	const cy = y + h / 2;
	return base.map(([px, py], i): ScenePoint => {
		const qx = px + (off ? off[i][0] : 0) - cx;
		const qy = py + (off ? off[i][1] : 0) - cy;
		return [cx + cos * qx - sin * qy, cy + sin * qx + cos * qy];
	});
}

/** Выпуклый ли четырёхугольник (углы по порядку, без самопересечения и вырождения). */
export function isConvexQuad(quad: readonly ScenePoint[]): boolean {
	if (quad.length !== 4) return false;
	let sign = 0;
	for (let i = 0; i < 4; i++) {
		const [ax, ay] = quad[i];
		const [bx, by] = quad[(i + 1) % 4];
		const [cx, cy] = quad[(i + 2) % 4];
		const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
		if (Math.abs(cross) < 1e-9) return false;
		const s = cross > 0 ? 1 : -1;
		if (sign === 0) sign = s;
		else if (s !== sign) return false;
	}
	return true;
}

/**
 * Проективное преобразование слоя: точка рамки `x…x+w, y…y+h` (как её рисует слой) → точка холста на
 * четырёхугольнике `sceneLayerQuad`. Без поворота и перспективы, при пустой рамке или невыпуклом
 * четырёхугольнике — `null` (рисовать как есть; невыпуклый — не рисовать, решает вызывающий через
 * `isConvexQuad`). Квадрат → четырёхугольник — формула Хекберта (1989); одна функция у `scene.js` и у
 * редактора сайта (ручки, попадание щелчком, привязка) — один расчёт.
 */
export function sceneLayerHomography(layer: SceneLayerGeometry): SceneHomography | null {
	const { x, y, w, h } = layer;
	if (!(w > 0 && h > 0) || !sceneLayerTransformed(layer)) return null;
	const quad = sceneLayerQuad(layer);
	if (!isConvexQuad(quad)) return null;
	const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
	const sx = x0 - x1 + x2 - x3;
	const sy = y0 - y1 + y2 - y3;
	let g = 0;
	let k = 0;
	if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
		const dx1 = x1 - x2;
		const dx2 = x3 - x2;
		const dy1 = y1 - y2;
		const dy2 = y3 - y2;
		const den = dx1 * dy2 - dx2 * dy1;
		g = (sx * dy2 - dx2 * sy) / den;
		k = (dx1 * sy - sx * dy1) / den;
	}
	// Единичный квадрат → четырёхугольник: [a b c; d e f; g k 1].
	const a = x1 - x0 + g * x1;
	const b = x3 - x0 + k * x3;
	const d = y1 - y0 + g * y1;
	const e = y3 - y0 + k * y3;
	// … после рамки → единичный квадрат: u = (px − x) / w, v = (py − y) / h.
	return [a / w, b / h, x0 - (a * x) / w - (b * y) / h, d / w, e / h, y0 - (d * x) / w - (e * y) / h, g / w, k / h, 1 - (g * x) / w - (k * y) / h];
}

/** Точка через проективную матрицу; за горизонтом (`W ≤ 0`) — `null`. */
export function sceneProject(m: SceneHomography, x: number, y: number): ScenePoint | null {
	const wv = m[6] * x + m[7] * y + m[8];
	if (!(wv > 1e-12)) return null;
	return [(m[0] * x + m[1] * y + m[2]) / wv, (m[3] * x + m[4] * y + m[5]) / wv];
}

/** Обратная проективная матрица (холст → рамка); вырожденная — `null`. */
export function sceneHomographyInverse(m: SceneHomography): SceneHomography | null {
	const [a, b, c, d, e, f, g, h, i] = m;
	const A = e * i - f * h;
	const B = -(d * i - f * g);
	const C = d * h - e * g;
	const det = a * A + b * B + c * C;
	if (Math.abs(det) < 1e-12) return null;
	const k = 1 / det;
	return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
}

/**
 * Видео: файл проекта или все файлы поля карточки по порядку — плейлист (по кругу при `loop`; без
 * него после конца стоит последний кадр). Кадр вписывается в рамку целиком (как `contain` у
 * картинки). Звук видео идёт в эфир на громкости `volume` (0…1, умолчание 1; 0 — без звука).
 * Видео без звуковой дорожки или с `volume: 0` считается беззвучным (`onlyWhenNoVideoAudio` его
 * не замечает).
 */
export type SceneVideoPropsV1 = { src: LayerFileRef; loop: boolean; volume: number };

/** Картинка (PNG/WebP с прозрачностью): первый файл поля карточки или файл проекта. */
export type SceneImageFit = 'contain' | 'cover' | 'fill';
export type SceneImagePropsV1 = { src: LayerFileRef; fit: SceneImageFit };

/**
 * Шрифт текста: `ref` — поле карточки «Библиотеки» с файлами шрифтов (`.ttf` / `.otf` / `.woff2`);
 * каждый файл поля регистрируется семейством = имя файла без расширения, `family` выбирает одно.
 * Нет `ref`, нет файла с таким именем или файл не читается — запасной шрифт `family` (сайта,
 * программы, системы) с предупреждением.
 */
export type SceneFontV1 = { ref?: LayerFileRef; family: string };
export type SceneTextAlign = 'left' | 'center' | 'right';
export type SceneTextPropsV1 = {
	text: string;
	font: SceneFontV1;
	/** Кегль, пиксели холста. */
	size: number;
	color: SceneColor;
	align: SceneTextAlign;
	outline: { color: SceneColor; width: number } | null;
	shadow: { color: SceneColor; blur: number; dx: number; dy: number } | null;
};

/**
 * Фоновая музыка: все файлы поля карточки — треки, подряд без пауз, в случайном порядке с зерном
 * от `id` слоя, один трек не дважды подряд. Флагов `loop` / `shuffle` нет. `onlyWhenNoVideoAudio` —
 * музыку плавно (~0,5 с) глушит видимое видео со звуковой дорожкой и `volume > 0`; время трека
 * при этом идёт дальше. На холсте не рисуется.
 */
export type SceneAudioPropsV1 = { src: LayerFileRef; volume: number; onlyWhenNoVideoAudio: boolean };

/**
 * Стиль слоя плагина ссылкой (add-stream-tool, design Д14, Д18): пресет команды — карточка
 * «Стилей графиков» (`cardId`; значения — `cards[cardId].values.style`, JSON) или встроенный
 * пресет плагина (`preset`). Сцена подставляет в `props.style` для `create` / `update` слоя
 * значения стиля; нет карточки или пресета — `style` не ставится, плагин берёт свой по умолчанию.
 */
export type SceneStyleRefV1 = { cardId: string } | { preset: string };

/** Слой плагина (`layer.js` по договору выше): плагин и линия + свойства самого плагина как есть. */
export type ScenePluginPropsV1 = {
	plugin: { id: string; line: string };
	style?: SceneStyleRefV1;
	[key: string]: unknown;
};

/** Камера — только программа; сайт её не создаёт и не включает (видимый слой камеры с сайта — ошибка задачи). */
export type SceneCameraPropsV1 = Record<string, unknown>;

export type SceneVideoLayerV1 = SceneLayerBaseV1<'video', SceneVideoPropsV1>;
export type SceneImageLayerV1 = SceneLayerBaseV1<'image', SceneImagePropsV1>;
export type SceneTextLayerV1 = SceneLayerBaseV1<'text', SceneTextPropsV1>;
export type SceneAudioLayerV1 = SceneLayerBaseV1<'audio', SceneAudioPropsV1>;
export type ScenePluginLayerV1 = SceneLayerBaseV1<'plugin', ScenePluginPropsV1>;
export type SceneCameraLayerV1 = SceneLayerBaseV1<'camera', SceneCameraPropsV1>;

export type SceneLayerV1 =
	| SceneVideoLayerV1
	| SceneImageLayerV1
	| SceneTextLayerV1
	| SceneAudioLayerV1
	| ScenePluginLayerV1
	| SceneCameraLayerV1;

export type StreamSceneV1 = {
	version: 1;
	canvas: { width: number; height: number; fps: number };
	layers: SceneLayerV1[];
};

/**
 * Текстовые поля карточек, на которые сцена ссылается не файлом (стиль слоя плагина), — по id
 * карточки. Ключи `values` — ключи полей карточки; у «Стилей графиков» стиль — `values.style`.
 */
export type SceneCards = Record<string, { title?: string; values: Record<string, string> }>;

// ── «Сцена» — `scene.js` и его хозяин (add-stream-runner, design Д5, Д6) ──────

/**
 * Источник звука сцены: трек звукового слоя или звуковая дорожка одного файла видеослоя, уже
 * разложенные хозяином в PCM 44,1 кГц стерео (`STREAM_SCENE_LIMITS_V1.audio`). Машина читает
 * блоки PCM-файла по `asset`-адресу с `Range` и запасом ~2 с, сайт — из `decodeAudioData`.
 * Сцена читает подряд идущими блоками; память не должна расти с длиной файла.
 */
export type SceneAudioSource = {
	/** Длина, кадров стерео (сэмплов на канал) при 44,1 кГц. */
	length: number;
	/** Кадры `[from, from + count)`: Float32 стерео перемежённый, `2 × count` чисел; за концом — нули. */
	read: (from: number, count: number) => Promise<Float32Array> | Float32Array;
	/** Отпустить буферы и чтение: слой удалён или сцена закрыта. */
	dispose?: () => void;
};

/** Файл слоя у хозяина. */
export type SceneMediaItem = {
	url: string;
	/** Имя файла — для предупреждений. */
	name?: string;
	/**
	 * Режим CORS для `<img>` / `<video>`. Кадр с другого источника без CORS «портит» холст: эфир
	 * (`VideoFrame`) и снимок его не прочтут. Нет — без атрибута (тот же источник, `blob:`).
	 */
	crossOrigin?: 'anonymous' | 'use-credentials';
};

/** Шрифты поля карточки: каждый файл — `FontFace` с семейством = имя файла без расширения. */
export type SceneFontsResult = {
	/** Зарегистрированные семейства (в `document.fonts`). */
	families: string[];
	/** Имена файлов, которые не прочитались как шрифт. */
	failed: string[];
};

/**
 * Модуль `layer.js` целиком, как его отдал `import()`: `default` — слой по договору, именованные
 * экспорты — дело плагина. Сцена читает из них только `presets` — встроенные стили для
 * `SceneStyleRefV1.preset`: список `{ id, style }`.
 */
export type LayerModuleExports = { readonly default: LayerModule } & Readonly<Record<string, unknown>>;

/**
 * Хозяин сцены. Двое: скрытое окно эфира программы (такт из Rust) и превью редактора сайта
 * (`requestAnimationFrame`). Всё, что зависит от места, сцена берёт отсюда — внутри `scene.js`
 * только веб-API (Canvas 2D, `OffscreenCanvas`, `<video>`, `<img>`, `createImageBitmap`).
 */
export type SceneHost = {
	/** Частота такта хозяина; время кадра `n` — `n / fps` (не часы страницы). */
	fps: number;
	/**
	 * Нужен ли звук. Эфир — да; превью — пока человек не включил звук, нет: тогда сцена не просит
	 * источники и не сводит звук. Хозяин МОЖЕТ поменять значение на ходу — сцена читает его при
	 * каждом `audio()` и тогда же догружает источники (до загрузки — тишина).
	 */
	audioSink: boolean;
	/** Файлы по ссылке: у карточки — все файлы поля по порядку; картинке нужен первый. Нет — `null`. */
	media: (ref: LayerFileRef) => Promise<SceneMediaItem[] | null>;
	/**
	 * Звук по ссылке. Звуковой слой — треки поля карточки. Видеослой — по элементу на каждый файл
	 * `media(ref)` в том же порядке, `null` (или нет элемента) — у файла нет звуковой дорожки.
	 * Нет звука вовсе — `[]`; не удалось — `null`.
	 */
	audio: (ref: LayerFileRef) => Promise<(SceneAudioSource | null)[] | null>;
	/** Зарегистрировать как `FontFace` все файлы поля карточки шрифтов (ждёт `load()`). */
	loadFonts: (ref: LayerFileRef) => Promise<SceneFontsResult>;
	/** Сеть хозяина: у программы — через Rust, без CORS. */
	fetch: LayerEnv['fetch'];
	/** `layer.js` плагина этой линии из того же набора, что сама «Сцена». */
	layer: (id: string, line: string) => Promise<LayerModuleExports>;
	/**
	 * Окружение слоёв плагинов. `live: false` — офлайн-рендер: сцена перед кадром ждёт перемотку
	 * видео и `prepare` слоёв плагинов; `live: true` (эфир, превью) — не ждёт ничего.
	 */
	layerEnv: () => LayerEnv;
	log: (level: LogLevel, text: string) => void;
};

/** Предупреждения загрузки текущей сцены (запасной шрифт, нечитаемый файл…). */
export type SceneWarnings = {
	warnings: string[];
	/** Те же предупреждения по `id` слоя — пометка у слоя в редакторе. */
	byLayer: Record<string, string[]>;
};

/** Экземпляр сцены: рисует в свой холст. */
export type SceneInstance = {
	/** Шрифты, первые кадры видео, слои плагинов (и звук, если `audioSink`) текущей сцены загружены. */
	ready: () => Promise<SceneWarnings>;
	/** Нарисовать такт `n` (время `n / fps`); `nowMs` — время на стене. Упавший слой пропущен и назван. */
	renderFrame: (n: number, nowMs: number) => Promise<{ layerErrors: string[] }>;
	/** Звук `[fromSample, fromSample + count)`: стерео 44,1 кГц, перемежённый (`2 × count`). */
	audio: (fromSample: number, count: number) => Promise<Float32Array>;
	/** Новая сцена на лету: слои — по `id`, новое грузится до переключения; смена `canvas` — отказ. */
	apply: (scene: StreamSceneV1, cards: SceneCards) => Promise<{ ok: true } | { ok: false; reason: string }>;
	dispose: () => void;
};

export type SceneInit = { canvas: HTMLCanvasElement | OffscreenCanvas; scene: StreamSceneV1; cards: SceneCards; host: SceneHost };

/**
 * `export default` файла `scene.js`. Отказ — версия сцены не 1 или видимый слой `camera`.
 * Загрузка идёт в фоне: кадры до `ready()` рисуют то, что уже загружено.
 */
export type CreateScene = (init: SceneInit) => Promise<SceneInstance>;

// ── Задача эфира `stream` (нагрузка `tasks.payload`, add-stream-tool design Д3) ──

export type StreamPlatform = 'youtube' | 'custom';

/** Как кодировать: видео — пресет качества сайта, звук — всегда `STREAM_SCENE_LIMITS_V1.audio`, 128 кбит/с. */
export type StreamOutputV1 = {
	platform: StreamPlatform;
	video: { width: number; height: number; fps: number; kbps: number; keyframeSec: number; codec: 'h264' };
	audio: { codec: 'aac'; kbps: number; sampleRate: 44100; channels: 2 };
};

/** Частота отчётов и снимков, секунды; ширина снимка — пиксели. */
export type StreamReportV1 = { progressSec: number; prepareProgressSec: number; snapshotSec: number; snapshotWidth: number };
export const STREAM_REPORT_DEFAULTS_V1: StreamReportV1 = { progressSec: 5, prepareProgressSec: 30, snapshotSec: 10, snapshotWidth: 640 };

/**
 * Нагрузка задачи `stream`. Ни ключа эфира, ни адреса приёма, ни ссылок на скачивание в ней нет:
 * адрес и ключ — действие очереди `secrets`, ссылки на файлы — `files` (только держателю задачи).
 * Ссылки на файлы машина собирает из сцены сама (`src` видео, картинок и звука, `font.ref` текста),
 * карточки стилей — из `cards`. После `apply` сайт кладёт в задачу новую сцену, `sceneRevision` и `cards`.
 */
export type StreamTaskPayloadV1 = {
	schemaVersion: 1;
	kind: 'stream';
	stream: { id: string; runId: string; teamId: string; title: string };
	scene: StreamSceneV1;
	/** Ревизия сохранённой сцены, которую несёт задача. */
	sceneRevision: number;
	cards: SceneCards;
	output: StreamOutputV1;
	report: StreamReportV1;
};

/**
 * Запрос к внешнему сервису через хозяина (openspec/changes/add-plugin-service-calls).
 * `path` — путь от адреса сервиса (`/v3/lipsyncs`) или полный адрес из разрешённых
 * источников сервиса. Тело — `json` или `bodyFile` (файл со входа или из `tmp`):
 * без `field` файл уходит телом как есть, с `field` — полем `multipart/form-data`.
 * Ключ ставит хозяин; заголовки `authorization` и заголовок ключа сервиса плагину не задать.
 */
export type ServiceRequest = {
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	path: string;
	query?: Record<string, string | number | boolean>;
	json?: unknown;
	bodyFile?: { path: string; contentType?: string; field?: string; name?: string };
	headers?: Record<string, string>;
};

/** Ответ сервиса: тело — JSON, если разобралось, иначе текстом. */
export type ServiceResponse = {
	status: number;
	json: unknown | null;
	text: string | null;
	headers: Record<string, string>;
};

/** Работа сервиса для учёта: номер, модель и объём результата — как `usage` встроенных нод. */
export type ServiceBillingEntry = { job: string; model?: string; amount?: number; unit?: string };

/**
 * Что плагин получает на сервере сайта. На машине — то же самое плюс возможности
 * программы (`MachineContext` в kit/plugin/define.ts). Нода с `hosts: ['site', …]`
 * обязана обходиться этим.
 */
export type SiteContext = {
	/** Где сейчас выполняемся. */
	host: PluginHost;
	tmp: {
		/** Своя временная папка этого запуска. */
		dir: string;
		/** Путь к файлу в ней. */
		file: (name: string) => string;
	};
	ffmpeg: {
		/**
		 * Запуск ffmpeg с аргументами (входы — только пути из `inputs` или `tmp`).
		 * `durationSec` — длительность результата: по ней хозяин показывает проценты;
		 * `text` — что делается (как в `progress`). Оба необязательны.
		 */
		run: (args: string[], opts?: { durationSec?: number; text?: string }) => Promise<void>;
		probe: (filePath: string) => Promise<MediaInfo>;
	};
	log: (level: LogLevel, text: string) => void;
	signal: AbortSignal;
	/** Что нода делает сейчас — одной строкой (машина: строка статуса, сайт: состояние ноды). */
	progress: (text: string) => void;
	/**
	 * Виды файлов: вид → расширения без точки в нижнем регистре (`video: ['mp4', 'mov']`).
	 * На машине — из настроек программы, на сайте — свой. Файл вне словаря — вид `files`.
	 */
	fileKinds: Record<string, string[]>;
	/**
	 * Текстовые файлы. Можно: входы, `tmp` и пути из `output`. Сайт другое не пускает.
	 */
	files: {
		readText: (filePath: string) => Promise<string>;
		writeText: (filePath: string, text: string) => Promise<void>;
		/** Файл, папка или `null` — нет такого. */
		kind: (filePath: string) => Promise<'file' | 'dir' | null>;
		/**
		 * Подпись файла у хозяина, если она есть: на сайте — подпись элемента (картинка
		 * карточки, метка входа), на машине — `null`. Имя файла сюда не входит.
		 */
		label: (filePath: string) => string | null;
	};
	/**
	 * Путь для файла-результата; папки создаёт хозяин.
	 * Машина: по полю `saveTo` ноды (`field`, без него — первое такое поле); пусто —
	 * `$clearName (<suffix> $random(3))` в рабочей папке, как у v1. Маски имени берутся
	 * от `from`. Сайт: новый файл в `tmp` с именем от `from` и `suffix`, имя не повторяется.
	 * `ext` — расширение с точкой (`.mp4`).
	 * `vars` — дополнительные алиасы масок только для этого пути (`ISO`, `language`), поверх
	 * `description.pathAliases` машины. `fromList` — список однотипных результатов для `$index`.
	 * Сайт принимает эти поля в типе, но машинные маски не раскрывает.
	 * `prefix: 'source'` — режим совместимости прежней нарезки: на машине связь либо
	 * папка `from` ставится перед частями пути до нормализации, как у splitFile 0.1.
	 * Без него действуют обычные absolute/project/work-правила. Сайт всегда пишет в `tmp`.
	 */
	output: (opts: { ext: string; from?: string; suffix?: string; field?: string; vars?: Record<string, string>; fromList?: string[]; prefix?: 'source' }) => Promise<string>;
	/**
	 * Внешние сервисы через хозяина (openspec/changes/add-plugin-service-calls). `account` —
	 * значение поля плагина `optionsFrom: 'services:<слаг>'`: сервис берётся из этого поля,
	 * ключ подставляет хозяин, плагин его не видит. Адрес — только из разрешённых сервисом.
	 */
	services: {
		request: (account: string, req: ServiceRequest) => Promise<ServiceResponse>;
		/** Скачать результат по внешней ссылке `https` в `tmp`, без ключа. Возвращает путь. */
		download: (url: string, name?: string) => Promise<string>;
		/** Номера работ сервиса для учёта; повтор того же номера не удваивает. */
		billing: (account: string, entries: ServiceBillingEntry[]) => void;
		/** Куда сервису постучать по готовности: на сайте — адрес шага, на машине — `null`. */
		callbackUrl: string | null;
	};
};

/**
 * Ответ «работа принята сервисом и ещё идёт» (openspec/changes/add-plugin-service-calls):
 * хозяин позже вызовет `poll` из `run.js` с этим номером. Всё состояние — в `job`.
 * `afterSec` — не раньше чем через столько секунд; `stage` — пометка на ноде.
 */
export type RunPending = { pending: { job: string; afterSec?: number; stage?: string } };

/** Ответ `run` или `poll`: выходы или «ещё в работе». */
export type RunResult = RunOutputs | RunPending;

/** `run` вернул «в работе»? */
export function isRunPending(value: unknown): value is RunPending {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const pending = (value as { pending?: unknown }).pending;
	return Boolean(pending) && typeof pending === 'object' && typeof (pending as { job?: unknown }).job === 'string' && Boolean((pending as { job: string }).job);
}

/** Точка входа `run.js`. Ответ «в работе» — только у плагина с экспортом `poll`. */
export type RunFn<C extends SiteContext = SiteContext> = (call: { inputs: RunInputs; params: RunParams }, ctx: C) => Promise<RunResult>;

/** Второй экспорт `run.js` — `poll`: опрос долгой работы по номеру из `RunPending`. */
export type PollFn<C extends SiteContext = SiteContext> = (call: { job: string; inputs: RunInputs; params: RunParams }, ctx: C) => Promise<RunResult>;

/** Точка входа `node.js`: перевод сохранённых настроек с прошлой линии. */
export type UpgradeFn = (params: RunParams, fromLine: string) => RunParams;

// ── Окно настроек ───────────────────────────────────────────────────────────

/**
 * Хозяин кладёт сюда React перед `import()` окна: окно собирается с React как внешним
 * модулем, иначе в одном дереве окажутся две копии React и хуки сломаются.
 */
export const WINDOW_HOST_GLOBAL = '__ffwHost' as const;
export type WindowHostGlobal = { React: unknown; jsxRuntime: unknown };

/** Что окну известно о подключённом входе. */
export type WindowInput = { port: string; type: PortType; name?: string; media?: MediaInfo | null };

/** Кадр превью: граф ffmpeg по входам-портам, хозяин сам знает, где файлы. */
export type FrameSpec = {
	/** Порт подключённого входа или явный файл ручного превью (path имеет приоритет). */
	inputs: ({ seek: number } & ({ port: string; path?: never } | { path: string; port?: never }))[];
	filterGraph: string;
	complex: boolean;
	outLabel?: string;
	time: number;
	maxDim?: number | null;
};

export type WindowMedia = { path: string; name: string; url: string | null; /** Путь для сохранения в настройках: относительный внутри проекта. */
	storedPath?: string;
};
export type WindowFont = { family: string; name: string; path?: string };
export type WindowHardware = { encoders: { id: string; codec: string; backend: string; quality_mode?: string }[] };

/** Что окно просит у хозяина. Нет возможности у хозяина — метод отдаёт null. */
export type PluginWindowHost = {
	/** Ссылка на отрисованный кадр или null (хозяин не умеет / вход не подключён). */
	frame: (spec: FrameSpec) => Promise<string | null>;
	/** Ссылка на файл входа для <img>/<video> или null. */
	inputUrl: (port: string) => Promise<string | null>;
	probe: (port: string) => Promise<MediaInfo | null>;
	fonts: () => Promise<WindowFont[]>;
	media: {
		pick(opts: { multiple?: boolean; directory?: boolean; extensions?: string[] }): Promise<WindowMedia[]>;
		/** Подключённый вход: исходный медиафайл и URL, а не только постер. */
		input(port: string): Promise<WindowMedia | null>;
		/** Абсолютный или project-relative путь; хозяин сам скачивает локальную копию. */
		resolve(path: string): Promise<WindowMedia | null>;
		url(path: string): Promise<string | null>;
		audio(opts: { path: string; start: number; duration: number; filter?: string }): Promise<string | null>;
	};
	fileKinds(): Promise<Record<string, string[]>>;
	hardware(): Promise<WindowHardware | null>;
	fontFiles: {
		load(path: string): Promise<{ family: string; url: string } | null>;
		ensureInProject(name: string): Promise<WindowFont | null>;
		stashInProject(names: string[]): Promise<boolean>;
	};
	/** Только файлы, созданные этим экземпляром окна; закрытие очищает остатки. */
	temp: {
		writeText(name: string, content: string): Promise<string | null>;
		remove(path: string): Promise<void>;
	};
	/** Только titlePresets/textPresets; `index` обозначает прежний index.json. */
	presets: {
		list(kind: string): Promise<unknown[]>;
		read(kind: string, id: string): Promise<string | null>;
		write(kind: string, id: string, content: string): Promise<boolean>;
		remove(kind: string, id: string): Promise<boolean>;
	};
};

export type WindowProps<P extends Record<string, unknown> = Record<string, unknown>> = {
	value: P;
	onChange: (next: P) => void;
	inputs: WindowInput[];
	host: PluginWindowHost;
	lang: 'ru' | 'en';
};

/** Подпись в нужном языке. */
export function localText(text: LocalText | undefined, lang: 'ru' | 'en'): string {
	if (text == null) return '';
	if (typeof text === 'string') return text;
	return (lang === 'en' ? text.en : undefined) ?? text.ru;
}
