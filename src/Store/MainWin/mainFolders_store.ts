import { createPersistentStore } from '@/Store/helpers/createPersistentStore';
import { nanoid } from 'nanoid';
import { basename } from '@/Utils/path';

export type ProjectFolder = {
	id: string;
	name: string;
	active: boolean;
};

export type FolderInMainStore = {
	id: string;
	path: string;
	active: boolean;
	projectFolders: string[];
	/** Папка клиента в облачном зеркале. Такие записи не показываются в общем
	    списке главных папок — их место в секции «Онлайн», иначе клиент виден
	    дважды. Во всём остальном это обычная главная папка. */
	online?: boolean;
	/** Id владельца облачной папки. Путь вычисляется из него (`onlineFolderIds.ts`):
	    каталог владельца в зеркале может переехать, а id — нет. */
	ownerId?: string;
};

type UpdateParametersPayload = Partial<FolderInMainStore> & { id: string };

type UpdateProjectFoldersPayload = {
	mainId: string;
	foldersArr: string[];
};

export type MainFoldersStore = {
	mainFolderArr: FolderInMainStore[];
	/** Добавляет главную папку. Возвращает `false`, если путь уже есть в списке (дубликат не создаётся). */
	addFolderToMainArr: (path: string) => Promise<boolean>;
	/** Найти или завести папку облачного клиента. Возвращает её id.
	    Подпись брать неоткуда не нужно: имя папки в зеркале и есть имя клиента.
	    `active` — состояние галочки у НОВОЙ записи (по умолчанию включена, как её
	    ставит диалог «Добавить папку из облака»). Существующую запись не трогаем:
	    галочку мог снять человек. */
	ensureOnlineFolder: (path: string, opts?: { active?: boolean }) => string;
	removeFolderFromMainArr: (id: string) => void;
	moveFolderInMainArr: (dragIndex: number, hoverIndex: number) => void;
	updateParameters: (payload: UpdateParametersPayload) => void;
	updateProjectFolders: (payload: UpdateProjectFoldersPayload) => void;
};

const STORAGE_KEY = 'mainFolders';

export const mainFolders_stor = createPersistentStore<MainFoldersStore>(
	STORAGE_KEY,
	(set, get) => ({
		mainFolderArr: [],

		addFolderToMainArr: async (path: string) => {
			// Одну и ту же папку нельзя держать в списке дважды. Сравниваем без хвостового слэша.
			const norm = (p: string) => p.replace(/\/+$/, '');
			if (get().mainFolderArr.some((f) => norm(f.path) === norm(path))) return false;

			const nameF = basename(path);
			set({
				mainFolderArr: [
					...get().mainFolderArr,
					{
						id: `${nameF}-${nanoid(5)}`,
						path,
						active: true,
						projectFolders: [], // добавляем по умолчанию пустой массив
					},
				],
			});
			return true;
		},

		ensureOnlineFolder: (path: string, opts?: { active?: boolean }) => {
			const norm = (p: string) => p.replace(/\/+$/, '').toLowerCase();
			const found = get().mainFolderArr.find((f) => norm(f.path) === norm(path));
			if (found) return found.id;

			const entry: FolderInMainStore = {
				id: `online-${nanoid(5)}`,
				path,
				active: opts?.active ?? true,
				projectFolders: [],
				online: true,
			};
			set({ mainFolderArr: [...get().mainFolderArr, entry] });
			return entry.id;
		},

		removeFolderFromMainArr: (id: string) => {
			set({ mainFolderArr: get().mainFolderArr.filter((folder) => folder.id !== id) });
		},

		moveFolderInMainArr: (dragIndex: number, hoverIndex: number) => {
			const folders = [...get().mainFolderArr];
			const [removed] = folders.splice(dragIndex, 1);
			folders.splice(hoverIndex, 0, removed);
			set({ mainFolderArr: folders });
		},

		updateParameters: ({ id, ...rest }: UpdateParametersPayload) => {
			set({ mainFolderArr: get().mainFolderArr.map((folder) => (folder.id === id ? { ...folder, ...rest } : folder)) });
		},

		updateProjectFolders: ({ mainId, foldersArr }: UpdateProjectFoldersPayload) => {
			set({
				mainFolderArr: get().mainFolderArr.map((folder) =>
					folder.id === mainId ? { ...folder, projectFolders: foldersArr } : folder,
				),
			});
		},
	}),
	// Раньше в ключе лежал голый массив папок. Без этого адаптера обновление программы
	// выглядело бы как «все главные папки пропали» — самый дорогой возможный исход.
	{ legacy: (raw) => (Array.isArray(raw) ? { mainFolderArr: raw as FolderInMainStore[] } : null) },
);
