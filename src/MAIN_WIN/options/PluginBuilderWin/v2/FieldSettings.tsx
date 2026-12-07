// Панель настроек поля (v2): id, вид, подписи ru/en, умолчание по виду, обязательность, варианты,
// границы, format, input, условие показа (визуальный редактор, ShowIfEditor.tsx). Виды и смысл —
// kit/plugin/contract.ts и plugins-dev/CLAUDE.md («Виды полей»). Остальные свойства (optionsFrom,
// free, pick…) — в JSON поля под формой (TabNodeV2).

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { NumberInput } from '@kit/ui/number-input';
import { cn } from '@kit/ui/cn';
import type { FieldKind, FieldOption, FieldValue, NodeField } from '@kit/plugin/contract';
import { JsonSelect } from '../jsonUi';
import {
	BOUND_KINDS,
	FIELD_KINDS,
	FIELD_KIND_HINTS,
	FORMAT_KINDS,
	OPTION_KINDS,
	changeFieldKind,
	composeText,
	conditionParams,
	defaultFits,
	isLocked,
	itemPath,
	textEn,
	textRu,
	uniqueId,
	withKey,
} from './model';
import { FlagRow, IdRow, PanelHeader } from './NodeSettings';
import { ShowIfEditor } from './ShowIfEditor';
import { JsonValueInput, LocalTextInputs, OtherKeysNote, Row, lineInput, numClass, numInputClass } from './ui';

const FIELD_EDITED = ['id', 'kind', 'label', 'hint', 'default', 'required', 'options', 'min', 'max', 'step', 'format', 'input', 'showIf'];

export function FieldPanel({
	field,
	onChange,
	locked,
	frozen,
	taken,
	fields,
}: {
	field: NodeField;
	onChange: (field: NodeField) => void;
	locked: readonly string[];
	frozen: boolean;
	taken: readonly string[];
	/** Все поля ноды — для условия показа. */
	fields: readonly NodeField[];
}) {
	const base = itemPath('fields', field.id);
	const lk = (key: string) => isLocked(locked, `${base}.${key}`);
	// Закрытое не меняется, даже если элемент ввода не выключился (Radix Select под fieldset).
	const set = (key: string, value: unknown) => !lk(key) && !(key === 'id' && frozen) && onChange(withKey(field, key, value));

	const showOptions = OPTION_KINDS.includes(field.kind) || field.options !== undefined;
	const showBounds = BOUND_KINDS.includes(field.kind) || field.min !== undefined || field.max !== undefined || field.step !== undefined;
	const showFormat = FORMAT_KINDS.includes(field.kind) || field.format !== undefined;
	const missingParams = field.showIf ? conditionParams(field.showIf).filter((p) => !fields.some((f) => f.id === p)) : [];

	return (
		<div className='flex h-full flex-col'>
			<PanelHeader kind='поле' title={field.id} />
			<div className='flex flex-1 flex-col overflow-auto pb-3'>
				<IdRow value={field.id} onChange={(id) => set('id', id)} taken={taken} locked={lk('id')} frozen={frozen} />

				<Row label='kind' locked={lk('kind')}>
					<JsonSelect
						value={field.kind}
						options={FIELD_KINDS.map((k) => ({ value: k, label: `${k} — ${FIELD_KIND_HINTS[k]}` }))}
						onChange={(v) => !lk('kind') && onChange(changeFieldKind(field, v as FieldKind, lk))}
						className='text-xs text-success'
					/>
				</Row>

				<Row label='label' locked={lk('label')}>
					<LocalTextInputs value={field.label} onChange={(v) => set('label', v ?? '')} disabled={lk('label')} />
				</Row>

				<Row label='hint' locked={lk('hint')}>
					<LocalTextInputs value={field.hint} onChange={(v) => set('hint', v)} optional multiline disabled={lk('hint')} />
				</Row>

				<Row label='default' locked={lk('default')}>
					<DefaultEditor field={field} onChange={(v) => set('default', v)} disabled={lk('default')} />
				</Row>

				<FlagRow label='required' locked={lk('required')} checked={field.required === true} onChange={(v) => set('required', v)}>
					видимое поле обязательно для запуска
				</FlagRow>

				{showOptions && (
					<Row label='options' locked={lk('options')}>
						<OptionsEditor options={field.options} onChange={(v) => set('options', v)} disabled={lk('options')} />
					</Row>
				)}

				{showBounds &&
					(['min', 'max', 'step'] as const).map((key) => (
						<Row key={key} label={key} locked={lk(key)}>
							<NumberInput
								value={field[key] ?? null}
								onChange={(v) => set(key, v ?? undefined)}
								min={null}
								decimals={6}
								disabled={lk(key)}
								className={numClass}
								inputClassName={numInputClass}
							/>
							{field.kind === 'timecode' && <span className='font-mono text-[0.625rem] text-ws-4'>сек</span>}
						</Row>
					))}

				{showFormat && (
					<Row label='format' locked={lk('format')}>
						<JsonSelect
							value={field.format ?? ''}
							options={[{ value: '', label: '(нет)' }, { value: 'integer' }, { value: 'timecode' }]}
							onChange={(v) => set('format', v || undefined)}
							className='text-xs text-success'
						/>
					</Row>
				)}

				<FlagRow label='input' locked={lk('input')} checked={field.input === true} onChange={(v) => set('input', v)}>
					значение может прийти связью
				</FlagRow>

				<Row label='showIf' locked={lk('showIf')}>
					<ShowIfEditor field={field} fields={fields} value={field.showIf} onChange={(v) => set('showIf', v)} disabled={lk('showIf')} />
					{missingParams.length > 0 && <span className='font-mono text-[0.625rem] text-warning'>нет поля: {missingParams.join(', ')}</span>}
				</Row>

				<OtherKeysNote obj={field} skip={FIELD_EDITED} />
			</div>
		</div>
	);
}

