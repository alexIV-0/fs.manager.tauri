// Панель настроек выбранного свойства (элемент data.properties в ui.json).
// Общие поля — id, label, tooltip, required, isInput, acceptedTypes, outputType; дальше — поля
// конкретного controlType. Цвет типа контрола — из реестра types.ts, инлайн-стилем.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { Input } from '@kit/ui/input';
import { NumberInput } from '@kit/ui/number-input';
import { cn } from '@kit/ui/cn';
import { TimecodeInput } from '@/components/TimecodeInput';
import type { UiPropertyData } from './types';
import { CONTROL_TYPE_COLORS, TEXT_EDIT_LANGUAGES, OUTPUT_TYPES } from './types';
import { ALL_ADDABLE_TYPES } from '@/NODE_WIN/definitions/types';
import { typeOfFile_store, typeOfdata_store } from '@/Store/MainWin/pathPattern_store';
import { OptionsPickerModal } from './OptionsPickerModal';
import { TooltipEditorModal } from './TooltipEditorModal';
import { CONVERT_THEMES } from '@/NODE_WIN/nodes/properties/ConvertEdit/convertThemes';
import { NUMERIC_FORMATS, numericConfigFor } from '@/Utils/numericFormat';
import {
	BuilderDialog,
	EditButton,
	JsonComment,
	JsonField,
	JsonSelect,
	JsonString,
	ToggleChip,
	dialogButtonClass,
	jsonInputClass,
} from './jsonUi';

interface PropertySettingsPanelProps {
	property: UiPropertyData;
	outputSourceId?: string;
	allPropertyIds: string[];
	onChange: (p: UiPropertyData) => void;
	onClose: () => void;
}

/** Колонка ключей панели: ключи выровнены вправо. */
const keyCol = 'min-w-[120px] text-right';

/** Строка панели свойства. */
function Field({ label, children }: { label: string; children?: React.ReactNode }) {
	return (
		<JsonField label={label} labelClassName={keyCol}>
			{children}
		</JsonField>
	);
}

const lineInput = cn(jsonInputClass, 'border-b border-transparent focus:border-ring');
const numClass = 'h-6 border-transparent shadow-none focus-within:border-ring';
const numInputClass = 'px-1 font-mono text-[0.8125rem] text-warning';
/** TimecodeInput не принимает className — его вид задаётся стилем (цвет — переменная темы). */
const timecodeStyle = (width: number): React.CSSProperties => ({
	background: 'transparent',
	border: 'none',
	outline: 'none',
	color: 'hsl(var(--warning))',
	fontFamily: 'monospace',
	fontSize: 13,
	width,
	padding: '2px 4px',
});

/** Флажок в строке панели. */
function BoolBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
	return <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} className='my-0.5' />;
}

/** Значение-«пилюля» с кнопкой правки (outputType, language). */
function PickedValue({ value, tone, onEdit }: { value: string; tone: 'warning' | 'success'; onEdit: () => void }) {
	return (
		<>
			<button
				type='button'
				onClick={onEdit}
				className={cn('rounded bg-ws-control px-1 py-0.5 font-mono text-[0.8125rem] hover:opacity-80', tone === 'warning' ? 'text-warning' : 'text-success')}
			>
				"{value}"
			</button>
			<EditButton onClick={onEdit} />
		</>
	);
}

