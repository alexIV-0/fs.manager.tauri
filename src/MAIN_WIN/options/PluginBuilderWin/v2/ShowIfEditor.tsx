// Редактор условия показа поля (`showIf`) без JSON: «Всегда показывать» / «Показывать, если…»
// и строки условий [поле] [равно одному из / не равно ни одному из] [значения]. Несколько строк —
// «все (И)» → `{ all }` или «любое (ИЛИ)» → `{ any }`; одна — само условие.
// Грамматика — FieldCondition (kit/plugin/contract.ts), смысл — kit/plugin/fields.ts.
// Условие, которое так не выражается (вложенное, `not`), правится JSON-ом.

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import type { FieldCondition, NodeField } from '@kit/plugin/contract';
import { JsonSelect, ToggleChip } from '../jsonUi';
import type { SimpleCondition } from './model';
import { checkCondition, conditionFromRows, conditionValueLabel, conditionView, describeCondition, textRu } from './model';
import { JsonValueInput, lineInput } from './ui';

/** Значение по умолчанию для новой строки: первый вариант, «вкл» у галочки. */
function firstValue(f: NodeField | undefined): (string | boolean)[] {
	if (!f) return [];
	if (f.kind === 'checkbox') return [true];
	const v = f.options?.[0]?.value;
	return v !== undefined ? [v] : [];
}

export function ShowIfEditor({
	field,
	fields,
	value,
	onChange,
	disabled,
}: {
	field: NodeField;
	/** Все поля ноды (условие ссылается на них). */
	fields: readonly NodeField[];
	value: FieldCondition | undefined;
	onChange: (v: FieldCondition | undefined) => void;
	disabled: boolean;
}) {
	const view = conditionView(value);
	const others = fields.filter((f) => f !== field && f.id !== field.id);
	// Связка для 2+ строк; пока строка одна — помним выбор, чтобы вторая встала с ним.
	const [joinPref, setJoinPref] = useState<'all' | 'any'>(view.mode === 'simple' ? view.join : 'all');
	const join = view.mode === 'simple' && view.rows.length > 1 ? view.join : joinPref;

	const put = (rows: SimpleCondition[], j: 'all' | 'any' = join) => onChange(conditionFromRows(j, rows));
	const newRow = (): SimpleCondition => {
		const f = others.find((o) => o.kind === 'select' || o.kind === 'segmented' || o.kind === 'checkbox') ?? others[0];
		return { param: f?.id ?? '', op: 'in', values: firstValue(f) };
	};

	const modeChips = (
		<div className='flex flex-wrap gap-1'>
			<ToggleChip active={view.mode === 'always'} onClick={disabled || view.mode === 'always' ? undefined : () => onChange(undefined)}>
				Всегда показывать
			</ToggleChip>
			<ToggleChip
				active={view.mode !== 'always'}
				onClick={disabled || view.mode !== 'always' || others.length === 0 ? undefined : () => put([newRow()])}
				title={others.length === 0 ? 'нет других полей для условия' : undefined}
			>
				Показывать, если…
			</ToggleChip>
		</div>
	);

	if (view.mode === 'always') return <div className='flex w-full flex-col gap-1'>{modeChips}</div>;

	if (view.mode === 'complex') {
		return (
			<div className='flex w-full flex-col gap-1'>
				{modeChips}
				<span className='text-[0.625rem] text-warning'>сложное условие — правьте JSON</span>
				{value && <span className='text-[0.625rem] text-ws-3'>видно, если {describeCondition(value, fields)}</span>}
				<JsonValueInput value={value} onChange={(v) => onChange(v as FieldCondition | undefined)} validate={(v) => checkCondition(v)} multiline disabled={disabled} />
			</div>
		);
	}

	const rows = view.rows;
	const setJoin = (j: 'all' | 'any') => {
		setJoinPref(j);
		put(rows, j);
	};
	const setRow = (i: number, row: SimpleCondition) => put(rows.map((r, j) => (j === i ? row : r)));

	return (
		<div className='flex w-full min-w-0 flex-col gap-1.5'>
			{modeChips}
			{rows.length > 1 && (
				<div className='flex items-center gap-1 text-[0.625rem] text-ws-3'>
					выполнены
					<ToggleChip active={join === 'all'} onClick={disabled ? undefined : () => setJoin('all')}>
						все (И)
					</ToggleChip>
					<ToggleChip active={join === 'any'} onClick={disabled ? undefined : () => setJoin('any')}>
						любое (ИЛИ)
					</ToggleChip>
				</div>
			)}
			{rows.map((row, i) => {
				const target = fields.find((f) => f.id === row.param);
				return (
					<div key={i} className='flex flex-col gap-1 rounded border border-border/70 px-1.5 py-1'>
						<div className='flex flex-wrap items-center gap-1'>
							<JsonSelect
								value={row.param}
								options={[
									...(target ? [] : [{ value: row.param, label: `${row.param || '—'} (нет такого поля)` }]),
									...others.map((f) => ({ value: f.id, label: `${textRu(f.label) || f.id} · ${f.id}` })),
								]}
								onChange={(param) => setRow(i, { param, op: row.op, values: firstValue(fields.find((f) => f.id === param)) })}
								className='h-6 max-w-[180px] text-xs text-ws-1'
							/>
							<JsonSelect
								value={row.op}
								options={[
									{ value: 'in', label: 'равно одному из' },
									{ value: 'notIn', label: 'не равно ни одному из' },
								]}
								onChange={(op) => setRow(i, { ...row, op: op as 'in' | 'notIn' })}
								className='h-6 text-xs text-ws-2'
							/>
							{!disabled && (
								<Button variant='ghost' size='icon' className='ml-auto h-5 w-5 text-ws-4 hover:text-destructive [&_svg]:size-3' onClick={() => put(rows.filter((_, j) => j !== i))} aria-label='Убрать условие'>
									<X />
								</Button>
							)}
						</div>
						<ValuesPicker target={target} op={row.op} values={row.values} onChange={(values) => setRow(i, { ...row, values })} disabled={disabled} />
					</div>
				);
			})}
			{!disabled && others.length > 0 && (
				<Button variant='ghost' className='h-6 w-fit gap-1 px-1.5 text-[0.6875rem] text-ws-2 [&_svg]:size-3' onClick={() => put([...rows, newRow()])}>
					<Plus />
					условие
				</Button>
			)}
			{value && <span className='text-[0.625rem] text-ws-3'>видно, если {describeCondition(value, fields)}</span>}
		</div>
	);
}

