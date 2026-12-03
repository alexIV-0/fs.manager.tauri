// Поиск и сортировка для списочных вкладок окна «Синхронизация».
//
// Одна реализация на все вкладки намеренно: списки разные («Локальные копии», «Не в
// облаке»), а вопросы к ним одни и те же — найти файл по части имени и разложить по
// размеру, дате или алфавиту. Две копии этой логики разошлись бы на первой же правке,
// как уже разошлось сравнение значков (см. `sameStorage`).
//
// Фильтр ищет и по имени, и по пути/папке: человек помнит либо «как называется», либо
// «где лежит», и заставлять его выбирать заранее незачем.

import { ArrowDownWideNarrow, ArrowUpNarrowWide, Search } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';

export type SortKey = 'name' | 'size' | 'date';

/** Что читать у строки, чтобы её отфильтровать и отсортировать. */
export interface ListFields<T> {
	name: (row: T) => string;
	/** Где лежит — второе поле поиска. */
	where: (row: T) => string;
	size: (row: T) => number;
	/** Unix-секунды: mtime, последнее обращение — что осмысленно для этого списка. */
	date: (row: T) => number;
}

export function applyListView<T>(
	rows: T[],
	query: string,
	sort: SortKey,
	desc: boolean,
	f: ListFields<T>,
): T[] {
	const q = query.trim().toLowerCase();
	const found = q
		? rows.filter((r) => f.name(r).toLowerCase().includes(q) || f.where(r).toLowerCase().includes(q))
		: rows.slice();

	found.sort((a, b) => {
		// Алфавит — с локалью и без учёта регистра: `localeCompare` для «Ё» и «ё»
		// даёт то, что человек ожидает, а побайтовое сравнение — нет.
		const d =
			sort === 'name'
				? f.name(a).localeCompare(f.name(b), 'ru', { sensitivity: 'base' })
				: sort === 'size'
					? f.size(a) - f.size(b)
					: f.date(a) - f.date(b);
		return desc ? -d : d;
	});

	return found;
}

interface Props {
	query: string;
	onQuery: (v: string) => void;
	sort: SortKey;
	onSort: (v: SortKey) => void;
	desc: boolean;
	onDesc: (v: boolean) => void;
	/** Подпись даты у этого списка: «Изменён» или «Обращались». */
	dateLabel: string;
	/** Сколько показано из сколького — чтобы фильтр не выглядел как пустой список. */
	shown: number;
	total: number;
}

export function ListControls({ query, onQuery, sort, onSort, desc, onDesc, dateLabel, shown, total }: Props) {
	return (
		<div className='flex items-center gap-2 px-4 py-1.5'>
			<Search size={13} strokeWidth={1.5} opacity={0.6} className='shrink-0' />
			<Input
				value={query}
				onChange={(e) => onQuery(e.target.value)}
				placeholder='Поиск по имени или папке'
				className='h-auto min-w-0 flex-1 py-0.5 text-base md:text-base'
			/>

			<Select value={sort} onValueChange={(v) => onSort(v as SortKey)}>
				<SelectTrigger className='h-auto w-auto min-w-[6.875rem] gap-1 py-0.5 text-[0.9375rem]'>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value='name' className='text-[0.9375rem]'>
						По алфавиту
					</SelectItem>
					<SelectItem value='size' className='text-[0.9375rem]'>
						По размеру
					</SelectItem>
					<SelectItem value='date' className='text-[0.9375rem]'>
						{dateLabel}
					</SelectItem>
				</SelectContent>
			</Select>

			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						variant='ghost'
						size='icon'
						className='h-auto w-auto shrink-0 rounded-full p-0.5 hover:bg-ws-hover hover:text-foreground [&_svg]:size-auto'
						onClick={() => onDesc(!desc)}
					>
						{desc ? (
							<ArrowDownWideNarrow size={14} strokeWidth={1.5} />
						) : (
							<ArrowUpNarrowWide size={14} strokeWidth={1.5} />
						)}
					</Button>
				</TooltipTrigger>
				<TooltipContent side='bottom' className='text-xs'>
					{desc ? 'По убыванию' : 'По возрастанию'}
				</TooltipContent>
			</Tooltip>

			{shown !== total && (
				<Tooltip>
					<TooltipTrigger asChild>
						<span className='whitespace-nowrap text-[0.6875rem] opacity-60'>
							{shown} из {total}
						</span>
					</TooltipTrigger>
					<TooltipContent side='bottom' className='text-xs'>
						Показано после фильтра
					</TooltipContent>
				</Tooltip>
			)}
		</div>
	);
}
