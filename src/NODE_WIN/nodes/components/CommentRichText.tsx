import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { useNodesData, useReactFlow } from '@xyflow/react';
import { memo, useCallback, useMemo, useState } from 'react';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { RichTextEditor } from '@/components/RichTextEditor';

function stripHtml(html: string): string {
	if (!html) return '';
	const text = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
	return text.replace(/\s+/g, ' ').trim();
}

function CommentRichText() {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const node = useNodesData(nodeId);

	const commentHtml: string = (node?.data as any)?.comment ?? '';
	const [isOpen, setIsOpen] = useState(false);
	const [draft, setDraft] = useState('');

	const previewText = useMemo(() => stripHtml(commentHtml), [commentHtml]);

	const handleOpen = useCallback(() => {
		setDraft(commentHtml);
		setIsOpen(true);
	}, [commentHtml]);

	const handleClose = useCallback(() => {
		setIsOpen(false);
	}, []);

	const handleSave = useCallback(() => {
		reactFlow.updateNode(nodeId, (n) => ({
			...n,
			data: { ...n.data, comment: draft },
		}));
		setIsOpen(false);
	}, [draft, nodeId, reactFlow]);

	// Для loop ноды поле комментария не показываем
	const isLoop = (node?.data as any)?.executionType === 'loop';
	if (isLoop) return null;

	return (
		<>
			{/* Комментарий = пояснение внизу ноды, как на сайте: отделён линией, без подписи и рамки. */}
			<div className='relative mb-10 mt-auto flex min-h-0 flex-col border-t border-border/60 px-3 pb-3 pt-2.5'>
				<div className='nodrag group w-full cursor-pointer px-0.5' onClick={handleOpen}>
					{/* Многострочно, как пояснение на сайте, но не бесконечно — 4 строки. */}
					<span
						className={cn(
							'line-clamp-4 block min-h-[1.3em] select-none text-[0.7812rem] leading-[1.45] text-ws-3 group-hover:text-ws-1',
							!previewText && 'italic',
						)}
					>
						{previewText || 'Комментарий...'}
					</span>
				</div>
			</div>

			<Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
				<DialogContent className='max-w-[900px] gap-3 p-4' aria-describedby={undefined}>
					<DialogHeader>
						<DialogTitle className='text-[0.8125rem]'>Комментарий</DialogTitle>
					</DialogHeader>
					<RichTextEditor key={isOpen ? 'open' : 'closed'} value={draft} onChange={setDraft} minHeight={240} />
					<DialogFooter>
						<Button size='sm' variant='ghost' onClick={handleClose}>
							Отмена
						</Button>
						<Button size='sm' onClick={handleSave}>
							Сохранить
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}

export default memo(CommentRichText);
