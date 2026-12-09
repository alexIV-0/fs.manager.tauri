// CollectProperty — поле `collect` ноды autoTGcollect (controlType 'collectScheme').
//
// Модальный редактор «что собираем». MVP: выбор одного типа файла (video/photo/audio/
// document/text) ИЛИ folder. Конкретный тип → собираем всё этого типа в IN. folder →
// визард сбора нескольких файлов в одну задачу — ФАЗА 2 (пока только пометка).
//
// Вся логика сбора будет жить здесь (в модалке), а не в самой ноде — поэтому компонент
// заведён сразу, хоть MVP-содержимое и простое. Значение = объект { type }.

import { memo, useCallback, useState } from 'react';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@kit/ui/toggle-group';
import { Inbox } from 'lucide-react';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { CollectSchemeProperty } from '@/NODE_WIN/definitions/types';
import ModalPropertyHeader from './ModalPropertyHeader';

const TYPES = ['video', 'photo', 'audio', 'document', 'text', 'folder'] as const;

interface Props {
	property: CollectSchemeProperty;
}

function CollectProperty({ property }: Props) {
	const nodeId = useNodeContext();
	const { updateNodeProperty } = useUpdateFlow();

	const value = (property.controlProps?.value ?? {}) as { type?: string };
	const currentType = value?.type ?? 'video';

	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState<string>(currentType);

	const handleOpen = useCallback(() => {
		setDraft(currentType);
		setOpen(true);
	}, [currentType]);
	const handleClose = useCallback(() => setOpen(false), []);
	const handleSave = useCallback(() => {
		updateNodeProperty(nodeId, property.id, { type: draft });
		setOpen(false);
	}, [nodeId, property.id, draft, updateNodeProperty]);

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<ModalPropertyHeader property={property} />

			<Button
				variant='outline'
				size='sm'
				onClick={handleOpen}
				className='nodrag h-8 justify-start border-ws-4 bg-transparent px-3 text-base font-normal text-ws-2 hover:border-ws-2 hover:bg-ws-hover hover:text-ws-1'
			>
				<Inbox size={16} strokeWidth={1.5} />
				{`Собираем: ${currentType}`}
			</Button>

			<Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
				<DialogContent className='max-w-md' showClose={false} aria-describedby={undefined}>
					<DialogHeader>
						<DialogTitle>Что собираем</DialogTitle>
					</DialogHeader>
					<div className='flex flex-col gap-3'>
						<ToggleGroup
							type='single'
							value={draft}
							onValueChange={(v) => v && setDraft(v)}
							variant='outline'
							size='sm'
							className='flex-wrap justify-start'
						>
							{TYPES.map((t) => (
								<ToggleGroupItem key={t} value={t}>
									{t}
								</ToggleGroupItem>
							))}
						</ToggleGroup>

						{draft === 'folder' ? (
							<p className='text-xs text-muted-foreground'>
								Несколько файлов в одну задачу (визард шагов) — фаза 2. Пока выбирай конкретный тип.
							</p>
						) : (
							<p className='text-xs text-muted-foreground'>Собираем все «{draft}» из чата и кладём в IN.</p>
						)}
					</div>
					<DialogFooter>
						<Button variant='ghost' onClick={handleClose}>
							Отмена
						</Button>
						<Button onClick={handleSave}>OK</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}

export default memo(CollectProperty);
