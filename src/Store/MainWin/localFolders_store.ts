import { createPersistentStore } from '@/Store/helpers/createPersistentStore';

const STORAGE_KEY = 'localFolder';

interface LocalFoldersStore {
	localFolder: string;
	updateLocalFolder: (newFolder: string) => void;
}

export const localFolders_stor = createPersistentStore<LocalFoldersStore>(
	STORAGE_KEY,
	(set) => ({
		localFolder: '',
		updateLocalFolder: (newFolder) => set({ localFolder: newFolder }),
	}),
	// В ключе у существующих пользователей лежит голая строка пути, а не объект состояния.
	{ legacy: (raw) => (typeof raw === 'string' ? { localFolder: raw } : null) },
);
