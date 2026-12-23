// Паспорт машины в MAIN_WIN (openspec/changes/add-machine-passport, design Р2).
//
// Собирает паспорт Rust (`crate::passport`), а запускает его отсюда, потому что две
// вещи знает только фронт:
//   - папку моделей whisper и рабочую папку (localStorage этого окна);
//   - занята ли машина: проверка стрима 10 секунд грузит кодировщик, и гонять её во
//     время задачи воркера или локальной обработки нельзя.
//
// Проверка стрима идёт, только если Rust сказал `streamNeeded` (итога нет или сменился
// ffmpeg / видеокарта / версия программы / версия проверки), и только в простое; занято —
// ждём, подписавшись на сторы занятости.

import type { Passport, RefreshInput } from '@/bindings';
import { folderPath_store, programPathPattern_store } from '@/Store/MainWin/pathPattern_store';
import { localFolders_stor } from '@/Store/MainWin/localFolders_store';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { useWorker_store } from '@/Store/Processing/useWorker_store';
import { commands, unwrap } from '@/Utils/specta';
import { tauriAPI } from '@/Utils/tauri-api';

let last: Passport | null = null;
let checking = false;
/** «Перепроверить» нажали, пока машина занята: прогнать проверку при первом простое. */
let forceWhenIdle = false;

function refreshInput(): RefreshInput {
	const folders = folderPath_store.getState().patternStore;
	const whisperDir = folders.find((e) => e.name === 'whisper')?.path?.[0]?.trim() || null;
	const ttsDir = folders.find((e) => e.name === 'tts')?.path?.[0]?.trim() || null;
	const workDir = localFolders_stor.getState().localFolder?.trim() || null;
	return { whisperDir, ttsDir, workDir };
}

/** Воркер держит задачу или идёт локальная обработка. */
export function machineBusy(): boolean {
	return useWorker_store.getState().isWorking || isScanningStore.getState().isScanning;
}

/**
 * Модели скачаны в папку программы, а настройка «whisper» пуста — вписать папку.
 *
 * Настройка живёт в localStorage окна, и у dev-сборки и собранной программы она своя:
 * модели скачали в одной — в другой путь пуст, и плагин транскрибации их не видит, хотя
 * они на диске. Правило то же, что у AE и Moho: заданную вручную папку (например, на другом
 * диске) не трогаем.
 */
async function connectDownloadedWhisperModels(): Promise<void> {
	const store = folderPath_store.getState();
	const entry = store.patternStore.find((e) => e.name === 'whisper');
	if (!entry || entry.path?.[0]?.trim()) return;
	try {
		// Настройка пуста — смотрим папку программы (туда качают, пока своей папки нет).
		const models = unwrap(await commands.depsListWhisperModels(null));
		if (!models.some((m) => m.downloaded)) return;
		const dir = unwrap(await commands.depsWhisperModelsDir());
		if (dir) store.updatePatternElementPath(entry.id, [dir]);
	} catch (e) {
		console.warn('[passport] папка моделей whisper:', e);
	}
}

async function connectDownloadedTtsModels(): Promise<void> {
	const store = folderPath_store.getState();
	const entry = store.patternStore.find((e) => e.name === 'tts');
	if (!entry || entry.path?.[0]?.trim()) return;
	try {
		const models = unwrap(await commands.depsListTtsModels(null));
		if (!models.some((m) => m.downloaded)) return;
		const dir = unwrap(await commands.depsTtsModelsDir());
		if (dir) store.updatePatternElementPath(entry.id, [dir]);
	} catch (e) {
		console.warn('[passport] папка моделей tts:', e);
	}
}

/** Собрать паспорт; если после этого нужна проверка стрима и машина свободна — запустить. */
async function refresh(): Promise<void> {
	try {
		last = unwrap(await commands.machinePassportRefresh(refreshInput()));
	} catch (e) {
		console.warn('[passport] сбор паспорта:', e);
		return;
	}
	void maybeCheckStream();
}

async function maybeCheckStream(): Promise<void> {
	if (checking || machineBusy()) return;
	const force = forceWhenIdle;
	if (!force && !last?.streamNeeded) return;
	checking = true;
	forceWhenIdle = false;
	try {
		last = unwrap(await commands.machinePassportStreamCheck(force));
	} catch (e) {
		console.warn('[passport] проверка стрима:', e);
	} finally {
		checking = false;
	}
}

/** «Перепроверить»: программы и железо заново, проверка стрима — сейчас или при первом простое. */
export async function recheckMachinePassport(): Promise<void> {
	forceWhenIdle = true;
	await refresh();
}

/** Запуск из MAIN_WIN после загрузки плагинов. Возвращает отписку. */
export function startMachinePassport(): () => void {
	const before = refreshInput();
	let whisperDir = before.whisperDir;
	let ttsDir = before.ttsDir;
	void connectDownloadedWhisperModels()
		.then(() => connectDownloadedTtsModels())
		.then(() => {
			const now = refreshInput();
			// Папку вписали — паспорт уже собирает подписка ниже; второй раз незачем.
			if (now.whisperDir === before.whisperDir && now.ttsDir === before.ttsDir) void refresh();
		});

	const unsubscribe = [
		// Подключили или сменили папку моделей whisper/tts — метка могла появиться.
		folderPath_store.subscribe(() => {
			const now = refreshInput();
			if (now.whisperDir === whisperDir && now.ttsDir === ttsDir) return;
			whisperDir = now.whisperDir;
			ttsDir = now.ttsDir;
			void refresh();
		}),
		// Машина освободилась — можно гонять отложенную проверку.
		useWorker_store.subscribe(() => void maybeCheckStream()),
		isScanningStore.subscribe(() => void maybeCheckStream()),
		// Паспорт вписал найденный AE или Moho в пустой путь — показать его в «Путях».
		tauriAPI.onProgramPathsChanged(() => {
			void programPathPattern_store.getState().loadFromTauri();
		}),
	];
	return () => unsubscribe.forEach((off) => off());
}
