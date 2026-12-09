// Полоса над вкладками v2: правка меняет формат настроек, которые уже хранят графы.

import { AlertTriangle } from 'lucide-react';
import { FORMAT_WARNING_TEXT } from './model';

export function FormatWarning({ changes }: { changes: readonly string[] }) {
	if (changes.length === 0) return null;
	return (
		<div className='flex shrink-0 items-start gap-2 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning'>
			<AlertTriangle className='mt-0.5 h-3.5 w-3.5 shrink-0' />
			<div className='min-w-0'>
				<div className='font-medium'>{FORMAT_WARNING_TEXT}</div>
				<div className='text-[0.6875rem] opacity-80'>{changes.join(' · ')}</div>
			</div>
		</div>
	);
}
