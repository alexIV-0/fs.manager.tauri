// Кнопка прототипа эфира (только dev-режим, openspec/changes/add-stream-runner, задачи 1.3–1.4).
// Временная: удаляется вместе с `stream_proto_start/stop` задачей 7.2.
//
// Нажатие — 10 минут тестовой сцены на локальный приёмник `rtmp://127.0.0.1:1935/live/test`
// (его надо запустить заранее, см. design «Итоги прототипа»), повторное — стоп. Для замера
// с CPU, памятью и анализом синхронности — скрипт `node scripts/stream-proto/run.mjs`, он
// запускает прототип сам, без кнопки.
import { useState } from 'react';
import { Radio } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { commands } from '@/Utils/specta';

type State = { kind: 'idle' } | { kind: 'running'; outDir: string } | { kind: 'error'; message: string };

export function StreamProtoDevButton({ className }: { className?: string }) {
	const [state, setState] = useState<State>({ kind: 'idle' });
	const [busy, setBusy] = useState(false);

	const toggle = async () => {
		setBusy(true);
		try {
			if (state.kind === 'running') {
				await commands.streamProtoStop();
				setState({ kind: 'idle' });
				return;
			}
			const r = await commands.streamProtoStart({ url: '', minutes: 10, scene: 'proto' });
			if (r.status === 'ok') setState({ kind: 'running', outDir: r.data.outDir });
			else if (r.error.includes('уже идёт')) setState({ kind: 'running', outDir: r.error });
			else setState({ kind: 'error', message: r.error });
		} finally {
			setBusy(false);
		}
	};

	const hint =
		state.kind === 'running'
			? `Прототип эфира идёт. Папка прогона: ${state.outDir}. Нажмите — остановить.`
			: state.kind === 'error'
				? `Прототип эфира: ${state.message}`
				: 'Прототип эфира (dev): 10 минут тестовой сцены на rtmp://127.0.0.1:1935/live/test — приёмник запустить заранее.';

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant='ghost'
					size='icon'
					disabled={busy}
					className={cn(
						className,
						state.kind === 'running' && 'text-success hover:text-success',
						state.kind === 'error' && 'text-destructive hover:text-destructive',
					)}
					onClick={toggle}
				>
					<Radio strokeWidth={1} size={20} />
				</Button>
			</TooltipTrigger>
			<TooltipContent className='max-w-[28rem] break-all text-xs'>{hint}</TooltipContent>
		</Tooltip>
	);
}
