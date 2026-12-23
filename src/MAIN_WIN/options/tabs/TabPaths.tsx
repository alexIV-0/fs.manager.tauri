import { filePathNamePattern } from '@/NODE_WIN/utils/searchTypes';
import { pathPattern_store, programPathPattern_store, folderPath_store } from '@/Store/MainWin/pathPattern_store';
import { commands, unwrap } from '@/Utils/specta';
import { Button } from '@kit/ui/button';
import { FolderOpen } from 'lucide-react';
import { CustomUserSettings } from '../CustomUserSettings';
import { LocalOnlyNote, SettingsSyncRow } from '../SettingsSyncRow';
import {
	FfmpegDownloadSection,
	WhisperModelsSection,
	TtsEngineSection,
	TtsModelsSection,
	TgServerSection,
	FontsSection,
} from './DepsDownloadPanel';
import { MachinePassportSection } from '@/MAIN_WIN/passport/MachinePassportSection';

export default function TabPaths() {
	const pathPattern = pathPattern_store();
	const programmPathPattern = programPathPattern_store();
	const folderPathStore = folderPath_store();

	// Папка настроек = app_data_dir (settings.json, fileTypes.json и т.п.); открываем её в проводнике.
	const handleOpenSettingsFolder = async () => {
		try {
			const dir = unwrap(await commands.getUserDataPath());
			if (dir) await commands.shellOpenPath(dir);
		} catch {
			/* игнорируем — не критично */
		}
	};

	const pathText = `Тут указываем кастомные маски для путей, которые будут потом использоваться как
маски с $ в начале.
Например $workingFolder'`;

	const programmText = `Пути до программ, которые будут запускаться с $ в начале. 
Например $moho или $afterEffect
`;
	const dopMatFolderText = `Добавим дополнительные папки для работы с материалами.
Например папку с моделями для whisper. т.к. они достаточно большие что бы класть их в плагин
`;

	return (
		<>
			<SettingsSyncRow />
			<MachinePassportSection />
			<CustomUserSettings title={pathText} store={pathPattern} options={[...filePathNamePattern]} />
			<LocalOnlyNote why='пути к ffmpeg / After Effects у каждой машины свои' />
			<CustomUserSettings
				title={programmText}
				store={programmPathPattern}
				optionsOnly={true}
				multiselect={false}
				options={['Custom File...']}
			/>
			<FfmpegDownloadSection />
			<LocalOnlyNote why='локальные папки доп-материалов' />
			<CustomUserSettings
				title={dopMatFolderText}
				store={folderPathStore}
				optionsOnly={true}
				multiselect={false}
				options={['Custom Folder...']}
			/>
			<WhisperModelsSection />
			<TtsEngineSection />
			<TtsModelsSection />
			<LocalOnlyNote why='шрифты ставятся на каждой машине своей папкой' />
			<FontsSection />
			<TgServerSection />
			<div className='px-2 pb-4 pt-2'>
				<Button
					variant='outline'
					size='sm'
					onClick={handleOpenSettingsFolder}
					className='h-8 gap-2 border-primary/70 px-3 text-[0.8125rem] text-ws-1'
				>
					<FolderOpen size={16} />
					Открыть папку с настройками
				</Button>
			</div>
		</>
	);
}
