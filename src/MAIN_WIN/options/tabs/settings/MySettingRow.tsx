import { Input } from '@kit/ui/input';
import { NumberInput } from '@kit/ui/number-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { HelpCircle } from 'lucide-react';

// Универсальная строка настройки с выравниванием значений по одной вертикали:
//
//   [label] [?] ⋯⋯⋯⋯⋯⋯⋯ [value ------RIGHT EDGE------] [unit fixed-left]
//                                                 ^ все значения заканчиваются здесь
//
// Жёсткая ширина у value и у unit → правый край value всегда на одной позиции
// независимо от текста единицы («мс», «мин», «дней», «записей»).

type NumberVariant = {
	type: 'number';
	value: number;
	onChange: (n: number) => void;
	min?: number;
};

type TextVariant = {
	type: 'text';
	value: string;
	onChange: (s: string) => void;
	placeholder?: string;
};

type CustomVariant = {
	type: 'custom';
	node: React.ReactNode;
};

type Props = {
	label: string | React.ReactNode;
	tooltip?: string;
	unit?: string;
	// фиксированная ширина поля значения (прилегает к правой границе «колонки значений»)
	valueWidth?: number;
	// фиксированная ширина колонки единиц (всегда одна для всех строк секции)
	unitWidth?: number;
	// доп. элемент справа от строки (например, кнопка удаления)
	trailing?: React.ReactNode;
} & (NumberVariant | TextVariant | CustomVariant);

const DEFAULT_VALUE_WIDTH = 80;
const DEFAULT_UNIT_WIDTH = 70;
// Ширина зарезервированной колонки под action-иконку (корзина и т.п.).
// Резервируется даже если trailing пустой, чтобы значение не смещалось.
const TRAILING_WIDTH = 28;

// Дробные значения допустимы (минуты сканов — 0.5 = 30 сек), поэтому знаки после точки есть у всех строк.
const NUMBER_DECIMALS = 3;

/** Маленький «?» с подсказкой. Ставится в строке настроек рядом с параметром. */
export function SettingHint({ text, size = 13 }: { text: string; size?: number }) {
	if (!text) return null;
	return (
		<Tooltip delayDuration={300}>
			<TooltipTrigger asChild>
				<span className='ml-1 inline-flex cursor-help items-center text-ws-5 hover:text-ws-3'>
					<HelpCircle size={size} strokeWidth={1.6} />
				</span>
			</TooltipTrigger>
			<TooltipContent side='top' className='max-w-sm text-xs'>
				{text}
			</TooltipContent>
		</Tooltip>
	);
}

export default function MySettingRow(props: Props) {
	const { label, tooltip, unit, valueWidth = DEFAULT_VALUE_WIDTH, unitWidth = DEFAULT_UNIT_WIDTH, trailing } = props;

	// Пустое поле при выходе — 0 (как было: Number('') === 0), не меньше min.
	const commitNum = (n: number | null) => {
		if (props.type !== 'number') return;
		props.onChange(Math.max(props.min ?? 0, n ?? 0));
	};

	let field: React.ReactNode;
	if (props.type === 'number') {
		field = (
			<div style={{ width: valueWidth }}>
				<NumberInput
					value={Number.isFinite(props.value) ? props.value : null}
					onCommit={commitNum}
					min={props.min ?? 0}
					decimals={NUMBER_DECIMALS}
					// Пустое поле после выхода значит наименьшее значение — его и показываем подсказкой.
					placeholder={String(Math.max(props.min ?? 0, 0))}
					className='h-6 w-full text-sm'
					inputClassName='px-0 text-right'
				/>
			</div>
		);
	} else if (props.type === 'text') {
		field = (
			<Input
				value={props.value}
				placeholder={props.placeholder}
				onChange={(e) => props.onChange(e.target.value)}
				className='h-6 px-0 py-0.5 text-right text-sm md:text-sm'
				style={{ width: valueWidth }}
			/>
		);
	} else {
		field = (
			<div className='flex justify-end' style={{ width: valueWidth }}>
				{props.node}
			</div>
		);
	}

	return (
		// -mx компенсирует px, чтобы раскладка сохранилась
		<div className='-mx-1.5 flex min-h-6 items-end gap-1 rounded px-1.5 py-0.5 transition-colors duration-100 focus-within:bg-foreground/[0.05] hover:bg-foreground/[0.025]'>
			<div className='flex-none text-sm leading-[1.3] text-ws-2'>{label}</div>
			{tooltip && <SettingHint text={tooltip} />}
			<div className='mx-1.5 mb-1 min-w-3 flex-1 border-b border-dotted border-border/70' />
			<div className='flex justify-end' style={{ flex: `0 0 ${valueWidth}px` }}>
				{field}
			</div>
			<div className='flex items-center pl-1.5' style={{ flex: `0 0 ${unitWidth}px` }}>
				{unit && <span className='text-[0.85rem] text-ws-4'>{unit}</span>}
			</div>
			<div className='flex items-center justify-center' style={{ flex: `0 0 ${TRAILING_WIDTH}px` }}>
				{trailing}
			</div>
		</div>
	);
}
