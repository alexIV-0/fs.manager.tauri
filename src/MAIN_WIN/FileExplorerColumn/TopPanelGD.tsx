import { Button } from '@kit/ui/button';
import { commands } from '@/Utils/specta';
import { FolderSymlink } from 'lucide-react';
import { topShadowFor } from '../mainStyles';
import { useActiveFolderIsOnline } from '../hooks/useActiveFolderIsOnline';
import { useColumnView_Store } from '@/Store/MainWin/useColumnView_store';
import { ensureMirrorDir } from '@/Utils/storageSeam';

export function TopPanelGD() {
	const { instances } = useColumnView_Store();
	const isOnlineFolder = useActiveFolderIsOnline();

	const handleOpenInFinder = async () => {
		const cols = instances.gd.columns;
		const pathToOpen = cols[cols.length - 1]?.path;
		if (!pathToOpen) return;
		// Папка облачного проекта может существовать только в каталоге. Открыть
		// несуществующую папку нельзя — создаём ровно ту, которую попросили.
		await ensureMirrorDir(pathToOpen);
		commands.shellOpenPath(pathToOpen);
	};

	return (
		<div
			className='relative z-[1] mb-2 flex h-[26px] shrink-0 items-center pl-4'
			// Тень полосы — общая для трёх полос (mainStyles.topShadowFor): зелёная у облачной папки.
			style={{ boxShadow: topShadowFor(isOnlineFolder).boxShadow }}
		>
			<Button
				variant='ghost'
				size='icon'
				className='h-auto w-auto rounded-full p-0 text-ws-3 hover:bg-transparent hover:text-ws-1 [&_svg]:size-5'
				onClick={() => void handleOpenInFinder()}
			>
				<FolderSymlink strokeWidth={1} size={20} />
			</Button>
			<span className='pointer-events-none absolute inset-x-0 select-none text-center text-xs font-medium text-ws-4'>
				Папка Пользователя
			</span>
		</div>
	);
}
