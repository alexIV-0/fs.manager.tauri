// Левая колонка вкладки «Нода» (v2): строки ноды в том порядке, в каком их рисует
// `uiNodeFromDescription` на холсте — входы-файлы (порты, всегда сверху), поля, блок кнопки «+»
// (`customInputs`, только просмотр). Ниже отдельно — выход: программа ведёт один, первый;
// остальные видит только сайт.
//
// Кружок слева — в строку можно подключить связь (порт или поле с `input`). Порядок —
// перетаскиванием внутри своей группы (порты между собой, поля между собой; dnd-kit, как во
// вкладке полей v1). Закрытый список (задан кодом) — без перетаскивания, добавления и удаления.
// Поля, скрытые сейчас условием показа (по значениям превью), — приглушены.

import type { ReactNode } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Lock, Plus, Trash2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@kit/ui/dropdown-menu';
import type { FieldKind, NodeCustomInputs, NodeField, NodePort, PortType } from '@kit/plugin/contract';
import type { ItemGroup, ListKind, NodeBody, Selection } from './model';
import { FIELD_KINDS, FIELD_KIND_HINTS, FIELD_KIND_SHORT, describeCondition, isLocked, itemFrozen, itemPath, textRu } from './model';
import { LOCKED_TEXT } from './ui';

const sectionTitle = 'text-[0.6875rem] font-semibold uppercase tracking-wide text-ws-3';

function typesText(t: PortType | PortType[]): string {
	return Array.isArray(t) ? t.join(' | ') : t;
}

// ── Строка ───────────────────────────────────────────────────────────────────

type RowProps = {
	selected: boolean;
	muted?: boolean;
	/** В строку можно подключить связь — кружок слева. */
	connectable: boolean;
	title: string;
	sub: string;
	notes?: { text: string; tone?: 'warning' | 'muted' }[];
	lockedMark: boolean;
	canDelete: boolean;
	onSelect: () => void;
	onDelete?: () => void;
};

/** Вид строки; `drag` — ручка и привязка dnd-kit от SortableRow. */
function RowView({
	selected,
	muted,
	connectable,
	title,
	sub,
	notes,
	lockedMark,
	canDelete,
	onSelect,
	onDelete,
	drag,
}: RowProps & {
	drag?: { setNodeRef: (el: HTMLElement | null) => void; style: React.CSSProperties; handle: Record<string, unknown> | null };
}) {
	return (
		<div
			ref={drag?.setNodeRef}
			style={drag?.style}
			onClick={onSelect}
			className={cn(
				'group/row flex cursor-pointer items-center gap-1 border-l-[3px] py-1 pl-0.5 pr-1',
				selected ? 'border-l-primary bg-primary/10' : 'border-l-transparent hover:bg-ws-hover',
				muted && !selected && 'opacity-55',
			)}
		>
			<span {...(drag?.handle ?? {})} className={cn('shrink-0 text-ws-4', drag?.handle ? 'cursor-grab hover:text-ws-2' : 'opacity-0')} onClick={(e) => e.stopPropagation()}>
				<GripVertical className='h-3.5 w-3.5' />
			</span>
			<span
				className={cn('h-2.5 w-2.5 shrink-0 rounded-full', connectable ? 'border-2 border-ws-2 bg-ws-well' : 'border border-transparent')}
				title={connectable ? 'можно подключить связь' : undefined}
			/>
			<div className='flex min-w-0 flex-1 flex-col'>
				<span className='truncate text-xs text-ws-1'>{title}</span>
				<span className='truncate font-mono text-[0.625rem] text-ws-4'>{sub}</span>
				{notes?.map((n, i) => (
					<span key={i} title={n.text} className={cn('truncate text-[0.625rem]', n.tone === 'warning' ? 'text-warning' : 'text-ws-3')}>
						{n.text}
					</span>
				))}
			</div>
			{lockedMark && (
				<span title={LOCKED_TEXT} className='shrink-0 text-warning'>
					<Lock className='h-3 w-3' />
				</span>
			)}
			{canDelete && onDelete && (
				<button
					type='button'
					onClick={(e) => {
						e.stopPropagation();
						onDelete();
					}}
					className='shrink-0 rounded p-0.5 text-ws-4 opacity-0 hover:text-destructive group-hover/row:opacity-100'
					aria-label='Удалить'
				>
					<Trash2 className='h-3 w-3' />
				</button>
			)}
		</div>
	);
}

/** Строка внутри SortableBlock. */
function SortableRow({ sortId, dragDisabled, ...row }: RowProps & { sortId: string; dragDisabled: boolean }) {
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sortId, disabled: dragDisabled });
	return (
		<RowView
			{...row}
			drag={{
				setNodeRef,
				style: { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : undefined },
				handle: dragDisabled ? null : { ...attributes, ...listeners },
			}}
		/>
	);
}

