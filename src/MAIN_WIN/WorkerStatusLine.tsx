// Статусбар режима воркера — рядом со статусбарами обработки и постинга, тот же стиль.
//
// Главное, что он должен показывать: ожидание — это работа, а не тишина. Между задачами
// воркер большую часть времени просто спрашивает и ждёт, и без обратного отсчёта такой
// режим неотличим от зависшего. Поэтому отсчёт до следующего запроса виден всегда, а
// счётчик запросов растёт на глазах.
//
// Отсчёт локальный (тик в секунду) от `nextPollAt`, как в PostingStatusLine: раннер
// обновляет состояние по событиям, а секунды крутит интерфейс.

import { Button } from '@kit/ui/button';
import { useEffect, useState } from 'react';
import { useWorker_store } from '@/Store/Processing/useWorker_store';
import { statusTextClass } from './statusBar';
import { formatCountdown } from '@/Utils/format';
import { commands, unwrap } from '@/Utils/specta';
import { isMachineUuidConflict } from '@/PROCESSING/remoteWorker/runner';

// Новый uuid — ТОЛЬКО по кнопке человека: сайт отказал (409), потому что наш uuid
// числится за чужой машиной, и перевыпуск без спроса обходил бы его защиту.
async function resetMachineIdentity(): Promise<void> {
	const ok = window.confirm(
		'Сбросить идентификатор машины?\n\n'
		+ 'Нужно, если эта установка — копия чужой (склонированный диск, перенесённая папка данных). '
		+ 'Сайт увидит машину как новую; новый идентификатор начнёт действовать после перезапуска программы.',
	);
	if (!ok) return;
	try {
		unwrap(await commands.machineResetIdentity());
		window.alert('Идентификатор сброшен. Перезапустите программу.');
	} catch (e: any) {
		window.alert(`Не удалось сбросить идентификатор: ${e?.message ?? e}`);
	}
}

export default function WorkerStatusLine() {
	const { isWorking, stopRequested, status } = useWorker_store();
	const [, tick] = useState(0);

	// Тикаем только пока воркер включён — иначе таймер крутился бы вхолостую.
	useEffect(() => {
		if (!isWorking) return;
		const id = setInterval(() => tick((v) => v + 1), 1000);
		return () => clearInterval(id);
	}, [isWorking]);

	let text = 'воркер остановлен';

	if (isWorking) {
		const nowSec = Math.floor(Date.now() / 1000);

		if (status.phase === 'working' && status.currentTaskId) {
			text = `задача ${status.currentTaskId}`;
			if (status.currentProject) text += ` · ${status.currentProject}`;
			// Аренда: сколько ещё задача числится за нами. Отсчёт перезапускается каждым
			// ДОШЕДШИМ до сайта отчётом «шаг идёт» (runTask.ts, LEASE_RENEW_MS), поэтому
			// ноль здесь — правда: отчёты не уходят, и задачу может забрать другая машина.
			if (status.leaseUntil != null) text += ` · аренда: ${formatCountdown(status.leaseUntil - nowSec)}`;
		} else if (status.phase === 'asking') {
			text = 'запрос…';
		} else {
			text = 'очередь пуста · жду';
			if (status.nextPollAt != null) text += ` · следующий запрос: ${formatCountdown(status.nextPollAt - nowSec)}`;
		}

		if (stopRequested) text = `остановка после текущей задачи · ${text}`;

		text += ` · запросов: ${status.pollCount}`;
		if (status.doneCount || status.failedCount) text += ` · сделано: ${status.doneCount} · ошибок: ${status.failedCount}`;
		if (status.lastError) text += ` · ⚠ ${status.lastError}`;
	} else if (status.lastError) {
		// Ошибка последнего прогона переживает остановку: иначе воркер, погасший из-за
		// сбоя, выглядел бы просто выключенным, и причину искать было бы негде.
		text += ` · ⚠ ${status.lastError}`;
	}

	return (
		<>
			<p className={statusTextClass(isWorking)}>{text}</p>
			{!isWorking && isMachineUuidConflict(status.lastError) && (
				<Button
					variant='ghost'
					size='sm'
					className='h-auto px-1.5 py-1 text-xs uppercase text-primary hover:bg-primary/10 hover:text-primary'
					onClick={() => void resetMachineIdentity()}
				>
					сбросить идентификатор машины
				</Button>
			)}
		</>
	);
}
