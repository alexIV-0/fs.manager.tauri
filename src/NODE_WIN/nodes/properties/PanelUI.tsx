// src/NODE_WIN/nodes/properties/PanelUI.tsx
//
// Shared UI primitives for all settings panels.
// Covers: section labels, sliders, color rows, checkbox rows,
// file picker buttons, and accordion sections.

import { memo } from 'react';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { cn } from '@kit/ui/cn';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@kit/ui/collapsible';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { TooltipPortal } from '@radix-ui/react-tooltip';
import { ChevronDown, FolderOpen } from 'lucide-react';
import { greyColor } from '@/Store/Color/grayColor';
import { MyPopoverColor } from '@/components/MyPopoverColor';
import PanelSlider from './PanelSlider';

// ── Colors shared across all panels ─────────────────────────────────────────

export const panelColors = {
	bg:             greyColor(15),
	border:         greyColor(25),
	labelColor:     greyColor(50),
	defColor:       greyColor(80),
	btnBg:          greyColor(20),
	btnActiveBg:    greyColor(38),
	btnBorder:      greyColor(28),
	btnActiveBorder: greyColor(55),
} as const;

// ── SectionLabel ─────────────────────────────────────────────────────────────
// Uppercase 10px header for a group of controls.

interface SectionLabelProps {
	children: React.ReactNode;
}

export const SectionLabel = memo(function SectionLabel({ children }: SectionLabelProps) {
	return <div className='mb-1.5 select-none text-[0.625rem] uppercase tracking-[0.05em] text-ws-4'>{children}</div>;
});

// ── CheckboxRow ───────────────────────────────────────────────────────────────
// Checkbox + label, full row is clickable.

interface CheckboxRowProps {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	/** Override checked accent color. Default: цвет темы (primary), как у чекбокса kit/ui. */
	accentColor?: string;
	mb?: number;
}

export const CheckboxRow = memo(function CheckboxRow({ label, checked, onChange, accentColor, mb = 0.5 }: CheckboxRowProps) {
	return (
		<div
			className='flex cursor-pointer select-none items-center'
			// mb — в шагах по 8px, как было у MUI.
			style={{ marginBottom: mb * 8 }}
			onClick={() => onChange(!checked)}
		>
			<Checkbox
				checked={checked}
				// Переключает строка целиком (клик всплывает до неё), сам чекбокс ничего не делает.
				onCheckedChange={() => {}}
				className={cn('mr-1', !checked && 'border-ws-4')}
				style={accentColor && checked ? { borderColor: accentColor, backgroundColor: accentColor } : undefined}
			/>
			<span className={cn('text-[0.6875rem]', checked ? 'text-ws-2' : 'text-ws-4')}>{label}</span>
		</div>
	);
});

// ── FilePickerButton ──────────────────────────────────────────────────────────
// Outlined Button with FolderOpen icon. Highlights when a file is loaded.
// Pass children for the label text (allows custom prefixes like "FG:").

interface FilePickerButtonProps {
	filePath: string;
	onClick: () => void;
	disabled?: boolean;
	tooltipTitle?: string;
	children: React.ReactNode;
}

export const FilePickerButton = memo(function FilePickerButton({ filePath, onClick, disabled, tooltipTitle, children }: FilePickerButtonProps) {
	const active = !!filePath && !disabled;

	const btn = (
		<Button
			size='sm'
			variant='outline'
			onClick={onClick}
			disabled={disabled}
			className={cn(
				'h-auto w-full justify-start gap-1.5 bg-ws-control px-2 py-[3px] text-[0.6875rem] font-normal hover:border-ws-2 hover:bg-ws-hover hover:text-ws-2 disabled:opacity-40 [&_svg]:size-[13px]',
				active ? 'border-ws-4 text-ws-2' : 'border-border text-ws-4',
			)}
		>
			<FolderOpen size={13} />
			<span className='truncate'>{children}</span>
		</Button>
	);

	if (tooltipTitle) {
		// Disabled-кнопка не ловит наведение — подсказка висит на обёртке-span
		return (
			<Tooltip>
				<TooltipTrigger asChild>
					<span className='block'>{btn}</span>
				</TooltipTrigger>
				<TooltipPortal>
					<TooltipContent side='left' className='text-xs'>
						{tooltipTitle}
					</TooltipContent>
				</TooltipPortal>
			</Tooltip>
		);
	}

	return btn;
});

// ── Row ───────────────────────────────────────────────────────────────────────
// Generic label + content wrapper with consistent bottom margin.

interface RowProps {
	label: string;
	children: React.ReactNode;
}

export const Row = memo(function Row({ label, children }: RowProps) {
	return (
		<div className='mb-2'>
			<div className='mb-0.5 select-none text-[0.6875rem] text-ws-4'>{label}</div>
			{children}
		</div>
	);
});

// ── ColorRow ──────────────────────────────────────────────────────────────────
// Color swatch (MyPopoverColor) + hex label.

interface ColorRowProps {
	label: string;
	value: string;
	onChange: (color: string) => void;
}

export const ColorRow = memo(function ColorRow({ label, value, onChange }: ColorRowProps) {
	return (
		<div className='mb-2'>
			<div className='mb-0.5 select-none text-[0.6875rem] text-ws-4'>{label}</div>
			<div className='flex flex-row items-center gap-2'>
				<MyPopoverColor color={value} onChange={onChange} size={24} popoverOffset={[-10, 5]} />
				<span className='font-mono text-[0.6875rem] text-ws-4'>{value}</span>
			</div>
		</div>
	);
});

// ── SliderRow ─────────────────────────────────────────────────────────────────
// PanelSlider with consistent bottom margin (matches Row spacing).

interface SliderRowProps {
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	onChange: (v: number) => void;
}

export const SliderRow = memo(function SliderRow({ label, value, min, max, step = 1, onChange }: SliderRowProps) {
	return <PanelSlider label={label} value={value} min={min} max={max} step={step} onChange={onChange} />;
});

// ── SectionAccordion ──────────────────────────────────────────────────────────
// Collapsible section with styled header.

interface SectionAccordionProps {
	title: string;
	expanded: boolean;
	onToggle: () => void;
	children: React.ReactNode;
}

export const SectionAccordion = memo(function SectionAccordion({ title, expanded, onToggle, children }: SectionAccordionProps) {
	return (
		<Collapsible open={expanded} onOpenChange={() => onToggle()} className='mb-1 rounded border border-border bg-ws-panel'>
			<CollapsibleTrigger className='flex min-h-9 w-full items-center justify-between rounded px-4 text-left hover:bg-ws-hover'>
				<span className='text-xs font-semibold text-ws-2'>{title}</span>
				<ChevronDown size={16} className={cn('shrink-0 text-ws-3', expanded && 'rotate-180')} />
			</CollapsibleTrigger>
			{/* Содержимое не размонтируется при сворачивании — как у MUI Accordion. */}
			<CollapsibleContent forceMount className='border-t border-border px-3 pb-3 pt-2 data-[state=closed]:hidden'>
				{children}
			</CollapsibleContent>
		</Collapsible>
	);
});
