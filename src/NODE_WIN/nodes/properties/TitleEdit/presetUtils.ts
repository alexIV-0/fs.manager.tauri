// src/NODE_WIN/nodes/properties/TitleEdit/presetUtils.ts
//
// Файлы пресетов читаются и пишутся через `host.files` окна (nodes/properties/host.tsx):
// окно не зовёт программу само. Поэтому каждая функция получает `files` первым
// аргументом — его даёт вызывающий компонент из `useWindowHost()`.

import { TitlePresetItem, TitleSettings } from './types';
import { joinPath } from '@/Utils/joinPath';
import { unwrap } from '@/Utils/specta';
import { nanoid } from 'nanoid';
import type { WindowHost } from '../host';

type HostFiles = WindowHost['files'];

// ── Пути ─────────────────────────────────────────────────────────────────────

async function getIndexPath(files: HostFiles): Promise<string> {
	const dir = await files.presetsDir('titlePresets');
	return joinPath(dir, 'index.json');
}

async function getPresetDataPath(files: HostFiles, id: string): Promise<string> {
	const dir = await files.presetsDir('titlePresets');
	return joinPath(dir, `${id}.json`);
}

// ── Index (список пресетов) ───────────────────────────────────────────────────

export async function loadPresetIndex(files: HostFiles): Promise<TitlePresetItem[]> {
	const indexPath = await getIndexPath(files);
	const exists = unwrap(await files.check(indexPath, null));
	if (!exists) return [];

	try {
		const raw = unwrap(await files.read(indexPath));
		return JSON.parse(raw) as TitlePresetItem[];
	} catch {
		return [];
	}
}

export async function savePresetIndex(files: HostFiles, items: TitlePresetItem[]): Promise<void> {
	const indexPath = await getIndexPath(files);
	unwrap(await files.writeAtomic(indexPath, JSON.stringify(items, null, 2)));
}

// ── Данные пресета ────────────────────────────────────────────────────────────

export async function loadPresetData(files: HostFiles, id: string): Promise<TitleSettings | null> {
	const dataPath = await getPresetDataPath(files, id);
	const exists = unwrap(await files.check(dataPath, null));
	if (!exists) return null;

	try {
		const raw = unwrap(await files.read(dataPath));
		return JSON.parse(raw) as TitleSettings;
	} catch {
		return null;
	}
}

export async function savePresetData(files: HostFiles, id: string, settings: TitleSettings): Promise<void> {
	const dataPath = await getPresetDataPath(files, id);
	unwrap(await files.writeAtomic(dataPath, JSON.stringify(settings, null, 2)));
}

// ── Удаление ──────────────────────────────────────────────────────────────────

export async function deletePreset(files: HostFiles, id: string): Promise<void> {
	const dataPath = await getPresetDataPath(files, id);
	unwrap(await files.remove(dataPath));
}

// ── Сохранение нового пресета ─────────────────────────────────────────────────

export async function saveNewPreset(
	files: HostFiles,
	name: string,
	description: string,
	settings: TitleSettings,
	previewBase64: string,
): Promise<TitlePresetItem> {
	const id = generateId();

	const newItem: TitlePresetItem = {
		id,
		name,
		description,
		preview: previewBase64,
	};

	// Сохраняем данные настроек
	await savePresetData(files, id, settings);

	// Обновляем индекс
	const index = await loadPresetIndex(files);
	await savePresetIndex(files, [...index, newItem]);

	return newItem;
}

// ── Обновление существующего пресета ─────────────────────────────────────────

export async function updatePreset(
	files: HostFiles,
	id: string,
	name: string,
	description: string,
	settings: TitleSettings,
	previewBase64: string,
): Promise<void> {
	// Обновляем данные
	await savePresetData(files, id, settings);

	// Обновляем запись в индексе
	const index = await loadPresetIndex(files);
	const updated = index.map((item) => (item.id === id ? { ...item, name, description, preview: previewBase64 } : item));
	await savePresetIndex(files, updated);
}

// ── Генерация превью из canvas ────────────────────────────────────────────────

export function generatePreviewFromCanvas(canvas: HTMLCanvasElement, maxWidth = 200, maxHeight = 120): string {
	// Создаём маленький canvas для превью
	const previewCanvas = document.createElement('canvas');
	previewCanvas.width = maxWidth;
	previewCanvas.height = maxHeight;

	const ctx = previewCanvas.getContext('2d');
	if (!ctx) return '';

	// Рисуем оригинальный canvas масштабированным
	ctx.drawImage(canvas, 0, 0, maxWidth, maxHeight);

	return previewCanvas.toDataURL('image/png');
}

// ── Утилиты ───────────────────────────────────────────────────────────────────

function generateId(): string {
	return `title_${Date.now()}_${nanoid(5)}`;
}
