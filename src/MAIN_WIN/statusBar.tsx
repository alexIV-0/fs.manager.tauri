import { useStatusBar_Store } from '@/Store/Processing/useStatusBar_Store';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { useTauriEventListener } from '@/hooks/useTauriEventListener';
import { cn } from '@kit/ui/cn';

/**
 * Стиль текста статуса — один на три раннера (обработка, воркер, постинг), иначе строки
 * расходятся молча. Приглушение в простое несёт смысл: по яркости видно, кто работает.
 */
export const statusTextClass = (active: boolean) =>
	cn('whitespace-pre-wrap text-[1.4rem] leading-normal [word-break:break-word]', active ? 'opacity-100' : 'opacity-50');

function StatusBar() {
	// Приглушение в простое — общее правило всех трёх строк (см. statusTextClass).
	const { isScanning } = isScanningStore();
	// тут будем выводить текст из какого нибудь темпового стора, куда я буду помещать текст того что происходит
	// нужно его настроить что бы он мог растягиваться когда текст будет длинным в 2 строки. вряд ли будет больше
	const { statusBar, setStatusBarState } = useStatusBar_Store();

	useTauriEventListener(
		window.tauriAPI.onProcessingEvent,
		window.tauriAPI.removeProcessingEvent,
		(event: { type: string; payload: any }) => {
			if (event.type === 'statusbar') {
				setStatusBarState(event.payload.text);
			}
		},
	);
	return <p className={statusTextClass(isScanning)}>{statusBar}</p>;
}

export default StatusBar;
