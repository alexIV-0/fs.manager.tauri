import { useEffect, useMemo, useState } from 'react';
import { commands, unwrap } from '@/Utils/specta';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { cn } from '@kit/ui/cn';
import { Command, CommandInput, CommandItem, CommandList } from '@kit/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@kit/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Slider } from '@kit/ui/slider';
import { ChevronDown, RotateCcw, Search, Trash2 } from 'lucide-react';
import { appSettings_client } from '@/Store/Settings/appSettings_client';
import { pathPattern_store, typeOfNodes_store } from '@/Store/MainWin/pathPattern_store';
import { usePostingAvailable } from '@/PROCESSING/autoPost/usePostingAvailable';
import { useWorkerAvailable } from '@/PROCESSING/remoteWorker/useWorkerAvailable';
import { readUiScale, UI_SCALE_DEFAULT, UI_SCALE_LIMITS, writeUiScale, type UiScale } from '@/Utils/uiScale';
import MySettingRow, { SettingHint } from './settings/MySettingRow';
import MyAutocomplete from '@/MAIN_WIN/Universal/MyAutocomplete';
import { filePathNamePattern } from '@/NODE_WIN/utils/searchTypes';
import { COLOR_TYPE_EXCLUDED, COLOR_TYPE_REQUIRES_EXECUTABLE, RESOURCE_POOL_DEFAULT_LIMITS } from '@/types/appSettings';

// Короткие подсказки по ресурсным пулам (вариант A — фиксированный набор).
const POOL_HINTS: Record<string, string> = {
	local: 'Тяжёлое локальное / программы-единоличники: After Effects, Moho, whisper. 1 = одно за раз.',
	online: 'Облачные ИИ (отправил запрос — ждёшь ответ). Локальных ресурсов почти не жрут.',
	ffmpeg: 'ffmpeg / ffprobe — средняя нагрузка.',
	helpers: 'Лёгкое внутреннее: поиск, копирование, spy и т.п.',
};
import type { AppSettings, AppSettingsPatch } from '@/types/appSettings';
import { FIND_TIME_PATTERN, formatStamp, makeRunStamp } from '@kit/utils/timeStamp';

const CUSTOM_FOLDER = 'Custom Folder...';

// Пустая строка в настройке = пояс машины; в выпадашке ей нужна видимая подпись.
const MACHINE_TZ = '— пояс этой машины —';

// Подстраховка на случай, если движок не отдаёт полный список поясов
// (`Intl.supportedValuesOf` появился не сразу). Набор — по местам, где реально
// стоят машины, плюс UTC.
const FALLBACK_ZONES = [
	'UTC',
	'Europe/Moscow',
	'Europe/Kaliningrad',
	'Europe/Belgrade',
	'Europe/Berlin',
	'Europe/London',
	'Asia/Tbilisi',
	'Asia/Yerevan',
	'Asia/Almaty',
	'Asia/Dubai',
	'Asia/Bangkok',
	'Asia/Yekaterinburg',
	'Asia/Novosibirsk',
	'Asia/Vladivostok',
	'America/New_York',
	'America/Los_Angeles',
];

function listTimeZones(): string[] {
	const supported = (Intl as any).supportedValuesOf;
	if (typeof supported === 'function') {
		try {
			return supported.call(Intl, 'timeZone') as string[];
		} catch {
			/* падаем на запасной список */
		}
	}
	return FALLBACK_ZONES;
}

// Смещение пояса на сейчас, в виде «+3», «+5:30», «0». Считается один раз при открытии
// вкладки: летнее время сдвинет его, но для поиска и подписи это неважно.
function zoneOffset(zone: string): string {
	try {
		const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
			.formatToParts(new Date())
			.find((p) => p.type === 'timeZoneName')?.value;
		const m = part?.match(/GMT([+-]\d{1,2}(?::\d{2})?)?/);
		return m ? (m[1] ?? '0') : '';
	} catch {
		return '';
	}
}

