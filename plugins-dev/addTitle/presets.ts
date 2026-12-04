// Пресеты addTitle 0.2 через узкий host.presets. Пути и индекс прежние:
// titlePresets/index.json + titlePresets/<id>.json, запись атомарна на стороне host.

import type { PluginWindowHost } from '../../kit/plugin/contract';
import type { TitleSettings } from '../../kit/media/titleAss';

export interface TitlePresetItem {
	id: string;
	name: string;
	description: string;
	preview: string;
}

export type PresetHost = PluginWindowHost['presets'];
const KIND = 'titlePresets';

export async function loadPresetIndex(host: PresetHost): Promise<TitlePresetItem[]> {
	const items = await host.list(KIND);
	return items.filter((item): item is TitlePresetItem => {
		if (!item || typeof item !== 'object') return false;
		const value = item as Record<string, unknown>;
		return typeof value.id === 'string' && typeof value.name === 'string';
	}).map((item) => ({
		id: item.id,
		name: item.name,
		description: typeof item.description === 'string' ? item.description : '',
		preview: typeof item.preview === 'string' ? item.preview : '',
	}));
}

export async function savePresetIndex(host: PresetHost, items: TitlePresetItem[]): Promise<boolean> {
	return host.write(KIND, 'index', JSON.stringify(items, null, 2));
}

export async function loadPresetData(host: PresetHost, id: string): Promise<TitleSettings | null> {
	try {
		const raw = await host.read(KIND, id);
		return raw === null ? null : JSON.parse(raw) as TitleSettings;
	} catch {
		return null;
	}
}

export async function savePresetData(host: PresetHost, id: string, settings: TitleSettings): Promise<boolean> {
	return host.write(KIND, id, JSON.stringify(settings, null, 2));
}

export async function deletePreset(host: PresetHost, id: string): Promise<boolean> {
	return host.remove(KIND, id);
}

function generateId(): string {
	const random = Math.random().toString(36).slice(2, 7).padEnd(5, '0');
	return `title_${Date.now()}_${random}`;
}

export async function saveNewPreset(
	host: PresetHost,
	name: string,
	description: string,
	settings: TitleSettings,
	previewBase64: string,
): Promise<TitlePresetItem> {
	const item: TitlePresetItem = { id: generateId(), name, description, preview: previewBase64 };
	if (!(await savePresetData(host, item.id, settings))) throw new Error('Не удалось записать пресет титров');
	const index = await loadPresetIndex(host);
	if (!(await savePresetIndex(host, [...index, item]))) throw new Error('Не удалось обновить индекс пресетов титров');
	return item;
}

export async function updatePreset(
	host: PresetHost,
	id: string,
	name: string,
	description: string,
	settings: TitleSettings,
	previewBase64: string,
): Promise<void> {
	if (!(await savePresetData(host, id, settings))) throw new Error('Не удалось записать пресет титров');
	const index = await loadPresetIndex(host);
	const updated = index.map((item) => item.id === id ? { ...item, name, description, preview: previewBase64 } : item);
	if (!(await savePresetIndex(host, updated))) throw new Error('Не удалось обновить индекс пресетов титров');
}

export function generatePreviewFromCanvas(canvas: HTMLCanvasElement, maxWidth = 200, maxHeight = 120): string {
	const previewCanvas = document.createElement('canvas');
	previewCanvas.width = maxWidth;
	previewCanvas.height = maxHeight;
	const ctx = previewCanvas.getContext('2d');
	if (!ctx) return '';
	ctx.drawImage(canvas, 0, 0, maxWidth, maxHeight);
	return previewCanvas.toDataURL('image/png');
}
