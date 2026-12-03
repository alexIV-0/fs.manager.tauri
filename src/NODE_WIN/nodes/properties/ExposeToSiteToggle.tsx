import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { TooltipPortal } from '@radix-ui/react-tooltip';
import { Square, SquareCheck } from 'lucide-react';
import { useCallback } from 'react';
import { useReactFlow } from '@xyflow/react';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { CustomNodeData, Property } from '@/NODE_WIN/definitions/types';
import { serviceSlugFromOptions } from '@/Utils/vendorServices';

interface ExposeToSiteToggleProps {
	property: Property;
}

/**
 * Галочка «показать параметр на сайте».
 * Переключает property.exposedToSite в данных ноды → флаг попадает в options.json
 * (он сериализуется из reactFlow.toObject(), Rust пишет его как есть). Будущий сайт
 * читает options.json и рендерит свойства с exposedToSite===true этими же
 * property-компонентами в виде стека настроек для пользователя.
 */
export default function ExposeToSiteToggle({ property }: ExposeToSiteToggleProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const exposed = property.exposedToSite ?? false;

	const handleToggle = useCallback(() => {
		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			const updatedProperties = nodeData.properties.map((p) => {
				if (p.id !== property.id) return p;
				const next = !(p.exposedToSite ?? false);
				const patched: any = { ...p, exposedToSite: next };

				// Поле УЧЁТКИ внешнего сервиса при включении галочки очищаем.
				//
				// Галочка здесь работает как политика «чей ключ и чьи деньги»
				// (VENDOR_KEYS_CONTRACT.md §6.3): снята — наша учётка, стоит — заполняет
				// клиент на сайте. Оставь мы прежнее значение, в `options.json` осталась
				// бы лежать наша метка (обычно тестовая), и рано или поздно её прочли бы
				// как фолбэк — клиент поехал бы на нашем ключе и за наши деньги.
				//
				// Только для полей учётки: у обычного параметра текущее значение — это
				// осмысленный дефолт, и стирать его при показе на сайте незачем.
				const isAccountField = !!serviceSlugFromOptions(patched.controlProps?.options);
				if (next && isAccountField && patched.controlProps?.value) {
					patched.controlProps = { ...patched.controlProps, value: '' };
				}

				// Путь к файлу (`pathNavigator`) при включении галочки НЕ трогаем: заливкой
				// пользовательского файла в `Assets/…` проекта и подстановкой относительного
				// пути занимается сайт, здесь галочка — только признак «этот параметр отдаём
				// клиенту». Обработка читает путь как раньше.
				return patched;
			}) as Property[];
			return { ...node, data: { ...nodeData, properties: updatedProperties } };
		});
	}, [nodeId, property.id, reactFlow]);

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant='ghost'
					size='icon'
					onClick={handleToggle}
					className={cn(
						// Без фона и масштаба на нажатие; фокус — обводкой (тени внутри ноды гасит node-win.css).
						'nodrag h-[26px] w-[26px] p-0 hover:bg-transparent active:scale-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring [&_svg]:size-auto',
						exposed ? 'text-success hover:text-success/80' : 'text-ws-5 hover:text-ws-3',
					)}
				>
					{exposed ? <SquareCheck size={18} strokeWidth={1.5} /> : <Square size={18} strokeWidth={1.25} />}
				</Button>
			</TooltipTrigger>
			{/* Портал — подсказка не должна масштабироваться с холстом и прятаться под соседней нодой. */}
			<TooltipPortal>
				<TooltipContent side='top' className='text-xs'>
					{exposed ? 'Показывается на сайте' : 'Показать на сайте'}
				</TooltipContent>
			</TooltipPortal>
		</Tooltip>
	);
}