/** Перетаскивание внутри одной группы; id для dnd-kit — по позиции (id элементов правятся). */
function SortableBlock({ group, count, onMove, children }: { group: ItemGroup; count: number; onMove: (from: number, to: number) => void; children: (sortId: string, i: number) => ReactNode }) {
	const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
	const ids = Array.from({ length: count }, (_, i) => `${group}:${i}`);
	const onDragEnd = (e: DragEndEvent) => {
		if (!e.over || e.active.id === e.over.id) return;
		const from = ids.indexOf(String(e.active.id));
		const to = ids.indexOf(String(e.over.id));
		if (from >= 0 && to >= 0) onMove(from, to);
	};
	return (
		<DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}>
			<SortableContext items={ids} strategy={verticalListSortingStrategy}>
				<div>{ids.map((id, i) => children(id, i))}</div>
			</SortableContext>
		</DndContext>
	);
}

// ── Список ───────────────────────────────────────────────────────────────────

export function NodeItemList({
	node,
	locked,
	selection,
	hiddenFieldIds,
	onSelect,
	onMove,
	onAdd,
	onDelete,
}: {
	node: NodeBody;
	locked: readonly string[];
	selection: Selection;
	/** Поля, скрытые сейчас условием показа (по значениям превью). */
	hiddenFieldIds: ReadonlySet<string>;
	onSelect: (sel: Selection) => void;
	onMove: (group: ItemGroup, from: number, to: number) => void;
	onAdd: (group: ItemGroup, kind?: FieldKind) => void;
	onDelete: (group: ItemGroup, index: number) => void;
}) {
	const isSel = (kind: ListKind, i: number) => selection.kind === kind && selection.index === i;
	const listLocked = (g: ItemGroup) => isLocked(locked, g);
	const rowLock = (g: ItemGroup, id: string) => !listLocked(g) && (isLocked(locked, itemPath(g, id)) || itemFrozen(locked, g, id));
	const canDelete = (g: ItemGroup, id: string) => !listLocked(g) && !itemFrozen(locked, g, id);
	const custom: NodeCustomInputs[] = node.customInputs ?? [];
	const groupLockNote = (g: ItemGroup) => listLocked(g) && <div className='px-2 pb-1 font-mono text-[0.5625rem] text-warning'>{LOCKED_TEXT}</div>;

	const portRow = (port: NodePort, i: number, sortId: string) => (
		<SortableRow
			key={sortId}
			sortId={sortId}
			dragDisabled={listLocked('inputs')}
			selected={isSel('inputs', i)}
			connectable
			title={textRu(port.label) || port.id}
			sub={[port.id, `вход: ${typesText(port.type)}`, port.repeat ? 'копии «+»' : '', port.required ? 'обязателен' : '', port.list ? 'список' : ''].filter(Boolean).join(' · ')}
			lockedMark={rowLock('inputs', port.id)}
			canDelete={canDelete('inputs', port.id)}
			onSelect={() => onSelect({ kind: 'inputs', index: i })}
			onDelete={() => onDelete('inputs', i)}
		/>
	);

	const fieldRow = (field: NodeField, i: number, sortId: string) => {
		const hidden = hiddenFieldIds.has(field.id);
		const notes: { text: string; tone?: 'warning' | 'muted' }[] = [];
		if (hidden) notes.push({ text: 'скрыто условием', tone: 'warning' });
		if (field.showIf) notes.push({ text: `видно, если ${describeCondition(field.showIf, node.fields)}` });
		return (
			<SortableRow
				key={sortId}
				sortId={sortId}
				dragDisabled={listLocked('fields')}
				selected={isSel('fields', i)}
				muted={hidden}
				connectable={field.input === true}
				title={textRu(field.label) || field.id}
				sub={[field.id, FIELD_KIND_SHORT[field.kind] ?? field.kind, field.required ? 'обязательное' : ''].filter(Boolean).join(' · ')}
				notes={notes}
				lockedMark={rowLock('fields', field.id)}
				canDelete={canDelete('fields', field.id)}
				onSelect={() => onSelect({ kind: 'fields', index: i })}
				onDelete={() => onDelete('fields', i)}
			/>
		);
	};

	const outputRow = (port: NodePort, i: number, sortId: string) => (
		<SortableRow
			key={sortId}
			sortId={sortId}
			dragDisabled={listLocked('outputs')}
			selected={isSel('outputs', i)}
			muted={i > 0}
			connectable={false}
			title={textRu(port.label) || port.id}
			sub={`${port.id} · выход: ${typesText(port.type)}`}
			notes={i > 0 ? [{ text: 'только сайт: программа ведёт один выход — первый' }] : undefined}
			lockedMark={rowLock('outputs', port.id)}
			canDelete={canDelete('outputs', port.id)}
			onSelect={() => onSelect({ kind: 'outputs', index: i })}
			onDelete={() => onDelete('outputs', i)}
		/>
	);

	return (
		<div className='flex h-full flex-col overflow-auto'>
			<button
				type='button'
				onClick={() => onSelect({ kind: 'node' })}
				className={cn(
					'flex shrink-0 flex-col border-b border-l-[3px] border-b-border px-2 py-1.5 text-left',
					selection.kind === 'node' ? 'border-l-primary bg-primary/10' : 'border-l-transparent hover:bg-ws-hover',
				)}
			>
				<span className={sectionTitle}>Нода</span>
				<span className='truncate text-xs text-ws-1'>{textRu(node.title) || '(без заголовка)'}</span>
			</button>

			{/* ── Строки ноды ── */}
			<div className='flex items-center gap-1 px-2 pb-0.5 pt-2'>
				<span className={sectionTitle}>Строки ноды</span>
				<div className='flex-1' />
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button variant='ghost' size='icon' className='h-5 w-5 text-ws-2 [&_svg]:size-3.5' aria-label='Добавить' title='Добавить строку или выход'>
							<Plus />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align='end' className='text-xs'>
						<DropdownMenuSub>
							<DropdownMenuSubTrigger disabled={listLocked('fields')} className='text-xs'>
								Поле…
							</DropdownMenuSubTrigger>
							<DropdownMenuSubContent className='max-h-[60vh] overflow-auto'>
								{FIELD_KINDS.map((k) => (
									<DropdownMenuItem key={k} className='gap-2 text-xs' onSelect={() => onAdd('fields', k)} title={FIELD_KIND_HINTS[k]}>
										<span className='flex-1'>{FIELD_KIND_SHORT[k]}</span>
										<span className='font-mono text-[0.625rem] text-ws-4'>{k}</span>
									</DropdownMenuItem>
								))}
							</DropdownMenuSubContent>
						</DropdownMenuSub>
						<DropdownMenuItem disabled={listLocked('inputs')} className='text-xs' onSelect={() => onAdd('inputs')}>
							Вход-файл
						</DropdownMenuItem>
						<DropdownMenuItem disabled={listLocked('outputs')} className='text-xs' onSelect={() => onAdd('outputs')}>
							{node.outputs.length ? 'Выход (только сайт)' : 'Выход'}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>

			{groupLockNote('inputs')}
			{node.inputs.length > 0 && (
				<>
					<SortableBlock group='inputs' count={node.inputs.length} onMove={(a, b) => onMove('inputs', a, b)}>
						{(sortId, i) => portRow(node.inputs[i], i, sortId)}
					</SortableBlock>
					<div className='mx-2 my-1 flex items-center gap-1.5'>
						<span className='h-px flex-1 bg-border' />
						<span className='text-[0.5625rem] text-ws-4'>входы-файлы всегда сверху</span>
						<span className='h-px flex-1 bg-border' />
					</div>
				</>
			)}

			{groupLockNote('fields')}
			<SortableBlock group='fields' count={node.fields.length} onMove={(a, b) => onMove('fields', a, b)}>
				{(sortId, i) => fieldRow(node.fields[i], i, sortId)}
			</SortableBlock>

			{custom.map((c, i) => (
				<RowView
					key={`custom:${i}`}
					selected={isSel('customInputs', i)}
					connectable={c.kinds.includes('link') || c.kinds.includes('jsonPath')}
					title={textRu(c.label) || c.id}
					sub={`${c.id} · кнопка «+»: ${c.kinds.join(', ')}`}
					notes={[{ text: 'кнопка «+» — правьте в node.ts', tone: 'warning' }]}
					lockedMark
					canDelete={false}
					onSelect={() => onSelect({ kind: 'customInputs', index: i })}
				/>
			))}

			{node.inputs.length + node.fields.length + custom.length === 0 && <div className='px-3 py-1 text-[0.625rem] text-ws-4'>нет строк — «+» справа</div>}

			{/* ── Выход ── */}
			<div className='mt-2 border-t border-border px-2 pb-0.5 pt-2'>
				<span className={sectionTitle}>Выход</span>
			</div>
			{groupLockNote('outputs')}
			<SortableBlock group='outputs' count={node.outputs.length} onMove={(a, b) => onMove('outputs', a, b)}>
				{(sortId, i) => outputRow(node.outputs[i], i, sortId)}
			</SortableBlock>
			{node.outputs.length === 0 && <div className='px-3 py-1 text-[0.625rem] text-ws-4'>нет — «+» → «Выход»</div>}
		</div>
	);
}
