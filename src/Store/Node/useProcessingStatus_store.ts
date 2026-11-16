import { create } from 'zustand';

export type NodeProcessingStatus = 'idle' | 'running' | 'done' | 'error';

interface ProcessingEvent {
	nodeId: string;
	status: NodeProcessingStatus;
	message?: string;
}

export interface NodeOutputEntry {
	output: unknown;
	time: number;
	/** Подпись ноды (`nodeSignature.ts`) — только у результатов тестового запуска.
	 *  Совпадает с текущей → результат свежий, его можно брать без пересчёта. */
	sig?: string;
}

const TEST_ITEM_KEY = 'nodeTestItem';

// Переживает перезапуск окна. Ключ — id ноды (уникален в пределах флоу), храним последние N.
const OUTPUTS_KEY = 'nodeOutputs';
const OUTPUTS_MAX = 200;

function loadOutputs(): Record<string, NodeOutputEntry> {
	try {
		return JSON.parse(localStorage.getItem(OUTPUTS_KEY) ?? '{}') ?? {};
	} catch {
		return {};
	}
}

function saveOutputs(all: Record<string, NodeOutputEntry>): Record<string, NodeOutputEntry> {
	const entries = Object.entries(all).sort((a, b) => b[1].time - a[1].time).slice(0, OUTPUTS_MAX);
	const trimmed = Object.fromEntries(entries);
	try {
		localStorage.setItem(OUTPUTS_KEY, JSON.stringify(trimmed));
	} catch {
		// Переполнение localStorage не должно ломать обработку — превью просто не переживёт перезапуск.
	}
	return trimmed;
}

interface ProcessingStatusState {
	// id ноды которая сейчас выполняется (null = нет активной)
	activeNodeId: string | null;
	// статус по каждой ноде: nodeId → status
	nodeStatuses: Record<string, NodeProcessingStatus>;
	// текст статус-бара
	statusText: string;
	// идёт ли обработка
	isRunning: boolean;
	// Последний выход каждой ноды (из `node:done`) — его показывает нода Preview.
	// `resetAll` не чистит: результат должен оставаться видимым после прогона.
	nodeOutputs: Record<string, NodeOutputEntry>;

	/** Файл из IN, на котором шёл последний тестовый запуск (ключ по папке проекта). */
	testItems: Record<string, string>;

	setNodeOutput: (nodeId: string, output: unknown, sig?: string) => void;
	setTestItem: (projectPath: string, item: string) => void;
	setActiveNode: (nodeId: string | null) => void;
	setNodeStatus: (nodeId: string, status: NodeProcessingStatus, message?: string) => void;
	setStatusText: (text: string) => void;
	setIsRunning: (value: boolean) => void;
	resetAll: () => void;
}

export const useProcessingStatus_store = create<ProcessingStatusState>((set) => ({
	activeNodeId: null,
	nodeStatuses: {},
	statusText: '',
	isRunning: false,
	nodeOutputs: loadOutputs(),

	testItems: (() => {
		try {
			return JSON.parse(localStorage.getItem(TEST_ITEM_KEY) ?? '{}') ?? {};
		} catch {
			return {};
		}
	})(),

	setNodeOutput: (nodeId, output, sig) =>
		set((state) => ({ nodeOutputs: saveOutputs({ ...state.nodeOutputs, [nodeId]: { output, time: Date.now(), sig } }) })),

	setTestItem: (projectPath, item) =>
		set((state) => {
			const testItems = { ...state.testItems, [projectPath]: item };
			try {
				localStorage.setItem(TEST_ITEM_KEY, JSON.stringify(testItems));
			} catch {
				// не критично
			}
			return { testItems };
		}),

	setActiveNode: (nodeId) => set({ activeNodeId: nodeId }),

	setNodeStatus: (nodeId, status, message) =>
		set((state) => ({
			nodeStatuses: {
				...state.nodeStatuses,
				[nodeId]: status,
			},
			statusText: message ?? state.statusText,
		})),

	setStatusText: (text) => set({ statusText: text }),

	setIsRunning: (value) => set({ isRunning: value }),

	resetAll: () =>
		set({
			activeNodeId: null,
			nodeStatuses: {},
			statusText: '',
			isRunning: false,
		}),
}));
