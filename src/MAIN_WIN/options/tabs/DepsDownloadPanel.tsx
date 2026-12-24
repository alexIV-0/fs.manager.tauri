// Авто-загрузка зависимостей в Settings → Paths.
//
// Чисто аддитивно к ручному выбору: скачивает ffmpeg/ffprobe и whisper-модели и
// подключает их в ТЕ ЖЕ сторы, что и ручной пикер:
//   • ffmpeg/ffprobe → programPathPattern_store (programPaths.json → resolve_program_path)
//   • папка моделей  → folderPath_store(whisper) (её сканирует #whisperModels и плагин)
// Пользователь в любой момент может переопределить путь вручную.

import { folderPath_store, programPathPattern_store } from '@/Store/MainWin/pathPattern_store';
import { commands, unwrap } from '@/Utils/specta';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { NumberInput } from '@kit/ui/number-input';
import { Switch } from '@kit/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { listen } from '@tauri-apps/api/event';
import { CheckCircle2, Download, FolderInput, Loader2, Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FfmpegInstallResult, FfmpegStatus, TtsEngineStatus, TtsModel, WhisperModel } from '@/bindings';

// ── Событие прогресса от Rust (deps_commands.rs emit_progress) ──────────────────
type DepsProgress = {
	id: string; // "ffmpeg" | имя файла модели
	phase: 'download' | 'extract' | 'verify' | 'done' | 'error' | 'cancelled';
	text: string;
	downloaded: number;
	total: number | null;
	percent: number;
};

// ── Оформление ──────────────────────────────────────────────────────────────────
const OUTLINE_BUTTON = 'h-8 gap-1.5 border-primary/70 px-3 text-[0.8125rem] text-ws-1';
const LINK_BUTTON = 'h-7 gap-1 px-2 text-xs font-medium text-primary hover:bg-primary/10 hover:text-primary [&_svg]:size-3.5';
const ICON_BUTTON = 'h-auto w-auto text-ws-3 hover:bg-transparent hover:text-ws-1 active:scale-100 [&_svg]:size-auto';
const FIELD_INPUT = 'h-8 px-0 text-xs md:text-xs';

/** Полоса хода: `value` — проценты; `null` — ход неизвестен (полоса пульсирует). */
function ProgressBar({ value, className }: { value: number | null; className?: string }) {
	return (
		<div className={cn('w-full overflow-hidden rounded-full bg-secondary', className)}>
			<div
				className={cn('h-full rounded-full bg-primary transition-[width]', value === null && 'w-full animate-pulse opacity-60')}
				style={value === null ? undefined : { width: `${Math.min(100, Math.max(0, value))}%` }}
			/>
		</div>
	);
}

/** Поле с мелкой подписью над ним (вместо поля с плавающей меткой). */
function LabeledField({ label, width, children }: { label: string; width: number; children: React.ReactNode }) {
	return (
		<label className='flex flex-col gap-0.5' style={{ width }}>
			<span className='text-[0.6875rem] text-ws-4'>{label}</span>
			{children}
		</label>
	);
}

/** Привязывает путь к записи стора по имени (ffmpeg/ffprobe/whisper). */
function connectPath(store: typeof programPathPattern_store | typeof folderPath_store, name: string, path: string) {
	const st = store.getState();
	const entry = st.patternStore.find((e) => e.name === name);
	if (entry) st.updatePatternElementPath(entry.id, [path]);
}

// ── Общее для загрузок (openspec/changes/fix-deps-downloads) ────────────────────
const CANCELLED_TEXT = 'скачивание остановлено';
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isCancelledError = (e: unknown) => errorText(e) === CANCELLED_TEXT;
const isAlreadyDownloadingError = (e: unknown) => errorText(e).includes('уже идёт');

/** Активные загрузки из реестра Rust — чтобы восстановить прогресс после переоткрытия настроек. */
async function fetchActiveDownloads(): Promise<DepsProgress[]> {
	try {
		return (await commands.depsDownloadsActive()) as DepsProgress[];
	} catch {
		return [];
	}
}

type FinishedPhase = 'done' | 'error' | 'cancelled';
const isFinishedPhase = (p: DepsProgress) => p.phase === 'done' || p.phase === 'error' || p.phase === 'cancelled';

/**
 * Состояние одной загрузки по `id`: активность и последний прогресс.
 * При монтировании восстанавливает активную загрузку из реестра Rust
 * (закрыли/открыли настройки — прогресс и кнопка остановки на месте).
 */
function useDepsDownload(id: string, onFinished?: (p: DepsProgress) => void) {
	const [active, setActive] = useState(false);
	const [progress, setProgress] = useState<DepsProgress | null>(null);
	const finishedRef = useRef(onFinished);
	finishedRef.current = onFinished;

	useEffect(() => {
		let alive = true;
		void fetchActiveDownloads().then((list) => {
			if (!alive) return;
			const hit = list.find((d) => d.id === id);
			if (hit && !isFinishedPhase(hit)) {
				setActive(true);
				setProgress(hit);
			}
		});
		const un = listen<DepsProgress>('deps-progress', (e) => {
			const p = e.payload;
			if (p.id !== id) return;
			setProgress(p);
			if (isFinishedPhase(p)) {
				setActive(false);
				finishedRef.current?.(p);
			}
		});
		return () => {
			alive = false;
			un.then((f) => f()).catch(() => {});
		};
	}, [id]);

	// Повторный запуск той же загрузки Rust отклоняет («уже идёт») — вместо красной
	// ошибки подхватываем активную загрузку из реестра.
	const syncActive = async () => {
		const hit = (await fetchActiveDownloads()).find((d) => d.id === id);
		if (hit && !isFinishedPhase(hit)) {
			setActive(true);
			setProgress(hit);
			return true;
		}
		return false;
	};

	return { active, setActive, progress, setProgress, syncActive };
}

