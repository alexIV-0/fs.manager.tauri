import { COLOR_TYPE_LABEL } from '@kit/plugin/contract';

// Общие типы настроек — используются и в main, и в renderer.

export interface ProcessingSettings {
	maxParallel: number;
}

export interface ScanScheduleSettings {
	// Минимальная пауза между циклами сканирования (минуты, можно дробное).
	// Если предыдущий скан занял больше maxScanWaitMin — следующий запустится через этот интервал.
	minScanWaitMin: number;
	// Максимальная пауза между циклами сканирования (минуты, можно дробное).
	// Идеальный интервал между стартами сканов.
	maxScanWaitMin: number;
	// Задержка между папками внутри одного скана.
	foldersDelayMs: number;
}

// Расписание ОТДЕЛЬНОГО процесса автопостинга (своя кнопка/часы, независим от обработки).
// scanWaitMin — как часто драйвер постинга обходит папки в поисках материала (НЕ интервал
// самого поста; тот задаётся пер-нодой/пер-папкой). По принципу scanSchedule обработки.
export interface PostingSettings {
	scanWaitMin: number;
}

// Режим воркера (очередь сайта). pollSec — пауза между запросами, пока очередь пуста.
export interface WorkerSettings {
	pollSec: number;
}

export interface LocalArchiveEntry {
	enabled: boolean;
	// Сегменты пути: литеральные папки + $-маски, например
	// ["$localFolder", "archive", "$YYYY", "$projectName"].
	// Расширение добавляется шаблоном автоматически (.jsonl для local-archive, .json для stats).
	path: string[];
	// id шаблона (из registry)
	templateId: string;
}

export interface StorageSettings {
	localArchives: LocalArchiveEntry[]; // массив для поддержки нескольких архивов
}

export interface CleanupSettings {
	retentionDays: number | null;
	// Авто-отключение проектов: если папка OUT не модифицировалась более N дней,
	// проект автоматически отключается (чекбокс снимается).
	autoDisableDays: number | null;
}

export interface LoggingSettings {
	bufferSize: number;
}

export interface LogsArchiveSettings {
	// Сколько дней хранить архивные лог-файлы (logs/YYYY-MM-DD.jsonl). 0 — не удалять.
	retentionDays: number;
}

// Опорный часовой пояс: в нём печатаются ВСЕ временные маски имён
// ($YYYY/$MM/$DD/$HH/$mm/$ss, $curMonthStr, $findTime) — независимо от того, в каком
// поясе стоит машина-исполнитель. Пустая строка = пояс машины (поведение до появления
// настройки). Механика — `src/Utils/timeStamp.ts`.
export interface TimeSettings {
	// IANA-имя пояса, например 'Europe/Moscow'. '' — пояс машины.
	zone: string;
}

export interface UiSettings {
	// Показывать короткие подсказки (tooltips) к фильтрам/настройкам.
	// Тексты подсказок подключаются позже — флаг заводим заранее как инфраструктуру.
	showHints: boolean;
}

export interface AppSettings {
	version: number;
	processing: ProcessingSettings;
	scanSchedule: ScanScheduleSettings;
	// Может отсутствовать в старых сохранённых настройках — читать как `posting?.scanWaitMin ?? <деф>`.
	posting?: PostingSettings;
	// Может отсутствовать в старых сохранённых настройках — читать как `worker?.pollSec ?? <деф>`.
	worker?: WorkerSettings;
	resourcePools: Record<string, number>;
	storage: StorageSettings;
	cleanup: CleanupSettings;
	logging: LoggingSettings;
	logs: LogsArchiveSettings;
	ui: UiSettings;
	// Может отсутствовать в старых сохранённых настройках — читать как `time?.zone ?? ''`.
	time?: TimeSettings;
}

export type AppSettingsPatch = {
	[K in keyof Omit<AppSettings, 'version'>]?: Partial<AppSettings[K]>;
};

// ====== ColorTypes ======
export interface ColorTypeEntry {
	name: string;
	defaultLimit: number;
	orphan: boolean;
}

export interface ColorTypesFile {
	version: number;
	types: ColorTypeEntry[];
	lastScannedAt: string | null;
}

// ====== Archive templates ======
// Шаблоны теперь загружаются динамически из registry (electron/main/templates/registry.ts)
// через API window.templates.list()

