import { TitleSettingsProperty } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Settings2 } from 'lucide-react';
import { memo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import TitleSettingsModal from './TitleEdit/TitleSettingsModal';
import ModalPropertyHeader from './ModalPropertyHeader';

interface TitleSettingsPropertyProps {
	property: TitleSettingsProperty;
}

function TitleSettingsPropertyComponent({ property }: TitleSettingsPropertyProps) {
	const nodeId = useNodeContext();
	const { updateNodeProperty } = useUpdateFlow();

	const [isOpen, setIsOpen] = useState(false);

	const hasSettings = Boolean(property.controlProps.value);

	const handleOpen = useCallback(() => {
		setIsOpen(true);
	}, []);

	const handleClose = useCallback(() => {
		setIsOpen(false);
	}, []);

	const handleSave = useCallback(
		(value: string) => {
			updateNodeProperty(nodeId, property.id, value);
		},
		[nodeId, property.id, updateNodeProperty],
	);

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<ModalPropertyHeader property={property} />

			{/* Внутри ноды фокус — рамкой, не кольцом (src/NODE_WIN/CLAUDE.md). */}
			<Button
				variant='outline'
				size='sm'
				onClick={handleOpen}
				className={cn(
					'h-auto justify-start bg-transparent px-2 py-1 text-base font-normal hover:border-ws-2 hover:bg-ws-control hover:text-ws-1 focus-visible:border-ring',
					hasSettings ? 'border-ws-3 text-ws-2' : 'border-border text-ws-4',
				)}
			>
				<Settings2 size={16} strokeWidth={1.5} />
				{hasSettings ? 'Edit Title Settings' : 'Open Title Settings'}
			</Button>

			{/* Превью текущих настроек */}
			{hasSettings && (
				<div className='pl-1 text-[0.625rem] text-ws-4'>
					{(() => {
						try {
							const s = JSON.parse(property.controlProps.value);
							const ls = s.landscape;
							return `${ls.text.font} ${ls.text.size}px · ${ls.animation.type}`;
						} catch {
							return '';
						}
					})()}
				</div>
			)}

			{/* Модальное окно */}
			{isOpen &&
				createPortal(<TitleSettingsModal value={property.controlProps.value} onSave={handleSave} onClose={handleClose} />, document.body)}
		</div>
	);
}

export default memo(TitleSettingsPropertyComponent);
