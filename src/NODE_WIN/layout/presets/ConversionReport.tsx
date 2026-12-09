// Отчёт перевода графа перед действием (add-preset-library, спека «Преобразование графа и
// отчёт»): что не перенесётся и почему. Человек решает — продолжить или отменить.

import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import type { GraphReport } from '@/Utils/playgroundGraph';
import { reportLines } from './presetFlow';

export function ReportList({ report }: { report: GraphReport }) {
	const lines = reportLines(report);
	if (!lines.length) return null;
	return (
		<ul className='max-h-48 list-disc overflow-auto pl-5 text-xs text-ws-3'>
			{lines.map((line, i) => (
				<li key={i}>{line}</li>
			))}
		</ul>
	);
}

export function ConversionReportDialog({
	report,
	title,
	onContinue,
	onCancel,
}: {
	report: GraphReport | null;
	title: string;
	onContinue: () => void;
	onCancel: () => void;
}) {
	return (
		<Dialog open={report !== null} onOpenChange={(next) => !next && onCancel()}>
			<DialogContent aria-describedby={undefined} showClose={false} className='w-[520px] max-w-[520px] gap-3 rounded-sm border-border bg-ws-panel p-5 sm:rounded-sm'>
				<DialogTitle className='text-base font-medium tracking-normal'>{title}</DialogTitle>
				{report && <ReportList report={report} />}
				<div className='flex justify-end gap-2'>
					<Button variant='ghost' onClick={onCancel}>
						Отмена
					</Button>
					<Button onClick={onContinue}>Продолжить</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
