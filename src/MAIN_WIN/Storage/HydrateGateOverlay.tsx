// Окно «скачиваю перед копированием» — видимая часть паузы.
//
// ── Зачем оно вообще ────────────────────────────────────────────────────────
// Копирование онлайн-папки теперь ждёт байтов, а ожидание может быть долгим:
// пятьдесят гигабайт по каналу — это часы. Без окна программа просто замирала бы
// после нажатия «Вставить»: ни отмены, ни понимания, что происходит, — и человек
// решил бы, что она повисла.
//
// Модальное намеренно: пока файлы едут, работать с этими же папками нельзя —
// половина строк меняет состояние под руками. Отмена рядом, и она честная: цикл
// останавливается на ближайшем файле, а копирование не начинается вовсе.
//
// Висит один на всё окно (`AppMain`), потому что копирование зовут из четырёх мест
// сразу — меню файла, меню папки, Ctrl+V и перетаскивание.

import { CloudDownload } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@kit/ui/dialog';

import { hydrateGate_store } from '@/Store/MainWin/hydrateGate_store';
import { humanSize } from '@/Utils/format';

export function HydrateGateOverlay() {
	const { active, title, total, bytes, done, failed, bytesDone, current, cancelled, cancel } = hydrateGate_store();

	if (!active) return null;

	// `total === 0` — список ещё собирается: обход каталога по большому проекту идёт
	// секунды, и делать вид, что «0 из 0 скачано», нельзя.
	const считаем = total === 0;

	// Процент по БАЙТАМ, а не по числу файлов: один пятигиговый мастер и десять
	// мелких иначе дают одинаковый вклад, и полоса врёт. Размеров может не быть
	// вовсе (каталог их не знает) — тогда считаем по файлам.
	const pct = bytes > 0 ? Math.min(100, (bytesDone / bytes) * 100) : total > 0 ? (done / total) * 100 : 0;

	return (
		// Закрыть окно можно только «Отменить»: ни Esc, ни щелчок мимо его не убирают.
		<Dialog open>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				onEscapeKeyDown={(e) => e.preventDefault()}
				onInteractOutside={(e) => e.preventDefault()}
				className='max-w-[444px] gap-0 bg-surface-3 p-0 text-foreground'
			>
				<DialogHeader className='px-6 py-4 text-left'>
					<DialogTitle className='flex items-center gap-2 text-base font-medium leading-normal'>
						<CloudDownload size={18} className='shrink-0' />
						{title}: скачиваю файлы из облака
					</DialogTitle>
				</DialogHeader>

				<div className='px-6 pb-5'>
					<p className='mb-2 text-[0.85rem] opacity-80'>
						{считаем
							? 'Считаю, чего не хватает…'
							: `${done} из ${total} · ${humanSize(bytesDone)} из ${humanSize(bytes)}`}
						{failed > 0 && ` · не удалось: ${failed}`}
					</p>

					{/* Полоса: пока список собирается — бегущий отрезок, потом — доля по байтам. */}
					<div className='relative h-1.5 w-full overflow-hidden rounded-full bg-foreground/10'>
						{считаем ? (
							<div className='absolute inset-0 duration-1000 ease-in-out animate-in slide-in-from-left-full repeat-infinite'>
								<div className='ml-auto h-full w-1/3 rounded-full bg-info' />
							</div>
						) : (
							<div className='h-full rounded-full bg-info transition-[width] duration-300' style={{ width: `${pct}%` }} />
						)}
					</div>

					{/* Имя текущего файла — единственное доказательство, что дело движется,
					    когда файл большой и проценты стоят на месте минутами. */}
					<p className='mt-2 truncate text-[0.78rem] opacity-60'>
						{cancelled
							? 'Останавливаюсь — доезжает начатый файл…'
							: считаем
								? 'Читаю содержимое папок из каталога'
								: current || '\u00A0'}
					</p>

					<p className='mt-3 text-xs opacity-50'>{title} начнётся, когда всё окажется на диске.</p>

					<div className='mt-4 flex justify-end'>
						<Button
							variant='ghost'
							size='sm'
							onClick={cancel}
							disabled={cancelled}
							className='text-destructive hover:bg-destructive/10 hover:text-destructive'
						>
							Отменить
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