/** Кнопка «Остановить» у активной загрузки. */
function StopDownloadButton({ id }: { id: string }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant='ghost'
					size='icon'
					onClick={() => {
						void commands.depsCancelDownload(id).catch(() => {});
					}}
					className={cn(ICON_BUTTON, 'p-1 text-ws-3 hover:text-destructive')}
				>
					<Square size={14} />
				</Button>
			</TooltipTrigger>
			<TooltipContent className='text-xs'>Остановить скачивание</TooltipContent>
		</Tooltip>
	);
}

// ════════════════════════════════════════════════════════════════════════════════
// ffmpeg / ffprobe
// ════════════════════════════════════════════════════════════════════════════════

export function FfmpegDownloadSection() {
	const [status, setStatus] = useState<FfmpegStatus | null>(null);
	const [result, setResult] = useState<FfmpegInstallResult | null>(null);

	const refreshStatus = () => commands.depsFfmpegStatus().then((r) => setStatus(unwrap(r))).catch(() => {});

	const { active: busy, setActive: setBusy, progress, setProgress, syncActive } = useDepsDownload('ffmpeg', (p) => {
		if (p.phase === 'done') {
			setProgress(null);
			void refreshStatus();
		} else if (p.phase === 'error') {
			setResult({
				ok: false,
				version: null,
				source: null,
				ffmpegPath: null,
				ffprobePath: null,
				missingRequired: [p.text],
				missingOptional: [],
			});
		} else {
			setProgress(null);
		}
	});

	useEffect(() => {
		refreshStatus();
	}, []);

	const handleDownload = async () => {
		setBusy(true);
		setResult(null);
		setProgress(null);
		let keepActive = false;
		try {
			const res = unwrap(await commands.depsDownloadFfmpeg());
			setResult(res);
			if (res.ok && res.ffmpegPath && res.ffprobePath) {
				connectPath(programPathPattern_store, 'ffmpeg', res.ffmpegPath);
				connectPath(programPathPattern_store, 'ffprobe', res.ffprobePath);
				await refreshStatus();
			}
		} catch (e) {
			if (isCancelledError(e)) {
				/* остановили — не красная ошибка */
			} else if (isAlreadyDownloadingError(e)) {
				keepActive = await syncActive();
			} else {
				setResult({
					ok: false,
					version: null,
					source: null,
					ffmpegPath: null,
					ffprobePath: null,
					missingRequired: [errorText(e)],
					missingOptional: [],
				});
			}
		} finally {
			if (!keepActive) {
				setBusy(false);
				setProgress(null);
			}
		}
	};

	const installed = status?.installed;

	return (
		<div className='px-2 pb-2'>
			<div className='flex flex-wrap items-center gap-3'>
				<Button variant='outline' size='sm' disabled={busy} onClick={handleDownload} className={OUTLINE_BUTTON}>
					{busy ? <Loader2 className='animate-spin' /> : <Download />}
					{busy ? 'Скачивание…' : 'Скачать ffmpeg + ffprobe'}
				</Button>

				{installed && (
					<Tooltip>
						<TooltipTrigger asChild>
							<span className='flex items-center gap-1 text-xs text-success'>
								<CheckCircle2 size={14} /> установлен
							</span>
						</TooltipTrigger>
						{status?.version && <TooltipContent className='max-w-sm text-xs'>{status.version}</TooltipContent>}
					</Tooltip>
				)}
			</div>

			{busy && (
				<div className='mt-2'>
					<div className='flex items-center gap-2'>
						<span className='flex-1 text-xs text-ws-3'>{progress?.text || '…'}</span>
						<StopDownloadButton id='ffmpeg' />
					</div>
					<ProgressBar value={progress && progress.percent > 0 ? progress.percent : null} className='mt-1 h-1' />
				</div>
			)}

			{result && (
				<div className='mt-2'>
					{result.ok ? (
						<span className='text-xs text-success'>
							✅ {result.version} — {result.source}
							{result.missingOptional.length > 0 && (
								<span className='block text-warning'>⚠️ нет необязательных: {result.missingOptional.join(', ')}</span>
							)}
						</span>
					) : (
						<span className='text-xs text-destructive'>
							❌ сборка не содержит обязательных возможностей: {result.missingRequired.join(', ')}
						</span>
					)}
				</div>
			)}
		</div>
	);
}

// ════════════════════════════════════════════════════════════════════════════════
// Whisper-модели
// ════════════════════════════════════════════════════════════════════════════════

// Сколько моделей качать одновременно при «Скачать всё» (ручные клики не лимитируются).
const ALL_CONCURRENCY = 3;

