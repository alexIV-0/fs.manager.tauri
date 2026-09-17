import { createPersistentStore } from '@/Store/helpers/createPersistentStore';

type OptionsObj = {
	mainFolderWidth: number;
	projectFolderWidth: number;
	folderWidth: number;
	gdFolderHeight: number;
};

type OptionsStore = {
	optionsObj: OptionsObj;
	updateOptions: (name: string, value: any) => void;
};

const STORAGE_KEY = 'options_store';

const DEFAULTS: OptionsObj = {
	mainFolderWidth: 200,
	projectFolderWidth: 200,
	folderWidth: 200,
	gdFolderHeight: 200,
};

export const options_store = createPersistentStore<OptionsStore>(
	STORAGE_KEY,
	(set, get) => ({
		optionsObj: DEFAULTS,
		updateOptions: (name: string, value: any) => set({ optionsObj: { ...get().optionsObj, [name]: value } }),
	}),
	{
		// Старый формат — сам OptionsObj в корне ключа (ширины колонок числами).
		// Разворачиваем поверх дефолтов, а не вместо них: у тех, кто запускал программу
		// раньше, в ключе лежит объект без новых ключей, и без слияния новая опция
		// пришла бы как `undefined` и колонка схлопнулась бы в ноль.
		legacy: (raw) => {
			if (!raw || typeof raw !== 'object') return null;
			if ('optionsObj' in (raw as object)) return null; // уже новый формат
			return { optionsObj: { ...DEFAULTS, ...(raw as Partial<OptionsObj>) } };
		},
	},
);
