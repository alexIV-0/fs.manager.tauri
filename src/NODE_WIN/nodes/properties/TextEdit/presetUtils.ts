import { nanoid } from 'nanoid';
import { PresetIndexItem } from './types';
import { joinPath } from '@/Utils/joinPath';
import { unwrap } from '@/Utils/specta';
import type { WindowHost } from '../host';

// Файлы — через `host.files` окна (nodes/properties/host.tsx): окно передаёт свой `host.files`.
type HostFiles = WindowHost['files'];

async function getIndexPath(files: HostFiles): Promise<string> {
	const dir = await files.presetsDir('textPresets');
	return joinPath(dir, 'index.json');
}

export async function loadIndex(files: HostFiles): Promise<PresetIndexItem[]> {
	const indexPath = await getIndexPath(files);
	const exists = unwrap(await files.check(indexPath, null));
	if (!exists) return [];
	try {
		const raw = unwrap(await files.read(indexPath));
		return JSON.parse(raw) as PresetIndexItem[];
	} catch {
		return [];
	}
}

export async function saveIndex(files: HostFiles, items: PresetIndexItem[]): Promise<void> {
	const indexPath = await getIndexPath(files);
	unwrap(await files.writeAtomic(indexPath, JSON.stringify(items, null, 2)));
}

export async function loadPresetText(files: HostFiles, id: string): Promise<string> {
	const dir = await files.presetsDir('textPresets');
	const filePath = joinPath(dir, `${id}.txt`);
	const exists = unwrap(await files.check(filePath, null));
	if (!exists) return '';
	return unwrap(await files.read(filePath));
}

export async function savePresetText(files: HostFiles, id: string, text: string): Promise<void> {
	const dir = await files.presetsDir('textPresets');
	const filePath = joinPath(dir, `${id}.txt`);
	unwrap(await files.writeAtomic(filePath, text));
}

export async function deletePresetFiles(files: HostFiles, id: string): Promise<void> {
	const dir = await files.presetsDir('textPresets');
	const filePath = joinPath(dir, `${id}.txt`);
	unwrap(await files.remove(filePath));
}

export function generateId(): string {
	return nanoid(8);
}
