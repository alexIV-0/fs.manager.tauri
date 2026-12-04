// Переносимый редактор дерева требований checkFolder 0.2. Сохранены имя строки,
// Markdown-подсказка, галочка «на сайте», мультивыбор типов, folder/file, = / >=,
// неотрицательное количество, удаление и вложенные требования любой глубины.
//
// Живой словарь типов проекта приходит через host.fileKinds; уже использованные в дереве
// пользовательские типы сохраняются в списке вместе с ним.

import Markdown from 'react-markdown';
import { useEffect, useState } from 'react';
import type { WindowProps } from '../../kit/plugin/contract';
import { DEFAULT_FILE_KINDS } from '../../kit/utils/fileName';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { Input } from '../../kit/ui/input';
import { NumberInput } from '../../kit/ui/number-input';
import { Textarea } from '../../kit/ui/textarea';
import { availableFileTypes, deleteRequirement, FOLDER_TYPE, normalizeRequirements, rowTypes, setRequirementCount, toggleRequirementFolder, toggleRequirementOp, withRequirementTypes, type RequirementRow } from './settings';

type Props = WindowProps<Record<string, unknown>>;
type RowsChange = (rows: RequirementRow[]) => void;

let rowSequence = 0;
function makeRow(defaultType: string): RequirementRow {
	rowSequence++;
	return { id: `req_${Date.now().toString(36)}_${rowSequence.toString(36)}${Math.random().toString(36).slice(2, 5)}`, label: '', types: [defaultType], op: '>=', count: 1 };
}

function TypePicker({ row, fileTypes, onChange, lang }: { row: RequirementRow; fileTypes: string[]; onChange: (types: string[]) => void; lang: 'ru' | 'en' }) {
	const [custom, setCustom] = useState('');
	const types = rowTypes(row);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const addCustom = () => {
		const value = custom.trim();
		if (!value || value === FOLDER_TYPE) return;
		if (!types.includes(value)) onChange([...types, value]);
		setCustom('');
	};
	return (
		<details className='rounded border border-border bg-background px-2 py-1.5'>
			<summary className='cursor-pointer select-none text-xs text-foreground'>{types.join(' | ') || t('выбрать типы', 'choose types')}</summary>
			<div className='mt-2 flex flex-wrap gap-x-3 gap-y-2'>
				{fileTypes.map((type) => <label key={type} className='flex items-center gap-1.5 text-xs text-muted-foreground'>
					<Checkbox checked={types.includes(type)} onCheckedChange={(checked) => {
						const next = checked === true ? [...types, type] : types.filter((item) => item !== type);
						// Последнюю галку снять нельзя: пустой тип — ошибка формы.
						if (next.length > 0) onChange(next);
					}} />
					{type}
				</label>)}
			</div>
			<div className='mt-2 flex items-center gap-2'>
				<Input value={custom} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCustom(); } }} placeholder={t('свой тип проекта…', 'custom project type…')} className='h-8 text-xs' />
				<Button type='button' variant='outline' size='sm' className='h-8' onClick={addCustom}>{t('Добавить', 'Add')}</Button>
			</div>
		</details>
	);
}

interface RowEditorProps {
	row: RequirementRow;
	fileTypes: string[];
	onChange: (row: RequirementRow) => void;
	onDelete: () => void;
	lang: 'ru' | 'en';
}

