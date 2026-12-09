// Вкладка plugin.json (v2): форма полей манифеста v2. Объект хранится целиком: ключи, которых
// форма не знает (window, copyAssets, resourcePool…), не теряются и показываются как есть.
// Пустое необязательное значение — ключ удаляется.

import type { PluginPlatform } from '@kit/plugin/contract';
import { cn } from '@kit/ui/cn';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { COST_UNITS } from '../types';
import { JsonField, JsonSelect, jsonInputClass } from '../jsonUi';
import type { V2Manifest } from './model';
import { MANIFEST_EDITED_KEYS, PLATFORMS, manifestWith } from './model';
import { ChipPicker, OtherKeys } from './ui';

const lineInput = cn(jsonInputClass, 'border-b border-ws-4/30 focus:border-ring');
const hint = 'font-mono text-[0.6875rem] text-ws-4';

export function TabPluginJsonV2({ manifest, onChange }: { manifest: V2Manifest; onChange: (m: V2Manifest) => void }) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const str = (key: string) => (typeof manifest[key] === 'string' ? (manifest[key] as string) : '');
	/** Строка; пусто — ключ удаляется (кроме обязательных name и version). */
	const setStr = (key: string, value: string, required = false) => onChange(manifestWith(manifest, key, value === '' && !required ? undefined : value));

	const colorType = str('colorType');
	const colorKeys = [...new Set([...Object.keys(colorTypes), ...(colorType ? [colorType] : [])])].sort();
	const platforms = (Array.isArray(manifest.platforms) ? manifest.platforms : []) as PluginPlatform[];
	const costUnit = str('costUnit');
	const brace = 'font-mono text-[0.8125rem] text-ws-1';

	return (
		<div className='p-6 pl-8'>
			<div className='max-w-3xl p-2'>
				<span className={brace}>{'{'}</span>

				<JsonField label='id' comma>
					<span className='font-mono text-[0.8125rem] text-ws-2'>"{manifest.id}"</span>
					<span className={hint}>только чтение — это папка плагина и тип ноды</span>
				</JsonField>

				<JsonField label='name' comma>
					<input value={str('name')} onChange={(e) => setStr('name', e.target.value, true)} className={cn(lineInput, 'w-[260px] text-ws-1')} />
				</JsonField>

				<JsonField label='version' comma>
					<input value={str('version')} onChange={(e) => setStr('version', e.target.value.replace(/\s/g, ''), true)} className={cn(lineInput, 'w-[70px] text-warning')} />
					<span className={hint}>линия; новая — когда меняется формат сохранённых настроек (и upgrade в node.ts)</span>
				</JsonField>

				<JsonField label='apiVersion' comma>
					<span className='font-mono text-[0.8125rem] text-warning'>2</span>
				</JsonField>

				<JsonField label='description' comma>
					<textarea
						value={str('description')}
						onChange={(e) => setStr('description', e.target.value)}
						rows={3}
						className={cn(lineInput, 'w-full resize-y rounded border border-ws-4/30 px-1.5 py-1 text-ws-1')}
					/>
				</JsonField>

				<div className='h-1.5' />

				<JsonField label='colorType' comma>
					{colorType && (
						<span className='h-2.5 w-2.5 shrink-0 rounded-full' style={{ backgroundColor: (colorTypes[colorType] as string) ?? 'hsl(var(--ws-text-5))' }} />
					)}
					<JsonSelect
						value={colorType}
						options={[{ value: '', label: '(нет)' }, ...colorKeys.map((k) => ({ value: k }))]}
						onChange={(v) => setStr('colorType', v)}
						className='text-success'
					/>
					<span className={hint}>группа ноды; colorType в node.ts важнее</span>
				</JsonField>

				<JsonField label='minApp' comma>
					<input value={str('minApp')} placeholder='(нет)' onChange={(e) => setStr('minApp', e.target.value.trim())} className={cn(lineInput, 'w-[90px] text-warning')} />
				</JsonField>

				<JsonField label='platforms' comma>
					<ChipPicker all={PLATFORMS} value={platforms} onChange={(v) => onChange(manifestWith(manifest, 'platforms', v.length ? v : undefined))} />
					<span className={hint}>нет — любые</span>
				</JsonField>

				<div className='h-1.5' />

				<JsonField label='cost' comma>
					<input value={str('cost')} placeholder='(нет)' onChange={(e) => setStr('cost', e.target.value.trim())} className={cn(lineInput, 'w-[80px] text-warning')} />
				</JsonField>

				<JsonField label='costUnit'>
					<JsonSelect
						value={costUnit}
						options={[{ value: '', label: '(нет)' }, ...[...new Set([...COST_UNITS, ...(costUnit ? [costUnit] : [])])].map((u) => ({ value: u }))]}
						onChange={(v) => setStr('costUnit', v)}
						className='text-success'
					/>
					<span className={hint}>cost и costUnit читает только машина</span>
				</JsonField>

				<span className={brace}>{'}'}</span>

				<OtherKeys obj={manifest} skip={MANIFEST_EDITED_KEYS} title='прочие ключи — правьте в файле plugin.json, конструктор их сохраняет как есть' />
			</div>
		</div>
	);
}