// Русские имена городов, где реально стоят машины, — чтобы поиск находил «москва»,
// а не только «moscow». Полный перевод ~400 поясов не нужен: остальное ищется латиницей
// или смещением.
const ZONE_RU: Record<string, string> = {
	'Europe/Moscow': 'москва',
	'Europe/Kaliningrad': 'калининград',
	'Europe/Samara': 'самара',
	'Europe/Volgograd': 'волгоград',
	'Europe/Minsk': 'минск',
	'Europe/Kyiv': 'киев',
	'Europe/Kiev': 'киев',
	'Europe/Belgrade': 'белград',
	'Europe/Berlin': 'берлин',
	'Europe/London': 'лондон',
	'Europe/Paris': 'париж',
	'Europe/Istanbul': 'стамбул',
	'Europe/Riga': 'рига',
	'Europe/Vilnius': 'вильнюс',
	'Europe/Tallinn': 'таллин',
	'Europe/Warsaw': 'варшава',
	'Europe/Prague': 'прага',
	'Asia/Tbilisi': 'тбилиси',
	'Asia/Yerevan': 'ереван',
	'Asia/Baku': 'баку',
	'Asia/Almaty': 'алматы',
	'Asia/Tashkent': 'ташкент',
	'Asia/Bishkek': 'бишкек',
	'Asia/Dubai': 'дубай',
	'Asia/Bangkok': 'бангкок',
	'Asia/Yekaterinburg': 'екатеринбург',
	'Asia/Omsk': 'омск',
	'Asia/Novosibirsk': 'новосибирск',
	'Asia/Krasnoyarsk': 'красноярск',
	'Asia/Irkutsk': 'иркутск',
	'Asia/Yakutsk': 'якутск',
	'Asia/Vladivostok': 'владивосток',
	'Asia/Magadan': 'магадан',
	'Asia/Kamchatka': 'камчатка',
	'Asia/Shanghai': 'шанхай пекин',
	'Asia/Tokyo': 'токио',
	'America/New_York': 'нью-йорк',
	'America/Los_Angeles': 'лос-анджелес',
	'UTC': 'утс гринвич',
};

interface TzOption {
	zone: string; // '' — пояс машины
	label: string;
	offset: string;
	haystack: string; // всё, по чему ищем, в нижнем регистре
}

function buildTzOptions(): TzOption[] {
	const machine: TzOption = { zone: '', label: MACHINE_TZ, offset: '', haystack: 'пояс этой машины локальный' };
	return [
		machine,
		...listTimeZones().map((zone) => {
			const offset = zoneOffset(zone);
			const haystack = [zone.toLowerCase().replace(/_/g, ' '), ZONE_RU[zone] ?? '', offset ? `utc${offset} gmt${offset}` : ''].join(' ');
			return { zone, label: zone, offset, haystack };
		}),
	];
}

// Поиск: по имени пояса (с пробелами вместо «_»), по русскому имени города и по
// смещению («+3», «utc+3», «gmt-5»). Слова запроса — через AND.
function filterTz(options: TzOption[], query: string): TzOption[] {
	const words = query.toLowerCase().replace(/_/g, ' ').trim().split(/\s+/).filter(Boolean);
	if (!words.length) return options;
	return options.filter((o) =>
		words.every((w) => {
			// Голое смещение («+3», «-5», «3») сверяем точно, иначе «+3» нашло бы «+3:30».
			const off = w.replace(/^(utc|gmt)/, '');
			if (/^[+-]?\d{1,2}(:\d{2})?$/.test(off)) {
				const norm = off === '0' || off === '+0' || off === '-0' ? '0' : /^\d/.test(off) ? `+${off}` : off;
				return o.offset === norm;
			}
			return o.haystack.includes(w);
		}),
	);
}

