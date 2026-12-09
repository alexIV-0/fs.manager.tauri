// src/NODE_WIN/nodes/properties/ConvertProperty.tsx

import { memo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { FileVideo } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { ConvertSettingsProperty } from '@/NODE_WIN/definitions/types';
import ConvertModal from './ConvertEdit/ConvertModal';
import ModalPropertyHeader from './ModalPropertyHeader';

interface ConvertPropertyProps {
	property: ConvertSettingsProperty;
}

function ConvertPropertyComponent({ property }: ConvertPropertyProps) {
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

	// Summary line shown below the button
	const summary = (() => {
		if (!hasSettings) return null;
		try {
			const s = JSON.parse(property.controlProps.value);
			const ext = (s.outputExtension ?? 'mp4').toUpperCase();
			const parts: string[] = [`→ ${ext}`];
			if (s.video?.enabled) parts.push(`Video: ${s.video.codec}`);
			if (s.audio?.enabled) parts.push(`Audio: ${s.audio.codec}`);
			return parts.join(' · ');
		} catch {
			return null;
		}
	})();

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
				<FileVideo size={16} strokeWidth={1.5} />
				{hasSettings ? 'Edit Convert Settings' : 'Open Convert Settings'}
			</Button>

			{summary && <div className='pl-1 text-[0.625rem] text-ws-4'>{summary}</div>}

			{isOpen &&
				createPortal(
					<ConvertModal value={property.controlProps.value} theme={property.controlProps.theme} onSave={handleSave} onClose={handleClose} />,
					document.body,
				)}
		</div>
	);
}

export default memo(ConvertPropertyComponent);