/** Значения условия: варианты поля чипами, у галочки — Вкл/Выкл, у остальных — свой ввод. */
function ValuesPicker({
	target,
	op,
	values,
	onChange,
	disabled,
}: {
	target: NodeField | undefined;
	op: 'in' | 'notIn';
	values: (string | boolean)[];
	onChange: (v: (string | boolean)[]) => void;
	disabled: boolean;
}) {
	const [draft, setDraft] = useState('');
	const toggle = (v: string | boolean) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);

	let choices: (string | boolean)[] = [];
	if (target?.kind === 'checkbox') choices = [true, false];
	else if (target?.options?.length) choices = target.options.map((o) => o.value);
	// Значения, которых нет среди вариантов (вписаны руками или вариант убран), — тоже видны.
	const extra = values.filter((v) => !choices.includes(v));

	return (
		<div className='flex flex-wrap items-center gap-1'>
			{choices.map((v) => (
				<ToggleChip key={String(v)} active={values.includes(v)} onClick={disabled ? undefined : () => toggle(v)} title={typeof v === 'string' ? v : undefined}>
					{target?.kind === 'checkbox' ? (v ? 'Вкл' : 'Выкл') : conditionValueLabel(target, v)}
				</ToggleChip>
			))}
			{extra.map((v) => (
				<ToggleChip key={`x:${String(v)}`} active className={cn(choices.length > 0 && 'border-warning text-warning')} onRemove={disabled ? undefined : () => toggle(v)}>
					{conditionValueLabel(target, v)}
				</ToggleChip>
			))}
			{target?.kind !== 'checkbox' && !disabled && (
				<input
					value={draft}
					placeholder={choices.length ? 'своё…' : 'значение, Enter'}
					onChange={(e) => setDraft(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== 'Enter') return;
						const v = draft.trim();
						if (v && !values.includes(v)) onChange([...values, v]);
						setDraft('');
					}}
					className={cn(lineInput, 'w-[90px]')}
				/>
			)}
			{values.length === 0 && (
				<span className='text-[0.625rem] text-warning'>{op === 'in' ? 'нет значений — поле не покажется никогда' : 'нет значений — поле видно всегда'}</span>
			)}
		</div>
	);
}
