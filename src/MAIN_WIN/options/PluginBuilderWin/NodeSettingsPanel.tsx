// Панель настроек самой ноды (верх ui.json): label, colorType, размеры, type, output.
import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { NumberInput } from '@kit/ui/number-input';
import { cn } from '@kit/ui/cn';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import type { UiJsonData } from './types';
import { toCamelCase } from './types';
import { BuilderDialog, EditButton, JsonField, ToggleChip, dialogButtonClass, jsonInputClass } from './jsonUi';

interface NodeSettingsPanelProps {
	uiJson: UiJsonData;
	onChange: (uiJson: UiJsonData) => void;
	onClose: () => void;
}

const ALLOWED_COLOR_TYPES = ['ffmpeg', 'main', 'helpers', 'ai', 'afterEffect', 'moho', 'ffprobe', 'default'];

const keyCol = 'min-w-[90px] text-right';
const lineInput = cn(jsonInputClass, 'border-b border-transparent text-xs focus:border-ring');
const numClass = 'h-6 w-[64px] border-transparent shadow-none focus-within:border-ring';
const numInputClass = 'px-1 font-mono text-xs text-warning';

export function NodeSettingsPanel({ uiJson, onChange, onClose }: NodeSettingsPanelProps) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const colorTypeKeys = Object.keys(colorTypes).filter((k) => ALLOWED_COLOR_TYPES.includes(k));

	const [colorModalOpen, setColorModalOpen] = useState(false);
	const [outputModalOpen, setOutputModalOpen] = useState(false);

	const data = uiJson.data;
	const props = data.properties;

	const setData = (key: string, value: unknown) => onChange({ ...uiJson, data: { ...data, [key]: value } });

	return (
		<div className='flex h-full flex-col'>
			{/* Шапка */}
			<div className='flex shrink-0 items-center justify-between border-b border-border px-3 py-2'>
				<span className='font-mono text-xs text-info'>node</span>
				<Button variant='ghost' size='icon' className='h-6 w-6' onClick={onClose} aria-label='Закрыть'>
					<X className='!size-3.5' />
				</Button>
			</div>

			{/* Поля */}
			<div className='flex flex-1 flex-col overflow-auto'>
				<JsonField label='label' small labelClassName={keyCol}>
					<input
						value={data.label}
						onChange={(e) => {
							const v = e.target.value;
							setData('label', v);
							onChange({ ...uiJson, type: toCamelCase(v), data: { ...data, label: v } });
						}}
						className={cn(lineInput, 'w-[140px] text-ws-1')}
					/>
				</JsonField>

				<JsonField label='colorType' small labelClassName={keyCol}>
					{/* Цвет группы — из словаря, инлайн-стилем */}
					<span
						className='h-2.5 w-2.5 shrink-0 rounded-full'
						style={{ backgroundColor: (colorTypes[data.colorType] as string) ?? 'hsl(var(--ws-text-5))' }}
					/>
					<span className='font-mono text-xs text-success'>"{data.colorType}"</span>
					<EditButton onClick={() => setColorModalOpen(true)} />
				</JsonField>

				<JsonField label='width' small labelClassName={keyCol}>
					<NumberInput
						value={uiJson.width}
						onCommit={(v) => v !== null && onChange({ ...uiJson, width: v })}
						allowEmpty={false}
						className={numClass}
						inputClassName={numInputClass}
					/>
				</JsonField>

				<JsonField label='height' small labelClassName={keyCol}>
					<NumberInput
						value={uiJson.height}
						onCommit={(v) => v !== null && onChange({ ...uiJson, height: v })}
						allowEmpty={false}
						className={numClass}
						inputClassName={numInputClass}
					/>
				</JsonField>

				<JsonField label='type' small labelClassName={keyCol}>
					<input value={uiJson.type} onChange={(e) => onChange({ ...uiJson, type: e.target.value })} className={cn(lineInput, 'w-[140px] text-ws-1')} />
					<span className='font-mono text-[0.625rem] text-ws-5'>auto: {toCamelCase(data.label)}</span>
				</JsonField>

				<JsonField label='position' small labelClassName={keyCol}>
					<span className='font-mono text-xs text-ws-4'>{`{ x: ${uiJson.position.x}, y: ${uiJson.position.y} }`}</span>
				</JsonField>

				{/* output — выбор в окне */}
				<JsonField label='output' small labelClassName={keyCol}>
					{data.output?.sourceProperty ? (
						<span className='font-mono text-xs'>
							<span className='text-info'>{'{ '}sourceProperty</span>
							<span className='mx-1 text-ws-4'>:</span>
							<span className='text-success'>"{data.output.sourceProperty}"</span>
							<span className='text-info'>{' }'}</span>
						</span>
					) : (
						<span className='font-mono text-xs italic text-ws-4'>{'{}'}</span>
					)}
					<EditButton onClick={() => setOutputModalOpen(true)} />
				</JsonField>
			</div>

			{/* Выбор colorType */}
			<BuilderDialog open={colorModalOpen} onClose={() => setColorModalOpen(false)} title='colorType:' className='max-w-sm'>
				<div className='flex flex-wrap gap-1'>
					{colorTypeKeys.map((k) => (
						<ToggleChip
							key={k}
							active={data.colorType === k}
							onClick={() => {
								setData('colorType', k);
								setColorModalOpen(false);
							}}
						>
							{k}
						</ToggleChip>
					))}
				</div>
			</BuilderDialog>

			{/* Выбор параметра-источника output */}
			<BuilderDialog
				open={outputModalOpen}
				onClose={() => setOutputModalOpen(false)}
				title='output.sourceProperty:'
				className='max-w-sm'
				footer={
					data.output?.sourceProperty ? (
						<Button
							variant='ghost'
							className={dialogButtonClass}
							onClick={() => {
								setData('output', undefined);
								setOutputModalOpen(false);
							}}
						>
							Сбросить
						</Button>
					) : undefined
				}
			>
				<div className='flex flex-col gap-1'>
					{props.map((p) => (
						<button
							key={p.id}
							type='button'
							onClick={() => {
								setData('output', { sourceProperty: p.id });
								setOutputModalOpen(false);
							}}
							className={cn(
								'rounded border px-2 py-1 text-left font-mono text-xs hover:bg-ws-hover',
								data.output?.sourceProperty === p.id ? 'border-primary bg-primary/15' : 'border-border',
							)}
						>
							{p.id}
						</button>
					))}
					{props.length === 0 && <span className='text-xs text-ws-4'>нет параметров</span>}
				</div>
			</BuilderDialog>
		</div>
	);
}
