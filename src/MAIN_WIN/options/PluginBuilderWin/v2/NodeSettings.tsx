// Панели настроек вкладки «Нода» (v2): сама нода, выбранный порт (вход или выход) и блок кнопки
// «+» (`customInputs`, только просмотр). Поле — FieldSettings.tsx. Закрытое (задано кодом)
// показывается без правки с пометкой. Весь элемент целиком — в JSON под формой (TabNodeV2).

import type { ReactNode } from 'react';
import type { NodeCustomInputs, NodePort, PortType } from '@kit/plugin/contract';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { JsonComment, JsonSelect } from '../jsonUi';
import type { NodeBody } from './model';
import { HOSTS, NODE_LIST_KEYS, PORT_TYPE_HINTS, PORT_TYPES, isLocked, itemPath, textEn, textRu, withKey } from './model';
import { ChipPicker, Flag, LocalTextInputs, OtherKeysNote, Row, lineInput } from './ui';

/** Шапка панели. */
export function PanelHeader({ kind, title }: { kind: string; title?: string }) {
	return (
		<div className='flex shrink-0 items-center gap-2 border-b border-border px-3 py-2'>
			<span className='font-mono text-xs text-info'>{kind}</span>
			{title && <span className='truncate font-mono text-xs text-ws-2'>{title}</span>}
		</div>
	);
}

/** id элемента: пробелы вырезаются; занятый — красным; у элемента с закрытыми частями — только чтение. */
export function IdRow({ value, onChange, taken, locked, frozen }: { value: string; onChange: (id: string) => void; taken: readonly string[]; locked: boolean; frozen: boolean }) {
	const dup = taken.includes(value);
	const bad = !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
	return (
		<Row label='id' locked={locked}>
			<input
				value={value}
				disabled={frozen}
				onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
				className={`${lineInput} w-[160px] ${dup || bad ? 'border-destructive text-destructive' : ''}`}
			/>
			{dup && <span className='font-mono text-[0.625rem] text-destructive'>id занят</span>}
			{!dup && bad && <span className='font-mono text-[0.625rem] text-destructive'>буквы, цифры, «_»</span>}
			{frozen && !locked && <span className='basis-full font-mono text-[0.625rem] text-warning'>есть части, заданные кодом, — id правьте в node.ts</span>}
		</Row>
	);
}

// ── Нода ─────────────────────────────────────────────────────────────────────

const NODE_EDITED = ['title', 'description', 'colorType', 'isFinal', 'hosts', 'inputs', 'outputs', 'fields'];

export function NodePanel({
	node,
	onChange,
	locked,
	hasUpgrade,
	manifestColorType,
}: {
	node: NodeBody;
	onChange: (node: NodeBody) => void;
	locked: readonly string[];
	hasUpgrade: boolean;
	manifestColorType?: string;
}) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const colorKeys = [...new Set([...Object.keys(colorTypes), ...(node.colorType ? [node.colorType] : [])])].sort();
	const lk = (key: string) => isLocked(locked, key);
	// Закрытое не меняется, даже если элемент ввода не выключился (Radix Select под fieldset).
	const set = (key: string, value: unknown) => !lk(key) && onChange(withKey(node, key, value));

	return (
		<div className='flex h-full flex-col'>
			<PanelHeader kind='node' title='описание ноды' />
			<div className='flex flex-1 flex-col overflow-auto pb-3'>
				<Row label='title' locked={lk('title')}>
					<LocalTextInputs value={node.title} onChange={(v) => set('title', v ?? '')} disabled={lk('title')} />
				</Row>
				<Row label='description' locked={lk('description')}>
					<LocalTextInputs value={node.description} onChange={(v) => set('description', v)} optional multiline disabled={lk('description')} />
				</Row>
				<Row label='hosts' locked={lk('hosts')}>
					<ChipPicker all={HOSTS} value={node.hosts} min={1} disabled={lk('hosts')} onChange={(v) => set('hosts', v)} />
				</Row>
				<Row label='isFinal' locked={lk('isFinal')}>
					<Flag checked={node.isFinal === true} onChange={(v) => set('isFinal', v)} />
					<span className='text-[0.625rem] text-ws-4'>умолчание «финальной» для новой ноды</span>
				</Row>
				<Row label='colorType' locked={lk('colorType')}>
					<JsonSelect
						value={node.colorType ?? ''}
						options={[{ value: '', label: manifestColorType ? `(из plugin.json: ${manifestColorType})` : '(нет)' }, ...colorKeys.map((k) => ({ value: k }))]}
						onChange={(v) => set('colorType', v || undefined)}
						className='text-xs text-success'
					/>
				</Row>
				<Row label='upgrade'>
					<span className='font-mono text-xs text-ws-3'>{hasUpgrade ? 'есть в node.ts' : 'нет'}</span>
				</Row>
				<OtherKeysNote obj={node} skip={[...NODE_EDITED, ...NODE_LIST_KEYS]} />
			</div>
		</div>
	);
}

