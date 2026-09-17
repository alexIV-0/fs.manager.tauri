import type { ProcessingItemGroup, StepInfo } from './types';
import { formatClock } from '@/Utils/format';

// Сколько завершённых item'ов держим во вкладке «Текущие» (RAM). Должно совпадать с
// HOT_BUFFER_FINISHED_LIMIT на Rust-стороне. Старые завершённые остаются в «Архиве» (на диске).
export const LIVE_FINISHED_LIMIT = 40;

export const LEVEL_COLOR: Record<string, string> = {
	info: '#58a6ff',
	warn: '#d29922',
	error: '#f85149',
	debug: '#8b949e',
};

export const STEP_COLOR: Record<StepInfo['status'], string> = {
	queued: '#555',
	running: LEVEL_COLOR.warn,
	done: '#3fb950',
	error: LEVEL_COLOR.error,
};

export function fmtCost(n: number): string {
	if (!Number.isFinite(n)) return '';
	if (n <= 0) return '$0';
	return n < 1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;
}

// Было своей реализацией на латинице (`1.5 MB`) и БЕЗ гигабайтов вовсе: архив на
// 3 ГБ показывался как «3072.0 MB». Теперь формат общий с остальными окнами.
export { humanSize as fmtBytes } from '@/Utils/format';

export function fmtTime(iso: string) {
	return new Date(iso).toLocaleTimeString('ru-RU', { hour12: false });
}

export function elapsed(startIso: string, endIso?: string): string {
	const ms = (endIso ? new Date(endIso) : new Date()).getTime() - new Date(startIso).getTime();
	return formatClock(ms);
}

export function progress(steps: StepInfo[]): number {
	if (steps.length === 0) return 0;
	return Math.round((steps.filter((s) => s.status === 'done' || s.status === 'error').length / steps.length) * 100);
}

// Рекурсивный поиск шага по stepId (steps + subSteps loop'ов).
export function findStepDeep(steps: StepInfo[], stepId: string): StepInfo | undefined {
	for (const s of steps) {
		if (s.stepId === stepId) return s;
		if (s.subSteps && s.subSteps.length > 0) {
			const found = findStepDeep(s.subSteps, stepId);
			if (found) return found;
		}
	}
	return undefined;
}

// Суммирует реальное время выполнения шагов (pool wait не учитывается,
// т.к. node:start отправляется только ПОСЛЕ acquirePool).
export function sumStepMs(steps: StepInfo[]): number {
	const now = Date.now();
	let total = 0;
	for (const step of steps) {
		if (!step.startTime) continue;
		const start = new Date(step.startTime).getTime();
		const end = step.endTime ? new Date(step.endTime).getTime() : now;
		if (end > start) total += end - start;
	}
	return total;
}

// `elapsed` и `msToElapsed` были двумя дословно одинаковыми телами в ОДНОМ файле —
// отличался только способ получить миллисекунды. Теперь отличие только в этом и есть.
export const msToElapsed = formatClock;

// В архиве group.errorCount/warnCount=0 (Rust пишет в файл то, что было на item-start, и не
// инкрементит счётчики на log-событиях). Восстанавливаем по тому, что точно сохраняется:
// status шагов + сами error/warn-записи в step.logs/itemLogs.
export function effectiveCounts(group: ProcessingItemGroup): { errors: number; warns: number } {
	let errs = 0;
	let warns = 0;
	const visit = (s: StepInfo) => {
		if (s.status === 'error') errs++;
		for (const l of s.logs) {
			if (l.level === 'error') errs++;
			else if (l.level === 'warn') warns++;
		}
		if (s.subSteps) for (const sub of s.subSteps) visit(sub);
	};
	for (const s of group.steps) visit(s);
	for (const l of group.itemLogs ?? []) {
		if (l.level === 'error') errs++;
		else if (l.level === 'warn') warns++;
	}
	return {
		errors: Math.max(group.errorCount ?? 0, errs),
		warns: Math.max(group.warnCount ?? 0, warns),
	};
}

export function groupByHierarchy(list: ProcessingItemGroup[]): Map<string, Map<string, ProcessingItemGroup[]>> {
	const result = new Map<string, Map<string, ProcessingItemGroup[]>>();
	for (const g of list) {
		const mf = g.mainFolderName || '—';
		const proj = g.projectName || '—';
		if (!result.has(mf)) result.set(mf, new Map());
		const projects = result.get(mf)!;
		if (!projects.has(proj)) projects.set(proj, []);
		projects.get(proj)!.push(g);
	}
	return result;
}

export const LEVELS = [
	{ key: 'info', label: 'Info', color: LEVEL_COLOR.info },
	{ key: 'warn', label: 'Warn', color: LEVEL_COLOR.warn },
	{ key: 'error', label: 'Error', color: LEVEL_COLOR.error },
	{ key: 'debug', label: 'Debug', color: LEVEL_COLOR.debug },
] as const;