// Глубокий мердж по одному уровню — соответствует тому, что делает main-сторона
// в patchAppSettings. Использовать только для AppSettingsPatch.
function mergePatch(prev: AppSettings, p: AppSettingsPatch): AppSettings {
	const next = { ...prev } as AppSettings;
	for (const key of Object.keys(p) as Array<keyof AppSettingsPatch>) {
		const val = (p as any)[key];
		if (val && typeof val === 'object' && !Array.isArray(val)) {
			(next as any)[key] = { ...((prev as any)[key] ?? {}), ...val };
		} else {
			(next as any)[key] = val;
		}
	}
	return next;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<div className='mb-4 border-b border-border/60 pb-3'>
			<div className='mb-1.5 text-[0.95rem] font-semibold uppercase tracking-[0.5px] text-primary'>{title}</div>
			<div className='flex flex-col'>{children}</div>
		</div>
	);
}

// Выбор часового пояса: поле со значением, по клику — список с поиском
// (по городу, по-русски и латиницей, и по смещению — filterTz).
function TzPicker({
	options,
	value,
	onChange,
	width,
}: {
	options: TzOption[];
	value: TzOption;
	onChange: (v: TzOption | null) => void;
	width: number;
}) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const filtered = useMemo(() => filterTz(options, query), [options, query]);

	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (!next) setQuery('');
			}}
		>
			<PopoverTrigger asChild>
				<button
					type='button'
					className='flex h-6 min-w-0 items-center gap-1 border-b border-input text-left text-sm text-ws-2 outline-none hover:border-ws-3 focus-visible:border-ring'
					style={{ width }}
				>
					<Search size={14} className='shrink-0 opacity-50' />
					<span className='min-w-0 flex-1 truncate'>{value.label}</span>
					<ChevronDown size={14} className='shrink-0 opacity-50' />
				</button>
			</PopoverTrigger>
			<PopoverContent align='end' className='w-auto min-w-[var(--radix-popover-trigger-width)] max-w-[22rem] p-0'>
				<Command shouldFilter={false} loop defaultValue={value.zone || MACHINE_TZ}>
					<CommandInput value={query} onValueChange={setQuery} placeholder='город или +3' className='h-9' />
					<CommandList className='max-h-72'>
						{filtered.length === 0 ? (
							<div className='px-3 py-2 text-sm text-muted-foreground'>не найдено</div>
						) : (
							filtered.map((o) => (
								<CommandItem
									key={o.zone || MACHINE_TZ}
									value={o.zone || MACHINE_TZ}
									onSelect={() => {
										onChange(o);
										setOpen(false);
										setQuery('');
									}}
									className={cn(
										"data-[selected='true']:bg-ws-select/35 data-[selected=true]:text-foreground",
										o.zone === value.zone && 'bg-ws-select/15',
									)}
								>
									<span className='min-w-0 flex-1 truncate'>{o.label}</span>
									{o.offset && <span className='ml-2 shrink-0 text-[0.8rem] text-ws-4'>UTC{o.offset === '0' ? '' : o.offset}</span>}
								</CommandItem>
							))
						)}
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

// ============ ВИД ============
// Размер шрифта, скругления и отступы (openspec/changes/move-program-ui-to-tailwind, design §2).
// Мимо черновика настроек: значения живут в localStorage (src/Utils/uiScale.ts), а не в
// settings.json, — применяются сразу при каждом движении ползунка, кнопка «Сохранить» их не касается.
// Остальные окна программы получают правку событием `storage`.
const UI_SCALE_ROWS: Array<{ key: keyof UiScale; label: string; tooltip: string }> = [
	{
		key: 'font',
		label: 'Размер шрифта',
		tooltip: 'Весь текст во всех окнах программы. Вместе с текстом растут размеры, заданные от него. Если что-то перестало помещаться — уменьшите шрифт или нажмите «Сбросить».',
	},
	{ key: 'radius', label: 'Скругления', tooltip: 'Скругление углов у кнопок, полей и панелей. 0% — прямые углы.' },
	{ key: 'space', label: 'Отступы', tooltip: 'Внутренние отступы и промежутки между элементами.' },
];

const UI_SCALE_KEYS = Object.keys(UI_SCALE_DEFAULT) as Array<keyof UiScale>;