// ── Порт ─────────────────────────────────────────────────────────────────────

const PORT_EDITED = ['id', 'type', 'label', 'required', 'list', 'repeat'];

export function PortPanel({
	group,
	port,
	onChange,
	locked,
	frozen,
	taken,
	siteOnly = false,
}: {
	group: 'inputs' | 'outputs';
	port: NodePort;
	onChange: (port: NodePort) => void;
	locked: readonly string[];
	/** У элемента есть закрытые части: id и удаление — только в node.ts. */
	frozen: boolean;
	/** id, занятые другими элементами. */
	taken: readonly string[];
	/** Выход не первый: его видит только сайт. */
	siteOnly?: boolean;
}) {
	const base = itemPath(group, port.id);
	const lk = (key: string) => isLocked(locked, `${base}.${key}`);
	const set = (key: string, value: unknown) => !lk(key) && !(key === 'id' && frozen) && onChange(withKey(port, key, value));
	const types: PortType[] = Array.isArray(port.type) ? port.type : [port.type];

	return (
		<div className='flex h-full flex-col'>
			<PanelHeader kind={group === 'inputs' ? 'вход' : 'выход'} title={port.id} />
			<div className='flex flex-1 flex-col overflow-auto pb-3'>
				<IdRow value={port.id} onChange={(id) => set('id', id)} taken={taken} locked={lk('id')} frozen={frozen} />
				<Row label='type' locked={lk('type')}>
					<ChipPicker all={PORT_TYPES} value={types} min={1} hints={PORT_TYPE_HINTS} disabled={lk('type')} onChange={(v) => set('type', v.length === 1 ? v[0] : v)} />
				</Row>
				<Row label='label' locked={lk('label')}>
					<LocalTextInputs value={port.label} onChange={(v) => set('label', v ?? '')} disabled={lk('label')} />
				</Row>
				<FlagRow label='required' locked={lk('required')} checked={port.required === true} onChange={(v) => set('required', v)}>
					{group === 'inputs' ? 'без связи нода не запустится' : null}
				</FlagRow>
				<FlagRow label='list' locked={lk('list')} checked={port.list === true} onChange={(v) => set('list', v)}>
					список значений, а не одно
				</FlagRow>
				{(group === 'inputs' || port.repeat !== undefined) && (
					<FlagRow label='repeat' locked={lk('repeat')} checked={port.repeat === true} onChange={(v) => set('repeat', v)}>
						копии входа кнопкой «+»
					</FlagRow>
				)}
				{group === 'outputs' && <JsonComment>{siteOnly ? 'только сайт: программа ведёт один выход — первый' : 'этот выход видит программа (первый)'}</JsonComment>}
				<OtherKeysNote obj={port} skip={PORT_EDITED} />
			</div>
		</div>
	);
}

export function FlagRow({ label, locked, checked, onChange, children }: { label: string; locked: boolean; checked: boolean; onChange: (v: true | undefined) => void; children?: ReactNode }) {
	return (
		<Row label={label} locked={locked}>
			<Flag checked={checked} onChange={onChange} />
			{children && <span className='text-[0.625rem] text-ws-4'>{children}</span>}
		</Row>
	);
}

// ── Блок кнопки «+» (customInputs) ───────────────────────────────────────────

/** Только просмотр: кнопки «+» с именами человека — машинная возможность, правится в node.ts. */
export function CustomInputsPanel({ group }: { group: NodeCustomInputs }) {
	const text = 'font-mono text-xs text-ws-2';
	return (
		<div className='flex h-full flex-col'>
			<PanelHeader kind='кнопка «+»' title={group.id} />
			<div className='flex flex-1 flex-col overflow-auto pb-3'>
				<div className='px-3 py-1.5 text-[0.6875rem] text-warning'>Кнопка «+» добавляет свойства с именами человека — правьте в node.ts.</div>
				<Row label='id'>
					<span className={text}>{group.id}</span>
				</Row>
				<Row label='label'>
					<span className={text}>
						{textRu(group.label)}
						{textEn(group.label) ? ` / ${textEn(group.label)}` : ''}
					</span>
				</Row>
				<Row label='kinds'>
					<span className={text}>{group.kinds.join(', ')}</span>
				</Row>
				{group.defaultType !== undefined && (
					<Row label='defaultType'>
						<span className={text}>{group.defaultType}</span>
					</Row>
				)}
				{group.sourceField !== undefined && (
					<Row label='sourceField'>
						<span className={text}>{group.sourceField}</span>
					</Row>
				)}
				<OtherKeysNote obj={group} skip={['id', 'label', 'kinds', 'defaultType', 'sourceField']} />
			</div>
		</div>
	);
}
