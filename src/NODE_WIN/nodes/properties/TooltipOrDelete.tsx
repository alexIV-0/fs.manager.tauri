import { Button } from '@kit/ui/button';
import { Trash2 } from 'lucide-react';
import MyToolTip from './CustomTooltip';
import EditableTooltip from './EditableTooltip';
import ExposeToSiteToggle from './ExposeToSiteToggle';
import DefaultSettingsGear from './DefaultSettingsGear';
import { GEAR_CONTROL_TYPES, Property, isExposableControlType, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';

interface TooltipOrDeleteProps {
	isDynamic: boolean;
	tooltip?: string;
	onDelete: () => void;
	/** Свойство — нужно для галочки «на сайт» и шестерёнки дефолтных настроек. */
	property?: Property;
}

/**
 * Трейлинг-контролы строки свойства (правый край), слева направо:
 *   [шестерёнка дефолтных настроек?] [галочка «на сайт»?] [tooltip] [корзина?]
 *
 * - шестерёнка — только для controlType из GEAR_CONTROL_TYPES (числовые контролы);
 * - галочка «на сайт» — для ЛЮБОГО динамического свойства (рядом с корзиной) ИЛИ
 *   для простого статического контрола из EXPOSABLE_CONTROL_TYPES (рядом с tooltip),
 *   но НИКОГДА для `link` (коннект, а не значение);
 * - tooltip: редактируемый (`EditableTooltip`) у динамических свойств и у «сайтовых»
 *   контролов (`isPropertyTextEditable`) — там авторский текст из ui.json это
 *   описание для сборщика графа, а клиенту на сайте нужна своя формулировка;
 *   у остальных — только чтение;
 * - корзина — только у динамического свойства (isDynamic=true).
 *
 * Раньше динамическое свойство получало корзину ВМЕСТО tooltip, и своей
 * подсказки у него быть не могло. Теперь показываются оба.
 *
 * property необязателен: без него показывается только tooltip/корзина — как было раньше.
 */
export default function TooltipOrDelete({ isDynamic, tooltip = '', onDelete, property }: TooltipOrDeleteProps) {
	const controlType = property?.controlType ?? '';
	const showGear = !!property && GEAR_CONTROL_TYPES.has(controlType);
	// Линк — это коннект, а не значение: на сайте у него нечего править, поэтому
	// галочку «на сайт» он не получает даже будучи динамическим (решение 2026-06).
	const showExpose = !!property && controlType !== 'link' && (isDynamic || isExposableControlType(controlType));
	// Свою подсказку пишут там же, где правят имя параметра (см. isPropertyTextEditable).
	const editableTooltip = !!property && isPropertyTextEditable(property);

	return (
		<div className='nodrag ml-auto flex flex-row items-center'>
			{showGear && <DefaultSettingsGear property={property!} />}
			{showExpose && <ExposeToSiteToggle property={property!} />}

			{editableTooltip && property ? <EditableTooltip property={property} /> : <MyToolTip tooltip={tooltip} />}

			{isDynamic && (
				<Button
					variant='ghost'
					size='icon'
					onClick={onDelete}
					// Без фона и масштаба на нажатие; фокус — обводкой (тени внутри ноды гасит node-win.css).
					className='nodrag h-[30px] w-[30px] p-0 text-ws-4 hover:bg-transparent hover:text-destructive active:scale-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring [&_svg]:size-auto'
				>
					<Trash2 size={22} strokeWidth={1} />
				</Button>
			)}
		</div>
	);
}
