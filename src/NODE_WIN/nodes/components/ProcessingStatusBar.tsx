import { greyColor } from '@/Store/Color/grayColor';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function ProcessingStatusBar() {
	const { statusText, isRunning, resetAll } = useProcessingStatus_store();
	const [visible, setVisible] = useState(false);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Единый эффект показа/автоскрытия. Раньше показ и скрытие жили в двух
	// эффектах и дрались за один timerRef: эффект показа делал clearTimeout на
	// каждое изменение statusText, а автоскрытие перезаводилось только по смене
	// isRunning. Поздний statusbar-ивент в конце обработки (напр. 'waiting
	// starting' из startProcessing) убивал таймер скрытия и не перезаводил его —
	// бар оставался висеть пустым. Здесь логика собрана в одном месте.
	useEffect(() => {
		const clearTimer = () => {
			if (timerRef.current) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
		};

		// Идёт обработка → показываем бар, отменяем любое автоскрытие.
		if (isRunning) {
			setVisible(true);
			clearTimer();
			return;
		}

		// Обработка завершена. Есть финальный текст — показываем его напоследок.
		if (statusText) setVisible(true);

		// Заводим автоскрытие через 3 сек. Таймер перезаводится на каждое позднее
		// статус-событие, поэтому бар прячется через 3 сек после ПОСЛЕДНЕЙ
		// активности, а не зависает пустым.
		if (visible || statusText) {
			clearTimer();
			timerRef.current = setTimeout(() => {
				setVisible(false);
				resetAll();
				timerRef.current = null;
			}, 3000);
		}
	}, [isRunning, statusText, visible]);

	// чистим таймер при размонтировании
	useEffect(() => {
		return () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		};
	}, []);

	if (!visible) return null;

	const isError = typeof statusText === 'string' && statusText.startsWith('❌');

	return (
		<div
			className='fixed inset-x-0 bottom-0 z-[9999] border-t border-border bg-ws-well px-4 py-1.5'
			// Тень — инлайн: файл лежит в nodes/, а там классы теней запрещены (node-win:check).
			style={{ boxShadow: `0 -4px 20px ${greyColor(5)}` }}
		>
			<div className='mt-0.5 flex items-start gap-3'>
				<p
					className={cn(
						'flex-1 whitespace-pre-wrap break-words text-[1.1rem] leading-normal',
						isError ? 'text-destructive' : 'text-ws-2',
					)}
				>
					{typeof statusText === 'string' ? statusText : String(statusText ?? '')}
				</p>

				<Button
					variant='ghost'
					size='icon'
					onClick={() => {
						setVisible(false);
						resetAll();
					}}
					className='mt-0.5 h-6 w-6 shrink-0 text-ws-5 hover:bg-ws-hover hover:text-ws-2 [&_svg]:size-3.5'
				>
					<X size={14} />
				</Button>
			</div>
		</div>
	);
}
