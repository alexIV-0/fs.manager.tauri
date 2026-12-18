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
 *
 * Плагин — нода (`node.json` + `run.js`), слой (`layer.js`) или и то и другое
 * (openspec/changes/add-chart-plugin): слой рисует кадр по времени и работает и на сайте
 * (предпросмотр, ролик в браузере, редактор стрима), и в программе (скрытое окно эфира).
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
	/** Есть ли необязательные файлы сборки. Без `node.json` и `run.js`, но с `layer` — плагин-слой. */
	files: { upgrade?: boolean; graph?: boolean; window?: boolean; windowCss?: boolean; layer?: boolean };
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

/** `export default` файла `layer.js`. Именованные экспорты сверх него — дело плагина. */
export type LayerModule = {
	/** Тип слоя — совпадает с id плагина. */
	type: string;
	create: (props: Record<string, unknown>, env: LayerEnv) => Promise<LayerInstance>;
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
