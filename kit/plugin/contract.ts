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
export const MACHINE_LABELS = ['ffmpeg', 'ae', 'moho', 'whisper', 'tts', 'stream'] as const;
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
 *   ttsModels        — установленные модели Qwen3-TTS из папки «Озвучка (TTS)» (полные пары модель + mmproj)
 *   tgAccounts       — боты/аккаунты Telegram;  tgChannels — каналы выбранного аккаунта
 *   vkAccounts       — аккаунты VK;             vkGroups   — сообщества выбранного аккаунта
 *   youtubeAccounts  — каналы YouTube
 *   services:<слаг>  — учётка внешнего сервиса (`services:comfyui`), как в «Ключах» программы
 */
export type OptionsSource =
	| 'fileKinds'
	| 'folders'
	| 'whisperModels'
	| 'ttsModels'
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
	| { kind: 'project-file'; projectId: string; fileId: string }
	/**
	 * Шрифт из библиотеки шрифтов сайта (решение владельца 2026-12-22): файл обычного начертания семейства
	 * `family` (`<family>.ttf`). В сохранённой сцене его нет — сайт подставляет ссылку сам текстовым слоям
	 * без `ref` при предпросмотре, запуске и «Применить в эфир»; машина берёт файл через `files`, как файлы
	 * слоёв, и регистрирует его ПОД именем `family` ссылки. Другие начертания тексту не нужны.
	 */
	| { kind: 'site-font'; family: string };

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
	/**
	 * Файлы поля по ссылке (объекты мира: модель glTF с `.bin` и текстурами рядом; add-chart-3d Д15): все
	 * файлы поля по порядку с именами — по имени загрузчик модели находит файлы, названные в `.gltf`.
	 * Нет у хозяина — слой рисует без файлов (с предупреждением).
	 */
	files?: (ref: LayerFileRef) => Promise<SceneFileItem[]>;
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
	/**
	 * Данные слоя на этот кадр (add-scene-widgets Д1): источник для плашек, текста и правил «Сцены». Зовётся и у
	 * скрытого слоя (без `draw`), один раз за такт, с тем же кадром, что получил бы `draw`. Тот же кадр — те же
	 * данные. Нет метода — слой не источник.
	 */
	signals?: (frame: LayerFrame) => LayerSignals;
	/** Подготовить кадр (перемотать видео фона и т. п.). Хозяин ждёт его перед `draw` при сборке ролика; в живом режиме не ждёт. */
	prepare?: (frame: LayerFrame) => Promise<void>;
	dispose?: () => void;
};

// ── Данные слоя — `signals(frame)` (add-scene-widgets Д1, общий с add-stream-reactions) ──

/** Значение данных слоя: число, строка или логическое; `null` — значения пока нет (мало свечей, нет данных). */
export type SignalValue = number | string | boolean | null;

/** Событие слоя (правила стрима, add-stream-reactions): `seq` растёт, `t` — секунды кадра. */
export type LayerSignalEvent = { id: string; seq: number; t: number; data?: Record<string, number | string> };

export type LayerSignals = {
	/** Источник готов для правил: у графика — ≥ minCandles свечей и рынок открыт. Плашки рисуют и без него. */
	ready: boolean;
	/** Числа и строки по id каталога (`signalCatalog`); null — значения пока нет (мало свечей, нет данных). */
	values: Record<string, SignalValue>;
	/** Состояния по id каталога: trend 'bull' | 'bear' | 'none', heat, weather, feed… */
	states: Record<string, string>;
	/** Когда состояние приняло текущее значение (время кадра t) и каким было до того — для плавных смен. */
	changes: Record<string, { at: number; from: string }>;
	/** События по возрастанию seq, до 32 последних. Заполняет add-stream-reactions; до неё у графика — []. */
	events: LayerSignalEvent[];
};

// ── Каталог данных слоя — именованный экспорт `signalCatalog` (add-scene-widgets Д2) ──

