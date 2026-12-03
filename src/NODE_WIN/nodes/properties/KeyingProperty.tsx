// src/NODE_WIN/nodes/properties/KeyingProperty.tsx

import { memo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Scissors } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { KeyingProperty } from '@/NODE_WIN/definitions/types';
import KeyingModal from './KeyingEdit/KeyingModal';
import ModalPropertyHeader from './ModalPropertyHeader';

interface KeyingPropertyProps {
	property: KeyingProperty;
}

function KeyingPropertyComponent({ property }: KeyingPropertyProps) {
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

	// Short summary from saved settings
	const summary = (() => {
		if (!hasSettings) return null;
		try {
			const s = JSON.parse(property.controlProps.value);
			const parts: string[] = [];
			if (s.chromakey?.enabled) parts.push('Chroma');
			if (s.colorkey?.enabled) parts.push('Color');
			if (s.lumakey?.enabled) parts.push('Luma');
			if (s.despill?.enabled) parts.push('Despill');
			return parts.length > 0 ? parts.join(' + ') : 'Configured';
		} catch {
			return null;
		}
	})();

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
				<Scissors size={16} strokeWidth={1.5} />
				{hasSettings ? 'Edit Keying Settings' : 'Open Keying Settings'}
			</Button>

			{summary && <div className='pl-1 text-[0.625rem] text-ws-5'>{summary}</div>}

			{isOpen &&
				createPortal(
					<KeyingModal value={property.controlProps.value} onSave={handleSave} onClose={handleClose} />,
					document.body,
				)}
		</div>
	);
}

export default memo(KeyingPropertyComponent);
