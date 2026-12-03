import { cn } from '@kit/ui/cn';
import type { StepInfo } from '../types';
import { STEP_COLOR } from '../utils';

export function StepSquare({ status }: { status: StepInfo['status'] }) {
	const isRunning = status === 'running';
	return (
		<span
			className={cn(
				'inline-block h-2.5 w-2.5 shrink-0 rounded-2',
				STEP_COLOR[status].bg,
				// Мерцание идущего шага — раз в секунду, как было.
				isRunning && 'animate-[pulse_1s_ease-in-out_infinite]',
			)}
		/>
	);
}