// ── Умолчание по виду ────────────────────────────────────────────────────────

const JSON_PLACEHOLDER: Partial<Record<FieldKind, string>> = {
	tags: '["a", "b"]',
	saveTo: '[]',
	range: '[0, 10]',
	window: '{}',
};

function DefaultEditor({ field, onChange, disabled }: { field: NodeField; onChange: (v: FieldValue | undefined) => void; disabled: boolean }) {
	const value = field.default;
	const kind = field.kind;

	// Умолчание не того вида (или сложное) — правка JSON-ом с проверкой вида.
	const asJson = (
		<JsonValueInput
			value={value}
			onChange={(v) => onChange(v as FieldValue | undefined)}
			validate={(v) => (defaultFits(kind, v as FieldValue) ? null : `не подходит виду ${kind}`)}
			disabled={disabled}
			placeholder={JSON_PLACEHOLDER[kind] ?? ''}
		/>
	);
	if (!defaultFits(kind, value)) return asJson;

	switch (kind) {
		case 'text':
		case 'textarea':
		case 'color':
		case 'font':
		case 'path':
			return (
				<input
					value={typeof value === 'string' ? value : ''}
					disabled={disabled}
					placeholder='(нет)'
					onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
					className={cn(lineInput, 'w-full')}
				/>
			);
		case 'number':
		case 'slider':
		case 'timecode':
			return (
				<>
					<NumberInput
						value={typeof value === 'number' ? value : null}
						onChange={(v) => onChange(v ?? undefined)}
						min={kind === 'timecode' ? 0 : null}
						decimals={kind === 'timecode' ? 3 : 6}
						disabled={disabled}
						placeholder='(нет)'
						className={numClass}
						inputClassName={numInputClass}
					/>
					{kind === 'timecode' && <span className='font-mono text-[0.625rem] text-ws-4'>сек</span>}
				</>
			);
		case 'checkbox':
			return (
				<JsonSelect
					value={value === undefined ? '' : String(value)}
					options={[{ value: '', label: '(нет)' }, { value: 'true' }, { value: 'false' }]}
					onChange={(v) => onChange(v === '' ? undefined : v === 'true')}
					className='text-xs text-warning'
				/>
			);
		case 'select':
		case 'segmented': {
			const values = [...new Set([...(field.options ?? []).map((o) => o.value), ...(typeof value === 'string' ? [value] : [])])];
			return (
				<JsonSelect
					value={typeof value === 'string' ? value : ''}
					options={[{ value: '', label: '(нет — первый вариант)' }, ...values.filter((v) => v !== '').map((v) => ({ value: v }))]}
					onChange={(v) => onChange(v === '' ? undefined : v)}
					className='text-xs text-success'
				/>
			);
		}
		default:
			return asJson;
	}
}

