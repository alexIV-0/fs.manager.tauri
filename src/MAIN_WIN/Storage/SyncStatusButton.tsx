// Кнопка синхронизации в верхней панели + модалка с двумя закладками.
//
// Кнопка сделана в том же виде, что счётчик итераций рядом: рамка, тёмный фон,
// монospace. Две стрелки — скачивание и заливка, рядом процент. В покое приглушена,
// но не исчезает: пропадающий элемент в панели сбивает раскладку. Совсем её нет
// только без подключённого хранилища — там управлять нечем.

import {
	Box,
	Dialog,
	DialogContent,
	DialogTitle,
	IconButton,
	LinearProgress,
	List,
	ListItem,
	Stack,
	Tab,
	Tabs,
	Tooltip,
	Typography,
} from '@mui/material';
import { ArrowDown, ArrowUp, CloudUpload, HardDriveDownload, OctagonPause, Pin, RotateCcw, Trash2, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { DownloadQueueStatus, LocalFileRow, NotUploadedRow, TransferRow, UploadQueueItem } from '@/bindings';
import { storage_store } from '@/Store/MainWin/storage_store';
import { commands } from '@/Utils/specta';
import { applyListView, ListControls, type SortKey } from './ListControls';
import { humanSize } from '@/Utils/format';
import { sinceText } from './syncText';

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
			<Tooltip
				title={
					busy
						? `Скачивается: ${s.down}, заливается: ${s.up}` +
							(pending > 0 ? `, в очереди папками: ${pending}` : '') +
							(waitingUp > 0 ? `, ждут заливки: ${waitingUp}` : '')
						: s.failed > 0
							? `Ошибок передачи: ${s.failed}`
							: 'Синхронизация: очередь пуста'
				}
			>
				<Box
					onClick={() => setOpen(true)}
					sx={{
						display: 'flex',
						alignItems: 'center',
						gap: '2px',
						mr: '10px',
						px: '8px',
						py: '2px',
						border: `0.5px solid ${s.failed > 0 ? '#f85149' : 'rgba(150,150,150,0.5)'}`,
						borderRadius: '3px',
						backgroundColor: 'rgba(0,0,0,0.35)',
						cursor: 'pointer',
						fontSize: '16px',
						fontFamily: 'monospace',
						userSelect: 'none',
						// В покое приглушаем, но не убираем: исчезающий элемент панели
						// сдвигает соседей и его приходится искать заново.
						opacity: busy || s.failed > 0 ? 1 : 0.45,
						'&:hover': { opacity: 0.8 },
					}}
				>
					{/* Очередь папками — тоже скачивание, просто байты ещё не поехали:
					    красить стрелку только по активной передаче значило бы показывать
					    покой сразу после нажатия «скачать папку». */}
					<ArrowDown size={15} strokeWidth={1.5} style={{ color: s.down + pending > 0 ? '#58a6ff' : undefined }} />
					<ArrowUp size={15} strokeWidth={1.5} style={{ color: s.up + waitingUp > 0 ? '#3fb950' : undefined }} />
					{s.failed > 0 && <TriangleAlert size={15} strokeWidth={1.5} style={{ color: '#f85149' }} />}
					<Box component='span' sx={{ minWidth: 30, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
						{pct !== null ? `${pct}%` : busy ? '…' : '—'}
					</Box>
				</Box>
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
		<Dialog open={open} onClose={onClose} maxWidth='md' fullWidth>
			<DialogTitle component='div' sx={{ pb: 0 }}>
				<Typography variant='subtitle2'>Синхронизация</Typography>
			</DialogTitle>

			<Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ px: 2, minHeight: 36 }}>
				<Tab label='Передачи' sx={{ minHeight: 36, fontSize: 12 }} />
				<Tab label='Локальные копии' sx={{ minHeight: 36, fontSize: 12 }} />
				<Tab label='Не в облаке' sx={{ minHeight: 36, fontSize: 12 }} />
			</Tabs>

			{notice && (
				<Typography
					variant='caption'
					sx={{ px: 2, py: '6px', fontSize: 11, color: 'info.main', bgcolor: 'action.hover' }}
				>
					{notice}
				</Typography>
			)}

			<DialogContent dividers sx={{ p: 0, minHeight: 300, maxHeight: '80%' }}>
				{tab === 0 && <TransfersTab rows={rows} queue={queue} uploads={uploads} onNotice={setNotice} />}
				{tab === 1 && <LocalCopiesTab open={open} />}
				{tab === 2 && <NotUploadedTab open={open} onNotice={setNotice} />}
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
			<Stack direction='row' spacing={1} sx={{ px: 2, py: '6px', alignItems: 'center' }}>
				<ArrowDown size={13} strokeWidth={1.5} opacity={0.7} />
				<Typography variant='caption' sx={{ flex: 1, fontSize: 11 }}>
					Скачивание папками: {queue.done} из {queue.total} ({humanSize(queue.bytes)})
					{queue.failed > 0 && `, не удалось ${queue.failed}`}
				</Typography>
				<Tooltip title='Снять из очереди то, что ещё не началось' arrow>
					<IconButton
						size='small'
						sx={{ p: '2px' }}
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
					</IconButton>
				</Tooltip>
			</Stack>
		) : null;

	if (rows.length === 0) {
		return (
			<>
				{серия}
				{очередь}
				{uploads.length === 0 && (
					<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'text.disabled' }}>
						{серия ? 'Байты ещё не поехали — очередь только что поставлена' : 'Сейчас ничего не передаётся'}
					</Typography>
				)}
			</>
		);
	}

	return (
		<>
			{серия}
			<List disablePadding>
				{rows.map((t) => {
					const running = t.state === 'active' || t.state === 'queued';
					const pct = t.bytesTotal && t.bytesTotal > 0 ? Math.min(100, Math.round((t.bytesDone / t.bytesTotal) * 100)) : null;

					return (
						<ListItem key={t.id} divider sx={{ display: 'block', py: '4px' }}>
							<Stack direction='row' alignItems='center' spacing={1}>
								{t.direction === 'up' ? (
									<ArrowUp size={13} strokeWidth={1.5} opacity={0.7} />
								) : (
									<ArrowDown size={13} strokeWidth={1.5} opacity={0.7} />
								)}
								<Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0, fontSize: 16 }}>
									{t.name}
								</Typography>
								<Typography variant='caption' sx={{ color: 'text.disabled', fontSize: 11 }}>
									{humanSize(t.bytesTotal)}
								</Typography>
								<Typography variant='caption' sx={{ width: 44, textAlign: 'right', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
									{pct !== null ? `${pct}%` : t.state}
								</Typography>
								{running && (
									<Tooltip title='Отменить' arrow>
										<IconButton size='small' sx={{ p: '2px' }} onClick={() => void commands.storageCancelTransfer(t.id)}>
											<X size={12} strokeWidth={1.5} />
										</IconButton>
									</Tooltip>
								)}

								{/* Упавшая передача требует решения человека, поэтому у неё свои
								    действия: повторить или снять задачу. Без них строка висела
								    вечно, и список переставал отвечать на вопрос «всё ли в порядке».
								    Если исходник исчез, «Повторить» сам снимает задачу и говорит
								    об этом текстом — молча удалять чужую задачу нельзя. */}
								{t.state === 'error' && (
									<>
										<Tooltip title='Повторить' arrow>
											<IconButton
												size='small'
												sx={{ p: '2px' }}
												onClick={() => {
													void commands.storageRetryTransfer(t.id).then((r) => {
														onNotice(r.status === 'ok' ? r.data : `Не удалось повторить: ${r.error}`);
													});
												}}
											>
												<RotateCcw size={12} strokeWidth={1.5} />
											</IconButton>
										</Tooltip>
										<Tooltip title='Убрать задачу' arrow>
											<IconButton size='small' sx={{ p: '2px' }} onClick={() => void commands.storageDismissTransfer(t.id)}>
												<Trash2 size={12} strokeWidth={1.5} />
											</IconButton>
										</Tooltip>
									</>
								)}
							</Stack>

							{running && (
								<LinearProgress variant={pct === null ? 'indeterminate' : 'determinate'} value={pct ?? 0} sx={{ height: 2, mt: '2px' }} />
							)}

							{/* Ошибку показываем целиком: «байты уехали, но подтверждение не
							    прошло» — случай, требующий человека, и прятать его нельзя. */}
							{t.error && (
								<Typography variant='caption' sx={{ display: 'block', fontSize: 10, color: 'error.main' }}>
									{t.error}
								</Typography>
							)}
						</ListItem>
					);
				})}
			</List>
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
			<Stack direction='row' spacing={1} sx={{ px: 2, py: '6px', alignItems: 'center', bgcolor: 'action.hover' }}>
				<ArrowUp size={13} strokeWidth={1.5} opacity={0.7} />
				<Typography variant='caption' sx={{ flex: 1, fontSize: 11 }}>
					Ждут заливки: {items.length}
					{bytes > 0 && ` (${humanSize(bytes)})`} — заливаются по одному, по порядку
				</Typography>
			</Stack>
			<List disablePadding>
				{items.slice(0, QUEUE_SHOWN).map((i) => (
					<ListItem key={i.path} divider sx={{ py: '2px' }}>
						<Tooltip title={i.path} arrow placement='top-start'>
							<Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0, fontSize: 14, color: 'text.secondary' }}>
								{i.name}
							</Typography>
						</Tooltip>
						<Typography variant='caption' sx={{ color: 'text.disabled', fontSize: 11, ml: 1 }}>
							{humanSize(i.size)}
						</Typography>
						<Typography variant='caption' sx={{ width: 150, textAlign: 'right', fontSize: 11, color: i.state === 'settling' ? 'text.disabled' : 'info.main' }}>
							{СОСТОЯНИЕ_ОЧЕРЕДИ[i.state]}
						</Typography>
					</ListItem>
				))}
				{items.length > QUEUE_SHOWN && (
					<Typography variant='caption' sx={{ display: 'block', px: 2, py: '4px', color: 'text.disabled' }}>
						…и ещё {items.length - QUEUE_SHOWN}
					</Typography>
				)}
			</List>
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
		return (
			<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'error.main' }}>
				{error}
			</Typography>
		);
	}
	if (rows === null) return null;
	if (rows.length === 0) {
		return (
			<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'text.disabled' }}>
				Всё отправлено — здесь нет ничего, чего не было бы в облаке
			</Typography>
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

			<List disablePadding>
				{view.map((f) => (
					<ListItem key={f.path} divider sx={{ py: '3px', gap: 1 }}>
						{f.reason === 'stopped' ? (
							<Tooltip title='Заливку остановили вручную — сама она не возобновится' arrow>
								<OctagonPause size={13} strokeWidth={1.5} color='#e8a33d' />
							</Tooltip>
						) : (
							<ArrowUp size={13} strokeWidth={1.5} opacity={0.6} />
						)}

						<Box sx={{ flex: 1, minWidth: 0 }}>
							<Typography variant='body2' noWrap sx={{ fontSize: 16 }}>
								{f.name}
							</Typography>
							<Typography variant='caption' noWrap sx={{ display: 'block', fontSize: 10, color: 'text.disabled' }}>
								{f.folder || f.path} · {ПРИЧИНА[f.reason] ?? f.reason}
							</Typography>
						</Box>

						<Typography variant='caption' sx={{ fontSize: 11, color: 'text.disabled', width: 90, textAlign: 'right' }}>
							{sinceText(f.mtime)}
						</Typography>
						<Typography variant='caption' sx={{ fontSize: 11, width: 70, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
							{humanSize(f.sizeBytes)}
						</Typography>

						<Tooltip title='Отправить в облако сейчас' arrow>
							<IconButton size='small' sx={{ p: '2px' }} onClick={() => void send(f)}>
								<CloudUpload size={13} strokeWidth={1.5} />
							</IconButton>
						</Tooltip>
					</ListItem>
				))}
			</List>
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
		return (
			<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'error.main' }}>
				{error}
			</Typography>
		);
	}
	if (files === null) return null;
	if (files.length === 0) {
		return (
			<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'text.disabled' }}>
				Локальных копий нет — всё только в облаке
			</Typography>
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

			<Stack direction='row' spacing={1} sx={{ px: 2, py: '4px', alignItems: 'center' }}>
				<HardDriveDownload size={13} strokeWidth={1} opacity={0.6} />
				<Typography variant='caption' sx={{ color: 'text.disabled', fontSize: 11 }}>
					{files.length} файлов занимают {humanSize(total)}. Здесь только синхронизированные копии — удалить их безопасно, файл останется в
					облаке.
				</Typography>
			</Stack>

			<List disablePadding>
				{view.map((f) => (
					<ListItem key={f.fileId} divider sx={{ py: '3px', gap: 1 }}>
						<Box sx={{ flex: 1, minWidth: 0 }}>
							<Typography variant='body2' noWrap sx={{ fontSize: 16 }}>
								{f.name}
							</Typography>
							<Typography variant='caption' noWrap sx={{ display: 'block', fontSize: 10, color: 'text.disabled' }}>
								{f.project || f.path}
							</Typography>
						</Box>

						{f.pinned && (
							<Tooltip title='Оставлен оффлайн — вытеснение его не тронет' arrow>
								<Pin size={12} strokeWidth={1.5} opacity={0.6} />
							</Tooltip>
						)}

						<Typography variant='caption' sx={{ fontSize: 11, color: 'text.disabled', width: 90, textAlign: 'right' }}>
							{sinceText(f.lastAccess)}
						</Typography>
						<Typography variant='caption' sx={{ fontSize: 11, width: 70, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
							{humanSize(f.sizeBytes)}
						</Typography>

						<Tooltip title='Удалить локальную копию (файл останется в облаке)' arrow>
							<IconButton size='small' sx={{ p: '2px' }} disabled={busyId === f.fileId} onClick={() => void drop(f.fileId)}>
								<Trash2 size={13} strokeWidth={1.5} />
							</IconButton>
						</Tooltip>
					</ListItem>
				))}
			</List>
		</>
	);
}
