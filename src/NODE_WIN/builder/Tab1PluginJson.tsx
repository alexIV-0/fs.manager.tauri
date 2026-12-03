// Вкладка plugin.json — манифест плагина в виде JSON с полями ввода на месте значений.
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { NumberInput } from '@kit/ui/number-input';
import { cn } from '@kit/ui/cn';
import type { PluginJsonData } from './types';
import { COST_UNITS, RESOURCE_POOLS } from './types';
import { DescriptionEditorModal } from './DescriptionEditorModal';
import { BuilderDialog, EditButton, JsonField, JsonSelect, ToggleChip, dialogButtonClass, jsonInputClass } from './jsonUi';

interface Tab1Props {
	data: PluginJsonData;
	onChange: (data: PluginJsonData) => void;
}

/** Поле ввода строки JSON: без рамки, линия снизу — в фокусе. */
const lineInput = cn(jsonInputClass, 'border-b border-transparent focus:border-ring');

/** Массив строк в одну строку: ["a", "b"] + кнопка правки. */
function InlineArray({ items, onEdit }: { items: string[]; onEdit: () => void }) {
	return (
		<div className='flex flex-wrap items-center gap-1 font-mono text-[0.8125rem]'>
			<span className='text-ws-1'>[</span>
			{items.map((item, i) => (
				<span key={item}>
					<span className='text-success'>"{item}"</span>
					{i < items.length - 1 && <span className='text-ws-1'>, </span>}
				</span>
			))}
			<span className='text-ws-1'>]</span>
			<EditButton onClick={onEdit} />
		</div>
	);
}

/** Окно правки массива строк: метки с крестиком + поле «добавить». */
function StringArrayDialog({
	open,
	title,
	items,
	placeholder,
	onClose,
	onChange,
}: {
	open: boolean;
	title: string;
	items: string[];
	placeholder: string;
	onClose: () => void;
	onChange: (items: string[]) => void;
}) {
	const [input, setInput] = useState('');
	const add = () => {
		if (!input.trim()) return;
		onChange([...items, input.trim()]);
		setInput('');
	};
	return (
		<BuilderDialog
			open={open}
			onClose={onClose}
			title={<span className='font-mono'>{title}</span>}
			className='max-w-md'
			footer={
				<Button variant='ghost' className={dialogButtonClass} onClick={onClose}>
					Закрыть
				</Button>
			}
		>
			<div className='mb-3 flex flex-wrap gap-1'>
				{items.map((t) => (
					<ToggleChip key={t} active onRemove={() => onChange(items.filter((x) => x !== t))}>
						{t}
					</ToggleChip>
				))}
				{items.length === 0 && <span className='text-xs text-ws-4'>пусто</span>}
			</div>
			<div className='flex items-center gap-1'>
				<Input
					variant='box'
					value={input}
					onChange={(e) => setInput(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === 'Enter') add();
					}}
					placeholder={placeholder}
					className='h-8 font-mono text-xs'
				/>
				<Button variant='ghost' size='icon' className='h-8 w-8 shrink-0' onClick={add} aria-label='Добавить'>
					<Plus />
				</Button>
			</div>
		</BuilderDialog>
	);
}