export const APP_SETTINGS_VERSION = 1;
export const COLOR_TYPES_VERSION = 1;
export const FALLBACK_POOL_LIMIT = 10;

export const COLOR_TYPE_DEFAULT_LIMITS: Record<string, number> = {
	afterEffect: 1,
	moho: 1,
	ffmpeg: 2,
	ffprobe: 4,
	ai: 1,
	helpers: 10,
	main: 5,
	posting: 5,
};

// ── Ресурсные пулы (по КЛАССУ ресурса, не по цвету ноды) ─────────────────────────
// Пул определяет, сколько шагов этого класса идут параллельно. Цвет ноды (colorType)
// — отдельная ось, на пул больше не влияет напрямую.
export const RESOURCE_POOL_DEFAULT_LIMITS: Record<string, number> = {
	local: 1,    // тяжёлое локальное / единоличники: afterEffect, moho, whisper. 1 = одно за раз.
	online: 5,   // облачные ИИ (отправил-жди, локальных ресурсов ~0).
	ffmpeg: 2,   // ffmpeg/ffprobe — средняя нагрузка.
	helpers: 10, // лёгкое внутреннее: поиск, копирование, spy, saveOnGD и т.п.
};

// Дефолтный пул по colorType (для плагинов БЕЗ явного manifest.resourcePool).
// Покрывает все известные цвета → серой зоны нет, новые ноды цвета X идут в свой пул.
export const COLORTYPE_TO_POOL: Record<string, string> = {
	afterEffect: 'local',
	moho:        'local',
	ai:          'online',
	ffmpeg:      'ffmpeg',
	ffprobe:     'ffmpeg',
	helpers:     'helpers',
	main:        'helpers',
	posting:     'online',
};

// Куда падают ноды без явного пула и с неизвестным colorType — безопасный (НЕ безлимитный) пул.
export const FALLBACK_POOL = 'helpers';

// Типы, требующие исполняемый файл (путь в programPaths.json; ключ пути = colorType).
// Показываем статус в UI ресурсных пулов. Какие это типы — решает договор плагина
// (`COLOR_TYPE_LABEL`, add-machine-passport): та же таблица даёт метки паспорта машины.
export const COLOR_TYPE_REQUIRES_EXECUTABLE: Record<string, string> = Object.fromEntries(
	Object.keys(COLOR_TYPE_LABEL).map((colorType) => [colorType, colorType]),
);

// Системные типы — всегда присутствуют после rescan, ffplay исключён.
export const COLOR_TYPE_SYSTEM: string[] = ['afterEffect', 'moho', 'ffmpeg', 'ffprobe', 'ai', 'helpers', 'main', 'posting'];
export const COLOR_TYPE_EXCLUDED: string[] = ['ffplay'];

export const DEFAULT_APP_SETTINGS: AppSettings = {
	version: APP_SETTINGS_VERSION,
	processing: {
		maxParallel: 3,
	},
	scanSchedule: {
		minScanWaitMin: 3,
		maxScanWaitMin: 15,
		foldersDelayMs: 200,
	},
	posting: {
		scanWaitMin: 0.5, // 30 c — как часто драйвер постинга обходит папки за материалом
	},
	worker: {
		pollSec: 10, // как часто воркер спрашивает сайт, пока очередь пуста
	},
	resourcePools: {},
	storage: {
		// Пусто намеренно: архив статистики В ПАПКУ ПРОЕКТА
		// (`options/_stats/$YYYY.$MM.jsonl`) больше не настройка — он пишется всегда,
		// см. `PROJECT_STATS_SEGMENTS` в `src-tauri/src/commands/db_analytics.rs`.
		// Здесь живут только ДОПОЛНИТЕЛЬНЫЕ архивы, заведённые человеком.
		// Держать синхронно с default_app_settings() в src-tauri/.../settings_commands.rs.
		localArchives: [],
	},
	cleanup: {
		retentionDays: null,
		autoDisableDays: null,
	},
	logging: {
		bufferSize: 5000,
	},
	time: {
		zone: '', // '' — пояс машины; студийный пояс выставляется в настройках
	},
	logs: {
		retentionDays: 2,
	},
	ui: {
		showHints: false,
	},
};

export const DEFAULT_COLOR_TYPES: ColorTypesFile = {
	version: COLOR_TYPES_VERSION,
	types: [],
	lastScannedAt: null,
};