function ViewSection() {
	const [scale, setScale] = useState<UiScale>(readUiScale);

	const apply = (next: UiScale) => {
		setScale(next);
		writeUiScale(next);
	};

	const isDefault = UI_SCALE_KEYS.every((key) => scale[key] === UI_SCALE_DEFAULT[key]);

	return (
		<Section title='Вид'>
			{UI_SCALE_ROWS.map(({ key, label, tooltip }) => {
				const { min, max, step } = UI_SCALE_LIMITS[key];
				return (
					<MySettingRow
						key={key}
						label={label}
						tooltip={tooltip}
						type='custom'
						valueWidth={230}
						unit={`${Math.round(scale[key] * 100)}%`}
						node={
							<Slider
								aria-label={label}
								value={[scale[key]]}
								min={min}
								max={max}
								step={step}
								onValueChange={([v]) => apply({ ...scale, [key]: v })}
								className='py-1'
							/>
						}
					/>
				);
			})}
			<div className='mt-2 flex items-center gap-3'>
				<Button
					variant='outline'
					size='sm'
					disabled={isDefault}
					onClick={() => apply({ ...UI_SCALE_DEFAULT })}
					className='h-7 gap-1.5 px-2.5 text-[0.8125rem] [&_svg]:size-3.5'
				>
					<RotateCcw />
					Сбросить
				</Button>
				<span className='text-xs text-ws-4'>Меняется сразу во всех открытых окнах и сохраняется между запусками.</span>
			</div>
		</Section>
	);
}

interface TabMainProps {
	// Черновик настроек, поднят в OptionsPopover. Все правки идут в draft локально,
	// фактическое сохранение в файл происходит при закрытии модалки кликом вне (commit).
	// Esc закрывает без commit'а — изменения отбрасываются.
	draft: AppSettings;
	setDraft: React.Dispatch<React.SetStateAction<AppSettings>>;
}

