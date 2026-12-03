// src/NODE_WIN/nodes/properties/TitleEdit/sections/PositionSection.tsx

import { memo, useCallback } from 'react';
import { SectionAccordion, Row, SliderRow, SectionSelect } from './SectionUI';
import { SectionProps } from './sectionTypes';
import { H_ALIGN_OPTIONS, V_ALIGN_OPTIONS } from '../constants';

export const PositionSection = memo(function PositionSection({ settings, expanded, onToggle, onChange }: SectionProps) {
	const update = useCallback(
		(key: string, value: any) => {
			onChange({ ...settings, position: { ...settings.position, [key]: value } });
		},
		[settings, onChange],
	);

	return (
		<SectionAccordion title='Position' expanded={expanded} onToggle={onToggle}>
			<SliderRow label='X %' value={settings.position.x} min={0} max={100} onChange={(v) => update('x', v)} />

			<SliderRow label='Y %' value={settings.position.y} min={0} max={100} onChange={(v) => update('y', v)} />

			<Row label='Horizontal Align'>
				<SectionSelect value={settings.position.hAlign} options={H_ALIGN_OPTIONS} onChange={(v) => update('hAlign', v)} />
			</Row>

			<Row label='Vertical Align'>
				<SectionSelect value={settings.position.vAlign} options={V_ALIGN_OPTIONS} onChange={(v) => update('vAlign', v)} />
			</Row>

			<SliderRow label='Padding px' value={settings.position.padding} min={0} max={100} onChange={(v) => update('padding', v)} />
		</SectionAccordion>
	);
});
