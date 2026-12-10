// Значок точности кадра на холсте превью (прежний PreviewStateDot 0.1) на токенах темы:
// ⚪ оригинал, 🟡 приближение / кадр считается, 🟢 готовый точный кадр ffmpeg.

import { PREVIEW_FIDELITY_LABEL, type PreviewFidelity } from './timelineModel';

const DOT_CLASS: Record<PreviewFidelity, string> = {
	original: 'bg-muted-foreground',
	approx: 'bg-warning animate-pulse',
	cached: 'bg-success',
};

export function PreviewStateBadge({ state, lang = 'en', className = 'right-2 top-2' }: {
	state: PreviewFidelity;
	lang?: 'ru' | 'en';
	/** Положение внутри области превью (absolute). По умолчанию — правый верхний угол. */
	className?: string;
}) {
	const label = PREVIEW_FIDELITY_LABEL[state][lang];
	return (
		<div title={label} className={`pointer-events-none absolute z-[5] flex items-center gap-1.5 rounded-full py-0.5 pl-1.5 pr-2 ${state === 'cached' ? 'bg-success/15 text-success' : 'bg-background/85 text-muted-foreground'} ${className}`}>
			<span className={`h-2 w-2 rounded-full ${DOT_CLASS[state]}`} />
			<span className='whitespace-nowrap text-[10px]'>{label}</span>
		</div>
	);
}