// ── Варианты ─────────────────────────────────────────────────────────────────

function OptionsEditor({ options, onChange, disabled }: { options: FieldOption[] | undefined; onChange: (v: FieldOption[] | undefined) => void; disabled: boolean }) {
	const list = options ?? [];
	const put = (next: FieldOption[]) => onChange(next.length ? next : undefined);
	const update = (i: number, opt: FieldOption) => put(list.map((o, j) => (j === i ? opt : o)));
	const move = (i: number, dir: -1 | 1) => {
		const j = i + dir;
		if (j < 0 || j >= list.length) return;
		const next = [...list];
		[next[i], next[j]] = [next[j], next[i]];
		put(next);
	};
	const counts = new Map<string, number>();
	for (const o of list) counts.set(o.value, (counts.get(o.value) ?? 0) + 1);
	const small = 'h-5 w-5 shrink-0 text-ws-3 [&_svg]:size-3';

	return (
		<div className='flex w-full min-w-0 flex-col gap-1'>
			{list.length > 0 && (
				<div className='flex gap-1 font-mono text-[0.625rem] text-ws-4'>
					<span className='w-[30%]'>value</span>
					<span className='flex-1'>label ru</span>
					<span className='flex-1'>label en</span>
					<span className='w-[60px]' />
				</div>
			)}
			{list.map((o, i) => {
				const dup = (counts.get(o.value) ?? 0) > 1 || o.value === '';
				return (
					<div key={i} className='flex min-w-0 items-center gap-1'>
						<input
							value={o.value}
							disabled={disabled}
							onChange={(e) => update(i, { ...o, value: e.target.value })}
							className={cn(lineInput, 'w-[30%] text-success', dup && 'border-destructive text-destructive')}
							title={dup ? 'значение пустое или повторяется' : undefined}
						/>
						<input
							value={textRu(o.label)}
							disabled={disabled}
							onChange={(e) => update(i, withKey(o, 'label', composeText(o.label, e.target.value, textEn(o.label), true)))}
							className={cn(lineInput, 'min-w-0 flex-1')}
						/>
						<input
							value={textEn(o.label)}
							disabled={disabled}
							placeholder='= ru'
							onChange={(e) => update(i, withKey(o, 'label', composeText(o.label, textRu(o.label), e.target.value, true)))}
							className={cn(lineInput, 'min-w-0 flex-1')}
						/>
						<div className='flex w-[60px] shrink-0 items-center'>
							{o.showIf ? (
								<span className='mr-0.5 cursor-help font-mono text-[0.5625rem] text-info' title={`showIf (правьте в node.ts): ${JSON.stringify(o.showIf)}`}>
									if
								</span>
							) : null}
							{!disabled && (
								<>
									<Button variant='ghost' size='icon' className={small} onClick={() => move(i, -1)} disabled={i === 0} aria-label='Выше'>
										<ArrowUp />
									</Button>
									<Button variant='ghost' size='icon' className={small} onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label='Ниже'>
										<ArrowDown />
									</Button>
									<Button variant='ghost' size='icon' className={cn(small, 'hover:text-destructive')} onClick={() => put(list.filter((_, j) => j !== i))} aria-label='Удалить вариант'>
										<Trash2 />
									</Button>
								</>
							)}
						</div>
					</div>
				);
			})}
			{!disabled && (
				<Button
					variant='ghost'
					className='h-6 w-fit gap-1 px-1.5 text-[0.6875rem] text-ws-2 [&_svg]:size-3'
					onClick={() => put([...list, { value: uniqueId('option', list.map((o) => o.value)) }])}
				>
					<Plus />
					вариант
				</Button>
			)}
		</div>
	);
}
