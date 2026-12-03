// Разделитель с подписью посередине — Tailwind-версия src/MAIN_WIN/Universal/myDivider.tsx
// (openspec/changes/move-node-win-to-tailwind, задача 6.1). Линии слева и справа от текста,
// без текста — одна линия; `disablePadding` снимает внутренний отступ 3px.
import { cn } from '@kit/ui/cn';

interface Props {
	text?: string;
	disablePadding?: boolean;
}

function MyDivider(props: Props) {
	const { text, disablePadding } = props;

	const isPadding = typeof disablePadding === 'undefined';

	return (
		<div role='separator' className={cn('mb-0 flex items-center text-ws-3', isPadding ? 'p-[3px]' : 'p-0')}>
			<span className='h-px flex-1 bg-ws-3/60' />
			{text && <span className='min-w-0 overflow-hidden text-ellipsis whitespace-nowrap px-3 text-base'>{text}</span>}
			<span className='h-px flex-1 bg-ws-3/60' />
		</div>
	);
}

export default MyDivider;