export function PropertySettingsPanel({ property, outputSourceId, allPropertyIds, onChange, onClose }: PropertySettingsPanelProps) {
	const typeColor = CONTROL_TYPE_COLORS[property.controlType] ?? '#aaa';

	const cp = { ...property.controlProps };
	const setCp = (key: string, value: unknown) => onChange({ ...property, controlProps: { ...cp, [key]: value } });
	const setProp = (key: keyof UiPropertyData, value: unknown) => onChange({ ...property, [key]: value });

	const isOutputSource = property.id === outputSourceId;
	const isCheckbox = property.controlType === 'checkbox';

	// Modals
	const [optionsModalOpen, setOptionsModalOpen] = useState(false);
	const [acceptedModalOpen, setAcceptedModalOpen] = useState(false);
	const [tooltipModalOpen, setTooltipModalOpen] = useState(false);
	const [outputTypeModalOpen, setOutputTypeModalOpen] = useState(false);
	const [languageModalOpen, setLanguageModalOpen] = useState(false);

	// Числовые контролы (slider/valueRange): формат решает, какие поля показывать
	// и чем вводить границы — таймкодом HH:MM:SS или числом.
	const numCfg = numericConfigFor(property.controlType, cp);
	const isTimecode = numCfg.format === 'timecode';
	const numFormatSelect = (
		<Field label='format'>
			<JsonSelect value={numCfg.format} options={NUMERIC_FORMATS.map((f) => ({ value: f }))} onChange={(v) => setCp('format', v)} className='text-ws-1' />
		</Field>
	);
	const numDecimals =
		numCfg.format === 'float' ? (
			<Field label='decimals'>
				<NumberInput
					value={numCfg.decimals}
					onCommit={(v) => v !== null && setCp('decimals', v)}
					allowEmpty={false}
					className={cn(numClass, 'w-[48px]')}
					inputClassName={numInputClass}
				/>
			</Field>
		) : null;
	const numStep = (
		<Field label='step'>
			<NumberInput
				value={numCfg.step}
				onCommit={(v) => v !== null && setCp('step', v)}
				allowEmpty={false}
				decimals={6}
				className={cn(numClass, 'w-[68px]')}
				inputClassName={numInputClass}
			/>
			{isTimecode && <span className='font-mono text-[0.625rem] italic text-ws-4'>в секундах</span>}
		</Field>
	);
	const numOverride = (
		<Field label='allowManualOverride'>
			<BoolBox checked={numCfg.allowManualOverride} onChange={(v) => setCp('allowManualOverride', v)} />
		</Field>
	);
	/** Ввод одной границы/значения: таймкод HH:MM:SS либо число (дробное, со знаком). */
	const numBound = (value: number, onBound: (v: number) => void, w = 70) =>
		isTimecode ? (
			<TimecodeInput value={value} onChange={onBound} min={0} style={timecodeStyle(w + 20)} />
		) : (
			// Ширина считается из аргумента — поэтому обёртка со style
			<div style={{ width: w + 8 }}>
				<NumberInput
					value={value}
					onCommit={(v) => v !== null && onBound(v)}
					allowEmpty={false}
					min={null}
					decimals={6}
					className={numClass}
					inputClassName={numInputClass}
				/>
			</div>
		);

	return (
		<div className='flex h-full flex-col'>
			{/* Шапка */}
			<div className='flex shrink-0 items-center justify-between border-b border-border px-3 py-2'>
				<div className='flex items-center gap-1.5'>
					<span className='h-2 w-2 shrink-0 rounded-full' style={{ backgroundColor: typeColor }} />
					<span className='font-mono text-[0.6875rem]' style={{ color: typeColor }}>
						{property.controlType}
					</span>
				</div>
				<Button variant='ghost' size='icon' className='h-6 w-6' onClick={onClose} aria-label='Закрыть'>
					<X className='!size-3.5' />
				</Button>
			</div>

			{/* Поля */}
			<div className='flex flex-1 flex-col overflow-auto'>
				<Field label='id'>
					<input value={property.id} onChange={(e) => setProp('id', e.target.value.replace(/\s/g, ''))} className={cn(lineInput, 'w-[140px] text-ws-1')} />
				</Field>

				<Field label='controlType'>
					<span className='font-mono text-[0.8125rem]' style={{ color: typeColor }}>
						"{property.controlType}"
					</span>
				</Field>

				<Field label='label'>
					<input value={cp.label ?? ''} onChange={(e) => setCp('label', e.target.value)} className={cn(lineInput, 'w-[160px] text-ws-1')} />
				</Field>

				{/* tooltip — в окне */}
				<Field label='tooltip'>
					<button type='button' onClick={() => setTooltipModalOpen(true)} className='min-w-0 truncate text-left hover:opacity-80'>
						{cp.tooltip ? (
							<JsonString value={cp.tooltip.slice(0, 30) + (cp.tooltip.length > 30 ? '...' : '')} />
						) : (
							<JsonString value='' placeholder='редактировать...' />
						)}
					</button>
					<EditButton onClick={() => setTooltipModalOpen(true)} />
				</Field>

				<Field label='required'>
					<BoolBox checked={!!property.required} onChange={(v) => setProp('required', v)} />
				</Field>

				<Field label='isInput'>
					<BoolBox checked={!!property.isInput} onChange={(v) => setProp('isInput', v)} />
				</Field>

				{/* acceptedTypes — в окне */}
				{property.isInput && (
					<Field label='acceptedTypes'>
						<button
							type='button'
							onClick={() => setAcceptedModalOpen(true)}
							className='flex min-w-0 flex-1 flex-wrap gap-1 text-left hover:opacity-80'
						>
							{(property.acceptedTypes ?? []).length === 0 ? (
								<span className='font-mono text-xs italic text-ws-4'>не задан</span>
							) : (
								(property.acceptedTypes ?? []).map((t: string) => (
									<span key={t} className='rounded-sm border border-success/30 bg-success/10 px-1 py-px font-mono text-[0.6875rem] text-success'>
										{t}
									</span>
								))
							)}
						</button>
						<EditButton onClick={() => setAcceptedModalOpen(true)} />
					</Field>
				)}

				{/* outputType — только у параметра-источника выхода */}
				{isOutputSource && (
					<Field label='outputType'>
						<PickedValue value={property.outputType ?? 'string'} tone='warning' onEdit={() => setOutputTypeModalOpen(true)} />
					</Field>
				)}

				{/* outputTypeMap — только у checkbox */}
				{isCheckbox && (
					<Field label='outputTypeMap'>
						{property.outputTypeMap ? (
							<div className='flex flex-col gap-0.5'>
								{Object.entries(property.outputTypeMap).map(([k, v]) => (
									<div key={k} className='flex items-center gap-1'>
										<span className='font-mono text-[0.6875rem] text-info'>{k}</span>
										<span className='text-ws-4'>:</span>
										<input
											value={v}
											onChange={(e) => setProp('outputTypeMap', { ...property.outputTypeMap!, [k]: e.target.value })}
											className={cn(lineInput, 'w-[80px] text-ws-1')}
										/>
									</div>
								))}
							</div>
						) : (
							<BoolBox checked={false} onChange={(v) => setProp('outputTypeMap', v ? { true: 'text', false: 'string' } : undefined)} />
						)}
					</Field>
				)}

				{/* ── addLink: allowedTypes ── */}
				{property.controlType === 'addLink' && (
					<>
						<JsonComment>addLink options</JsonComment>
						<Field label='allowedTypes'>
							<div className='flex flex-wrap gap-1'>
								{ALL_ADDABLE_TYPES.map((type) => {
									const current = (cp.allowedTypes as string[] | undefined) ?? [];
									const isActive = current.length === 0 || current.includes(type);
									return (
										<ToggleChip
											key={type}
											active={isActive}
											color={typeColor}
											onClick={() => {
												const effective = current.length === 0 ? [...ALL_ADDABLE_TYPES] : [...current];
												const next = effective.includes(type) ? effective.filter((t) => t !== type) : [...effective, type];
												if (next.length === 0) return;
												const value = next.length === ALL_ADDABLE_TYPES.length ? undefined : next;
												setCp('allowedTypes', value);
											}}
										>
											{type}
										</ToggleChip>
									);
								})}
							</div>
						</Field>
					</>
				)}

				{/* ── поля конкретного controlType ── */}
				{(property.controlType === 'autocomplete' ||
					property.controlType === 'ddm' ||
					property.controlType === 'slider' ||
					property.controlType === 'textedit' ||
					property.controlType === 'jsonNavigator' ||
					property.controlType === 'checkbox' ||
					property.controlType === 'link' ||
					property.controlType === 'valueRange') && <JsonComment>{property.controlType} options</JsonComment>}

				{property.controlType === 'autocomplete' && (
					<>
						<Field label='options'>
							<button
								type='button'
								onClick={() => setOptionsModalOpen(true)}
								className='flex min-w-0 flex-wrap items-center gap-x-1 text-left font-mono text-[0.8125rem] hover:opacity-80'
							>
								<span className='text-ws-1'>[</span>
								{(cp.options ?? []).slice(0, 3).map((o: string, i: number) => (
									<span key={o}>
										<span className='text-success'>"{o}"</span>
										{i < Math.min((cp.options ?? []).length, 3) - 1 && <span className='text-ws-1'>, </span>}
									</span>
								))}
								{(cp.options ?? []).length > 3 && <span className='text-xs text-ws-4'>... +{(cp.options ?? []).length - 3}</span>}
								<span className='text-ws-1'>]</span>
							</button>
							<EditButton onClick={() => setOptionsModalOpen(true)} />
						</Field>
						<Field label='multiSelect'>
							<BoolBox checked={!!cp.multiSelect} onChange={(v) => setCp('multiSelect', v)} />
						</Field>
						<Field label='allowDuplicates'>
							<BoolBox checked={!!cp.allowDuplicates} onChange={(v) => setCp('allowDuplicates', v)} />
						</Field>
						<Field label='optionsOnly'>
							<BoolBox checked={!!cp.optionsOnly} onChange={(v) => setCp('optionsOnly', v)} />
						</Field>
					</>
				)}

				{property.controlType === 'ddm' && (
					<>
						<Field label='options'>
							<div className='flex min-w-0 flex-1 flex-col'>
								<div className='mb-1 flex flex-wrap gap-1'>
									{(cp.options ?? []).map((o: string) => (
										<ToggleChip
											key={o}
											active={cp.value === o}
											title='Сделать значением по умолчанию'
											onClick={() => setCp('value', o)}
											onRemove={() =>
												setCp(
													'options',
													(cp.options ?? []).filter((x: string) => x !== o),
												)
											}
										>
											{o}
										</ToggleChip>
									))}
								</div>
								<DdmAddChip cp={cp} setCp={setCp} />
							</div>
						</Field>
						<Field label='freeInput'>
							<BoolBox checked={!!cp.freeInput} onChange={(v) => setCp('freeInput', v)} />
						</Field>
					</>
				)}

				{property.controlType === 'checkbox' && (
					<Field label='value'>
						<BoolBox checked={!!cp.value} onChange={(v) => setCp('value', v)} />
					</Field>
				)}

				{property.controlType === 'slider' && (
					<>
						{numFormatSelect}
						<Field label='minValue'>{numBound(numCfg.min, (v) => setCp('minValue', v), 60)}</Field>
						<Field label='maxValue'>{numBound(numCfg.max, (v) => setCp('maxValue', v), 60)}</Field>
						{numStep}
						{numDecimals}
						<Field label='value'>{numBound(cp.value ?? 50, (v) => setCp('value', v), 60)}</Field>
						<Field label='isTextInput'>
							<BoolBox checked={!!cp.isTextInput} onChange={(v) => setCp('isTextInput', v)} />
						</Field>
						<Field label='minMaxValueVisible'>
							<BoolBox checked={!!cp.minMaxValueVisible} onChange={(v) => setCp('minMaxValueVisible', v)} />
						</Field>
						{numOverride}
					</>
				)}

				{property.controlType === 'textedit' && (
					<Field label='language'>
						<PickedValue value={cp.language ?? 'plaintext'} tone='success' onEdit={() => setLanguageModalOpen(true)} />
					</Field>
				)}

				{property.controlType === 'jsonNavigator' && (
					<Field label='jsonSourcePropertyId'>
						<JsonSelect
							value={cp.jsonSourcePropertyId ?? ''}
							options={[{ value: '', label: '— не выбран —' }, ...allPropertyIds.filter((id) => id !== property.id).map((id) => ({ value: id }))]}
							onChange={(v) => setCp('jsonSourcePropertyId', v)}
							className='text-ws-1'
						/>
					</Field>
				)}

				{property.controlType === 'convertSettings' && (
					<>
						<JsonComment>convertSettings options</JsonComment>
						<Field label='theme'>
							<JsonSelect
								value={(cp.theme as string) ?? 'full'}
								options={CONVERT_THEMES.map((t) => ({ value: t.id, label: t.label }))}
								onChange={(v) => setCp('theme', v)}
								className='text-ws-1'
							/>
						</Field>
					</>
				)}

				{property.controlType === 'link' && (
					<Field label='outputMarker'>
						<input
							value={property.outputMarker ?? ''}
							onChange={(e) => setProp('outputMarker', e.target.value || undefined)}
							placeholder='не задан'
							className={cn(lineInput, 'w-[120px] text-violet placeholder:text-ws-5')}
						/>
						<span className='font-mono text-[0.625rem] italic text-ws-4'>показывать в downstream нодах</span>
					</Field>
				)}

				{property.controlType === 'valueRange' && (
					<>
						<JsonComment>valueRange options</JsonComment>
						{numFormatSelect}
						{numStep}
						<Field label='range'>
							{numBound(numCfg.min, (v) => setCp('range', [v, numCfg.max]), 50)}
							<span className='font-mono text-[0.8125rem] text-ws-4'>…</span>
							{numBound(numCfg.max, (v) => setCp('range', [numCfg.min, v]), 50)}
						</Field>
						{numDecimals}
						{numOverride}
					</>
				)}
			</div>

			{/* Окна */}
			<OptionsPickerModal
				open={optionsModalOpen}
				title='Выбор опций для Autocomplete'
				currentOptions={cp.options ?? []}
				onClose={() => setOptionsModalOpen(false)}
				onApply={(opts) => setCp('options', opts)}
			/>
			<AcceptedTypesModal
				open={acceptedModalOpen}
				currentTypes={property.acceptedTypes ?? []}
				onClose={() => setAcceptedModalOpen(false)}
				onApply={(types) => setProp('acceptedTypes', types)}
			/>
			<TooltipEditorModal
				open={tooltipModalOpen}
				value={cp.tooltip ?? ''}
				onClose={() => setTooltipModalOpen(false)}
				onChange={(v) => setCp('tooltip', v)}
			/>
			<PickerModal
				open={outputTypeModalOpen}
				title='outputType:'
				items={OUTPUT_TYPES}
				current={property.outputType ?? 'string'}
				tone='warning'
				onClose={() => setOutputTypeModalOpen(false)}
				onSelect={(t) => {
					setProp('outputType', t);
					setOutputTypeModalOpen(false);
				}}
			/>
			<PickerModal
				open={languageModalOpen}
				title='language:'
				items={TEXT_EDIT_LANGUAGES}
				current={cp.language ?? 'plaintext'}
				tone='success'
				onClose={() => setLanguageModalOpen(false)}
				onSelect={(t) => {
					setCp('language', t);
					setLanguageModalOpen(false);
				}}
			/>
		</div>
	);
}

