// Кнопка синхронизации в верхней панели + модалка с двумя закладками.
//
// Кнопка сделана в том же виде, что счётчик итераций рядом: рамка, тёмный фон,
// монospace. Две стрелки — скачивание и заливка, рядом процент. В покое приглушена,
// но не исчезает: пропадающий элемент в панели сбивает раскладку. Совсем её нет
// только без подключённого хранилища — там управлять нечем.

import { ArrowDown, ArrowUp, CloudUpload, HardDriveDownload, OctagonPause, Pin, RotateCcw, Trash2, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { DownloadQueueStatus, LocalFileRow, NotUploadedRow, TransferRow, UploadQueueItem } from '@/bindings';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@kit/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { storage_store } from '@/Store/MainWin/storage_store';
import { commands } from '@/Utils/specta';
import { applyListView, ListControls, type SortKey } from './ListControls';
import { humanSize } from '@/Utils/format';
import { sinceText } from './syncText';

/** Кнопка-значок в строках списков: маленькая, без заливки, подсветка при наведении. */
const ICON_BUTTON =
	'h-auto w-auto shrink-0 rounded-full p-0.5 hover:bg-ws-hover hover:text-foreground [&_svg]:size-auto';

/** Подпись-заглушка списка: «пусто», «ошибка». */
const EMPTY_NOTE = 'block p-4 text-xs text-ws-4';

/** Строка списка с разделителем снизу. */
const ROW = 'border-b border-border px-4';

/** Полоса прогресса передачи; `value === null` — размер неизвестен, бежит отрезок. */
function TransferProgress({ value }: { value: number | null }) {
	return (
		<div className='relative mt-0.5 h-0.5 w-full overflow-hidden bg-primary/25'>
			{value === null ? (
				<div className='absolute inset-0 duration-1000 ease-in-out animate-in slide-in-from-left-full repeat-infinite'>
					<div className='ml-auto h-full w-1/3 bg-primary' />
				</div>
			) : (
				<div className='h-full bg-primary transition-[width] duration-300' style={{ width: `${value}%` }} />
			)}
		</div>
	);
}

/** Пока что-то едет — опрашиваем часто, в покое почти не трогаем. */
const TICK_ACTIVE = 500;
const TICK_IDLE = 3000;

interface Summary {
	down: number;
	up: number;
	failed: number;
	/** 0..1 по всем активным передачам вместе. `null` — размеры неизвестны. */
	progress: number | null;
}

function summarize(rows: TransferRow[]): Summary {
	const active = rows.filter((t) => t.state === 'active' || t.state === 'queued');
	const done = active.reduce((s, t) => s + t.bytesDone, 0);
	const total = active.reduce((s, t) => s + (t.bytesTotal ?? 0), 0);
	return {
		down: active.filter((t) => t.direction === 'down').length,
		up: active.filter((t) => t.direction === 'up').length,
		failed: rows.filter((t) => t.state === 'error').length,
		// Общий процент — по байтам, а не по числу файлов: иначе один большой файл
		// и десять мелких дают одинаковый вклад, и полоса врёт.
		progress: total > 0 ? Math.min(1, done / total) : null,
	};
}

export function SyncStatusButton() {
	const connected = storage_store((s) => s.status.connected);
	const [rows, setRows] = useState<TransferRow[]>([]);
	// Очередь массового скачивания живёт в памяти Rust и в список передач не
	// попадает: строка передачи появляется только когда файл поехал. Без этого
	// счётчика «скачать папку» выглядело бы как «один файл качается, остальное
	// куда-то делось» — и остановить серию было бы нечем.
	const [queue, setQueue] = useState<DownloadQueueStatus | null>(null);
	// Очередь заливки — тоже из памяти Rust: строка передачи появляется, только
	// когда байты поехали, а до этого файл лишь «ждёт», и без списка программа
	// выглядела стоящей при оранжевых стрелках в папке.
	const [uploads, setUploads] = useState<UploadQueueItem[]>([]);
	const [open, setOpen] = useState(false);
	const timer = useRef<number | null>(null);

	// Опрос вместо событий: передачи живут в Rust, а событий по ним пока нет.
	// Частота падает в покое, поэтому в простое это почти бесплатно.
	//
	// Завершённое сюда не приходит вовсе — отфильтровано в запросе (`list_transfers`),
	// одним правилом на всех потребителей. Поэтому пустой список означает «сейчас
	// ничего не едет», а не «не было никогда»; ошибки остаются видны.
	useEffect(() => {
		if (!connected) {
			setRows([]);
			setQueue(null);
			setUploads([]);
			return;
		}
		let alive = true;
		const poll = async () => {
			const [r, q, u] = await Promise.all([
				commands.storageTransfers(100),
				commands.storageDownloadQueue(),
				commands.storageUploadQueue(),
			]);
			if (!alive) return;
			const list = r.status === 'ok' ? r.data : [];
			const queueNow = q.status === 'ok' ? q.data : null;
			setRows(list);
			setQueue(queueNow);
			const uploadsNow = u.status === 'ok' ? u.data : [];
			setUploads(uploadsNow);
			const busy =
				list.some((t) => t.state === 'active' || t.state === 'queued') ||
				(queueNow?.pending ?? 0) > 0 ||
				uploadsNow.length > 0;
			timer.current = window.setTimeout(poll, busy ? TICK_ACTIVE : TICK_IDLE);
		};
		void poll();
		return () => {
			alive = false;
			if (timer.current) window.clearTimeout(timer.current);
		};
	}, [connected]);

	// Без подключения кнопки нет вовсе. Раньше она оставалась в виде «off» — на
	// случай «хранилище заведено, но не поднялось», — но у того, кто облаком не
	// пользуется, это вечно висящий мёртвый элемент. Состояние подключения видно
	// на вкладке Настройки → Хранилище, туда же ведёт и всё остальное.
	if (!connected) return null;

	const s = summarize(rows);
	const pct = s.progress === null ? null : Math.round(s.progress * 100);
	const pending = queue?.pending ?? 0;
	const waitingUp = waitingUploads(uploads, rows).length;
	const busy = s.down + s.up + pending + waitingUp > 0;

	return (
		<>
			<Tooltip>
				<TooltipTrigger asChild>
					<div
						onClick={() => setOpen(true)}
						className={cn(
							'mr-2.5 flex cursor-pointer select-none items-center gap-0.5 rounded-3 border-[0.5px] bg-ws-well/60 px-2 py-0.5 font-mono text-base',
							s.failed > 0 ? 'border-destructive' : 'border-ws-4/50',
							// В покое приглушаем, но не убираем: исчезающий элемент панели
							// сдвигает соседей и его приходится искать заново.
							busy || s.failed > 0 ? 'opacity-100' : 'opacity-[0.45]',
							'hover:opacity-80',
						)}
					>
						{/* Очередь папками — тоже скачивание, просто байты ещё не поехали:
						    красить стрелку только по активной передаче значило бы показывать
						    покой сразу после нажатия «скачать папку». */}
						<ArrowDown size={15} strokeWidth={1.5} className={s.down + pending > 0 ? 'text-info' : undefined} />
						<ArrowUp size={15} strokeWidth={1.5} className={s.up + waitingUp > 0 ? 'text-success' : undefined} />
						{s.failed > 0 && <TriangleAlert size={15} strokeWidth={1.5} className='text-destructive' />}
						<span className='min-w-[1.875rem] text-right tabular-nums'>
							{pct !== null ? `${pct}%` : busy ? '…' : '—'}
						</span>
					</div>
				</TooltipTrigger>
				<TooltipContent side='bottom' className='text-xs'>
					{busy
						? `Скачивается: ${s.down}, заливается: ${s.up}` +
							(pending > 0 ? `, в очереди папками: ${pending}` : '') +
							(waitingUp > 0 ? `, ждут заливки: ${waitingUp}` : '')
						: s.failed > 0
							? `Ошибок передачи: ${s.failed}`
							: 'Синхронизация: очередь пуста'}
				</TooltipContent>
			</Tooltip>

			<SyncModal open={open} onClose={() => setOpen(false)} rows={rows} queue={queue} uploads={uploads} />
		</>
	);
}

// ─── Модалка ────────────────────────────────────────────────────────────────

function SyncModal({
	open,
	onClose,
	rows,
	queue,
	uploads,
}: {
	open: boolean;
	onClose: () => void;
	rows: TransferRow[];
	queue: DownloadQueueStatus | null;
	uploads: UploadQueueItem[];
}) {
	const [tab, setTab] = useState(0);
	// Итог действия над задачей. Нужен потому, что «Повторить» может закончиться
	// БЕЗ видимых последствий — файл уже синхронизирован или исчез с диска, задача
	// снимается, и строка просто исчезает. Молчаливое исчезновение читается как
	// «кнопка сломана», поэтому итог говорим словами.
	const [notice, setNotice] = useState<string | null>(null);

	return (
		<Dialog
			open={open}
			onOpenChange={(v) => {
				if (!v) onClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex max-h-[calc(100%-4rem)] max-w-[900px] flex-col gap-0 bg-popover p-0'
			>
				<DialogHeader className='px-6 pt-4 text-left'>
					<DialogTitle className='text-sm font-medium leading-normal'>Синхронизация</DialogTitle>
				</DialogHeader>

				<Tabs value={String(tab)} onValueChange={(v) => setTab(Number(v))} className='px-4'>
					<TabsList className='h-9 justify-start gap-0 rounded-none bg-transparent p-0'>
						{['Передачи', 'Локальные копии', 'Не в облаке'].map((label, i) => (
							<TabsTrigger
								key={label}
								value={String(i)}
								className='h-9 rounded-none border-b-2 border-transparent px-4 py-0 text-xs text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none'
							>
								{label}
							</TabsTrigger>
						))}
					</TabsList>
				</Tabs>

				{notice && <p className='bg-ws-hover px-4 py-1.5 text-[0.6875rem] text-info'>{notice}</p>}

				<div className='min-h-[300px] flex-auto overflow-y-auto border-y border-border'>
					{tab === 0 && <TransfersTab rows={rows} queue={queue} uploads={uploads} onNotice={setNotice} />}
					{tab === 1 && <LocalCopiesTab open={open} />}
					{tab === 2 && <NotUploadedTab open={open} onNotice={setNotice} />}
				</div>
			</DialogContent>
		</Dialog>
	);
}

function TransfersTab({
	rows,
	queue,
	uploads,
	onNotice,
}: {
	rows: TransferRow[];
	queue: DownloadQueueStatus | null;
	uploads: UploadQueueItem[];
	onNotice: (text: string) => void;
}) {
	const очередь = <UploadQueueList items={waitingUploads(uploads, rows)} />;
	// Серия «скачать папку»: сколько сделано из сколького и кнопка остановить всё.
	// Отменять по одной строке серию из сорока файлов невозможно физически.
	const серия =
		queue && queue.total > 0 && (queue.pending > 0 || queue.active > 0) ? (
			<div className='flex items-center gap-2 px-4 py-1.5'>
				<ArrowDown size={13} strokeWidth={1.5} opacity={0.7} className='shrink-0' />
				<span className='flex-1 text-[0.6875rem]'>
					Скачивание папками: {queue.done} из {queue.total} ({humanSize(queue.bytes)})
					{queue.failed > 0 && `, не удалось ${queue.failed}`}
				</span>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							className={ICON_BUTTON}
							onClick={() => {
								void commands.storageCancelDownloadQueue().then((r) => {
									onNotice(
										r.status === 'ok'
											? `Из очереди снято файлов: ${r.data}. Идущие передачи можно оборвать по одной.`
											: `Не удалось снять очередь: ${r.error}`,
									);
								});
							}}
						>
							<OctagonPause size={13} strokeWidth={1.5} />
						</Button>
					</TooltipTrigger>
					<TooltipContent side='bottom' className='text-xs'>
						Снять из очереди то, что ещё не началось
					</TooltipContent>
				</Tooltip>
			</div>
		) : null;

	if (rows.length === 0) {
		return (
			<>
				{серия}
				{очередь}
				{uploads.length === 0 && (
					<span className={EMPTY_NOTE}>
						{серия ? 'Байты ещё не поехали — очередь только что поставлена' : 'Сейчас ничего не передаётся'}
					</span>
				)}
			</>
		);
	}

	return (
		<>
			{серия}
			<div>
				{rows.map((t) => {
					const running = t.state === 'active' || t.state === 'queued';
					const pct = t.bytesTotal && t.bytesTotal > 0 ? Math.min(100, Math.round((t.bytesDone / t.bytesTotal) * 100)) : null;

					return (
						<div key={t.id} className={cn(ROW, 'py-1')}>
							<div className='flex items-center gap-2'>
								{t.direction === 'up' ? (
									<ArrowUp size={13} strokeWidth={1.5} opacity={0.7} className='shrink-0' />
								) : (
									<ArrowDown size={13} strokeWidth={1.5} opacity={0.7} className='shrink-0' />
								)}
								<span className='min-w-0 flex-1 truncate text-base'>{t.name}</span>
								<span className='text-[0.6875rem] text-ws-4'>{humanSize(t.bytesTotal)}</span>
								<span className='w-11 text-right text-[0.6875rem] tabular-nums'>{pct !== null ? `${pct}%` : t.state}</span>
								{running && (
									<Tooltip>
										<TooltipTrigger asChild>
											<Button
												variant='ghost'
												size='icon'
												className={ICON_BUTTON}
												onClick={() => void commands.storageCancelTransfer(t.id)}
											>
												<X size={12} strokeWidth={1.5} />
											</Button>
										</TooltipTrigger>
										<TooltipContent side='bottom' className='text-xs'>
											Отменить
										</TooltipContent>
									</Tooltip>
								)}

								{/* Упавшая передача требует решения человека, поэтому у неё свои
								    действия: повторить или снять задачу. Без них строка висела
								    вечно, и список переставал отвечать на вопрос «всё ли в порядке».
								    Если исходник исчез, «Повторить» сам снимает задачу и говорит
								    об этом текстом — молча удалять чужую задачу нельзя. */}
								{t.state === 'error' && (
									<>
										<Tooltip>
											<TooltipTrigger asChild>
												<Button
													variant='ghost'
													size='icon'
													className={ICON_BUTTON}
													onClick={() => {
														void commands.storageRetryTransfer(t.id).then((r) => {
															onNotice(r.status === 'ok' ? r.data : `Не удалось повторить: ${r.error}`);
														});
													}}
												>
													<RotateCcw size={12} strokeWidth={1.5} />
												</Button>
											</TooltipTrigger>
											<TooltipContent side='bottom' className='text-xs'>
												Повторить
											</TooltipContent>
										</Tooltip>
										<Tooltip>
											<TooltipTrigger asChild>
												<Button
													variant='ghost'
													size='icon'
													className={ICON_BUTTON}
													onClick={() => void commands.storageDismissTransfer(t.id)}
												>
													<Trash2 size={12} strokeWidth={1.5} />
												</Button>
											</TooltipTrigger>
											<TooltipContent side='bottom' className='text-xs'>
												Убрать задачу
											</TooltipContent>
										</Tooltip>
									</>
								)}
							</div>

							{running && <TransferProgress value={pct} />}

							{/* Ошибку показываем целиком: «байты уехали, но подтверждение не
							    прошло» — случай, требующий человека, и прятать его нельзя. */}
							{t.error && <span className='block text-[0.625rem] text-destructive'>{t.error}</span>}
						</div>
					);
				})}
			</div>
			{очередь}
		</>
	);
}

/**
 * Кто из очереди ещё не едет. Файл, у которого уже есть строка передачи, ушёл в
 * список выше — показывать его второй раз значило бы удваивать очередь.
 */
function waitingUploads(items: UploadQueueItem[], rows: TransferRow[]): UploadQueueItem[] {
	const going = new Set(rows.filter((t) => t.direction === 'up' && t.state === 'active').map((t) => t.name));
	return items.filter((i) => !(i.state === 'taken' && going.has(i.name)));
}

const СОСТОЯНИЕ_ОЧЕРЕДИ: Record<UploadQueueItem['state'], string> = {
	taken: 'следующий',
	ready: 'в очереди',
	settling: 'проверяем, дописан ли',
};

/** Сколько строк очереди рисуем: на тысячах файлов список сам по себе тормозит. */
const QUEUE_SHOWN = 200;

/**
 * «Ждут заливки» — всё, что программа знает и собирается залить, по порядку.
 * Заливка идёт по одному файлу, поэтому без этого списка за одной строкой
 * передачи не видно, сколько ещё впереди и движется ли очередь вообще.
 */
function UploadQueueList({ items }: { items: UploadQueueItem[] }) {
	if (items.length === 0) return null;
	const bytes = items.reduce((sum, i) => sum + (i.size ?? 0), 0);
	return (
		<>
			<div className='flex items-center gap-2 bg-ws-hover px-4 py-1.5'>
				<ArrowUp size={13} strokeWidth={1.5} opacity={0.7} className='shrink-0' />
				<span className='flex-1 text-[0.6875rem]'>
					Ждут заливки: {items.length}
					{bytes > 0 && ` (${humanSize(bytes)})`} — заливаются по одному, по порядку
				</span>
			</div>
			<div>
				{items.slice(0, QUEUE_SHOWN).map((i) => (
					<div key={i.path} className={cn(ROW, 'flex items-center py-0.5')}>
						<Tooltip>
							<TooltipTrigger asChild>
								<span className='min-w-0 flex-1 truncate text-sm text-muted-foreground'>{i.name}</span>
							</TooltipTrigger>
							<TooltipContent side='top' align='start' className='text-xs'>
								{i.path}
							</TooltipContent>
						</Tooltip>
						<span className='ml-2 text-[0.6875rem] text-ws-4'>{humanSize(i.size)}</span>
						<span
							className={cn(
								'w-[9.375rem] text-right text-[0.6875rem]',
								i.state === 'settling' ? 'text-ws-4' : 'text-info',
							)}
						>
							{СОСТОЯНИЕ_ОЧЕРЕДИ[i.state]}
						</span>
					</div>
				))}
				{items.length > QUEUE_SHOWN && (
					<span className='block px-4 py-1 text-xs text-ws-4'>…и ещё {items.length - QUEUE_SHOWN}</span>
				)}
			</div>
		</>
	);
}

/** Что означает причина — словами, а не кодом. */
const ПРИЧИНА: Record<string, string> = {
	new: 'в облаке нет',
	modified: 'правили здесь',
	stopped: 'остановлено вручную',
};

/**
 * «Не в облаке» — что лежит здесь и не уехало.
 *
 * Отдельная вкладка нужна из-за одного случая: остановленная вручную заливка сама
 * больше не начнётся (иначе кнопка «Остановить» ничего не значила бы). Значок такого
 * файла видно только в его папке, а вопрос «всё ли я отправил» — про зеркало целиком.
 * Без списка такой файл остаётся незамеченным навсегда.
 */
function NotUploadedTab({ open, onNotice }: { open: boolean; onNotice: (text: string) => void }) {
	const [rows, setRows] = useState<NotUploadedRow[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [query, setQuery] = useState('');
	const [sort, setSort] = useState<SortKey>('date');
	const [desc, setDesc] = useState(true);

	const load = useCallback(async () => {
		const r = await commands.storageNotUploaded(null);
		if (r.status === 'ok') {
			setRows(r.data);
			setError(null);
		} else setError(r.error);
	}, []);

	useEffect(() => {
		if (open) void load();
	}, [open, load]);

	const send = async (row: NotUploadedRow) => {
		const r = await commands.storageUploadNow(row.path);
		onNotice(
			r.status === 'ok'
				? `«${row.name}» поставлен в очередь заливки`
				: `Не удалось отправить «${row.name}»: ${r.error}`,
		);
		await load();
	};

	if (error) {
		return <span className={cn(EMPTY_NOTE, 'text-destructive')}>{error}</span>;
	}
	if (rows === null) return null;
	if (rows.length === 0) {
		return (
			<span className={EMPTY_NOTE}>Всё отправлено — здесь нет ничего, чего не было бы в облаке</span>
		);
	}

	const view = applyListView(rows, query, sort, desc, {
		name: (r) => r.name,
		where: (r) => `${r.folder} ${r.path}`,
		size: (r) => r.sizeBytes,
		date: (r) => r.mtime,
	});

	return (
		<>
			<ListControls
				query={query}
				onQuery={setQuery}
				sort={sort}
				onSort={setSort}
				desc={desc}
				onDesc={setDesc}
				dateLabel='По дате изменения'
				shown={view.length}
				total={rows.length}
			/>

			<div>
				{view.map((f) => (
					<div key={f.path} className={cn(ROW, 'flex items-center gap-2 py-[3px]')}>
						{f.reason === 'stopped' ? (
							<Tooltip>
								<TooltipTrigger asChild>
									<OctagonPause size={13} strokeWidth={1.5} className='shrink-0 text-warning' />
								</TooltipTrigger>
								<TooltipContent side='bottom' className='text-xs'>
									Заливку остановили вручную — сама она не возобновится
								</TooltipContent>
							</Tooltip>
						) : (
							<ArrowUp size={13} strokeWidth={1.5} opacity={0.6} className='shrink-0' />
						)}

						<div className='min-w-0 flex-1'>
							<p className='truncate text-base'>{f.name}</p>
							<span className='block truncate text-[0.625rem] text-ws-4'>
								{f.folder || f.path} · {ПРИЧИНА[f.reason] ?? f.reason}
							</span>
						</div>

						<span className='w-[5.625rem] text-right text-[0.6875rem] text-ws-4'>{sinceText(f.mtime)}</span>
						<span className='w-[4.375rem] text-right text-[0.6875rem] tabular-nums'>{humanSize(f.sizeBytes)}</span>

						<Tooltip>
							<TooltipTrigger asChild>
								<Button variant='ghost' size='icon' className={ICON_BUTTON} onClick={() => void send(f)}>
									<CloudUpload size={13} strokeWidth={1.5} />
								</Button>
							</TooltipTrigger>
							<TooltipContent side='bottom' className='text-xs'>
								Отправить в облако сейчас
							</TooltipContent>
						</Tooltip>
					</div>
				))}
			</div>
		</>
	);
}

function LocalCopiesTab({ open }: { open: boolean }) {
	const [files, setFiles] = useState<LocalFileRow[] | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [query, setQuery] = useState('');
	// По умолчанию сверху лежит то, к чему давно не обращались: именно это вытеснится
	// первым, и именно это человек ищет, когда пришёл освобождать место.
	const [sort, setSort] = useState<SortKey>('date');
	const [desc, setDesc] = useState(false);

	const load = useCallback(async () => {
		const r = await commands.storageLocalFiles();
		if (r.status === 'ok') setFiles(r.data);
		else setError(r.error);
	}, []);

	useEffect(() => {
		if (open) void load();
	}, [open, load]);

	const drop = async (fileId: string) => {
		setBusyId(fileId);
		setError(null);
		const r = await commands.storageDropLocal(fileId);
		if (r.status === 'error') setError(r.error);
		setBusyId(null);
		await load();
	};

	if (error) {
		return <span className={cn(EMPTY_NOTE, 'text-destructive')}>{error}</span>;
	}
	if (files === null) return null;
	if (files.length === 0) {
		return (
			<span className={EMPTY_NOTE}>Локальных копий нет — всё только в облаке</span>
		);
	}

	const total = files.reduce((s, f) => s + f.sizeBytes, 0);
	const view = applyListView(files, query, sort, desc, {
		name: (f) => f.name,
		// И подпись проекта, и полный путь: в строке видно «Пользователь X / test 1»,
		// а искать человек может по вложенной папке («zzz») — она есть только в пути.
		where: (f) => `${f.project} ${f.path}`,
		size: (f) => f.sizeBytes,
		date: (f) => f.lastAccess,
	});

	return (
		<>
			<ListControls
				query={query}
				onQuery={setQuery}
				sort={sort}
				onSort={setSort}
				desc={desc}
				onDesc={setDesc}
				dateLabel='По дате обращения'
				shown={view.length}
				total={files.length}
			/>

			<div className='flex items-center gap-2 px-4 py-1'>
				<HardDriveDownload size={13} strokeWidth={1} opacity={0.6} className='shrink-0' />
				<span className='text-[0.6875rem] text-ws-4'>
					{files.length} файлов занимают {humanSize(total)}. Здесь только синхронизированные копии — удалить их безопасно, файл останется в
					облаке.
				</span>
			</div>

			<div>
				{view.map((f) => (
					<div key={f.fileId} className={cn(ROW, 'flex items-center gap-2 py-[3px]')}>
						<div className='min-w-0 flex-1'>
							<p className='truncate text-base'>{f.name}</p>
							<span className='block truncate text-[0.625rem] text-ws-4'>{f.project || f.path}</span>
						</div>

						{f.pinned && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Pin size={12} strokeWidth={1.5} opacity={0.6} className='shrink-0' />
								</TooltipTrigger>
								<TooltipContent side='bottom' className='text-xs'>
									Оставлен оффлайн — вытеснение его не тронет
								</TooltipContent>
							</Tooltip>
						)}

						<span className='w-[5.625rem] text-right text-[0.6875rem] text-ws-4'>{sinceText(f.lastAccess)}</span>
						<span className='w-[4.375rem] text-right text-[0.6875rem] tabular-nums'>{humanSize(f.sizeBytes)}</span>

						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant='ghost'
									size='icon'
									className={ICON_BUTTON}
									disabled={busyId === f.fileId}
									onClick={() => void drop(f.fileId)}
								>
									<Trash2 size={13} strokeWidth={1.5} />
								</Button>
							</TooltipTrigger>
							<TooltipContent side='bottom' className='text-xs'>
								Удалить локальную копию (файл останется в облаке)
							</TooltipContent>
						</Tooltip>
					</div>
				))}
			</div>
		</>
	);
}
