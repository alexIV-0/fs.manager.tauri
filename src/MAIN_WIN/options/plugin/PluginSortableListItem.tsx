import React, { useEffect, useState } from 'react';
import { Badge } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Trash2, AlertCircle } from 'lucide-react';
import { plugin_Store, PluginItem } from '@/Store/MainWin/plugin_store';
import { COST_UNITS } from '@/MAIN_WIN/options/PluginBuilderWin/types';

interface SortableListItemProps {
	plugin: PluginItem;
	isMainVersion?: boolean;
}

export const PluginSortableListItem: React.FC<SortableListItemProps> = ({ plugin, isMainVersion = false }) => {
	const { toggleEnabled, removePlugin, setPluginCost } = plugin_Store();
	const [costDraft, setCostDraft] = useState<string>(plugin.cost ?? '0');

	useEffect(() => {
		setCostDraft(plugin.cost ?? '0');
	}, [plugin.cost]);

	const commitCost = (nextCost: string, nextUnit: string) => {
		if (!plugin.exists) return;
		if (nextCost === (plugin.cost ?? '0') && nextUnit === (plugin.costUnit ?? 'run')) return;
		setPluginCost(plugin.id, plugin.version, nextCost, nextUnit).catch(() => {
			setCostDraft(plugin.cost ?? '0');
		});
	};

	const handleToggle = () => {
		toggleEnabled(plugin.id, plugin.version);
	};

	const handleRemove = async () => {
		if (confirm(`Удалить плагин ${plugin.name} v${plugin.version}?`)) {
			try {
				await window.plugins.deletePlugin(plugin.id, plugin.version);
			} catch (err) {
				console.error(`[PluginSortableListItem] Failed to delete plugin from disk:`, err);
			}
			removePlugin(plugin.id, plugin.version);
		}
	};

	// Определяем цвета в зависимости от статуса
	const getTextColor = () => {
		if (!plugin.exists) return 'text-destructive';
		if (!plugin.enabled) return 'text-ws-4';
		return 'text-ws-2';
	};

	const getBorderColor = () => {
		if (!plugin.exists) return 'border-destructive hover:border-destructive';
		if (!plugin.enabled) return 'border-border hover:border-ws-4';
		return 'border-border hover:border-ws-4';
	};

	// Фон строки: отсутствующий — красноватый, выключенный — приглушённый,
	// актуальная версия из нескольких — чуть светлее остальных.
	const getBackground = () => {
		if (!plugin.exists) return 'bg-destructive/[0.08] hover:bg-destructive/[0.12]';
		if (!plugin.enabled) return 'bg-ws-control hover:bg-ws-hover';
		return isMainVersion ? 'bg-ws-bubble hover:bg-ws-hover' : 'bg-ws-raised hover:bg-ws-hover';
	};

	return (
		<div
			className={cn(
				// Отступы слева и справа одинаковые
				'mb-1 flex min-h-10 items-center gap-2 rounded border px-2 py-1 transition-colors duration-200',
				getBackground(),
				getBorderColor(),
			)}
		>
			{/* Чекбокс включения/выключения */}
			<div className='flex min-w-9 shrink-0 items-center'>
				<Checkbox
					checked={plugin.enabled}
					onCheckedChange={handleToggle}
					disabled={!plugin.exists}
					tabIndex={-1}
					className={cn('m-1', !plugin.exists ? 'border-destructive data-[state=checked]:bg-destructive' : 'border-ws-3 data-[state=checked]:border-ws-2 data-[state=checked]:bg-ws-2')}
				/>
			</div>

			{/* Информация о плагине - с правильным overflow control */}
			<div
				// min-w-0 ВАЖНО: позволяет контенту сжиматься и показывать ellipsis
				className='flex min-w-0 flex-1 flex-col gap-0.5'
			>
				{/* Название и типы */}
				<div className='flex min-w-0 items-center gap-2'>
					<span
						className={cn(
							'min-w-0 flex-1 cursor-default select-none truncate text-base',
							plugin.enabled ? 'font-medium' : 'font-normal',
							!plugin.exists && 'line-through',
							getTextColor(),
						)}
					>
						{plugin.name}
					</span>

					{/* Cost / costUnit — централизованная цена из plugin.json */}
					<div
						className='flex shrink-0 items-center gap-1'
						style={{ opacity: plugin.exists ? (plugin.enabled ? 1 : 0.6) : 0.4 }}
						onClick={(e) => e.stopPropagation()}
					>
						<Input
							variant='box'
							type='text'
							value={costDraft}
							disabled={!plugin.exists}
							onChange={(e) => setCostDraft(e.target.value)}
							onBlur={() => commitCost(costDraft, plugin.costUnit ?? 'run')}
							onKeyDown={(e) => {
								if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
								if (e.key === 'Escape') {
									setCostDraft(plugin.cost ?? '0');
									(e.target as HTMLInputElement).blur();
								}
							}}
							className='h-6 w-12 rounded bg-transparent px-1 py-0.5 text-right font-mono text-xs text-ws-2 ring-offset-0 focus-visible:ring-1 focus-visible:ring-offset-0 md:text-xs'
							title='Стоимость работы плагина (записывается в plugin.json)'
						/>
						<Select value={plugin.costUnit ?? 'run'} disabled={!plugin.exists} onValueChange={(v) => commitCost(costDraft, v)}>
							<SelectTrigger
								variant='box'
								className='h-6 w-auto gap-1 rounded bg-transparent px-1 py-0.5 font-mono text-xs text-ws-2 ring-offset-0 focus:ring-1 focus:ring-offset-0 [&>svg]:h-3 [&>svg]:w-3'
								title='Единица измерения стоимости'
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{COST_UNITS.map((u) => (
									<SelectItem key={u} value={u} className='font-mono text-xs'>
										{u}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					{/* Типы плагина */}
					<div className='flex shrink-0 gap-1'>
						{plugin.type.map((t) => (
							<Badge
								key={t}
								variant='outline'
								className={cn('h-[1.125rem] px-1.5 py-0 text-[0.65rem] font-normal text-ws-2', !plugin.enabled && 'opacity-60')}
							>
								{t}
							</Badge>
						))}
					</div>
				</div>

				{/* Описание */}
				{plugin.description && (
					<div
						className={cn(
							'cursor-default select-none overflow-hidden text-ellipsis text-xs leading-[1.4]',
							'[&_em]:italic [&_ol]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-0.5 [&_strong]:font-bold [&_ul]:my-0.5 [&_ul]:list-disc [&_ul]:pl-4',
							plugin.enabled ? 'text-muted-foreground' : 'text-ws-5',
						)}
						dangerouslySetInnerHTML={{ __html: plugin.description }}
					/>
				)}
			</div>

			{/* Правая часть: индикаторы и кнопки */}
			<div
				// shrink-0: не сжимаются при нехватке места
				className='ml-2 flex shrink-0 items-center gap-1'
			>
				{/* Индикатор отсутствия плагина */}
				{!plugin.exists && (
					<Badge variant='outline' className='h-6 gap-1 border-destructive px-2 py-0 text-[0.7rem] font-normal text-destructive'>
						<AlertCircle size={14} />
						отсутствует
					</Badge>
				)}

				{/* Версия плагина */}
				<span
					className={cn(
						'cursor-default select-none whitespace-nowrap rounded px-2 py-1 text-xs leading-none',
						plugin.enabled ? 'text-ws-3' : 'text-ws-5',
						!plugin.exists ? 'border border-destructive bg-destructive/15' : 'bg-ws-control',
						isMainVersion ? 'font-semibold' : 'font-normal',
					)}
				>
					v{plugin.version}
					{isMainVersion && ' • акт'}
				</span>

				{/* Кнопка удаления */}
				<Button
					variant='ghost'
					size='icon'
					aria-label='delete'
					onClick={handleRemove}
					className={cn(
						'h-auto w-auto p-1 hover:bg-transparent hover:text-destructive active:scale-100 [&_svg]:size-auto',
						!plugin.exists ? 'text-destructive' : 'text-ws-3',
					)}
				>
					<Trash2 strokeWidth={1.2} size={20} />
				</Button>
			</div>
		</div>
	);
};
