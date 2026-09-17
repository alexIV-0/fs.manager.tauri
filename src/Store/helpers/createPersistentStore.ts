import { create, StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import { loadFromLocalStorage, saveToLocalStorage } from '@/Utils/loadSaveToLS';

/**
 * Адаптер для zustand/persist (Zustand 5).
 * В Zustand 5 persist передаёт в setItem объект { state, version },
 * а не JSON-строку — поэтому StateStorage здесь не подходит.
 * getItem возвращает { state, version } напрямую (не строку).
 */
const lsStorage = {
	getItem: (name: string): { state: unknown; version: number } | null => {
		const data = loadFromLocalStorage(name);
		if (data === null || data === undefined) return null;
		// Оборачиваем существующие данные в формат, который ждёт persist
		return { state: data, version: 0 };
	},
	setItem: (name: string, value: { state: unknown; version?: number }): void => {
		// value.state — это уже объект, а не строка
		saveToLocalStorage(name, value.state);
	},
	removeItem: (name: string): void => {
		localStorage.removeItem(name);
	},
};

/**
 * Создаёт Zustand-стор с автоматической персистентностью в localStorage.
 * Вместо ручного loadFromLocalStorage + saveToLocalStorage в каждом action —
 * достаточно просто вызвать set(), стор сохранится автоматически.
 *
 * @example
 * export const myStore = createPersistentStore<MyState>('my-key', (set) => ({
 *   value: 'default',
 *   setValue: (v) => set({ value: v }),
 * }));
 *
 * ## `legacy` — чтобы миграция не стёрла данные пользователя
 *
 * Сторы, написанные вручную, кладут в ключ **само значение**: `mainFolders` — голый
 * массив папок, `localFolder` — голую строку. `persist` же хранит **объект состояния**
 * (`{ mainFolderArr: [...] }`). Поэтому перевод существующего стора на этот хелпер без
 * оговорки читается как «сохранённого нет» — и человек при следующем запуске
 * обнаруживает пустой список главных папок. Тихо, без ошибки, без возможности откатить.
 *
 * `legacy` получает то, что реально лежало в ключе, и возвращает часть состояния — либо
 * `null`, если это уже новый формат. Первый же `set()` перезапишет ключ новым форматом,
 * так что адаптер нужен ровно на один запуск после обновления. Удалять его всё равно
 * рано: у человека, который обновится через год, в ключе лежит старое.
 */
export function createPersistentStore<T extends object>(
	storageKey: string,
	stateCreator: StateCreator<T, [['zustand/persist', unknown]], []>,
	options?: {
		/** Прочитать значение старого формата. `null` — формат уже новый. */
		legacy?: (raw: unknown) => Partial<T> | null;
	},
) {
	const legacy = options?.legacy;
	return create<T>()(
		persist(stateCreator, {
			name: storageKey,
			storage: legacy
				? {
						...lsStorage,
						getItem: (name: string) => {
							const data = loadFromLocalStorage(name);
							if (data === null || data === undefined) return null;
							const adopted = legacy(data);
							return { state: (adopted ?? data) as unknown, version: 0 };
						},
					}
				: lsStorage,
		}),
	);
}
