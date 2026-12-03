import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from '@kit/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { useStore } from '@xyflow/react';
import { ChevronDown } from 'lucide-react';
import { useRef } from 'react';

interface DDMItem {
	value: string;
	label?: string;
	color?: string;
}

interface DDMProps {
	items: DDMItem[];
	value: string | string[];
	onChange: (value: string | string[]) => void;
	multiSelect?: boolean;
	fontSize?: number;
}

// Поле без рамки и линии (как было: disableUnderline). Фокус — обводкой: кольцо — это тень,
// а тени внутри ноды гасит node-win.css.
const TRIGGER_CLASS =
	'nodrag flex h-auto w-full min-w-0 items-center justify-between gap-1 border-0 bg-transparent px-0 py-0 text-left focus:ring-0 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring';

/** Цветная точка типа перед названием пункта. */
function ColorDot({ color }: { color?: string }) {
	if (!color) return null;
	return <span className='mr-2 inline-block h-2 w-2 shrink-0 rounded-full' style={{ backgroundColor: color }} />;
}

export default function DDMonly({ items, value, onChange, multiSelect = false, fontSize = 15 }: DDMProps) {
	// useViewport() триггерит ре-рендер на каждый pan-tick (x/y меняются непрерывно).
	// Селектор на transform[2] подписывает только на zoom — стабильно.
	const zoom = useStore((s) => s.transform[2]);
	const anchorRef = useRef<HTMLDivElement>(null);

	const handleChange = (raw: string | string[]) => {
		if (multiSelect) {
			onChange(typeof raw === 'string' ? raw.split(',') : raw);
		} else {
			onChange(raw as string);
		}
	};

	// Нормализуем value для отображения
	const normalizedValue = multiSelect
		? Array.isArray(value)
			? value
			: [value]
		: Array.isArray(value)
			? (value[0] ?? '')
			: value;

	// Масштабируем меню под текущий zoom канваса
	const menuStyle: React.CSSProperties = { transform: `scale(${zoom})`, transformOrigin: 'top left' };

	if (multiSelect) {
		const selected = normalizedValue as string[];
		// Пункт включается/выключается, меню остаётся открытым — как у MUI Select с multiple.
		const toggle = (itemValue: string) => {
			const next = selected.slice();
			const index = next.indexOf(itemValue);
			if (index === -1) next.push(itemValue);
			else next.splice(index, 1);
			handleChange(next);
		};

		return (
			<div ref={anchorRef} className='w-full'>
				<DropdownMenu>
					<DropdownMenuTrigger className={TRIGGER_CLASS} style={{ fontSize }}>
						<span className='min-w-0 truncate'>{selected.join(', ')}</span>
						<ChevronDown className='h-4 w-4 shrink-0 opacity-50' />
					</DropdownMenuTrigger>
					<DropdownMenuContent align='start' className='nodrag' style={menuStyle}>
						{items.map((item) => (
							<DropdownMenuCheckboxItem
								key={item.value}
								checked={selected.includes(item.value)}
								onCheckedChange={() => toggle(item.value)}
								onSelect={(e) => e.preventDefault()}
								style={{ fontSize }}
							>
								<ColorDot color={item.color} />
								{item.label ?? item.value}
							</DropdownMenuCheckboxItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		);
	}

	return (
		<div ref={anchorRef} className='w-full'>
			<Select value={normalizedValue as string} onValueChange={(v) => handleChange(v)}>
				<SelectTrigger variant='box' className={TRIGGER_CLASS} style={{ fontSize }}>
					<SelectValue />
				</SelectTrigger>
				<SelectContent align='start' className='nodrag' style={menuStyle}>
					{items.map((item) => (
						<SelectItem key={item.value} value={item.value} style={{ fontSize }}>
							<span className='flex items-center'>
								<ColorDot color={item.color} />
								{item.label ?? item.value}
							</span>
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}
