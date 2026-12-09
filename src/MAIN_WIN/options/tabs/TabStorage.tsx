// Настройки облачного хранилища.
//
// Здесь и только здесь задаётся то, без чего к живому бэкенду не подключиться:
// адрес сайта и machine token. Всё остальное — политика кэша — имеет разумные
// значения по умолчанию, и большинству их трогать не надо.

import { Check, CircleAlert, CloudOff, FlaskConical, FolderOpen, Loader2, Plus, Trash2, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { ConnectionConfig } from '@/bindings';
import { Badge } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { NumberInput } from '@kit/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { storage_store } from '@/Store/MainWin/storage_store';
import { commands, unwrap } from '@/Utils/specta';

/** Варианты «сколько держать локальную копию». 0 — никогда не удалять. */
const KEEP_OPTIONS = [
	{ v: 2, label: '2 часа' },
	{ v: 4, label: '4 часа' },
	{ v: 8, label: '8 часов' },
	{ v: 24, label: 'сутки' },
	{ v: 48, label: 'двое суток' },
	{ v: 168, label: '7 дней' },
	{ v: 0, label: 'никогда не удалять' },
];

const EMPTY: ConnectionConfig = {
	baseUrl: '',
	token: '',
	mirrorRoot: '',
	keepHours: 4,
	maxMirrorGb: 100,
	hotPatterns: ['options/*.json'],
	// Режимом распоряжается подключение, интерфейс его не задаёт.
	demo: false,
};

/**
 * Слить сохранённый конфиг с дефолтами.
 *
 * Простой `{ ...EMPTY, ...data }` не годится: в файле незаданные поля лежат как
 * `null`, а `null` в спреде **перебивает** дефолт. Из-за этого список «всегда
 * горячих» рисовался пустым, хотя вытеснение применяло дефолтную маску
 * `options/*.json` (в Rust есть `hot_patterns_or_default`) — интерфейс показывал
 * не то, что происходит на самом деле. То же било по «Хранить копию» и «Предел
 * зеркала»: на экране 4 ч и 100 ГБ, в конфиге `null`.
 */
function withDefaults(data: ConnectionConfig): ConnectionConfig {
	return {
		...EMPTY,
		...data,
		keepHours: data.keepHours ?? EMPTY.keepHours,
		maxMirrorGb: data.maxMirrorGb ?? EMPTY.maxMirrorGb,
		hotPatterns: data.hotPatterns ?? EMPTY.hotPatterns,
	};
}

/** Подпись над полем и пояснение под ним — вместо меток и подсказок MUI-поля. */
function Field({
	id,
	label,
	helper,
	className,
	children,
}: {
	id?: string;
	label?: string;
	helper?: string;
	className?: string;
	children: ReactNode;
}) {
	return (
		<div className={cn('flex flex-col gap-1', className)}>
			{label && (
				<Label htmlFor={id} className='text-xs font-normal text-muted-foreground'>
					{label}
				</Label>
			)}
			{children}
			{helper && <p className='text-xs text-ws-4'>{helper}</p>}
		</div>
	);
}

/** Плашка-сообщение вместо `Alert`: ошибка, предупреждение или справка (без значка). */
function Notice({ tone, children }: { tone: 'error' | 'warning' | 'info'; children: ReactNode }) {
	const Icon = tone === 'error' ? CircleAlert : tone === 'warning' ? TriangleAlert : null;
	return (
		<div
			role='alert'
			className={cn(
				'flex items-start gap-3 rounded-md px-4 py-1.5 text-sm',
				tone === 'error' && 'bg-destructive/10 text-destructive',
				tone === 'warning' && 'bg-warning/10 text-warning',
				tone === 'info' && 'bg-info/10 text-info',
			)}
		>
			{Icon && <Icon size={18} strokeWidth={1.5} className='mt-0.5 shrink-0' />}
			<div className='min-w-0 flex-1'>{children}</div>
		</div>
	);
}

/** Кнопка-значок: без заливки, подсветка при наведении. */
const ICON_BUTTON = 'h-8 w-8 shrink-0 rounded-full hover:bg-ws-hover hover:text-foreground [&_svg]:size-auto';

export default function TabStorage() {
	const { status, busy, error, connect, connectMock, disconnect, refreshStatus } = storage_store();
	const [cfg, setCfg] = useState<ConnectionConfig>(EMPTY);
	const [saved, setSaved] = useState(false);
	const [mirrorBytes, setMirrorBytes] = useState<number | null>(null);
	const [evicting, setEvicting] = useState(false);
	// Автосохранение: правка ниже кнопки «Сохранить» иначе теряется молча — человек
	// редактирует маски в конце вкладки и закрывает окно, а кнопка осталась выше, в
	// секции «Подключение». Первый рендер и загрузку конфига пропускаем, иначе
	// автосейв запишет дефолты поверх сохранённого.
	const loaded = useRef(false);
	const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		void (async () => {
			const r = await commands.storageGetConfig();
			if (r.status === 'ok') setCfg(withDefaults(r.data));
			void refreshStatus();
			const mb = await commands.storageMirrorBytes();
			if (mb.status === 'ok') setMirrorBytes(mb.data);
			loaded.current = true;
		})();
	}, [refreshStatus]);

	/** Правка, которую ещё не записали. Нужна, чтобы дописать её при закрытии вкладки. */
	const pending = useRef<ConnectionConfig | null>(null);

	const save = async (next?: ConnectionConfig) => {
		const body = next ?? pending.current ?? cfg;
		pending.current = null;
		const r = await commands.storageSetConfig(body);
		if (r.status === 'ok') {
			// Токен возвращается замаскированным — иначе следующее сохранение
			// затёрло бы настоящее значение маской.
			setCfg(withDefaults(r.data));
			setSaved(true);
		}
	};

	const patch = (p: Partial<ConnectionConfig>) => {
		setCfg((c) => {
			const next = { ...c, ...p };
			if (loaded.current) {
				pending.current = next;
				if (saveTimer.current) clearTimeout(saveTimer.current);
				saveTimer.current = setTimeout(() => void save(next), 600);
			}
			return next;
		});
		setSaved(false);
	};

	// Закрыли вкладку, пока тикал дебаунс — правку всё равно записываем. Просто
	// снять таймер значило бы потерять её, то есть оставить ровно тот баг, который
	// автосохранение и лечит.
	useEffect(() => {
		return () => {
			if (saveTimer.current) clearTimeout(saveTimer.current);
			const last = pending.current;
			if (last) void commands.storageSetConfig(last);
		};
	}, []);

	const pickMirror = async () => {
		const picked = unwrap(await commands.selectFolders({ multiSelect: false }));
		if (Array.isArray(picked) && picked[0]) patch({ mirrorRoot: picked[0] });
	};

	const runEviction = async () => {
		setEvicting(true);
		try {
			const r = await commands.storageRunEviction(null);
			if (r.status === 'ok') {
				const mb = await commands.storageMirrorBytes();
				if (mb.status === 'ok') setMirrorBytes(mb.data);
			}
		} finally {
			setEvicting(false);
		}
	};

	const gb = mirrorBytes === null ? null : (mirrorBytes / 1024 ** 3).toFixed(2);

	return (
		<div className='flex max-w-[720px] flex-col gap-4 p-4'>
			{/* ── Состояние ─────────────────────────────────────────────────── */}
			<div className='flex items-center gap-2'>
				{status.connected ? (
					<Badge
						variant='outline'
						className={cn(
							'gap-1 font-normal',
							status.mock ? 'border-warning/60 text-warning' : 'border-success/60 text-success',
						)}
					>
						{status.mock ? <FlaskConical size={13} /> : <Check size={13} />}
						{status.mock ? 'демо-данные' : 'подключено'}
					</Badge>
				) : (
					<Badge variant='outline' className='gap-1 font-normal'>
						<CloudOff size={13} />
						не подключено
					</Badge>
				)}
				{status.connected && !status.mock && <span className='text-xs text-ws-4'>{status.baseUrl}</span>}
			</div>

			{/* Две разные беды. `lastError` — «подключились, но бэкенд ответил плохо»
			    (клиент поднят, работаем по индексу). `error` — сама команда упала, то
			    есть подключения не случилось совсем. Второе не показывалось нигде, и
			    нажатие на «Демо» выглядело как полное бездействие. */}
			{error && <Notice tone='error'>{error}</Notice>}
			{status.lastError && <Notice tone='warning'>{status.lastError}</Notice>}

			{/* Слежка за зеркалом — то, из чего заливка узнаёт о файлах, положенных
			    руками. Если она не поднялась, программа продолжает работать, но такие
			    файлы находятся редким полным обходом (до 10 минут), а не за секунды.
			    Молча это оставлять нельзя: «почему файл не залился сразу» иначе
			    неотлаживаемо. Результаты пайплайна от слежки не зависят — про них
			    раннер сообщает явно. */}
			{status.connected && !status.watching && (
				<Notice tone='warning'>
					Слежка за папкой зеркала не поднялась. Файлы, положенные вручную, будут находиться полным
					обходом раз в 10 минут. Результаты обработки заливаются как обычно.
				</Notice>
			)}
			{status.connected && status.pendingUploads > 0 && (
				<span className='text-xs text-ws-4'>В очереди на заливку: {status.pendingUploads}</span>
			)}

			{/* Что умеет бэкенд. Показываем честно: недоступные операции гасятся в
			    интерфейсе по этим же флагам, и человек должен понимать почему. */}
			{status.connected && (
				<div className='flex flex-wrap gap-1'>
					{(
						[
							['переименование', status.caps.rename],
							['копирование', status.caps.copy],
							['multipart', status.caps.multipart],
							['клиенты', status.caps.clients],
							['расшаривание', status.caps.sharing],
						] as const
					).map(([label, on]) => (
						<Badge
							key={label}
							variant='outline'
							className={cn('h-5 gap-1 px-2 py-0 text-[0.625rem] font-normal', on ? 'opacity-90' : 'opacity-40')}
						>
							{on ? <Check size={11} /> : <X size={11} />}
							{label}
						</Badge>
					))}
				</div>
			)}

			<Separator />

			{/* ── Подключение ───────────────────────────────────────────────── */}
			<p className='text-sm font-medium'>Подключение</p>

			<Field id='storage-base-url' label='Адрес сайта' helper='Путь /api/storage/v1 добавляется автоматически'>
				<Input
					id='storage-base-url'
					className='h-9'
					placeholder='https://hub.example.com'
					value={cfg.baseUrl}
					onChange={(e) => patch({ baseUrl: e.target.value })}
				/>
			</Field>

			<Field
				id='storage-token'
				label='Токен команды или админский'
				helper='Токен команды — в консоли команды (Машины), админский — в админке сайта (Удалённый доступ)'
			>
				<Input
					id='storage-token'
					className='h-9'
					type='password'
					value={cfg.token}
					onChange={(e) => patch({ token: e.target.value })}
				/>
			</Field>

			<Field
				id='storage-mirror-root'
				label='Папка зеркала'
				helper='Единственная папка, за которой следит клиент. Рабочая папка обработки настраивается отдельно и сюда не относится'
			>
				<div className='flex items-center gap-2'>
					<Input
						id='storage-mirror-root'
						className='h-9 flex-1'
						value={cfg.mirrorRoot}
						onChange={(e) => patch({ mirrorRoot: e.target.value })}
					/>
					<Button variant='ghost' size='icon' className={cn(ICON_BUTTON, 'h-10 w-10 rounded-md text-primary')} onClick={() => void pickMirror()}>
						<FolderOpen size={16} strokeWidth={1} />
					</Button>
				</div>
			</Field>

			<div className='flex items-center gap-2'>
				<Button variant='outline' size='sm' onClick={() => void save()}>
					Сохранить
				</Button>
				<Button size='sm' className='[&_svg]:size-3' onClick={() => void connect()} disabled={busy || !cfg.baseUrl}>
					{busy && <Loader2 className='animate-spin' />}
					Подключить
				</Button>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant='ghost' size='sm' className='text-primary' onClick={() => void connectMock()} disabled={busy}>
							Демо
						</Button>
					</TooltipTrigger>
					<TooltipContent side='bottom' className='text-xs'>
						Локальные демо-данные без бэкенда: дерево, скачивание, заливка
					</TooltipContent>
				</Tooltip>
				{/* Выйти из демо иначе было нельзя: режим запоминается и поднимается при
				    запуске, а живого бэкенда может ещё не быть. */}
				{status.connected && (
					<Tooltip>
						<TooltipTrigger asChild>
							<Button variant='ghost' size='sm' onClick={() => void disconnect()} disabled={busy}>
								Отключить
							</Button>
						</TooltipTrigger>
						<TooltipContent side='bottom' className='text-xs'>
							Отключить хранилище. Скачанные файлы останутся на диске
						</TooltipContent>
					</Tooltip>
				)}
				{saved && <span className='text-xs text-success'>сохранено</span>}
			</div>

			{/* Всё, что ниже, — политика уже подключённого хранилища. Пока подключения
			    нет, эти настройки не на что применить, а вот с толку сбивают: человек
			    правит маски и предел зеркала, не понимая, почему ничего не происходит.
			    Поэтому нижняя половина вкладки существует только при подключении. */}
			{status.connected && (
				<>
					<Separator />

					{/* ── Кэш ───────────────────────────────────────────────── */}
					<p className='text-sm font-medium'>Локальные копии</p>

					<div className='flex items-start gap-2'>
						<Field id='storage-keep-hours' label='Хранить копию' className='min-w-[12.5rem]'>
							<Select
								value={String(cfg.keepHours ?? 4)}
								onValueChange={(v) => patch({ keepHours: Number(v) })}
							>
								<SelectTrigger id='storage-keep-hours' className='h-9'>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{KEEP_OPTIONS.map((o) => (
										<SelectItem key={o.v} value={String(o.v)}>
											{o.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>

						<Field
							id='storage-max-mirror'
							label='Предел зеркала, ГБ'
							helper='Аварийный клапан поверх времени'
							className='w-[11.25rem]'
						>
							<NumberInput
								id='storage-max-mirror'
								className='h-9'
								allowEmpty={false}
								value={cfg.maxMirrorGb ?? 100}
								onChange={(v) => patch({ maxMirrorGb: v ?? 0 })}
							/>
						</Field>
					</div>

					<Notice tone='info'>
						<span className='text-xs'>
							Два правила не отключаются настройками: <b>незалитое</b> и <b>запиненное</b> не удаляются никогда.
							Файл, которого ещё нет в облаке, — единственная копия.
						</span>
					</Notice>

					<div className='flex items-center gap-2'>
						<span className='text-xs text-muted-foreground'>Занято локально: {gb === null ? '—' : `${gb} ГБ`}</span>
						<Button
							variant='ghost'
							size='sm'
							className='text-primary [&_svg]:size-3'
							onClick={() => void runEviction()}
							disabled={evicting}
						>
							{evicting && <Loader2 className='animate-spin' />}
							Освободить сейчас
						</Button>
					</div>

					<Separator />

					{/* ── Всегда горячие ────────────────────────────────────────────── */}
					<p className='text-sm font-medium'>Всегда горячие файлы</p>
					<Notice tone='info'>
						<div className='text-xs'>
							Эти файлы не удаляются по таймеру и всегда доступны мгновенно. Указывай{' '}
							<b>мелкие файлы, которые читаются часто</b> — настройки и сайдкары. Видео сюда добавлять не нужно:
							они займут диск и не дадут его освободить.
							<br />
							Маски пишутся от корня проекта: <code>options/*.json</code>, <code>IN/*.txt</code>. Маска без
							слэша (<code>*.aep</code>) ловит файл на любой глубине.
						</div>
					</Notice>
					<div className='flex flex-col gap-1'>
						{(cfg.hotPatterns ?? []).map((p, i) => (
							<div key={i} className='flex items-center gap-1'>
								<Input
									className='h-8 flex-1 font-mono text-xs md:text-xs'
									value={p}
									placeholder='options/*.json'
									onChange={(e) => {
										const next = [...(cfg.hotPatterns ?? [])];
										next[i] = e.target.value;
										patch({ hotPatterns: next });
									}}
								/>
								<Button
									variant='ghost'
									size='icon'
									className={ICON_BUTTON}
									onClick={() => patch({ hotPatterns: (cfg.hotPatterns ?? []).filter((_, j) => j !== i) })}
								>
									<Trash2 size={13} strokeWidth={1} />
								</Button>
							</div>
						))}
						<Button
							variant='ghost'
							size='sm'
							className='self-start text-primary [&_svg]:size-auto'
							onClick={() => patch({ hotPatterns: [...(cfg.hotPatterns ?? []), ''] })}
						>
							<Plus size={13} strokeWidth={1} />
							маска
						</Button>
						<p className='text-[0.625rem] text-ws-4'>
							Пустой список означает значение по умолчанию — <code>options/*.json</code>. Сайдкары
							должны оставаться горячими: их читает поиск по всем проектам.
						</p>
					</div>
				</>
			)}
		</div>
	);
}
