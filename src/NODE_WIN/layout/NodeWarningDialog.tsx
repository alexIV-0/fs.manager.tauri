// NodeWarningDialog — единственная модалка предупреждений редактора нод.
//
// Рендерится один раз в FlowNodeView, текст берёт из `useNodeWarning_store`.
// Источники: отказ вставить ноду-одиночку и перевод ноды на новую линию плагина
// (`hooks/useUpgradeNode.ts` — какие связи сняты или почему перевод не удался). Стор
// намеренно общий: следующий отказ такого рода не должен заводить вторую модалку.
// Текст может быть в несколько строк (список связей) — переносы сохраняются.

import { memo } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { useNodeWarning_store } from '@/Store/Node/useNodeWarning_store';

function NodeWarningDialog() {
	const message = useNodeWarning_store((s) => s.message);
	const title = useNodeWarning_store((s) => s.title);
	const closeWarning = useNodeWarning_store((s) => s.closeWarning);

	return (
		<Dialog
			open={message !== null}
			onOpenChange={(open) => {
				if (!open) closeWarning();
			}}
		>
			<DialogContent className='nodrag max-w-[444px] gap-5 bg-popover'>
				<DialogHeader>
					<DialogTitle className='flex flex-row items-center gap-2 text-base'>
						<TriangleAlert size={18} strokeWidth={1.5} />
						{title ?? 'Нода не добавлена'}
					</DialogTitle>
				</DialogHeader>
				<DialogDescription className='whitespace-pre-line text-sm leading-relaxed text-ws-3'>{message}</DialogDescription>
				<DialogFooter>
					<Button onClick={closeWarning}>Понятно</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export default memo(NodeWarningDialog);