export function WhisperModelsSection() {
	const [models, setModels] = useState<WhisperModel[]>([]);
	const [dir, setDir] = useState<string>('');
	// Параллельные загрузки: состояние пер-файл (ключ — filename).
	const [downloading, setDownloading] = useState<Set<string>>(new Set());
	const [progressByFile, setProgressByFile] = useState<Record<string, DepsProgress>>({});
	const [errorByFile, setErrorByFile] = useState<Record<string, string>>({});
	// Модель, у которой нажали корзину: вместо блокирующего confirm() строка сама
	// просит подтверждения. Модель качается десятки минут, случайный клик по
	// корзине стоит дорого, а confirm() в WKWebView вешает окно целиком.
	const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<Set<string>>(new Set());

	// Реактивно следим за подключённой папкой whisper.
	const folderEntries = folderPath_store((s) => s.patternStore);
	const whisperEntry = folderEntries.find((e) => e.name === 'whisper');
	const connectedDir = whisperEntry?.path?.[0] ?? '';

	// Модели живут в подключённой папке (её можно держать на другом диске); не подключена —
	// в папке программы, и после первой скачанной модели она подключается сама.
	const targetDir = connectedDir.trim() || null;
	const refreshList = () => commands.depsListWhisperModels(targetDir).then((r) => setModels(unwrap(r))).catch(() => {});

	// Сменили подключённую папку — список «скачано/нет» уже про другую папку.
	useEffect(() => {
		refreshList();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [targetDir]);

	const restoreActive = async () => {
		const mine = (await fetchActiveDownloads()).filter((d) => d.id.startsWith('ggml-'));
		if (!mine.length) return;
		setDownloading((s) => new Set([...s, ...mine.map((d) => d.id)]));
		setProgressByFile((prev) => {
			const n = { ...prev };
			for (const d of mine) n[d.id] = d;
			return n;
		});
	};

	useEffect(() => {
		commands.depsWhisperModelsDir().then((r) => setDir(unwrap(r))).catch(() => {});
		void restoreActive();
		// Один слушатель на все модели: прогресс роутится по payload.id (= filename).
		const un = listen<DepsProgress>('deps-progress', (e) => {
			const p = e.payload;
			if (!p.id.startsWith('ggml-')) return; // ffmpeg-прогресс обрабатывается отдельно
			if (isFinishedPhase(p)) {
				setProgressByFile((prev) => {
					const n = { ...prev };
					delete n[p.id];
					return n;
				});
				setDownloading((s) => {
					if (!s.has(p.id)) return s;
					const n = new Set(s);
					n.delete(p.id);
					return n;
				});
				if (p.phase === 'done') void refreshList();
				if (p.phase === 'error') setErrorByFile((er) => ({ ...er, [p.id]: p.text }));
				return;
			}
			setProgressByFile((prev) => ({ ...prev, [p.id]: p }));
		});
		return () => {
			un.then((f) => f()).catch(() => {});
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const isConnected = !!connectedDir.trim();

	const handleConnect = () => {
		if (dir) connectPath(folderPath_store, 'whisper', dir);
	};

	const downloadOne = async (m: WhisperModel) => {
		if (m.downloaded || downloading.has(m.filename)) return;
		setDownloading((s) => new Set(s).add(m.filename));
		setErrorByFile((e) => {
			const n = { ...e };
			delete n[m.filename];
			return n;
		});
		let keepActive = false;
		try {
			// unwrap ОБЯЗАТЕЛЕН: команды specta при ошибке Rust не бросают, а возвращают
			// { status:"error" } — без unwrap ошибка проглатывалась и модель «молча» не качалась.
			unwrap(await commands.depsDownloadWhisperModel(m.filename, targetDir));
			// Качали в папку программы (своей не было) — подключаем её, но только при УСПЕШНОМ
			// скачивании. Подключённую папку не трогаем: модель уже легла в неё.
			if (!targetDir && dir) connectPath(folderPath_store, 'whisper', dir);
			await refreshList();
		} catch (e) {
			if (isCancelledError(e)) {
				/* остановили — не красная ошибка */
			} else if (isAlreadyDownloadingError(e)) {
				await restoreActive();
				keepActive = true;
			} else {
				setErrorByFile((er) => ({ ...er, [m.filename]: errorText(e) }));
			}
		} finally {
			if (!keepActive) {
				setDownloading((s) => {
					const n = new Set(s);
					n.delete(m.filename);
					return n;
				});
				setProgressByFile((p) => {
					const n = { ...p };
					delete n[m.filename];
					return n;
				});
			}
		}
	};

	const deleteOne = async (m: WhisperModel) => {
		setConfirmDelete(null);
		setDeleting((s) => new Set(s).add(m.filename));
		setErrorByFile((e) => {
			const n = { ...e };
			delete n[m.filename];
			return n;
		});
		try {
			unwrap(await commands.depsDeleteWhisperModel(m.filename, targetDir));
			await refreshList();
		} catch (e) {
			setErrorByFile((er) => ({ ...er, [m.filename]: e instanceof Error ? e.message : String(e) }));
		} finally {
			setDeleting((s) => {
				const n = new Set(s);
				n.delete(m.filename);
				return n;
			});
		}
	};

	// «Скачать всё недостающее» — пул из ALL_CONCURRENCY воркеров, чтобы не открывать
	// десяток многогигабайтных стримов разом.
	const handleDownloadAll = async () => {
		const queue = models.filter((m) => !m.downloaded && !downloading.has(m.filename));
		const workers = Array.from({ length: Math.min(ALL_CONCURRENCY, queue.length) }, async () => {
			let next: WhisperModel | undefined;
			while ((next = queue.shift())) await downloadOne(next);
		});
		await Promise.all(workers);
	};

	const pendingCount = models.filter((m) => !m.downloaded).length;

	return (
		<div className='px-2 pb-2'>
			<div className='mb-2 flex flex-wrap items-center gap-2'>
				<span className='text-xs text-ws-3'>Папка моделей: {connectedDir.trim() || dir || '…'}</span>
				{dir && !isConnected && (
					<Button variant='ghost' size='sm' onClick={handleConnect} className={LINK_BUTTON}>
						<FolderInput />
						подключить
					</Button>
				)}
				{isConnected && (
					<span className='flex items-center gap-1 text-xs text-success'>
						<CheckCircle2 size={13} /> подключена
					</span>
				)}
				<div className='flex-1' />
				{pendingCount > 0 && (
					<Button variant='outline' size='sm' onClick={handleDownloadAll} className={cn(OUTLINE_BUTTON, 'h-7 [&_svg]:size-3.5')}>
						<Download />
						Скачать всё ({pendingCount})
					</Button>
				)}
			</div>

			<div className='flex flex-col gap-0.5'>
				{models.map((m) => {
					const isActive = downloading.has(m.filename);
					const isDeleting = deleting.has(m.filename);
					const isConfirming = confirmDelete === m.filename;
					const prog = progressByFile[m.filename];
					const err = errorByFile[m.filename];
					return (
						<div key={m.filename} className='rounded bg-ws-well px-2 py-1'>
							<div className='flex items-center gap-2'>
								<span className='flex-1 text-sm text-ws-1'>
									{m.name}
									{m.recommended && <span className='ml-2 text-[0.6875rem] text-primary'>рекоменд.</span>}
								</span>
								<span className='min-w-16 text-right text-xs text-ws-4'>{m.sizeLabel}</span>

								{m.downloaded ? (
									<>
										<Tooltip>
											<TooltipTrigger asChild>
												<span className='inline-flex text-success'>
													<CheckCircle2 size={18} />
												</span>
											</TooltipTrigger>
											<TooltipContent className='text-xs'>скачано</TooltipContent>
										</Tooltip>
										{/* Подтверждение прямо в строке: два шага защищают от случайного
										    клика, но не блокируют окно, как это делает confirm(). */}
										{isConfirming ? (
											<>
												<Button
													variant='ghost'
													size='sm'
													onClick={() => deleteOne(m)}
													className='h-auto px-1 py-0 text-[0.6875rem] text-destructive hover:bg-destructive/10 hover:text-destructive'
												>
													удалить?
												</Button>
												<Button
													variant='ghost'
													size='sm'
													onClick={() => setConfirmDelete(null)}
													className='h-auto px-1 py-0 text-[0.6875rem] text-ws-3 hover:bg-ws-hover hover:text-ws-1'
												>
													нет
												</Button>
											</>
										) : (
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant='ghost'
														size='icon'
														disabled={isDeleting}
														onClick={() => setConfirmDelete(m.filename)}
														className={cn(ICON_BUTTON, 'p-0.5')}
													>
														{isDeleting ? <Loader2 size={14} className='animate-spin' /> : <Trash2 size={15} />}
													</Button>
												</TooltipTrigger>
												<TooltipContent className='text-xs'>{`Удалить с диска (${m.sizeLabel})`}</TooltipContent>
											</Tooltip>
										)}
									</>
								) : (
									<Button variant='ghost' size='icon' disabled={isActive} onClick={() => downloadOne(m)} className={cn(ICON_BUTTON, 'p-1 text-ws-2')}>
										{isActive ? <Loader2 size={16} className='animate-spin text-primary' /> : <Download size={16} />}
									</Button>
								)}
							</div>

							{isActive && (
								<div className='mt-1'>
									<div className='flex items-center gap-2'>
										{prog?.text && <span className='flex-1 text-[0.625rem] text-ws-3'>{prog.text}</span>}
										<StopDownloadButton id={m.filename} />
									</div>
									<ProgressBar value={prog && prog.percent > 0 ? prog.percent : null} className='h-[3px]' />
								</div>
							)}

							{err && <span className='block break-all text-[0.625rem] text-destructive'>❌ {err}</span>}
						</div>
					);
				})}
			</div>
		</div>
	);
}

// ════════════════════════════════════════════════════════════════════════════════
// Озвучка (Qwen3-TTS через llama.cpp)
// ════════════════════════════════════════════════════════════════════════════════

export function TtsEngineSection() {
	const [status, setStatus] = useState<TtsEngineStatus | null>(null);
	const [error, setError] = useState<string | null>(null);

	const refreshStatus = () => commands.depsTtsEngineStatus().then((r) => setStatus(unwrap(r))).catch(() => {});

	const { active: busy, setActive: setBusy, progress, setProgress, syncActive } = useDepsDownload('tts-engine', (p) => {
		if (p.phase === 'done') {
			setProgress(null);
			void refreshStatus();
		} else if (p.phase === 'error') {
			setError(p.text);
		} else {
			setProgress(null);
		}
	});

	useEffect(() => {
		refreshStatus();
	}, []);

	const handleDownload = async () => {
		setBusy(true);
		setError(null);
		setProgress(null);
		let keepActive = false;
		try {
			const res = unwrap(await commands.depsDownloadTtsEngine());
			setStatus(res);
			if (!res.installed) setError('llama-tts установлен, но не запускается');
		} catch (e) {
			if (isCancelledError(e)) {
				/* остановили — не ошибка */
			} else if (isAlreadyDownloadingError(e)) {
				keepActive = await syncActive();
			} else {
				setError(errorText(e));
			}
		} finally {
			if (!keepActive) {
				setBusy(false);
				setProgress(null);
			}
		}
	};

	const installed = status?.installed;

	return (
		<div className='px-2 pb-2'>
			<div className='flex flex-wrap items-center gap-3'>
				<span className='text-xs text-ws-3'>Движок озвучки — llama.cpp (llama-tts)</span>
				<Button variant='outline' size='sm' disabled={busy} onClick={handleDownload} className={OUTLINE_BUTTON}>
					{busy ? <Loader2 className='animate-spin' /> : <Download />}
					{busy ? 'Скачивание…' : installed ? 'Переустановить' : 'Скачать llama-tts'}
				</Button>

				{installed && (
					<Tooltip>
						<TooltipTrigger asChild>
							<span className='flex items-center gap-1 text-xs text-success'>
								<CheckCircle2 size={14} /> установлен
							</span>
						</TooltipTrigger>
						{status?.version && <TooltipContent className='text-xs'>{status.version}</TooltipContent>}
					</Tooltip>
				)}
			</div>

			{busy && (
				<div className='mt-2'>
					<div className='flex items-center gap-2'>
						<span className='flex-1 text-xs text-ws-3'>{progress?.text || '…'}</span>
						<StopDownloadButton id='tts-engine' />
					</div>
					<ProgressBar value={progress && progress.percent > 0 ? progress.percent : null} className='mt-1 h-1' />
				</div>
			)}

			{error && <span className='mt-2 block break-all text-xs text-destructive'>❌ {error}</span>}
		</div>
	);
}

export function TtsModelsSection() {
	const [models, setModels] = useState<TtsModel[]>([]);
	const [dir, setDir] = useState<string>('');
	const [downloading, setDownloading] = useState<Set<string>>(new Set());
	const [progressByFile, setProgressByFile] = useState<Record<string, DepsProgress>>({});
	const [errorByFile, setErrorByFile] = useState<Record<string, string>>({});
	const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<Set<string>>(new Set());
	const idsRef = useRef<Set<string>>(new Set());

	const folderEntries = folderPath_store((s) => s.patternStore);
	const ttsEntry = folderEntries.find((e) => e.name === 'tts');
	const connectedDir = ttsEntry?.path?.[0] ?? '';

	const targetDir = connectedDir.trim() || null;
	const restoreActive = async () => {
		const mine = (await fetchActiveDownloads()).filter((d) => idsRef.current.has(d.id));
		if (!mine.length) return;
		setDownloading((s) => new Set([...s, ...mine.map((d) => d.id)]));
		setProgressByFile((prev) => {
			const n = { ...prev };
			for (const d of mine) n[d.id] = d;
			return n;
		});
	};
	const refreshList = () =>
		commands
			.depsListTtsModels(targetDir)
			.then((r) => {
				const list = unwrap(r);
				idsRef.current = new Set(list.map((m) => m.filename));
				setModels(list);
				void restoreActive();
			})
			.catch(() => {});

	useEffect(() => {
		refreshList();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [targetDir]);

	useEffect(() => {
		commands.depsTtsModelsDir().then((r) => setDir(unwrap(r))).catch(() => {});
		void restoreActive();
		const un = listen<DepsProgress>('deps-progress', (e) => {
			const p = e.payload;
			if (!idsRef.current.has(p.id)) return;
			if (isFinishedPhase(p)) {
				setProgressByFile((prev) => {
					const n = { ...prev };
					delete n[p.id];
					return n;
				});
				setDownloading((s) => {
					if (!s.has(p.id)) return s;
					const n = new Set(s);
					n.delete(p.id);
					return n;
				});
				if (p.phase === 'done') void refreshList();
				if (p.phase === 'error') setErrorByFile((er) => ({ ...er, [p.id]: p.text }));
				return;
			}
			setProgressByFile((prev) => ({ ...prev, [p.id]: p }));
		});
		return () => {
			un.then((f) => f()).catch(() => {});
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const isConnected = !!connectedDir.trim();
	const handleConnect = () => {
		if (dir) connectPath(folderPath_store, 'tts', dir);
	};

	const downloadOne = async (m: TtsModel) => {
		if (m.downloaded || downloading.has(m.filename)) return;
		setDownloading((s) => new Set(s).add(m.filename));
		setErrorByFile((e) => {
			const n = { ...e };
			delete n[m.filename];
			return n;
		});
		let keepActive = false;
		try {
			unwrap(await commands.depsDownloadTtsModel(m.filename, targetDir));
			if (!targetDir && dir) connectPath(folderPath_store, 'tts', dir);
			await refreshList();
		} catch (e) {
			if (isCancelledError(e)) {
				/* остановили — не красная ошибка */
			} else if (isAlreadyDownloadingError(e)) {
				await restoreActive();
				keepActive = true;
			} else {
				setErrorByFile((er) => ({ ...er, [m.filename]: errorText(e) }));
			}
		} finally {
			if (!keepActive) {
				setDownloading((s) => {
					const n = new Set(s);
					n.delete(m.filename);
					return n;
				});
				setProgressByFile((p) => {
					const n = { ...p };
					delete n[m.filename];
					return n;
				});
			}
		}
	};

	const deleteOne = async (m: TtsModel) => {
		setConfirmDelete(null);
		setDeleting((s) => new Set(s).add(m.filename));
		setErrorByFile((e) => {
			const n = { ...e };
			delete n[m.filename];
			return n;
		});
		try {
			unwrap(await commands.depsDeleteTtsModel(m.filename, targetDir));
			await refreshList();
		} catch (e) {
			setErrorByFile((er) => ({ ...er, [m.filename]: e instanceof Error ? e.message : String(e) }));
		} finally {
			setDeleting((s) => {
				const n = new Set(s);
				n.delete(m.filename);
				return n;
			});
		}
	};

	const handleDownloadAll = async () => {
		const queue = models.filter((m) => m.known && !m.downloaded && !downloading.has(m.filename));
		const workers = Array.from({ length: Math.min(ALL_CONCURRENCY, queue.length) }, async () => {
			let next: TtsModel | undefined;
			while ((next = queue.shift())) await downloadOne(next);
		});
		await Promise.all(workers);
	};

	const pendingCount = models.filter((m) => m.known && !m.downloaded).length;

	return (
		<div className='px-2 pb-2'>
			<div className='mb-2 flex flex-wrap items-center gap-2'>
				<span className='text-xs text-ws-3'>Модели озвучки (Qwen3-TTS): {connectedDir.trim() || dir || '…'}</span>
				{dir && !isConnected && (
					<Button variant='ghost' size='sm' onClick={handleConnect} className={LINK_BUTTON}>
						<FolderInput />
						подключить
					</Button>
				)}
				{isConnected && (
					<span className='flex items-center gap-1 text-xs text-success'>
						<CheckCircle2 size={13} /> подключена
					</span>
				)}
				<div className='flex-1' />
				{pendingCount > 0 && (
					<Button variant='outline' size='sm' onClick={handleDownloadAll} className={cn(OUTLINE_BUTTON, 'h-7 [&_svg]:size-3.5')}>
						<Download />
						Скачать всё ({pendingCount})
					</Button>
				)}
			</div>

			<div className='flex flex-col gap-0.5'>
				{models.map((m) => {
					const isActive = downloading.has(m.filename);
					const isDeleting = deleting.has(m.filename);
					const isConfirming = confirmDelete === m.filename;
					const prog = progressByFile[m.filename];
					const err = errorByFile[m.filename];
					return (
						<div key={m.filename} className='rounded bg-ws-well px-2 py-1'>
							<div className='flex items-center gap-2'>
								<span className='flex-1 text-sm text-ws-1'>
									{m.name}
									{m.recommended && <span className='ml-2 text-[0.6875rem] text-primary'>рекоменд.</span>}
									{!m.known && <span className='ml-2 text-[0.6875rem] text-ws-4'>в папке</span>}
									{m.partial && <span className='ml-2 text-[0.6875rem] text-warning'>неполная пара</span>}
								</span>
								<span className='min-w-16 text-right text-xs text-ws-4'>{m.sizeLabel}</span>

								{!m.downloaded && m.known && (
									<Button variant='ghost' size='icon' disabled={isActive} onClick={() => downloadOne(m)} className={cn(ICON_BUTTON, 'p-1 text-ws-2')}>
										{isActive ? <Loader2 size={16} className='animate-spin text-primary' /> : <Download size={16} />}
									</Button>
								)}
								{(m.downloaded || m.partial || !m.known) && (
									<>
										{m.downloaded && (
											<Tooltip>
												<TooltipTrigger asChild>
													<span className='inline-flex text-success'>
														<CheckCircle2 size={18} />
													</span>
												</TooltipTrigger>
												<TooltipContent className='text-xs'>скачано: модель и mmproj</TooltipContent>
											</Tooltip>
										)}
										{!isActive &&
											(isConfirming ? (
												<>
													<Button
														variant='ghost'
														size='sm'
														onClick={() => deleteOne(m)}
														className='h-auto px-1 py-0 text-[0.6875rem] text-destructive hover:bg-destructive/10 hover:text-destructive'
													>
														удалить?
													</Button>
													<Button
														variant='ghost'
														size='sm'
														onClick={() => setConfirmDelete(null)}
														className='h-auto px-1 py-0 text-[0.6875rem] text-ws-3 hover:bg-ws-hover hover:text-ws-1'
													>
														нет
													</Button>
												</>
											) : (
												<Tooltip>
													<TooltipTrigger asChild>
														<Button
															variant='ghost'
															size='icon'
															disabled={isDeleting}
															onClick={() => setConfirmDelete(m.filename)}
															className={cn(ICON_BUTTON, 'p-0.5')}
														>
															{isDeleting ? <Loader2 size={14} className='animate-spin' /> : <Trash2 size={15} />}
														</Button>
													</TooltipTrigger>
													<TooltipContent className='text-xs'>Удалить с диска</TooltipContent>
												</Tooltip>
											))}
									</>
								)}
							</div>

							{isActive && (
								<div className='mt-1'>
									<div className='flex items-center gap-2'>
										{prog?.text && <span className='flex-1 text-[0.625rem] text-ws-3'>{prog.text}</span>}
										<StopDownloadButton id={m.filename} />
									</div>
									<ProgressBar value={prog && prog.percent > 0 ? prog.percent : null} className='h-[3px]' />
								</div>
							)}

							{err && <span className='block break-all text-[0.625rem] text-destructive'>❌ {err}</span>}
						</div>
					);
				})}
			</div>
		</div>
	);
}

// ════════════════════════════════════════════════════════════════════════════════
// Шрифты приложения (app_data/fonts)
// ════════════════════════════════════════════════════════════════════════════════
//
// Папка заводится сама на любой машине и просматривается ПЕРВОЙ (fonts_get_list),
// поэтому положенный сюда шрифт виден и нодам титров, и панели — без установки в
// систему. Скачивание — только свободные шрифты с Google Fonts.

export function FontsSection() {
	const [dir, setDir] = useState('');
	const [files, setFiles] = useState<string[]>([]);
	const [family, setFamily] = useState('');
	const [msg, setMsg] = useState('');

	const refresh = () =>
		commands
			.depsListDownloadedFonts()
			.then((r) => setFiles(unwrap(r)))
			.catch(() => {});

	const { active: busy, setActive: setBusy, progress, setProgress, syncActive } = useDepsDownload('fonts', (p) => {
		if (p.phase === 'done') {
			setProgress(null);
			void refresh();
		} else if (p.phase === 'error') {
			setMsg('❌ ' + p.text);
		} else {
			setProgress(null);
		}
	});

	useEffect(() => {
		commands.depsFontsDir().then((r) => setDir(unwrap(r))).catch(() => {});
		refresh();
	}, []);

	const handleDownload = async () => {
		if (!family.trim()) return;
		setBusy(true);
		setMsg('');
		setProgress(null);
		let keepActive = false;
		try {
			const saved = unwrap(await commands.depsDownloadFont(family.trim()));
			setMsg(`✅ скачано начертаний: ${saved.length}`);
			setFamily('');
			await refresh();
		} catch (e) {
			if (isCancelledError(e)) {
				/* остановили — не ошибка */
			} else if (isAlreadyDownloadingError(e)) {
				keepActive = await syncActive();
			} else {
				setMsg('❌ ' + errorText(e));
			}
		} finally {
			if (!keepActive) {
				setBusy(false);
				setProgress(null);
			}
		}
	};

	const handleDelete = async (filename: string) => {
		try {
			unwrap(await commands.depsDeleteFont(filename));
			await refresh();
		} catch (e) {
			setMsg('❌ ' + String(e));
		}
	};

	return (
		<div className='px-2 pb-2'>
			<p className='mb-2 text-xs text-ws-3'>
				Шрифты приложения — нужны титрам на машине, где шрифт не установлен в систему. Скачать можно только{' '}
				<b>свободные</b> шрифты с Google Fonts; фирменный или платный кладите в эту папку файлом (.ttf/.otf).
			</p>

			<div className='mb-2 flex flex-wrap items-end gap-2'>
				<LabeledField label='Название семейства' width={240}>
					<Input
						value={family}
						placeholder='Roboto'
						disabled={busy}
						onKeyDown={(e) => {
							if (e.key === 'Enter') handleDownload();
						}}
						onChange={(e) => setFamily(e.target.value)}
						className={FIELD_INPUT}
					/>
				</LabeledField>
				<Button variant='outline' size='sm' disabled={busy || !family.trim()} onClick={handleDownload} className={OUTLINE_BUTTON}>
					{busy ? <Loader2 className='animate-spin' /> : <Download />}
					{busy ? 'Скачивание…' : 'Скачать с Google Fonts'}
				</Button>
				<Button variant='ghost' size='sm' onClick={() => dir && commands.shellOpenPath(dir).catch(() => {})} className={LINK_BUTTON}>
					<FolderInput />
					Открыть папку
				</Button>
			</div>

			{busy && (
				<div className='mb-2'>
					<div className='flex items-center gap-2'>
						<span className='flex-1 text-xs text-ws-4'>{progress?.text || '…'}</span>
						<StopDownloadButton id='fonts' />
					</div>
					<ProgressBar value={progress && progress.total ? progress.percent : null} className='h-1.5' />
				</div>
			)}

			{msg && <span className={cn('mb-1 block text-xs', msg.startsWith('✅') ? 'text-success' : 'text-destructive')}>{msg}</span>}

			{files.length === 0 ? (
				<span className='text-xs text-ws-5'>Папка пуста — используются только системные шрифты.</span>
			) : (
				<div className='flex flex-wrap gap-1'>
					{files.map((f) => (
						<div key={f} className='flex items-center gap-1 rounded border border-border px-1.5 py-0.5'>
							<span className='text-xs text-ws-2'>{f}</span>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant='ghost' size='icon' onClick={() => handleDelete(f)} className={cn(ICON_BUTTON, 'p-1 text-ws-4')}>
										<Trash2 size={12} />
									</Button>
								</TooltipTrigger>
								<TooltipContent className='text-xs'>Удалить</TooltipContent>
							</Tooltip>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

// ════════════════════════════════════════════════════════════════════════════════
// Локальный telegram-bot-api server (большие файлы Telegram >20МБ)
// ════════════════════════════════════════════════════════════════════════════════

type TgServerCfg = {
	enabled: boolean;
	binPath: string;
	apiId: string;
	apiHash: string;
	port: number;
};

const TG_DEFAULT: TgServerCfg = { enabled: false, binPath: '', apiId: '', apiHash: '', port: 8081 };

export function TgServerSection() {
	const [cfg, setCfgState] = useState<TgServerCfg>(TG_DEFAULT);
	const [msg, setMsg] = useState<string>('');

	const { active: busy, setActive: setBusy, progress, setProgress, syncActive } = useDepsDownload('tgserver', (p) => {
		if (p.phase === 'error') setMsg('❌ ' + p.text);
		else setProgress(null);
	});

	useEffect(() => {
		commands
			.appSettingsGet()
			.then((r) => {
				const t = ((unwrap(r) as any)?.tgServer ?? {}) as Partial<TgServerCfg>;
				setCfgState({ ...TG_DEFAULT, ...t });
			})
			.catch(() => {});
	}, []);

	// Сохраняем секцию tgServer целиком (patch мержит по верхнему ключу).
	const save = (patch: Partial<TgServerCfg>) => {
		setCfgState((prev) => {
			const next = { ...prev, ...patch };
			commands.appSettingsPatch({ tgServer: next } as any).catch(() => {});
			return next;
		});
	};

	const handleDownload = async () => {
		setBusy(true);
		setMsg('');
		setProgress(null);
		let keepActive = false;
		try {
			const path = unwrap(await commands.depsDownloadTgServer());
			save({ binPath: path });
			setMsg('✅ скачано: ' + path);
		} catch (e) {
			if (isCancelledError(e)) {
				/* остановили — не ошибка */
			} else if (isAlreadyDownloadingError(e)) {
				keepActive = await syncActive();
			} else {
				setMsg('❌ ' + errorText(e));
			}
		} finally {
			if (!keepActive) {
				setBusy(false);
				setProgress(null);
			}
		}
	};

	const field = (label: string, key: keyof TgServerCfg, placeholder = '', width = 180) => (
		<LabeledField label={label} width={width}>
			{key === 'port' ? (
				// Порт — число: только NumberInput. Пустое поле — 0, как было (Number('') || 0).
				<NumberInput
					value={cfg.port}
					placeholder={placeholder}
					onChange={(v) => save({ port: v ?? 0 })}
					className='h-8 w-full text-xs'
					inputClassName='px-0'
				/>
			) : (
				<Input
					value={String((cfg as any)[key] ?? '')}
					placeholder={placeholder}
					onChange={(e) => save({ [key]: e.target.value } as any)}
					className={FIELD_INPUT}
				/>
			)}
		</LabeledField>
	);

	return (
		<div className='px-2 pb-2'>
			<p className='mb-2 text-xs text-ws-3'>
				Локальный Bot API server — снимает лимит Telegram 20/50 МБ → до 2 ГБ. Нужен бинарь (скачать ниже или
				указать путь), <code>api_id</code>/<code>api_hash</code> с my.telegram.org и форум-группы с ботом-админом.
			</p>

			<label className='mb-1 flex w-fit cursor-pointer items-center gap-2'>
				<Switch size='sm' checked={cfg.enabled} onCheckedChange={(checked) => save({ enabled: checked })} />
				<span className='text-xs text-ws-2'>Включить (стартовать при обработке)</span>
			</label>

			<div className='mb-2 flex flex-wrap gap-2'>
				{field('api_id', 'apiId', '1234567', 130)}
				{field('api_hash', 'apiHash', 'a1b2c3…', 240)}
				{field('Порт', 'port', '8081', 90)}
			</div>

			<div className='mb-2 flex flex-wrap items-center gap-2'>
				<Button variant='outline' size='sm' disabled={busy} onClick={handleDownload} className={OUTLINE_BUTTON}>
					{busy ? <Loader2 className='animate-spin' /> : <Download />}
					{busy ? 'Скачивание…' : 'Скачать бинарь (под мою ОС)'}
				</Button>
				<span className='text-xs text-ws-4'>из релиза tg-bot-api-builds</span>
			</div>

			<div className='mb-1 flex flex-wrap items-end gap-2'>
				{field('Путь к telegram-bot-api', 'binPath', '/…/telegram-bot-api', 420)}
				<Button
					variant='ghost'
					size='sm'
					onClick={async () => {
						try {
							const picked = unwrap(await commands.selectFiles({ multiSelect: false } as any));
							if (Array.isArray(picked) && picked[0]) save({ binPath: picked[0] });
						} catch {
							/* отмена выбора — ок */
						}
					}}
					className={LINK_BUTTON}
				>
					<FolderInput />
					Указать файл
				</Button>
				{cfg.binPath && (
					<span className='flex items-center gap-1 text-xs text-success'>
						<CheckCircle2 size={14} /> путь задан
					</span>
				)}
			</div>

			{busy && (
				<div className='mt-2'>
					<div className='flex items-center gap-2'>
						<span className='flex-1 text-xs text-ws-3'>{progress?.text || '…'}</span>
						<StopDownloadButton id='tgserver' />
					</div>
					<ProgressBar value={progress && progress.percent > 0 ? progress.percent : null} className='mt-1 h-1' />
				</div>
			)}

			{msg && <span className={cn('mt-1 block break-all text-xs', msg.startsWith('✅') ? 'text-success' : 'text-destructive')}>{msg}</span>}
		</div>
	);
}
