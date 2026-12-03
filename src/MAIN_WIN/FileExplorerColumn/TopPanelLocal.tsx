import { Button } from '@kit/ui/button';
import { commands } from '@/Utils/specta';
import { FolderSymlink, BookmarkX } from 'lucide-react';
import { topShadowStyle } from '../mainStyles';
import { localFolders_stor } from '@/Store/MainWin/localFolders_store';
import { useColumnView_Store } from '@/Store/MainWin/useColumnView_store';

/** Иконка-кнопка полосы: без подложки, светлеет при наведении. */
const ICON_BTN = 'h-auto w-auto rounded-full p-0 text-ws-3 hover:bg-transparent hover:text-ws-1';

export function TopPanelLocal() {
	const { localFolder, updateLocalFolder } = localFolders_stor();
	const { instances } = useColumnView_Store();

	const handleOpenInFinder = () => {
		const cols = instances.local.columns;
		const pathToOpen = cols[cols.length - 1]?.path;
		if (pathToOpen) commands.shellOpenPath(pathToOpen);
	};

	return (
		<div
			className='relative z-[1] mb-2 flex h-[26px] shrink-0 items-center justify-between pl-4'
			// Тень полосы — общая для трёх полос (mainStyles.topShadowStyle).
			style={{ boxShadow: topShadowStyle.boxShadow }}
		>
			<span className='pointer-events-none absolute inset-x-0 select-none text-center text-xs font-medium text-ws-4'>
				Папка для обработки
			</span>
			<div className='flex items-center'>
				<Button variant='ghost' size='icon' className={`${ICON_BTN} [&_svg]:size-5`} onClick={handleOpenInFinder}>
					<FolderSymlink strokeWidth={1} size={20} />
				</Button>
			</div>
			<div className='flex items-center'>
				<Button variant='ghost' size='icon' className={`${ICON_BTN} mx-2.5 [&_svg]:size-6`} onClick={() => updateLocalFolder('')}>
					<BookmarkX strokeWidth={1} />
				</Button>
			</div>
		</div>
	);
}
