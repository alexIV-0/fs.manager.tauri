import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Button } from '@kit/ui/button';
import { ListRestart, Plus } from 'lucide-react';
import { CustomSettinsElement } from '../FileExplorerColumn/CustomSettinsElement';
import MarkdownText from './MarkdownText';
import { PatternStore } from '@/Store/MainWin/pathPattern_store';
import { useState } from 'react';

// Список паттернов: прокрутка только внутри, полоса прокрутки скрыта (было automationListStyle).
const LIST_CLASS = 'relative h-full w-full flex-auto overflow-y-auto p-1 [&::-webkit-scrollbar]:hidden';
const ICON_BUTTON = 'h-8 w-8 rounded-full text-ws-2 hover:bg-ws-hover hover:text-ws-1 [&_svg]:size-6';

type PathData = {
	title: string;
	store: PatternStore;
	color?: string | null;
	options?: string[];
	restoreButtom?: boolean;
	multiselect?: boolean;
	optionsOnly?: boolean;
	allowDuplicates?: boolean;
};

export function CustomUserSettings(prop: PathData) {
	const { title, store, color = null, options, restoreButtom = false, multiselect = true, allowDuplicates = false, optionsOnly = false } = prop;

	const [isColorPickerOpen, setIsColorPickerOpen] = useState(false);

	const sensors = useSensors(
		useSensor(PointerSensor, {
			activationConstraint: { distance: 5 },
		}),
	);

	const handleAddPathPattern = () => {
		store.addPatternElement('new', [], color || undefined);
	};

	const handleRestoreStore = () => {
		store.restoreDefault();
	};

	const handleDragEnd = (event: any) => {
		if (isColorPickerOpen) return;

		const { active, over } = event;
		if (!over || active.id === over.id) return;

		const oldIndex = store.patternStore.findIndex((el) => el.id === active.id);
		const newIndex = store.patternStore.findIndex((el) => el.id === over.id);

		if (oldIndex !== -1 && newIndex !== -1) {
			store.movePatternElement(oldIndex, newIndex);
		}
	};

	return (
		<div
			className='mb-4 mt-2 w-full border-b border-primary pb-3'
			// bgcolor: greyColor(15),
		>
			<MarkdownText>{title}</MarkdownText>

			<DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
				<SortableContext items={store.patternStore.map((p) => p.id)} strategy={verticalListSortingStrategy} disabled={isColorPickerOpen}>
					<div className={LIST_CLASS}>
						{store.patternStore.map((pattern) => (
							<CustomSettinsElement
								key={pattern.id}
								id={pattern.id}
								name={pattern.name}
								store={store}
								useColor={color === undefined ? pattern.color : undefined}
								onColorPickerOpenChange={setIsColorPickerOpen}
								options={options}
								optionsOnly={optionsOnly}
								multiSelect={multiselect}
								allowDuplicates={allowDuplicates}
							/>
						))}
					</div>
				</SortableContext>
			</DndContext>

			<div className='flex items-center justify-between px-2'>
				<Button variant='ghost' size='icon' className={ICON_BUTTON} onClick={handleAddPathPattern}>
					<Plus />
				</Button>

				{restoreButtom && (
					<Button variant='ghost' size='icon' className={ICON_BUTTON} onClick={handleRestoreStore}>
						<ListRestart />
					</Button>
				)}
			</div>
		</div>
	);
}
