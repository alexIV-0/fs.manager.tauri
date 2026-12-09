// src/NODE_WIN/nodes/properties/TitleEdit/sections/BackgroundSection.tsx

import { memo, useCallback } from 'react';
import { SectionAccordion, ColorRow, SliderRow, SwitchRow } from './SectionUI';
import { SectionProps } from './sectionTypes';

export const BackgroundSection = memo(function BackgroundSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = useCallback(
		(key: string, value: any) => {
			onChange({ ...settings, background: { ...settings.background, [key]: value } });
		},
		[settings, onChange],
	);

	return (
		<SectionAccordion title='Background' expanded={expanded} onToggle={onToggle}>
			<SwitchRow
				label='Enabled'
				checked={settings.background.enabled}
				onChange={(checked) => update('enabled', checked)}
				className='mb-2'
			/>

			<ColorRow label='Color' value={settings.background.color} onChange={(v) => update('color', v)} />

			<SliderRow
				label='Opacity %'
				value={Math.round(settings.background.opacity * 100)}
				min={0}
				max={100}
				onChange={(v) => update('opacity', v / 100)}
			/>

			{/* Отступы врозь: у титров запас по бокам и сверху-снизу почти всегда разный. */}
			<SliderRow
				label='Padding X px'
				value={settings.background.paddingX}
				min={0}
				max={120}
				onChange={(v) => update('paddingX', v)}
			/>

			<SliderRow
				label='Padding Y px'
				value={settings.background.paddingY}
				min={0}
				max={120}
				onChange={(v) => update('paddingY', v)}
			/>

			<SliderRow
				label='Border Radius px'
				value={settings.background.borderRadius}
				min={0}
				max={40}
				onChange={(v) => update('borderRadius', v)}
			/>
		</SectionAccordion>
	);
});
