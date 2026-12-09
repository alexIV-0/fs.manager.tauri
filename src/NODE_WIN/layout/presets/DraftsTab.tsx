// Вкладка «Черновики» окна «Пресеты» (openspec/changes/add-preset-library, design Д3): копии
// пресетов на этом компьютере, вне облака. Открыть — окно нод переходит на папку черновика;
// удалить — папка уходит целиком.

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@kit/ui/button';
import { Loader2, Trash2 } from 'lucide-react';
import { deleteDraft, listDrafts, type DraftInfo } from '@/Utils/scenarioDrafts';

export default function DraftsTab({ currentPath, onOpen }: { currentPath: string; onOpen: (path: string) => void }) {
	const [drafts, setDrafts] = useState<DraftInfo[] | null>(null);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		try {
			setDrafts(await listDrafts());
		} catch (e) {
			setDrafts([]);
			setError(e instanceof Error ? e.message : String(e));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	if (drafts === null) {
		return (
			<div className='flex justify-center py-8'>
				<Loader2 className='h-6 w-6 animate-spin text-primary' />
			</div>
		);
	}

	return (
		<div className='flex-1 overflow-auto px-4 pb-4'>
			<p className='mb-2 text-xs text-ws-4'>Черновики живут только на этом компьютере и в облако не уходят. В библиотеку — кнопкой «В библиотеку».</p>
			{error && <p className='text-xs text-destructive'>{error}</p>}
			{drafts.length === 0 ? (
				<p className='py-6 text-center text-sm opacity-50'>Черновиков нет</p>
			) : (
				<ul>
					{drafts.map((d) => (
						<li key={d.path} className='mb-1 flex items-center gap-2 rounded border border-border p-2 hover:bg-ws-1/[0.06]'>
							<div className='min-w-0 flex-1'>
								<p className='truncate text-sm font-medium text-ws-2'>
									{d.source.name}
									{d.path === currentPath && <span className='ml-2 text-xs font-normal text-ws-4'>открыт</span>}
								</p>
								<span className='text-xs text-muted-foreground'>
									{d.source.presetId ? `из библиотеки, v${d.source.version ?? '?'}` : 'новый'}
									{d.source.createdAt ? ` · ${new Date(d.source.createdAt).toLocaleString()}` : ''}
								</span>
							</div>
							<Button variant='ghost' disabled={d.path === currentPath} onClick={() => onOpen(d.path)} className='h-[22px] min-w-0 px-2 py-0.5 text-[0.7rem] uppercase text-ws-4 hover:bg-ws-1/10 hover:text-ws-2'>
								Открыть
							</Button>
							<Button
								variant='ghost'
								size='icon'
								title='Удалить черновик'
								disabled={d.path === currentPath}
								onClick={async () => {
									try {
										await deleteDraft(d.path);
										setDrafts((prev) => (prev ?? []).filter((x) => x.path !== d.path));
									} catch (e) {
										setError(e instanceof Error ? e.message : String(e));
									}
								}}
								className='h-[26px] w-[26px] shrink-0 rounded-full p-1 text-ws-4 hover:bg-transparent hover:text-destructive [&_svg]:size-[18px]'
							>
								<Trash2 strokeWidth={1.2} />
							</Button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
