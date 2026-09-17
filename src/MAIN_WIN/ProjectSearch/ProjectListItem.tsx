import { ListItem, ListItemText, Checkbox, Box, Chip, IconButton } from '@mui/material';
import { memo } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { greyColor } from '@/Store/Color/grayColor';
import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { withAlpha } from '@/Utils/color';
import type { PluginInfo } from '../hooks/useProjectPlugins';
import type { ColorTypesMap } from '@/Store/Color/colorTypes_store';

/** Состояние чтения `options.json` конкретного проекта. */
export type RowState = 'loading' | 'ok' | 'error';

// Строка списка НИЧЕГО не грузит и ничего не прячет — она только рисует то, что ей
// дали. Так было не всегда: до 2026-09-17 каждая строка сама читала `options.json`
// в собственном `useEffect` и сама же возвращала `null`, если набор плагинов не
// подошёл под фильтр. Отсюда росли обе болезни модалки:
//   1. родитель считал строку найденной, а она на экране отсутствовала — счётчик и
//      заглушка «Проекты не найдены» говорили неправду;
//   2. `useEffect` зависел от `selectedPlugins`, поэтому клик по ОДНОМУ чипу
//      перечитывал `options.json` у ВСЕХ проектов заново.
// Оба лечатся одним движением: решение «показывать или нет» принимает тот, кто
// владеет списком.

interface ProjectListItemProps {
	projectName: string;
	/** Проект включён в обработку (галочка). Только показ — правят в колонке проектов. */
	isActive: boolean;
	plugins: PluginInfo[];
	state: RowState;
	selectedPlugins: string[];
	colorTypes: ColorTypesMap;
	onOpen: () => void;
	onTogglePlugin: (pluginId: string) => void;
	onRetry: () => void;
}

export const ProjectListItem = memo(function ProjectListItem({
	projectName,
	isActive,
	plugins,
	state,
	selectedPlugins,
	colorTypes,
	onOpen,
	onTogglePlugin,
	onRetry,
}: ProjectListItemProps) {
	return (
		<ListItem
			onClick={onOpen}
			sx={{
				cursor: 'pointer',
				borderBottom: `1px solid ${greyColor(80)}`,
				'&:last-child': { borderBottom: 'none' },
				'&:hover': { backgroundColor: 'rgba(0, 0, 0, 0.25)' },
				py: 1,
				display: 'flex',
				alignItems: 'flex-start',
				gap: 1,
			}}
			disablePadding
		>
			<Checkbox
				checked={isActive}
				onClick={(e) => e.stopPropagation()}
				sx={{ mr: 0.5, flexShrink: 0, mt: 0.25 }}
				size='small'
				readOnly
			/>

			{/* Левая часть — имя папки */}
			<Box sx={{ minWidth: '250px', maxWidth: '350px', flexShrink: 0 }}>
				<ListItemText
					primary={projectName}
					sx={{
						m: 0,
						'& .MuiListItemText-primary': {
							fontSize: '14px',
							overflow: 'hidden',
							textOverflow: 'ellipsis',
							whiteSpace: 'nowrap',
						},
					}}
				/>
			</Box>

			{/* Правая часть — плагины проекта на всю оставшуюся ширину */}
			<Box
				sx={{
					display: 'flex',
					gap: 0.5,
					flexWrap: 'wrap',
					alignContent: 'flex-start',
					flex: 1,
					minHeight: '24px',
					alignItems: 'center',
				}}
				onClick={(e) => e.stopPropagation()}
			>
				{state === 'loading' ? (
					<Box sx={{ fontSize: '11px', color: greyColor(40) }}>загрузка...</Box>
				) : state === 'error' ? (
					<Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
						<AlertCircle size={16} color='#ffc107' />
						<Box sx={{ fontSize: '11px', color: greyColor(40) }}>ошибка загрузки</Box>
						<IconButton
							size='small'
							onClick={(e) => {
								e.stopPropagation();
								onRetry();
							}}
							sx={{ p: '2px', color: greyColor(40), '&:hover': { color: greyColor(60) } }}
						>
							<RotateCcw size={14} />
						</IconButton>
					</Box>
				) : (
					plugins.map((plugin) => {
						const isSelected = selectedPlugins.includes(plugin.id);
						const bgColor = colorTypes[plugin.colorType] || '#666666';
						return (
							<Chip
								key={plugin.id}
								label={plugin.id}
								size='small'
								onClick={() => onTogglePlugin(plugin.id)}
								sx={{
									cursor: 'pointer',
									backgroundColor: isSelected ? bgColor : withAlpha(bgColor, 0.25),
									color: complimentColor(bgColor),
									border: 'none',
									'&:hover': { opacity: 0.9 },
									fontSize: '11px',
									height: '24px',
									fontWeight: isSelected ? 600 : 400,
									'& .MuiChip-label': { px: '6px' },
								}}
							/>
						);
					})
				)}
			</Box>
		</ListItem>
	);
});
