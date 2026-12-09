// Модалка «Информация»: дерево ТОЛЬКО из папок с итогами по поддереву.
//
// Четыре колонки — имя, файлов, размер, локально. Последняя превращает справку в
// маленький менеджер места: видно не только «сколько там», но и «сколько уже у
// меня», а значит есть что освобождать.
//
// Раскрытие ленивое: один агрегирующий запрос на уровень. Сразу тянуть всё
// дерево значило бы считать поддеревья, в которые человек не заглянет.

import { ChevronDown, ChevronRight, CircleHelp, Folder, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import type { SubtreeStats } from '@/bindings';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { commands } from '@/Utils/specta';
import { humanSize } from '@/Utils/format';

const join = (base: string, name: string) => (base ? `${base}/${name}` : name);

interface Props {
	open: boolean;
	projectId: string | null;
	/** С какой папки начинать. `''` — корень проекта. */
	rootPath: string;
	title?: string;
	onClose: () => void;
	/** Перейти к папке в основном интерфейсе. */
	onNavigate?: (folderPath: string) => void;
}

export function StorageInfoModal({ open, projectId, rootPath, title, onClose, onNavigate }: Props) {
	const [stats, setStats] = useState<Record<string, SubtreeStats>>({});
	const [expanded, setExpanded] = useState<Set<string>>(new Set());
	const [loading, setLoading] = useState<Set<string>>(new Set());

	const load = useCallback(
		async (path: string) => {
			if (!projectId) return;
			setLoading((s) => new Set(s).add(path));
			const r = await commands.storageSubtreeStats(projectId, path);
			if (r.status === 'ok') setStats((s) => ({ ...s, [path]: r.data }));
			setLoading((s) => {
				const n = new Set(s);
				n.delete(path);
				return n;
			});
		},
		[projectId],
	);

	useEffect(() => {
		if (open && projectId) {
			setStats({});
			setExpanded(new Set([rootPath]));
			void load(rootPath);
		}
	}, [open, projectId, rootPath, load]);

	const toggle = (path: string) => {
		setExpanded((s) => {
			const n = new Set(s);
			if (n.has(path)) n.delete(path);
			else {
				n.add(path);
				if (!stats[path]) void load(path);
			}
			return n;
		});
	};

	const root = stats[rootPath];

	const renderLevel = (path: string, depth: number) => {
		const st = stats[path];
		if (!st) return null;

		return st.children.map((c) => {
			const childPath = c.isFolder ? join(path, c.name) : path;
			const isOpen = c.isFolder && expanded.has(childPath);

			return (
				<div key={`${path}/${c.name}`}>
					<div
						className={cn(
							'flex items-center gap-2 py-0.5 pr-2 hover:bg-ws-hover',
							// Служебные папки не прячем, но приглушаем: «проект 52 ГБ»
							// включает логи и статистику, и это надо отличать от контента.
							c.internal && 'opacity-[0.45]',
						)}
						style={{ paddingLeft: 8 + depth * 16 }}
					>
						{c.isFolder ? (
							<div onClick={() => toggle(childPath)} className='flex w-3 shrink-0 cursor-pointer'>
								{isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
							</div>
						) : (
							<div className='w-3 shrink-0' />
						)}

						{c.isFolder ? (
							<Folder size={12} strokeWidth={1} opacity={0.6} className='shrink-0' />
						) : (
							<div className='w-3 shrink-0' />
						)}

						<span
							onDoubleClick={() => c.isFolder && onNavigate?.(childPath)}
							className={cn('flex-1 truncate text-xs', c.isFolder ? 'cursor-pointer' : 'cursor-default')}
						>
							{c.name || <i className='opacity-60'>файлы здесь</i>}
						</span>

						<span className={NUM}>{c.files || '—'}</span>
						<span className={NUM}>{humanSize(c.bytes)}</span>
						<span className={cn(NUM, c.localBytes ? 'text-success' : 'text-ws-4')}>{humanSize(c.localBytes)}</span>
					</div>

					{isOpen && renderLevel(childPath, depth + 1)}
					{isOpen && loading.has(childPath) && (
						<div className='py-0.5' style={{ paddingLeft: 24 + depth * 16 }}>
							<Loader2 size={10} className='animate-spin text-primary' />
						</div>
					)}
				</div>
			);
		});
	};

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
				className='flex max-h-[calc(100%-4rem)] max-w-[600px] flex-col gap-0 bg-popover p-0'
			>
				{/* Текст — прямо в `DialogTitle` (это `h2`), без вложенного заголовка:
				    заголовок внутри заголовка — невалидный HTML, и React ругается в консоль
				    на каждое открытие модалки. */}
				<DialogHeader className='px-6 pb-2 pt-4 text-left'>
					<DialogTitle className='text-sm font-medium leading-normal'>{title ?? 'Информация'}</DialogTitle>
				</DialogHeader>

				<div className='flex-auto overflow-y-auto border-y border-border'>
					{/* «Не знаю» и «пусто» — разные вещи. Показать «0 файлов» там, где мы
					    просто не спрашивали, значит соврать. */}
					{root && !root.known ? (
						<div className='flex flex-col items-center gap-2 py-6'>
							<CircleHelp size={20} strokeWidth={1} opacity={0.5} />
							<span className='text-xs text-ws-4'>Этот проект ещё не синхронизирован — содержимое неизвестно</span>
							<Button
								variant='ghost'
								size='sm'
								className='text-primary'
								onClick={() => {
									if (projectId) void commands.storageCatchUp(projectId).then(() => load(rootPath));
								}}
							>
								Загрузить дерево
							</Button>
						</div>
					) : (
						<>
							<div className='flex gap-2 border-b border-border px-2 py-1'>
								<div className='w-6 shrink-0' />
								<span className='flex-1 text-[0.625rem] text-ws-4'>Папка</span>
								<span className={cn(NUM, 'text-[0.625rem] text-ws-4')}>Файлов</span>
								<span className={cn(NUM, 'text-[0.625rem] text-ws-4')}>Размер</span>
								<Tooltip>
									<TooltipTrigger asChild>
										<span className={cn(NUM, 'text-[0.625rem] text-ws-4')}>Локально</span>
									</TooltipTrigger>
									<TooltipContent side='bottom' className='text-xs'>
										Сколько из этого уже скачано на этот компьютер
									</TooltipContent>
								</Tooltip>
							</div>

							<div className='max-h-[400px] overflow-y-auto'>
								{loading.has(rootPath) && !root ? (
									<div className='flex justify-center p-4'>
										<Loader2 size={14} className='animate-spin text-primary' />
									</div>
								) : (
									renderLevel(rootPath, 0)
								)}
							</div>

							{root && (
								<div className='flex gap-2 border-t border-border px-2 py-1'>
									<div className='w-6 shrink-0' />
									<span className='flex-1 text-[0.6875rem]'>Всего</span>
									<span className={NUM}>{root.files}</span>
									<span className={NUM}>{humanSize(root.bytes)}</span>
									<span className={cn(NUM, 'text-success')}>{humanSize(root.localBytes)}</span>
								</div>
							)}
						</>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** Числовая колонка: ширина под «999.9 ГБ», цифры одной ширины. */
const NUM = 'w-[4.25rem] shrink-0 text-right text-[0.6875rem] tabular-nums';
