// src/NODE_WIN/nodes/properties/OverlaySettingsProperty.tsx

import { memo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Layers } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { OverlaySettingsProperty } from '@/NODE_WIN/definitions/types';
import OverlaySettingsModal from './OverlayEdit/OverlaySettingsModal';
import ModalPropertyHeader from './ModalPropertyHeader';

interface OverlaySettingsPropertyProps {
	property: OverlaySettingsProperty;
}

function OverlaySettingsPropertyComponent({ property }: OverlaySettingsPropertyProps) {
	const nodeId = useNodeContext();
	const { updateNodeProperty } = useUpdateFlow();

	const [isOpen, setIsOpen] = useState(false);

	const hasSettings = Boolean(property.controlProps.value);

	const handleOpen = useCallback(() => setIsOpen(true), []);
	const handleClose = useCallback(() => setIsOpen(false), []);

	const handleSave = useCallback(
		(value: string) => {
			updateNodeProperty(nodeId, property.id, value);
		},
		[nodeId, property.id, updateNodeProperty],
	);

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<ModalPropertyHeader property={property} />

			<Button
				variant='outline'
				size='sm'
				onClick={handleOpen}
				className={cn(
					'h-8 justify-start bg-transparent px-2.5 text-base hover:border-ws-2 hover:bg-ws-control hover:text-ws-1',
					hasSettings ? 'border-ws-4 text-ws-2' : 'border-border text-ws-4',
				)}
			>
				<Layers size={16} strokeWidth={1.5} />
				{hasSettings ? 'Edit Overlay Settings' : 'Open Overlay Settings'}
			</Button>

			{/* Краткий превью текущих настроек */}
			{hasSettings && (
				<div className='pl-1 text-[0.625rem] text-ws-5'>
					{(() => {
						try {
							const s = JSON.parse(property.controlProps.value);
							const ls = s.landscape;
							return `L: ${ls.scaleW}×${ls.scaleH} @ (${ls.posX}, ${ls.posY})`;
						} catch {
							return '';
						}
					})()}
				</div>
			)}

			{/* Модальное окно */}
			{isOpen &&
				createPortal(
					<OverlaySettingsModal value={property.controlProps.value} onSave={handleSave} onClose={handleClose} />,
					document.body,
				)}
		</div>
	);
}

export default memo(OverlaySettingsPropertyComponent);
