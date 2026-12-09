// src/NODE_WIN/nodes/properties/TitleEdit/sections/AnimationSection.tsx

import { memo, useCallback } from 'react';
import { SectionAccordion, Row, ColorRow, SliderRow, SectionSelect } from './SectionUI';
import { SectionProps } from './sectionTypes';
import { ANIMATION_TYPES } from '../constants';

export const AnimationSection = memo(function AnimationSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = useCallback(
		(key: string, value: any) => {
			onChange({ ...settings, animation: { ...settings.animation, [key]: value } });
		},
		[settings, onChange],
	);

	const hasAnimation = settings.animation.type !== 'none';

	return (
		<SectionAccordion title='Animation' expanded={expanded} onToggle={onToggle}>
			<Row label='Type'>
				<SectionSelect value={settings.animation.type} options={ANIMATION_TYPES} onChange={(v) => update('type', v)} />
			</Row>

			{hasAnimation && (
				<>
					<ColorRow label='Word Color' value={settings.animation.wordColor} onChange={(v) => update('wordColor', v)} />

					<ColorRow label='Highlight Color' value={settings.animation.highlightColor} onChange={(v) => update('highlightColor', v)} />

					<SliderRow
						label='Fade Duration s'
						value={settings.animation.duration}
						min={0.05}
						max={1}
						step={0.05}
						onChange={(v) => update('duration', v)}
					/>
				</>
			)}
		</SectionAccordion>
	);
});
