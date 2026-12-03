// src/NODE_WIN/nodes/properties/TitleEdit/sections/OutlineSection.tsx

import { memo, useCallback } from 'react';
import { SectionAccordion, ColorRow, SliderRow, SwitchRow } from './SectionUI';
import { SectionProps } from './sectionTypes';

export const OutlineSection = memo(function OutlineSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = useCallback(
		(key: string, value: any) => {
			onChange({ ...settings, outline: { ...settings.outline, [key]: value } });
		},
		[settings, onChange],
	);

	return (
		<SectionAccordion title='Outline' expanded={expanded} onToggle={onToggle}>
			<SwitchRow
				label='Enabled'
				checked={settings.outline.enabled}
				onChange={(checked) => update('enabled', checked)}
				className='mb-2'
			/>

			<ColorRow label='Color' value={settings.outline.color} onChange={(v) => update('color', v)} />

			<SliderRow label='Width px' value={settings.outline.width} min={1} max={20} onChange={(v) => update('width', v)} />
		</SectionAccordion>
	);
});