/** Как печатать значение в подстановке по умолчанию: у цен — знаков `digits` того же источника. */
export type SignalFormat = 'price' | 'signedPrice' | 'percent' | 'signedPercent' | 'integer' | 'number' | 'duration' | 'time' | 'text' | 'boolean';

export type SignalDescriptor = {
	id: string;
	kind: 'value' | 'state' | 'event';
	title: LocalText;
	/** Как печатать в подстановке по умолчанию (add-scene-widgets Д12); у цен — знаков `priceDigits` того же источника. */
	format?: SignalFormat;
	digits?: number;
	unit?: LocalText;
	/** Подписи состояний — для подстановок ({trend} → «рост» / «bull»). */
	states?: { id: string; title: LocalText }[];
	/** Поля данных события (add-stream-reactions). */
	data?: { id: string; title: LocalText; format?: SignalFormat }[];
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

/**
 * Дальний план тумана (add-chart-3d, «Туман: растворять»): `transparent` — объекты вдали теряют
 * непрозрачность, и сквозь них виден фон хозяина (любого вида) или слои сцены ниже; `color` —
 * красятся цветом тумана (как у образца).
 */
export type World3DFogFade = 'transparent' | 'color';

export type World3DFogV1 = {
	visible: boolean;
	/** Цвет тумана — для `fade: 'color'`; при `transparent` не участвует. */
	color: World3DColor;
	near: number;
	far: number;
	/** Мир без поля (сохранён до него) — `transparent`. */
	fade: World3DFogFade;
};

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
	fog: World3DFogV1;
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
/**
 * Версия сцены → линия «Сцены» (add-scene-widgets Д13): линия `0.2` читает v1 и v2, `0.1` — только v1. Машина
 * берёт линию по `scene.version`; сцена v2 на машине без `0.2` — отказ с причиной до эфира.
 */
export const STREAM_SCENE_LINES = { 1: '0.1', 2: '0.2' } as const;
export type StreamSceneVersion = keyof typeof STREAM_SCENE_LINES;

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

/** Пределы v2 — пределы v1 и сцена с плашками (add-scene-widgets Д13). */
export const STREAM_SCENE_LIMITS_V2 = {
	...STREAM_SCENE_LIMITS_V1,
	maxSceneBytes: 128 * 1024,
	/** Подписи плашки (`props.labels`): ключей и знаков в одном шаблоне. */
	maxBadgeLabels: 16,
	maxLabelLength: 200,
	/** Правила реакций (add-stream-reactions Д2, Д3): правил, действий в правиле, доп. условий (`and`), слоёв персонажа и баннера. */
	maxRules: 100,
	maxActionsPerRule: 8,
	maxRuleAnd: 3,
	maxCharacterLayers: 2,
	maxBannerLayers: 1,
} as const;

/** `#RRGGBB` или `#RRGGBBAA` — данные сцены, не оформление сайта. */
export type SceneColor = string;

export const SCENE_LAYER_TYPES = ['video', 'image', 'text', 'audio', 'plugin', 'camera'] as const;
export type SceneLayerType = (typeof SCENE_LAYER_TYPES)[number];
/** Типы слоя сцены v2 — типы v1 и `badge` (плашка, add-scene-widgets Д9). */
export const SCENE_LAYER_TYPES_V2 = [...SCENE_LAYER_TYPES, 'badge', 'character', 'banner'] as const;
export type SceneLayerTypeV2 = (typeof SCENE_LAYER_TYPES_V2)[number];

/** Общие поля слоя. `id` уникален в сцене; по нему `apply` сопоставляет слои и зерно случайности звука. */
export type SceneLayerBaseV1<T extends string, P> = {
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

/** Общие поля слоя v2 — те же, что у v1 (холст, пределы v1 и преобразование слоя не меняются). */
export type SceneLayerBaseV2<T extends SceneLayerTypeV2, P> = SceneLayerBaseV1<T, P>;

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
 * Шрифт текста. `family` — семейство из списка шрифтов сайта (редактор предлагает только его, решение
 * владельца 2026-12-22); файл семейства сайт подставляет сам ссылкой `site-font`, хозяин регистрирует его
 * семейством `family`. `ref` — поле карточки «Библиотеки» с файлами шрифтов (`.ttf` / `.otf` / `.woff2`) у
 * старых сцен: каждый файл поля регистрируется семейством = имя файла без расширения, `family` выбирает
 * одно; выбрать шрифт в списке — `ref` пропадает. Файла нет (семейство не из списка — системное), нет файла
 * с таким именем или файл не читается — запасной шрифт `family` (сайта, программы, системы) с предупреждением.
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
 * Подстановки данных в текстовом слое (сцена v2, add-scene-widgets Д12): есть `bind` — текст каждый такт проходит
 * подстановку `{имя}` / `{слой.имя}` по данным источника; нет — текст как есть (фигурные скобки в старых текстах
 * ничего не значат).
 */
export type SceneTextBindV2 = {
	/** id слоя-источника этой же сцены (сейчас — слой графика); нет — `{имя}` без слоя даёт предупреждение. */
	source?: string;
	/** Язык подписей состояний и чисел; нет — язык источника (`'en'`, как у образца). */
	lang?: 'en' | 'ru';
};
export type SceneTextPropsV2 = SceneTextPropsV1 & { bind?: SceneTextBindV2 };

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

// ── Плашка — встроенный тип слоя «Сцены» (сцена v2; add-scene-widgets Д9, Д10) ──

export const SCENE_BADGE_KINDS = ['pair', 'price', 'change', 'trend', 'heat', 'weather', 'live', 'countdown'] as const;
export type SceneBadgeKind = (typeof SCENE_BADGE_KINDS)[number];
export type SceneBadgeColorsV2 = {
	text: SceneColor;
	muted: SceneColor;
	up: SceneColor;
	down: SceneColor;
	hot: SceneColor;
	cold: SceneColor;
	warn: SceneColor;
	panel: SceneColor;
	border: SceneColor;
};
export type SceneBadgePropsV2 = {
	kind: SceneBadgeKind;
	/** id слоя-источника этой же сцены (сейчас — слой графика); нет — прочерки и предупреждение. */
	source?: string;
	/** Язык подписей по умолчанию и чисел: 'en' — как у образца, 'ru'. */
	lang: 'en' | 'ru';
	/** Свои тексты поверх подписей языка: ключ — из `badgeKinds` (Д11), значение — шаблон с подстановками (Д12). */
	labels?: Record<string, string>;
	/** Подписи; умолчание — 'sans-serif' без ref. */
	font: SceneFontV1;
	/** Цифры; нет — font. */
	numberFont?: SceneFontV1;
	/** Умолчания образца: up #22E3A1, down #FF4D61. */
	colors: SceneBadgeColorsV2;
	/** Подложка; null — без неё. */
	panel: { radius: number; padding: number; borderWidth: number } | null;
	align: 'left' | 'center' | 'right';
	/** Плавные смены, пульс, мигание точки LIVE. */
	animate: boolean;
	/** Часы плашки `live`, часы от UTC (0 — как у образца). */
	utcOffset?: number;
};
export type SceneBadgeLayerV2 = SceneLayerBaseV2<'badge', SceneBadgePropsV2>;
export type SceneTextLayerV2 = SceneLayerBaseV2<'text', SceneTextPropsV2>;

// ── Реакции (сцена v2, add-stream-reactions Д2–Д8, Д10, Д13) ──

/**
 * Звуковой слой v2 (Д6, Д11): как v1 и — перекрёстное сведение треков, тихие хвосты и приглушение, пока звучит
 * персонаж. Нет полей — как в v1 (стык без паузы, без приглушения): сцена подставляет умолчания `0 / true / 0,72`.
 */
export type SceneAudioPropsV2 = SceneAudioPropsV1 & {
	/** Следующий трек начинается за столько секунд до конца текущего (0 — как в v1; «Как в Den» — 3 с). */
	crossfadeSec?: number;
	/** Следующий трек начинается до начала тихого хвоста текущего (`media.tailSec` разбора файла). */
	useTails?: boolean;
	/** Приглушать этот слой (до доли 0…1), пока у видимого персонажа играет клип со звуком; `null` / нет — не приглушать. */
	duckForCharacter?: number | null;
};
export type SceneAudioLayerV2 = SceneLayerBaseV2<'audio', SceneAudioPropsV2>;

/** Баннер (Д5): рамка и стиль слоя; текст и цвет приходят действием правила. Умолчания — `SCENE_BANNER_DEFAULTS`. */
export type SceneBannerPropsV2 = {
	font: SceneFontV1;
	/** Кегль заголовка, px холста (образец: Anton 118). */
	titleSize: number;
	/** Кегль подписи, px холста (образец: 34). */
	subtitleSize: number;
	/** Свечение заголовка цветом события. */
	glow: boolean;
	/** Подпись заглавными. */
	uppercaseSubtitle: boolean;
	/** Появление (сдвиг и масштаб), секунд. */
	enterSec: number;
};
export const SCENE_BANNER_DEFAULTS: SceneBannerPropsV2 = { font: { family: 'sans-serif' }, titleSize: 118, subtitleSize: 34, glow: true, uppercaseSubtitle: true, enterSec: 0.35 };
export type SceneBannerLayerV2 = SceneLayerBaseV2<'banner', SceneBannerPropsV2>;

/**
 * Плеер персонажа — правила §6 образца настройками (Д8). Часть настроек можно не задавать — недостающее берётся из
 * `SCENE_CHARACTER_PLAYER_DEFAULTS`. Ключи состояний — ключи полей-видео карточки персонажа (все реакции — одна карточка,
 * поле = реакция/состояние, в поле несколько клипов; решение владельца 2026-12-22): действие правила называет состояние
 * этим ключом, плеер берёт клип только из файлов этого поля.
 */
export type SceneCharacterPlayerSettings = {
	/** Правило 1: клип — не текущий, из «давно не игравшей» половины (`freshHalf`) или просто случайный. */
	pick: 'freshHalf' | 'random';
	/** Правило 2: запасное состояние по цепочке, когда в поле нет клипа; последнее звено — базовое состояние слоя. */
	fallback: Record<string, string>;
	/** Правило 3: срочные состояния; спокойные; состояния, которые ничто не обрывает само себя (шок — шоком). */
	urgent: string[];
	calm: string[];
	noSelfInterrupt: string[];
	/** Правило 3: какие состояния обрывают перечисленные спустя `sec` (`tp` и `sl` обрывают `shock` после 1 с). */
	interruptAfter: Record<string, { states: string[]; sec: number }>;
	/** Правило 3: состояния, обрывающие всё, кроме реакций (вход). */
	cutsAllButReactions: string[];
	/** Правило 3: спокойную реакцию можно оборвать, только если она отыграла столько секунд. */
	minPlayedSec: number;
	/** Правило 4: слот ожидания — срочное ждёт `urgent` секунд, обычное `normal`; срочное вытесняет обычное. */
	pendingSec: { urgent: number; normal: number };
	/** Правило 5: заряд следующего клипа до конца текущего и склейка до конца текущего, секунд. */
	preArmSec: number;
	cutBeforeEndSec: number;
	/** Правило 6: «скучает» в состоянии — доля клипов скуки, через сколько и с какой долей поздняя скука, иное состояние. */
	mix: Record<string, { chance: number; lateSec: number; lateChance: number; otherwise: string }>;
	/** Правило 7: редкие состояния — из `from` состояния с шансом `chance` после `gapSec` секунд в нём. */
	rare: { from: string; state: string; chance: number; gapSec: number }[];
	/** Правило 8: «смотрит в камеру» (`cameraClips` слоя) не чаще раза в `cameraGapSec` секунд, кроме `cameraExempt`. */
	cameraGapSec: number;
	cameraExempt: string[];
	/** Правило 9: перерыв — раз в ~`everyMin` минут (× 1 ± `jitter`), `durationSec` секунд, «уходит → нет → возвращается»;
	 * `surpriseOn` — события-сигналы слоёв, после которых возвращается «удивлённым» (`backSurprised`); `onlyWhen` —
	 * только из этих состояний. */
	away: { everyMin: number; jitter: number; durationSec: number; out: string; loop: string; back: string; backSurprised: string; surpriseOn: SceneSignalRef[]; onlyWhen: string[] };
};
/** Умолчания плеера — таблица Д8 (правила §6 образца); `layer` у событий — подставляет слой. */
export const SCENE_CHARACTER_PLAYER_DEFAULTS: Omit<SceneCharacterPlayerSettings, 'away'> & { away: Omit<SceneCharacterPlayerSettings['away'], 'surpriseOn'> & { surpriseOn: string[] } } = {
	pick: 'freshHalf',
	fallback: { watch: 'idle', tense1: 'watch', tense2: 'tense1', sl: 'tense2', shock: 'sl', tp: 'winning', entry: 'think', sleepy: 'bored', bored: 'idle', rare_seated: 'rare', rare: 'idle', think: 'idle', winning: 'idle', rare_in_big: 'rare_in', rare_in: 'idle', rare_out: 'idle', away: 'idle' },
	urgent: ['tp', 'sl', 'shock'],
	calm: ['idle', 'bored', 'watch', 'sleepy'],
	noSelfInterrupt: ['shock'],
	interruptAfter: { tp: { states: ['shock'], sec: 1 }, sl: { states: ['shock'], sec: 1 } },
	cutsAllButReactions: ['entry'],
	minPlayedSec: 0.6,
	pendingSec: { urgent: 15, normal: 8 },
	preArmSec: 1.6,
	cutBeforeEndSec: 0.12,
	mix: { bored: { chance: 0.35, lateSec: 270, lateChance: 0.6, otherwise: 'idle' } },
	rare: [{ from: 'idle', state: 'rare', chance: 0.18, gapSec: 160 }, { from: 'watch', state: 'rare_seated', chance: 0.22, gapSec: 190 }],
	cameraGapSec: 120,
	cameraExempt: ['tp', 'sl', 'shock', 'winning', 'entry'],
	away: { everyMin: 22, jitter: 0.25, durationSec: 75, out: 'rare_out', loop: 'away', back: 'rare_in', backSurprised: 'rare_in_big', surpriseOn: ['pumpUp', 'pumpDown', 'bigCandle', 'breakout', 'breakdown', 'trendChange'], onlyWhen: ['idle'] },
};

/** Слой «Персонаж» (Д7): все реакции — одна карточка раздела «Персонажи», поле карточки = состояние (ключ), в поле несколько клипов. */
export type SceneCharacterPropsV2 = {
	/** Карточка персонажа (все состояния — её поля-видео). */
	card: { cardId: string };
	/** Ключи полей-видео карточки = состояния (только непустые поля); файлы — `library-card` с `field` = ключ. */
	states: string[];
	/** Состояние по умолчанию (`idle`). */
	base: string;
	/** Громкость клипа (× `gainDb` файла). */
	volume: number;
	/** Растушёвка краёв слоя, доли высоты: сверху и снизу (0 / 0,22). */
	feather: { top: number; bottom: number };
	/** Стоячие клипы — своя растушёвка сверху и снизу (`rare_out`, `rare_in`…). */
	featherByState?: Record<string, { top: number; bottom: number }>;
	/** Имена файлов карточки «смотрит в камеру» (правило 8; без него — правило не действует). */
	cameraClips?: string[];
	/** Настройки плеера (Д8); нет или часть — умолчания `SCENE_CHARACTER_PLAYER_DEFAULTS`. */
	player?: Partial<SceneCharacterPlayerSettings>;
};
export type SceneCharacterLayerV2 = SceneLayerBaseV2<'character', SceneCharacterPropsV2>;

/** Ссылка на сигнал: сигнал слоя (из каталога слоя: значение, состояние или событие) или встроенный сигнал сцены. */
export type SceneSignalRef = { layer: string; signal: string } | { scene: 'liveSec' | 'quietSec' | 'clockMin' | 'weekday' };
/** Условие по сигналу (Д3). */
export type SceneConditionV1 =
	/** Событие слоя, с отбором по данным (`dir: 'up'`). */
	| { op: 'event'; match?: Record<string, string | number> }
	/** Состояние равно одному из перечисленных. */
	| { op: 'state'; equals: string | string[] }
	/** Число с гистерезисом (`gt 70, hysteresis 5`: входит > 70, выходит < 65). */
	| { op: 'gt' | 'lt' | 'gte' | 'lte'; value: number; hysteresis?: number }
	| { op: 'between'; from: number; to: number; hysteresis?: number };
export type SceneTargetV1 = { layer: string; element?: string };
/** Эффект слоя по команде (`instance.act`, add-chart-3d Д14): вспышка, волна, частицы (направление — `dir`), толчок камеры. */
export type LayerEffect = 'flash' | 'shockwave' | 'particles' | 'cameraKick';
export type SceneActionV1 =
	| { type: 'banner'; title: string; subtitle?: string; color?: SceneColor | 'byDir' }
	/** Поле карточки «Звуки событий»: случайный файл, не тот же, что в прошлый раз. */
	| { type: 'sound'; src: LayerFileRef; volume: number }
	| { type: 'effect'; layer: string; effect: LayerEffect; at?: string; dir?: 'up' | 'down' | 'byEvent'; strength?: number; color?: SceneColor }
	/** Реакция (`sec`, у правила `once`) или состояние (`while`): ключ поля-видео карточки персонажа. */
	| { type: 'character'; layer: string; state: string; sec?: number }
	| { type: 'visible'; target: SceneTargetV1; visible: boolean; sec?: number }
	| { type: 'style'; layer: string; style: SceneStyleRefV1 }
	| { type: 'text'; layer: string; text: string; sec?: number }
	/** Приглушить музыку до доли `level` на `sec` секунд. */
	| { type: 'duck'; level: number; sec: number }
	/** Переключить сцену: показать блок (среди переключаемых — только его); формат блоков — add-scene-composition. */
	| { type: 'block'; block: string; transition?: { kind: 'fade' | 'cut'; sec: number }; sec?: number };
export type SceneRuleV1 = {
	id: string;
	name: string;
	enabled: boolean;
	when: SceneSignalRef & { cond: SceneConditionV1 };
	/** Дополнительные условия (не события), до `STREAM_SCENE_LIMITS_V2.maxRuleAnd`. */
	and?: (SceneSignalRef & { cond: Exclude<SceneConditionV1, { op: 'event' }> })[];
	/** `once` — по фронту / событию; `while` — пока условие верно (длительное). */
	mode: 'once' | 'while';
	/** Условие верно столько секунд подряд, прежде чем сработать. */
	holdSec?: number;
	cooldownSec: number;
	/** Больше — раньше (при равенстве — порядок в списке). */
	priority: number;
	/** Срочное: не ждёт общей паузы, баннер срочный. */
	urgent: boolean;
	actions: SceneActionV1[];
};
/** Реакции сцены (Д3): умолчания — `SCENE_REACTIONS_DEFAULTS`. */
export type SceneReactionsV1 = {
	/** Сигналы после старта эфира / прогона не объявляются столько секунд (8). */
	warmupSec: number;
	/** Общая пауза между сработавшими правилами (срочные не ждут). */
	globalCooldownSec: number;
	/** Общая громкость звуков событий (0,55). */
	sfxVolume: number;
	banners: { max: number; showSec: number; gapSec: number };
	/** Пояс для `clockMin` и `{scene.clock}` (3). */
	utcOffset: number;
	/** Подписи состояний в тексте с привязкой и баннерах. */
	lang: 'ru' | 'en';
	rules: SceneRuleV1[];
};
export const SCENE_REACTIONS_DEFAULTS: Omit<SceneReactionsV1, 'rules'> = { warmupSec: 8, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en' };
/** Запись журнала сработавших правил (`SceneInstance.journal`, Д13). */
export type SceneJournalEntry = { t: number; ruleId: string; data?: Record<string, number | string>; actions: string[] };

/**
 * Каталог видов плашек — именованный экспорт `scene.js` `badgeKinds` (Д11): по нему редактор сайта строит меню
 * «+ Слой → Плашка» и поля свойств; новый вид не требует правки сайта.
 */
export type SceneBadgeKindInfo = {
	kind: SceneBadgeKind;
	title: LocalText;
	/** Расчётный размер плашки, пиксели холста: в него вид вписывается без искажения. */
	size: { w: number; h: number };
	align: 'left' | 'center' | 'right';
	/** Подписи вида: ключ (для `props.labels`), название, тексты по умолчанию EN и RU (шаблоны с подстановками). */
	labels: { key: string; title: LocalText; en: string; ru: string }[];
	/** Какие ключи цветов вида вид читает. */
	colors: (keyof SceneBadgeColorsV2)[];
	/** id данных каталога, которые вид читает. */
	uses: string[];
};

/** Слои сцены v2: слои v1 (текст — с `bind`, звук — с сведением и приглушением), плашка, персонаж и баннер (реакции). */
export type SceneLayerV2 =
	| SceneVideoLayerV1
	| SceneImageLayerV1
	| SceneTextLayerV2
	| SceneAudioLayerV2
	| ScenePluginLayerV1
	| SceneCameraLayerV1
	| SceneBadgeLayerV2
	| SceneCharacterLayerV2
	| SceneBannerLayerV2;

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
	/**
	 * Шрифты кадра вне текстовых слоёв — поля стиля слоёв плагинов вида `font` (решение владельца
	 * 2026-12-22): ссылки `site-font`, которые «Сцена» регистрирует у хозяина до первого кадра (`ready()` ждёт);
	 * те же файлы едут машине с задачей. Нет поля — как раньше.
	 */
	fonts?: LayerFileRef[];
};

/**
 * Сцена v2 (add-scene-widgets Д13) = v1 + слой `badge` + `text.bind`. Пишется, только если сцена пользуется ими;
 * читается линией «Сцены» `0.2` (строго: незнакомый тип слоя, вид плашки или ключ верхнего уровня — отказ с
 * причиной). Холст, пределы v1 и преобразование слоя — те же.
 */
export type StreamSceneV2 = {
	version: 2;
	canvas: { width: number; height: number; fps: number };
	layers: SceneLayerV2[];
	/** Шрифты кадра вне текстовых слоёв — как у v1 (текст, у которого есть `bind`; плашки — `font`, `numberFont`). */
	fonts?: LayerFileRef[];
	/**
	 * Реакции (add-stream-reactions Д2): правила и их настройки. Та же линия «Сцены» `0.2`; сборка `0.2` без правил
	 * получает сцену с `reactions` — отказ с причиной (строгий разбор), а не молчаливый пропуск. Сборка этой линии
	 * (`add-scene-widgets`) правил ещё не знает — до группы 4.2 такие сцены отклоняет.
	 */
	reactions?: SceneReactionsV1;
};
/** Сцена любой версии: принимает «Сцена» `0.2`, `SceneInit.scene`, `apply`, задача эфира. */
export type StreamScene = StreamSceneV1 | StreamSceneV2;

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
	/** Разбор файла сайтом при загрузке и признак упаковленной прозрачности (add-stream-reactions Д10, Д12). */
	media?: SceneMediaInfo;
};

/**
 * Разбор файла с сайта (Д10): громкость до −14 LUFS (`gainDb`, нет разбора — 0), тихий хвост (`tailSec`), прозрачность и
 * наличие звука — меряет сайт при загрузке; `packedAlpha` ставит хозяин машины после перевода клипа (Д12, Б): кадр —
 * цвет слева, маска справа.
 */
export type SceneMediaInfo = { gainDb?: number; tailSec?: number; alpha?: boolean; hasAudio?: boolean; packedAlpha?: boolean };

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

/** Файл поля по ссылке для слоя: адрес и имя файла (по имени находятся `.bin` и текстуры, названные в `.gltf`). */
export type SceneFileItem = { name: string; url: string };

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
	/**
	 * Зарегистрировать как `FontFace` файлы шрифта по ссылке (ждёт `load()`): у карточки — все файлы поля,
	 * семейство = имя файла без расширения; у шрифта сайта — файл семейства ПОД именем `family` ссылки
	 * (тексту нужно обычное начертание).
	 */
	loadFonts: (ref: LayerFileRef) => Promise<SceneFontsResult>;
	/** Сеть хозяина: у программы — через Rust, без CORS. */
	fetch: LayerEnv['fetch'];
	/** `layer.js` плагина этой линии из того же набора, что сама «Сцена». */
	layer: (id: string, line: string) => Promise<LayerModuleExports>;
	/**
	 * Часть сборки плагина слоя из того же набора, что `layer(id, line)` (add-chart-3d Д4): `<имя>.part.js`
	 * из `files.parts` этой сборки, один модуль на имя; части нет — отказ. Нет у хозяина — слой рисует без неё
	 * (сообщением). «Сцена» передаёт слою как `LayerEnv.loadPart`.
	 */
	layerPart?: (id: string, line: string, name: string) => Promise<Readonly<Record<string, unknown>>>;
	/**
	 * Файлы поля по ссылке для слоя (объекты мира, add-chart-3d Д15): все файлы поля по порядку с именами, у
	 * файла папки — один; ничего нет — `[]`. «Сцена» передаёт слою как `LayerEnv.files`.
	 */
	files?: (ref: LayerFileRef) => Promise<SceneFileItem[]>;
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
	apply: (scene: StreamScene, cards: SceneCards) => Promise<{ ok: true } | { ok: false; reason: string }>;
	/**
	 * Последние данные источников сцены (add-scene-widgets Д3): по `id` слоя-источника — что отдал его `signals(frame)`
	 * на последнем такте. Читает редактор сайта (значения рядом с выбором источника); эфир его не зовёт. У линии без
	 * опроса (`0.1`) метода нет.
	 */
	signals?: () => Record<string, LayerSignals>;
	/**
	 * Витрина (add-stream-reactions Д13): выполнить действия правила сейчас, как будто оно сработало — разогрев, паузы и
	 * условия не проверяются, баннер идёт срочным; данные — переданные или подставные. Только превью сайта.
	 */
	trigger?: (ruleId: string, data?: Record<string, number | string>) => void;
	/** Журнал сработавших правил с начала (до 2000 записей) — итог прогона для сайта. */
	journal?: () => SceneJournalEntry[];
	dispose: () => void;
};

export type SceneInit = {
	canvas: HTMLCanvasElement | OffscreenCanvas;
	scene: StreamScene;
	cards: SceneCards;
	host: SceneHost;
	/** Прогон на истории (Д13): слои графика — роликом за период (время такта), правила — по времени ролика; только превью сайта. */
	replay?: { from: number; to: number; speed: number };
};

/**
 * `export default` файла `scene.js`. Отказ — версия сцены не 1 и не 2, видимый слой `camera`, а в v2 — незнакомый
 * тип слоя, вид плашки или ключ верхнего уровня. Загрузка идёт в фоне: кадры до `ready()` рисуют то, что загружено.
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
	/** Сцена любой версии (`StreamSceneV1` | `StreamSceneV2`); линия «Сцены» — по `scene.version` (`STREAM_SCENE_LINES`). */
	scene: StreamScene;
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