export default function TabMain({ draft, setDraft }: TabMainProps) {
	// Алиас, чтобы не править все обращения по JSX.
	const settings = draft;
	// Локальный patch — мутирует только draft, в стор/IPC ничего не уходит до commit'а.
	const patch = (p: AppSettingsPatch): Promise<void> => {
		setDraft((prev) => mergePatch(prev, p));
		return Promise.resolve();
	};
	// ColorTypes остаются через стор напрямую — отдельный файл, отдельная логика,
	// клик-действия (добавить/удалить тип) применяются сразу.
	const { colorTypes, loaded, load, rescanColorTypes, setColorTypes, removeColorType } = appSettings_client();

	// Секцию «Постинг» показываем только когда есть плагин-источник finder + хотя бы один постер.
	const postingReady = usePostingAvailable();
	// Секцию «Воркер» — только при установленном плагине очереди.
	const workerReady = useWorkerAvailable();

	const nodeTypes = typeOfNodes_store((s) => s.patternStore);
	const nodeTypesAdd = typeOfNodes_store((s) => s.addPatternElement);
	const nodeTypesRemove = typeOfNodes_store((s) => s.removePatternElement);

	// Маски, доступные для вкомпоновки в путь архива.
	// Плюс триггер Custom Folder... для выбора произвольной папки.
	const pathPatterns = pathPattern_store((s) => s.patternStore);
	// Системные маски (filePathNamePattern) имеют приоритет над пользовательскими паттернами.
	// Дедупликация по имени убирает дубли когда пользователь случайно добавил $projectName.
	const archiveOptions = useMemo(() => {
		const seen = new Set<string>();
		// $projectPathGD — корень самого проекта: позволяет писать статистику внутрь
		// проекта (options/__stat/...), а не в одно общее место. Резолвится в db_analytics.rs.
		const out: string[] = [CUSTOM_FOLDER, '$projectPathGD'];
		seen.add('$projectPathGD');
		for (const name of filePathNamePattern) {
			if (seen.has(name)) continue;
			seen.add(name);
			out.push(name);
		}
		for (const p of pathPatterns) {
			if (seen.has(p.name)) continue;
			seen.add(p.name);
			out.push(p.name);
		}
		if (!seen.has('#historyValue(pathBD)')) out.push('#historyValue(pathBD)');
		return out;
	}, [pathPatterns]);

	const [newTypeName, setNewTypeName] = useState('');

	// Пути исполняемых файлов — для отображения статуса в строках ресурсного пула.
	// Структура: [{ id, name, path: string[] }]. Нас интересует path[0] — первый путь.
	const [execPaths, setExecPaths] = useState<Record<string, string>>({});

	useEffect(() => {
		if (!loaded) load();
	}, [loaded, load]);

	useEffect(() => {
		commands
			.programPathsGet()
			.then((r) => {
				const raw: unknown = unwrap(r);
				const map: Record<string, string> = {};
				if (Array.isArray(raw)) {
					for (const entry of raw) {
						const id = (entry as any)?.id ?? (entry as any)?.name ?? '';
						const p = Array.isArray((entry as any)?.path) ? (entry as any).path[0] : (entry as any)?.path;
						if (id && typeof p === 'string') map[id] = p;
					}
				}
				setExecPaths(map);
			})
			.catch(() => {});
	}, []);

	// Мерджим colorTypes (из main-файла) с typeOfNodes_store (renderer).
	// Исключаем ffplay и другие нежелательные типы.
	const mergedTypes = useMemo(() => {
		const excluded = new Set(COLOR_TYPE_EXCLUDED);
		const byName = new Map(
			colorTypes.types
				.filter((t) => !excluded.has(t.name))
				.map((t) => [t.name, { ...t }]),
		);
		for (const nt of nodeTypes) {
			if (!byName.has(nt.name) && !excluded.has(nt.name)) {
				byName.set(nt.name, { name: nt.name, defaultLimit: 1, orphan: true });
			}
		}
		const arr = Array.from(byName.values());
		arr.sort((a, b) => {
			if (a.orphan !== b.orphan) return a.orphan ? 1 : -1;
			return a.name.localeCompare(b.name);
		});
		return arr;
	}, [colorTypes.types, nodeTypes]);

	const updatePoolLimit = (name: string, limit: number) => {
		patch({ resourcePools: { ...settings.resourcePools, [name]: Math.max(1, limit) } });
	};

	const addNewType = async () => {
		const name = newTypeName.trim();
		if (!name) return;
		if (mergedTypes.some((t) => t.name === name)) {
			setNewTypeName('');
			return;
		}
		// 1) Main-сайд: colorTypes.json
		const next = {
			...colorTypes,
			types: [...colorTypes.types, { name, defaultLimit: 1, orphan: true }],
		};
		await setColorTypes(next);
		// 2) Renderer: typeOfNodes_store (чтобы тип появился во вкладке Nodes)
		if (!nodeTypes.some((n) => n.name === name)) {
			nodeTypesAdd(name, [], undefined);
		}
		setNewTypeName('');
	};

	const deleteType = async (name: string) => {
		// 1) Удаляем из colorTypes.json
		await removeColorType(name);
		// 2) Чистим лимит
		if (settings.resourcePools[name] !== undefined) {
			const pools = { ...settings.resourcePools };
			delete pools[name];
			await patch({ resourcePools: pools });
		}
		// 3) Удаляем из typeOfNodes_store (по id)
		const entry = nodeTypes.find((n) => n.name === name);
		if (entry) nodeTypesRemove(entry.id);
	};

	// ================== Templates ==================
	const [templates, setTemplates] = useState<Array<{ id: string; label: string }>>([]);

	useEffect(() => {
		window.templates
			.list()
			.then(setTemplates)
			.catch(() => {});
	}, []);

	// ================== Storage helpers ==================
	const handleArchivePathChange = async (index: number, value: string[]) => {
		let next = value;
		if (value.includes(CUSTOM_FOLDER)) {
			try {
				const res = unwrap(await commands.selectFolders({ multiSelect: false }));
				const picked = Array.isArray(res) ? res[0] : res;
				next = value.map((v) => (v === CUSTOM_FOLDER ? picked : v)).filter((v): v is string => typeof v === 'string' && v.length > 0);
			} catch {
				next = value.filter((v) => v !== CUSTOM_FOLDER);
			}
		}
		const updated = [...settings.storage.localArchives];
		updated[index] = { ...updated[index], path: next };
		patch({ storage: { localArchives: updated } });
	};

	const handleAddArchive = () => {
		const updated = [...settings.storage.localArchives];
		updated.push({
			enabled: true,
			path: [],
			templateId: templates[0]?.id ?? 'local-archive',
		});
		patch({ storage: { localArchives: updated } });
	};

	const handleRemoveArchive = (index: number) => {
		const updated = settings.storage.localArchives.filter((_, i) => i !== index);
		patch({ storage: { localArchives: updated } });
	};

	const handleArchiveChange = (index: number, field: 'enabled' | 'templateId', value: unknown) => {
		const updated = [...settings.storage.localArchives];
		if (field === 'enabled') {
			updated[index] = { ...updated[index], enabled: value as boolean };
		} else if (field === 'templateId') {
			updated[index] = { ...updated[index], templateId: value as string };
		}
		patch({ storage: { localArchives: updated } });
	};

	// Пояса грузим один раз: `supportedValuesOf` отдаёт ~400 строк.
	const tzOptions = useMemo(buildTzOptions, []);
	const tzValue = useMemo(() => {
		const zone = settings.time?.zone ?? '';
		return tzOptions.find((o) => o.zone === zone) ?? { zone, label: zone, offset: '', haystack: zone.toLowerCase() };
	}, [tzOptions, settings.time?.zone]);

	// Живое превью метки прогона в выбранном поясе — чтобы выбор проверялся глазами,
	// а не следующим витком обработки. Тикаем раз в 20 с: в метке есть минуты.
	const [tzTick, setTzTick] = useState(0);
	useEffect(() => {
		const id = setInterval(() => setTzTick((n) => n + 1), 20_000);
		return () => clearInterval(id);
	}, []);
	const tzPreview = useMemo(
		() => formatStamp(FIND_TIME_PATTERN, makeRunStamp(Date.now(), settings.time?.zone ?? '')),
		[settings.time?.zone, tzTick],
	);

	return (
		<div>
			{/* ============ ОСНОВНЫЕ ============ */}
			<Section title='Основные'>
				<MySettingRow
					label='Максимальное кол-во одновременно запущенных процессов'
					tooltip='Сколько items обрабатывается параллельно в рамках одной сессии. Применяется при старте сканирования.'
					type='number'
					value={settings.processing.maxParallel}
					onChange={(v) => patch({ processing: { maxParallel: v } })}
					min={1}
				/>
				<MySettingRow
					label='Авто-удаление старых папок'
					tooltip='Поддиректории рабочей папки старше указанного числа дней удаляются bottom-up после каждого скана. 0 — выключено.'
					type='number'
					value={settings.cleanup.retentionDays ?? 0}
					// Округляем: Rust принимает только целые дни, дробь молча выключала бы чистку.
					onChange={(v) => patch({ cleanup: { retentionDays: v > 0 ? Math.round(v) : null } })}
					unit='дней'
				/>
				<MySettingRow
					label='Авто-отключение проектов'
					tooltip='Если папка OUT проекта не модифицировалась более указанного числа дней, проект автоматически отключается (чекбокс снимается). Если в главной папке не остаётся включённых проектов — она тоже отключается. 0 — выключено.'
					type='number'
					value={settings.cleanup.autoDisableDays ?? 0}
					onChange={(v) => patch({ cleanup: { autoDisableDays: v > 0 ? v : null } })}
					unit='дней'
				/>
				<MySettingRow
					label='Часовой пояс имён'
					tooltip='В этом поясе печатаются ВСЕ временные маски в именах файлов и папок ($YYYY, $MM, $DD, $HH, $mm, $ss, $findTime) — на любой машине, где бы она ни стояла. Без него имена зависят от пояса исполнителя, и одна партия ложится в разные папки прогона. Формат имён не меняется, только цифры.'
					type='custom'
					valueWidth={230}
					unit={tzPreview}
					unitWidth={120}
					node={
						<TzPicker
							options={tzOptions}
							value={tzValue}
							onChange={(v) => patch({ time: { zone: v?.zone ?? '' } })}
							width={230}
						/>
					}
				/>
				<MySettingRow
					label='Размер буфера логов'
					tooltip='Сколько записей хранится в памяти для окна логов. При переполнении старые вытесняются.'
					type='number'
					value={settings.logging.bufferSize}
					onChange={(v) => patch({ logging: { bufferSize: v } })}
					unit='записей'
					min={100}
				/>
				<MySettingRow
					label='Хранение архива логов'
					tooltip='Завершённые обработки сохраняются в файлы за день (logs/ГГГГ-ММ-ДД.jsonl) и доступны во вкладке «Архив» окна логов. Файлы старше указанного числа дней удаляются после каждого скана. 0 — не удалять.'
					type='number'
					value={settings.logs?.retentionDays ?? 2}
					onChange={(v) => patch({ logs: { retentionDays: Math.max(0, v) } })}
					unit='дней'
				/>
			</Section>

			{/* ============ ВИД ============ */}
			<ViewSection />

			{/* ============ ИНТЕРФЕЙС ============ */}
				<Section title='Интерфейс'>
					<div className='flex items-center gap-2'>
						<Checkbox
							id='settings-show-hints'
							checked={settings.ui?.showHints ?? false}
							onCheckedChange={(checked) => patch({ ui: { showHints: checked === true } })}
							className='m-1'
						/>
						<label htmlFor='settings-show-hints' className='cursor-pointer text-[0.9rem] text-ws-2'>
							Показывать подсказки к фильтрам
						</label>
						<SettingHint text='Включает короткие пояснения к фильтрам/настройкам (видео и аудио). Тексты подсказок подключаются постепенно.' />
					</div>
				</Section>

				{/* ============ РАСПИСАНИЕ СКАНИРОВАНИЯ ============ */}
			<Section title='Расписание сканирования'>
				<MySettingRow
					label='Максимальное ожидание между сканами'
					tooltip='Идеальный интервал между стартами сканов. Если предыдущий скан был быстрым — следующий начнётся через это время. Допустимо дробное (например, 0.5 = 30 сек).'
					type='number'
					value={settings.scanSchedule.maxScanWaitMin}
					onChange={(v) => patch({ scanSchedule: { maxScanWaitMin: v } })}
					unit='мин'
					min={0}
				/>
				<MySettingRow
					label='Минимальное ожидание между сканами'
					tooltip='Floor для случая, когда сам скан длился дольше maxScanWait — следующий запустится через этот интервал, а не моментально. Допустимо дробное.'
					type='number'
					value={settings.scanSchedule.minScanWaitMin}
					onChange={(v) => patch({ scanSchedule: { minScanWaitMin: v } })}
					unit='мин'
					min={0}
				/>
				<MySettingRow
					label='Задержка между папками внутри скана'
					tooltip='Пауза между обработкой соседних папок внутри одного скана. Снижает пиковую нагрузку на диск.'
					type='number'
					value={settings.scanSchedule.foldersDelayMs}
					onChange={(v) => patch({ scanSchedule: { foldersDelayMs: v } })}
					unit='мс'
				/>
			</Section>

			{/* ============ ПОСТИНГ ============ */}
			{postingReady && (
				<Section title='Постинг'>
					<MySettingRow
						label='Интервал обхода папок (постинг)'
						tooltip='Как часто отдельный процесс автопостинга обходит папки в поисках материала. Это НЕ интервал самой публикации (тот задаётся в ноде постинга на каждую папку). Допустимо дробное (0.5 = 30 сек).'
						type='number'
						value={settings.posting?.scanWaitMin ?? 0.5}
						onChange={(v) => patch({ posting: { scanWaitMin: v } })}
						unit='мин'
						min={0}
					/>
				</Section>
			)}

			{/* ============ ВОРКЕР ============ */}
			{workerReady && (
				<Section title='Воркер'>
					<MySettingRow
						label='Частота опроса очереди'
						tooltip='Пока очередь сайта пуста, воркер спрашивает её раз в указанное число секунд. Меньше — задача подхватывается быстрее, но каждая машина парка чаще дёргает сайт. Во время выполнения задачи не опрашивает. Применяется со следующего запроса, минимум 2 с.'
						type='number'
						value={settings.worker?.pollSec ?? 10}
						onChange={(v) => patch({ worker: { pollSec: Math.max(2, v) } })}
						unit='сек'
						min={2}
					/>
				</Section>
			)}

			{/* ============ РЕСУРСНЫЕ ПУЛЫ ============ */}
			<Section title='Ресурсные пулы'>
				<p className='mb-2 text-[0.82rem] text-ws-4'>
					Лимиты одновременных шагов по классу ресурса. Применяются при старте обработки.
					Плагин попадает в пул по полю resourcePool в манифесте (или по дефолту своего colorType).
				</p>
				{Object.keys(RESOURCE_POOL_DEFAULT_LIMITS).map((pool) => (
					<MySettingRow
						key={pool}
						label={pool}
						tooltip={POOL_HINTS[pool]}
						type='number'
						value={settings.resourcePools[pool] ?? RESOURCE_POOL_DEFAULT_LIMITS[pool]}
						onChange={(v) => updatePoolLimit(pool, v)}
						min={1}
					/>
				))}
			</Section>

			{/* ============ ЛОКАЛЬНЫЙ АРХИВ ============ */}
			<Section title='Локальный архив'>
				<p className='mb-2 text-[0.82rem] text-ws-4'>
					Статистика по каждому обработанному файлу всегда пишется в сам проект —
					options/_stats/$YYYY.$MM.jsonl, настраивать это не нужно и отключить нельзя: из этих
					файлов статистику читает сайт. Здесь задаются ДОПОЛНИТЕЛЬНЫЕ архивы: сводки по дням,
					месяцам, проектам и свой JSONL в отдельной папке.
				</p>
				{settings.storage.localArchives.map((archive, idx) => (
					<div key={idx} className='mb-3 flex items-center gap-2'>
						<Checkbox
							checked={archive.enabled}
							onCheckedChange={(checked) => handleArchiveChange(idx, 'enabled', checked === true)}
							className='m-1'
						/>
						<div className='min-w-[260px] flex-1'>
							<MyAutocomplete
								options={archiveOptions}
								value={archive.path}
								multiSelect={true}
								allowDuplicates={false}
								optionsOnly={false}
								onChange={(v) => handleArchivePathChange(idx, v)}
							/>
						</div>
						<Select
							value={templates.some((t) => t.id === archive.templateId) ? archive.templateId : ''}
							onValueChange={(v) => handleArchiveChange(idx, 'templateId', v)}
						>
							<SelectTrigger className='h-8 w-[200px] text-[0.9rem]'>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{templates.map((t) => (
									<SelectItem key={t.id} value={t.id}>
										{t.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Button
							variant='ghost'
							size='icon'
							onClick={() => handleRemoveArchive(idx)}
							className='h-7 w-7 text-ws-3 hover:bg-ws-hover hover:text-ws-1'
						>
							<Trash2 size={16} />
						</Button>
					</div>
				))}
				<div className='flex flex-row items-center'>
					<Button variant='outline' size='sm' onClick={handleAddArchive} className='mt-2 h-7 flex-grow text-[0.8125rem]'>
						+ Добавить архив
					</Button>
					<SettingHint text='Динамический список локальных архивов. Каждый архив имеет чекбокс (включить/выключить), маску пути и шаблон сохранения. Нажмите «+ Добавить архив» для новой записи.' />
				</div>
			</Section>
		</div>
	);
}
