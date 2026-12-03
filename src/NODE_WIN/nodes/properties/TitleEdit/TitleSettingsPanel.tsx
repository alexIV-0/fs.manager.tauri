// src/NODE_WIN/nodes/properties/TitleEdit/TitleSettingsPanel.tsx

import { useState, useCallback } from 'react';
import { TitleFormatSettings } from './types';
import { TextSection } from './sections/TextSection';
import { PositionSection } from './sections/PositionSection';
import { BackgroundSection } from './sections/BackgroundSection';
import { OutlineSection } from './sections/OutlineSection';
import { ShadowSection } from './sections/ShadowSection';
import { AnimationSection } from './sections/AnimationSection';

type SectionKey = 'text' | 'position' | 'background' | 'outline' | 'shadow' | 'animation';

const DEFAULT_EXPANDED: SectionKey[] = ['text', 'position'];

interface TitleSettingsPanelProps {
	settings: TitleFormatSettings;
	onChange: (settings: TitleFormatSettings) => void;
	width: number;
}

export default function TitleSettingsPanel({ settings, onChange, width }: TitleSettingsPanelProps) {
	const [expanded, setExpanded] = useState<SectionKey[]>(DEFAULT_EXPANDED);

	const toggle = useCallback((key: SectionKey) => {
		setExpanded((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
	}, []);

	const isOpen = (key: SectionKey) => expanded.includes(key);

	return (
		// Ширина панели — из ModalShell (её тянут мышью), поэтому в `style`.
		<div
			style={{ width }}
			className='box-border h-full overflow-y-auto overflow-x-hidden border-l border-border p-2 [&::-webkit-scrollbar-thumb]:rounded-[3px] [&::-webkit-scrollbar-thumb]:bg-ws-bubble [&::-webkit-scrollbar]:w-1.5'
		>
			<TextSection settings={settings} expanded={isOpen('text')} onToggle={() => toggle('text')} onChange={onChange} />
			<PositionSection settings={settings} expanded={isOpen('position')} onToggle={() => toggle('position')} onChange={onChange} />
			<BackgroundSection settings={settings} expanded={isOpen('background')} onToggle={() => toggle('background')} onChange={onChange} />
			<OutlineSection settings={settings} expanded={isOpen('outline')} onToggle={() => toggle('outline')} onChange={onChange} />
			<ShadowSection settings={settings} expanded={isOpen('shadow')} onToggle={() => toggle('shadow')} onChange={onChange} />
			<AnimationSection settings={settings} expanded={isOpen('animation')} onToggle={() => toggle('animation')} onChange={onChange} />
		</div>
	);
}
