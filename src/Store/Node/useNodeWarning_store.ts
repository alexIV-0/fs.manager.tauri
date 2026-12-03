import { create } from 'zustand';

/**
 * Предупреждение редактора нод — короткое сообщение в модалке.
 *
 * Заведено под отказ вставить ноду-одиночку (`utils/singletonGuard.ts`): раньше
 * такой отказ уходил в `console.warn`, и снаружи это выглядело как «перетащил ноду,
 * а она не появилась» — без единого слова о причине.
 *
 * Стор, а не локальное состояние хука: отказ происходит в двух разных местах
 * (`useDragAndDrop`, `useQuickAdd`), а модалка должна быть одна и висеть выше них.
 *
 * НЕ персистентный: предупреждение живёт до закрытия и переживать перезапуск окна
 * ему незачем.
 */
type NodeWarningState = {
	/** Текст открытого предупреждения. `null` — модалки нет. */
	message: string | null;
	/** Заголовок модалки; без него — «Нода не добавлена» (первый и самый частый случай). */
	title: string | null;
	showWarning: (message: string, title?: string) => void;
	closeWarning: () => void;
};

export const useNodeWarning_store = create<NodeWarningState>((set) => ({
	message: null,
	title: null,
	showWarning: (message, title) => set({ message, title: title ?? null }),
	closeWarning: () => set({ message: null, title: null }),
}));