function RowEditor({ row, fileTypes, onChange, onDelete, lang }: RowEditorProps) {
	const types = rowTypes(row);
	const isFolder = types.includes(FOLDER_TYPE);
	const [lastFileTypes, setLastFileTypes] = useState<string[]>(() => (isFolder ? [] : types));
	const count = typeof row.count === 'number' && Number.isFinite(row.count) ? Math.max(0, Math.floor(row.count)) : 0;
	const op = count === 0 ? '>=' : row.op === '=' ? '=' : '>=';
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const setTypes = (next: string[]) => {
		setLastFileTypes(next);
		onChange(withRequirementTypes(row, next));
	};

	return (
		<div className='flex flex-col gap-2 rounded-md border border-border bg-muted/30 p-3'>
			<div className='flex flex-wrap items-center gap-2'>
				<Input aria-label={t('Имя требования', 'Requirement name')} value={row.label ?? ''} onChange={(event) => onChange({ ...row, label: event.target.value })} placeholder={t('без имени', 'untitled')} className='h-8 min-w-40 flex-1 text-sm' />
				<label className='flex items-center gap-1.5 text-xs text-muted-foreground' title={t('Показывать это поле в форме на сайте', 'Show this field in the site form')}>
					<Checkbox checked={row.exposed === true} onCheckedChange={(checked) => onChange({ ...row, exposed: checked === true })} />
					{t('на сайте', 'on site')}
				</label>
				<Button type='button' variant='ghost' size='sm' className='h-8 px-2 text-destructive' onClick={onDelete} aria-label={t('Удалить требование', 'Delete requirement')}>×</Button>
			</div>

			<details className='text-xs text-muted-foreground'>
				<summary className='cursor-pointer select-none'>{t('Подсказка для заполняющего (Markdown)', 'Hint for the person filling the folder (Markdown)')}</summary>
				<Textarea value={row.tooltip ?? ''} onChange={(event) => onChange({ ...row, tooltip: event.target.value })} className='mt-2 min-h-20 text-xs' placeholder={t('Подсказка…', 'Hint…')} />
				{row.tooltip?.trim() && <div className='mt-2 rounded border border-border bg-background p-2 text-xs leading-relaxed text-foreground'><Markdown>{row.tooltip}</Markdown></div>}
			</details>

			<div className='grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto] lg:items-start'>
				{isFolder ? <span className='flex min-h-9 items-center text-sm text-muted-foreground'>{t('подпапка', 'subfolder')}</span> : <TypePicker row={row} fileTypes={fileTypes} onChange={setTypes} lang={lang} />}
				<Button type='button' variant={isFolder ? 'secondary' : 'outline'} size='sm' className='h-9' title={isFolder ? t('Вернуть файловый слот; вложенные правила будут удалены', 'Switch to files; nested rules will be deleted') : t('Сделать слот подпапкой', 'Make this a subfolder slot')} onClick={() => {
					const next = toggleRequirementFolder(row, lastFileTypes, fileTypes);
					setLastFileTypes(next.lastFileTypes);
					onChange(next.row);
				}}>{isFolder ? t('папка ✓', 'folder ✓') : t('→ папка', '→ folder')}</Button>
				<Button type='button' variant='outline' size='sm' className='h-9 w-12 font-mono' disabled={count === 0} title={count === 0 ? t('Необязательно: ноль или больше', 'Optional: zero or more') : op === '>=' ? t('Не меньше указанного', 'At least this many') : t('Ровно столько', 'Exactly this many')} onClick={() => onChange(toggleRequirementOp(row))}>{op}</Button>
				<NumberInput aria-label={t('Количество', 'Count')} value={count} min={0} step={1} stepper allowEmpty={false} onCommit={(next) => {
					if (next === null) return;
					onChange(setRequirementCount(row, next));
				}} className='h-9 w-32 bg-background' />
			</div>
			{count === 0 && <p className='text-xs text-muted-foreground'>{t('0 = необязательный слот; сравнение закреплено на >=.', '0 = optional slot; comparison is fixed to >=.')}</p>}

			{isFolder && <div className='ml-1 border-l border-border pl-3'>
				<p className='mb-1 text-xs text-muted-foreground'>{t('внутри каждой такой папки:', 'inside each matching folder:')}</p>
				<RowList rows={row.children ?? []} fileTypes={fileTypes} onChange={(children) => onChange({ ...row, children })} lang={lang} />
			</div>}
		</div>
	);
}

function RowList({ rows, fileTypes, onChange, lang }: { rows: RequirementRow[]; fileTypes: string[]; onChange: RowsChange; lang: 'ru' | 'en' }) {
	const defaultType = fileTypes[0] ?? FOLDER_TYPE;
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	return (
		<div className='flex flex-col gap-2'>
			{rows.map((row, index) => <RowEditor key={row.id || index} row={row} fileTypes={fileTypes} lang={lang} onChange={(next) => onChange(rows.map((item, i) => (i === index ? next : item)))} onDelete={() => onChange(deleteRequirement(rows, row.id))} />)}
			<div className='flex items-center gap-2'>
				<Button type='button' variant='outline' size='sm' className='h-8' onClick={() => onChange([...rows, makeRow(defaultType)])}>+ {t('требование', 'requirement')}</Button>
				{rows.length === 0 && <span className='text-xs text-muted-foreground'>{t('добавьте хотя бы одно требование', 'add at least one requirement')}</span>}
			</div>
		</div>
	);
}

export default function CheckFolderWindow({ value, onChange, host, lang }: Props) {
	const settings = normalizeRequirements(value);
	const [fileKinds, setFileKinds] = useState<Readonly<Record<string, readonly string[]>>>(DEFAULT_FILE_KINDS);
	useEffect(() => {
		let alive = true;
		host.fileKinds().then((kinds) => { if (alive && Object.keys(kinds).length > 0) setFileKinds(kinds); }).catch(() => {});
		return () => { alive = false; };
	}, [host]);
	const fileTypes = availableFileTypes(fileKinds, settings.rows);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	return (
		<div className='flex min-h-[420px] flex-col gap-3 p-4 text-foreground'>
			<div className='rounded-md border border-border bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground'>
				<p>{t('Папка проходит дальше, только если выполнены ВСЕ требования. Тип «папка» проверяет подходящие подпапки вместе с их собственным содержимым.', 'The folder passes only when ALL requirements hold. A folder requirement counts subfolders whose own contents also pass.')}</p>
				<p className='mt-1'>{t('Показаны типы из настроек проекта и уже использованные в дереве; свой тип можно вписать вручную.', 'Project types and types already used in the tree are listed; a custom type can be entered manually.')}</p>
			</div>
			<RowList rows={settings.rows} fileTypes={fileTypes} onChange={(rows) => onChange({ ...settings, rows })} lang={lang} />
		</div>
	);
}