// ── DDM: добавить опцию ──────────────────────────────────────────────────────

function DdmAddChip({ cp, setCp }: { cp: Record<string, unknown>; setCp: (k: string, v: unknown) => void }) {
	const [input, setInput] = useState('');
	const add = () => {
		if (!input.trim()) return;
		setCp('options', [...((cp.options as string[]) ?? []), input.trim()]);
		setInput('');
	};

	return (
		<div className='flex items-center gap-1'>
			<Input
				variant='box'
				value={input}
				onChange={(e) => setInput(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Enter') add();
				}}
				placeholder='...'
				className='h-6 px-1.5 font-mono text-[0.6875rem]'
			/>
			<Button variant='ghost' size='icon' className='h-6 w-6 shrink-0 text-sm' onClick={add} aria-label='Добавить опцию'>
				+
			</Button>
		</div>
	);
}

// ── Accepted Types ───────────────────────────────────────────────────────────

function AcceptedTypesModal({
	open,
	currentTypes,
	onClose,
	onApply,
}: {
	open: boolean;
	currentTypes: string[];
	onClose: () => void;
	onApply: (types: string[]) => void;
}) {
	const [selected, setSelected] = useState<string[]>(currentTypes);

	useEffect(() => {
		if (open) setSelected(currentTypes);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	// File types — from user store (video, audio, image, scripts, etc.)
	const fileTypes = typeOfFile_store((s) => s.patternStore);
	// Special data types — from user store (folders, files, path, timecode, string)
	const dataTypes = typeOfdata_store((s) => s.patternStore);
	// Dynamic/logic types — built-in, not file-based
	const dynamicTypes = ['array', 'boolean', 'typeByExtension', 'accepted'];

	const toggle = (t: string) => setSelected((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

	const renderGroup = (label: string, items: { name: string; color?: string | null }[]) => (
		<div className='mb-3'>
			<div className='mb-1 text-[0.625rem] text-ws-4'>{label}</div>
			<div className='flex flex-wrap gap-1'>
				{items.map(({ name, color }) => (
					// Цвет типа — из словаря типов, инлайн-стилем
					<ToggleChip key={name} active={selected.includes(name)} color={color} onClick={() => toggle(name)}>
						{name}
					</ToggleChip>
				))}
			</div>
		</div>
	);

	return (
		<BuilderDialog
			open={open}
			onClose={onClose}
			title='Accepted Types:'
			className='max-w-lg'
			footer={
				<>
					<Button variant='ghost' className={dialogButtonClass} onClick={onClose}>
						Отмена
					</Button>
					<Button
						className={dialogButtonClass}
						onClick={() => {
							onApply(selected);
							onClose();
						}}
					>
						Применить
					</Button>
				</>
			}
		>
			{renderGroup('Типы файлов (из настроек)', fileTypes)}
			{renderGroup('Специальные типы данных (из настроек)', dataTypes)}
			{renderGroup(
				'Динамические типы',
				dynamicTypes.map((t) => ({ name: t, color: null as null })),
			)}
		</BuilderDialog>
	);
}

// ── Выбор одного значения из списка ──────────────────────────────────────────

function PickerModal({
	open,
	title,
	items,
	current,
	tone,
	onClose,
	onSelect,
}: {
	open: boolean;
	title: string;
	items: string[];
	current: string;
	tone: 'warning' | 'success';
	onClose: () => void;
	onSelect: (t: string) => void;
}) {
	const activeClass = tone === 'warning' ? 'border-warning/40 bg-warning/10 text-warning' : 'border-success/40 bg-success/10 text-success';
	return (
		<BuilderDialog open={open} onClose={onClose} title={<span className='font-mono'>{title}</span>} className='max-w-xs'>
			<div className='flex flex-col gap-1'>
				{items.map((t) => (
					<button
						key={t}
						type='button'
						onClick={() => onSelect(t)}
						className={cn(
							'rounded border px-3 py-1.5 text-left font-mono text-[0.8125rem] hover:bg-ws-hover',
							current === t ? activeClass : 'border-border text-ws-1',
						)}
					>
						{t}
					</button>
				))}
			</div>
		</BuilderDialog>
	);
}