export function Tab1PluginJson({ data, onChange }: Tab1Props) {
	const [descModalOpen, setDescModalOpen] = useState(false);
	const [typeModalOpen, setTypeModalOpen] = useState(false);
	const [extModalOpen, setExtModalOpen] = useState(false);

	const set = (key: keyof PluginJsonData, value: unknown) => {
		if (key === 'id') {
			const autoMain = data.main === `${data.id}.js`;
			onChange({ ...data, id: value as string, main: autoMain ? `${value}.js` : data.main });
		} else {
			onChange({ ...data, [key]: value });
		}
	};

	const brace = 'font-mono text-[0.8125rem] text-ws-1';

	return (
		<div className='p-6 pl-8'>
			<div className='p-2'>
				<span className={brace}>{'{'}</span>

				<JsonField label='id' comma>
					<input value={data.id} onChange={(e) => set('id', e.target.value.replace(/\s/g, ''))} className={cn(lineInput, 'w-[180px] text-ws-1')} />
				</JsonField>

				<JsonField label='name' comma>
					<input value={data.name} onChange={(e) => set('name', e.target.value)} className={cn(lineInput, 'w-[180px] text-ws-1')} />
				</JsonField>

				<JsonField label='version' comma>
					<input value={data.version} onChange={(e) => set('version', e.target.value)} className={cn(lineInput, 'w-[60px] text-warning')} />
				</JsonField>

				<JsonField label='apiVersion' comma>
					<NumberInput
						value={data.apiVersion}
						onCommit={(v) => v !== null && set('apiVersion', v)}
						allowEmpty={false}
						className='h-6 w-[48px] border-transparent shadow-none focus-within:border-ring'
						inputClassName='px-1 font-mono text-[0.8125rem] text-warning'
					/>
				</JsonField>

				<div className='h-1.5' />

				<JsonField label='cost' comma>
					<input value={data.cost} onChange={(e) => set('cost', e.target.value)} className={cn(lineInput, 'w-[80px] text-warning')} />
				</JsonField>

				<JsonField label='costUnit' comma>
					<JsonSelect
						value={data.costUnit}
						options={COST_UNITS.map((u) => ({ value: u }))}
						onChange={(v) => set('costUnit', v)}
						className='text-success'
					/>
				</JsonField>

				<JsonField label='resourcePool' comma>
					<JsonSelect
						value={data.resourcePool ?? ''}
						options={RESOURCE_POOLS.map((p) => ({ value: p, label: p === '' ? '(по colorType)' : p }))}
						onChange={(v) => set('resourcePool', v)}
						className='min-w-[120px] text-success'
					/>
				</JsonField>

				<div className='h-1.5' />

				<JsonField label='type' comma>
					<InlineArray items={data.type} onEdit={() => setTypeModalOpen(true)} />
				</JsonField>

				<JsonField label='description' comma>
					{data.description ? (
						<span className='max-w-[280px] truncate font-mono text-xs text-success'>
							"{data.description.slice(0, 50)}
							{data.description.length > 50 ? '...' : ''}"
						</span>
					) : (
						<span className='font-mono text-xs italic text-ws-4'>""</span>
					)}
					<EditButton onClick={() => setDescModalOpen(true)} />
				</JsonField>

				<div className='h-1.5' />

				<JsonField label='main' comma>
					<input value={data.main} onChange={(e) => set('main', e.target.value)} className={cn(lineInput, 'w-[180px] text-ws-1')} />
				</JsonField>

				<JsonField label='ui' comma>
					<input value={data.ui} onChange={(e) => set('ui', e.target.value)} className={cn(lineInput, 'w-[80px] text-ws-1')} />
				</JsonField>

				<div className='h-1.5' />

				<JsonField label='external'>
					<InlineArray items={data.external} onEdit={() => setExtModalOpen(true)} />
				</JsonField>

				<span className={brace}>{'}'}</span>
			</div>

			<DescriptionEditorModal
				open={descModalOpen}
				value={data.description}
				onClose={() => setDescModalOpen(false)}
				onChange={(v) => set('description', v)}
			/>

			<StringArrayDialog
				open={typeModalOpen}
				title='type: [...]'
				items={data.type}
				placeholder='добавить тип...'
				onClose={() => setTypeModalOpen(false)}
				onChange={(v) => set('type', v)}
			/>

			<StringArrayDialog
				open={extModalOpen}
				title='external: [...]'
				items={data.external}
				placeholder='package-name'
				onClose={() => setExtModalOpen(false)}
				onChange={(v) => set('external', v)}
			/>
		</div>
	);
}
