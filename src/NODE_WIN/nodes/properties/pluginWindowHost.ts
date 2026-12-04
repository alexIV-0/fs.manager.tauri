// Узкий переносимый host поверх nodeWinHost. Здесь нет React и IPC: компонент передаёт
// уже прочитанные хуками projectPath/fileTypes и существующие команды как зависимости.
// Благодаря этому безопасность temp/presets проверяется на моках без Tauri и медиа.

import type { PluginWindowHost, WindowFont, WindowHardware, WindowMedia } from '@kit/plugin/contract';
import type { PatternElement } from '@/Store/MainWin/pathPattern_store';
import { basename, isAbsolute, join, normalize, relative } from '@/Utils/path';
import type { WindowHost } from './host';

export type PluginWindowServices = Pick<
	PluginWindowHost,
	'fonts' | 'media' | 'fileKinds' | 'hardware' | 'fontFiles' | 'temp' | 'presets'
>;

export type MachineWindowHostOptions = {
	node: WindowHost;
	getProjectPath: () => string;
	getFileTypes: () => PatternElement[];
	/** Общая ensureHwCaps: она переиспользует состояние и inflight прежней пробы. */
	loadHardware: () => Promise<WindowHardware | null>;
	/** Путь подключённого входа (для media.input, без постера). */
	getInputPath: (port: string) => string | null;
	/** Существующий commands.selectFolders; в широком WindowHost его исторически нет. */
	pickDirectory: (options: { multiSelect?: boolean } | null) => ReturnType<WindowHost['files']['pick']>;
};

export type MachineWindowHostInstance = {
	host: PluginWindowServices;
	/** Закрывает экземпляр, ждёт начатые temp-записи и удаляет только их файлы. */
	dispose: () => Promise<void>;
};

let instanceSeq = 0;

function fontOf(font: { name: string; path?: string }): WindowFont {
	return { family: font.name, name: font.name, ...(font.path ? { path: font.path } : {}) };
}

function normalizedFontName(name: string): string {
	return name.toLowerCase().replace(/[-_ ]/g, '');
}

function fontFamilyFromPath(path: string): string {
	const name = basename(path);
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

function validTempName(name: string): boolean {
	return Boolean(
		name &&
		name !== '.' &&
		name !== '..' &&
		name === basename(name) &&
		!name.includes('/') &&
		!name.includes('\\') &&
		!name.includes('\0') &&
		!isAbsolute(name),
	);
}

function validPresetKind(kind: string): kind is 'titlePresets' | 'textPresets' {
	return kind === 'titlePresets' || kind === 'textPresets';
}

function validPresetId(id: string): boolean {
	return /^[A-Za-z0-9_-]+$/.test(id);
}

/** Только переносимые сервисы; frame/inputUrl/probe остаются в React-адаптере. */
export function createMachineWindowHost(options: MachineWindowHostOptions): MachineWindowHostInstance {
	const { node } = options;
	const ownedTemp = new Set<string>();
	const pendingTemp = new Set<Promise<unknown>>();
	const instanceName = `ffw-window-${Date.now().toString(36)}-${++instanceSeq}`;
	let closed = false;
	let disposePromise: Promise<void> | null = null;

	const safeUrl = (path: string): string | null => {
		if (!path) return null;
		try {
			return node.files.url(path);
		} catch {
			return null;
		}
	};

	/**
	 * Путь для сохранения в настройках, как у прежних ручных превью 0.1: внутри проекта —
	 * относительный, вне проекта — абсолютный. Считается от ЗАПРОШЕННОГО пути, а не от
	 * результата ensureLocal: локальная копия облачного файла может лежать в другом корне.
	 */
	const storedPathOf = (requested: string): string => {
		try {
			if (!isAbsolute(requested)) return normalize(requested);
			const projectPath = options.getProjectPath();
			if (!projectPath) return requested;
			const rel = relative(normalize(projectPath), normalize(requested));
			if (!rel) return basename(requested);
			return !rel.startsWith('..') && !isAbsolute(rel) ? rel : requested;
		} catch {
			return requested;
		}
	};

	const mediaOf = (local: string, requested: string = local): WindowMedia => {
		return { path: local, name: basename(local), url: safeUrl(local), storedPath: storedPathOf(requested) };
	};

	/** ensureLocal идёт до check: в каталоге облачного проекта байтов на диске ещё может не быть. */
	const localMediaPath = async (path: string): Promise<string | null> => {
		if (!path) return null;
		try {
			const projectPath = options.getProjectPath();
			const absolute = isAbsolute(path) ? path : projectPath ? normalize(join(projectPath, path)) : '';
			if (!absolute) return null;
			const local = await node.files.ensureLocal(absolute);
			if (!local) return null;
			const checked = await node.files.check(local, null);
			return checked.status === 'ok' && checked.data ? checked.data : null;
		} catch {
			return null;
		}
	};

	const removeOwnedTemp = async (path: string): Promise<void> => {
		if (!ownedTemp.has(path)) return;
		try {
			const result = await node.files.remove(path);
			if (result.status === 'ok') ownedTemp.delete(path);
		} catch {
			// Оставляем путь в ownedTemp: повторный dispose сможет попробовать ещё раз.
		}
	};

	const presetPath = async (kind: string, id: string): Promise<string | null> => {
		if (!validPresetKind(kind) || !validPresetId(id)) return null;
		// `index` у обоих видов — прежний index.json, а не textPresets/index.txt.
		const extension = id === 'index' || kind === 'titlePresets' ? '.json' : '.txt';
		const dir = await node.files.presetsDir(kind);
		return join(dir, `${id}${extension}`);
	};

	const readPreset = async (kind: string, id: string): Promise<string | null> => {
		try {
			const filePath = await presetPath(kind, id);
			if (!filePath) return null;
			const exists = await node.files.check(filePath, null);
			if (exists.status !== 'ok' || !exists.data) return null;
			const result = await node.files.read(filePath);
			return result.status === 'ok' ? result.data : null;
		} catch {
			return null;
		}
	};

	const host: PluginWindowServices = {
		media: {
			pick: async (opts) => {
				try {
					const result = opts.directory
						? await options.pickDirectory({ multiSelect: Boolean(opts.multiple) })
						: await node.files.pick({
								multiSelect: Boolean(opts.multiple),
								...(opts.extensions?.length
									? {
											filters: [{
												name: 'Файлы',
												extensions: opts.extensions.map((ext) => ext.trim().toLowerCase().replace(/^\.+/, '')).filter(Boolean),
											}],
										}
									: {}),
							});
					if (result.status !== 'ok') return [];
					if (opts.directory) {
						return result.data.filter(Boolean).map((path) => ({ path, name: basename(path), url: null }));
					}
					const picked = await Promise.all(
						result.data.filter(Boolean).map(async (path) => {
							const local = await localMediaPath(path);
							return local ? mediaOf(local, path) : null;
						}),
					);
					return picked.filter((item): item is WindowMedia => item !== null);
				} catch {
					return [];
				}
			},
			/** Исходный файл подключённого входа: без mediaPreview-постера, как former host.files.url. */
			input: async (port) => {
				const path = options.getInputPath(port);
				if (!path) return null;
				// Вход — путь графа; ensureLocal на всякий случай, как у resolve.
				const local = (await localMediaPath(path)) ?? path;
				return mediaOf(local, path);
			},
			resolve: async (path) => {
				const local = await localMediaPath(path);
				return local ? mediaOf(local, path) : null;
			},
			url: async (path) => safeUrl(path),
			audio: async (opts) => {
				const path = await localMediaPath(opts.path);
				if (!path) return null;
				try {
					const result = await node.preview.renderAudio({
						path,
						start: opts.start,
						duration: opts.duration,
						filter: opts.filter ?? '',
					});
					return result.status === 'ok' ? safeUrl(result.data.path) : null;
				} catch {
					return null;
				}
			},
		},
		fileKinds: async () => {
			const out: Record<string, string[]> = {};
			try {
				for (const item of options.getFileTypes()) {
					const extensions = new Set<string>();
					for (const raw of item.path ?? []) {
						if (typeof raw !== 'string') continue;
						const ext = raw.trim().toLowerCase().replace(/^\.+/, '');
						if (ext) extensions.add(ext);
					}
					out[item.name] = [...extensions];
				}
			} catch {
				return {};
			}
			return out;
		},
		hardware: async () => {
			try {
				return await options.loadHardware();
			} catch {
				return null;
			}
		},
		fonts: async () => {
			let own: { name: string; path: string }[] = [];
			let system: { name: string; path: string }[] = [];
			try {
				own = await node.fonts.projectList(options.getProjectPath());
			} catch {}
			try {
				const result = await node.fonts.systemList();
				if (result.status === 'ok') system = result.data;
			} catch {}
			const seen = new Set<string>();
			const out: WindowFont[] = [];
			// Проектные идут первыми и перебивают системных тёзок, как при исполнении ноды.
			for (const font of [...own, ...system]) {
				const key = normalizedFontName(font.name);
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(fontOf(font));
			}
			return out;
		},
		fontFiles: {
			load: async (path) => {
				if (!path) return null;
				try {
					const local = await node.files.ensureLocal(path);
					const result = await node.fonts.load(local);
					if (result.status !== 'ok' || !result.data) return null;
					return { family: fontFamilyFromPath(local), url: result.data };
				} catch {
					return null;
				}
			},
			ensureInProject: async (name) => {
				if (!name) return null;
				try {
					const font = await node.fonts.ensureInProject(options.getProjectPath(), name);
					return font ? fontOf(font) : null;
				} catch {
					return null;
				}
			},
			stashInProject: async (names) => {
				try {
					await node.fonts.stashInProject(options.getProjectPath(), names);
					return true;
				} catch {
					return false;
				}
			},
		},
		temp: {
			writeText: (name, content) => {
				if (closed || !validTempName(name)) return Promise.resolve(null);
				const operation = (async () => {
					try {
						const tmp = await node.files.tmpDir();
						const filePath = join(join(tmp, instanceName), name);
						const result = await node.files.writeAtomic(filePath, content);
						if (result.status !== 'ok') return null;
						ownedTemp.add(filePath);
						return filePath;
					} catch {
						return null;
					}
				})();
				pendingTemp.add(operation);
				return operation.finally(() => pendingTemp.delete(operation));
			},
			remove: removeOwnedTemp,
		},
		presets: {
			list: async (kind) => {
				const raw = await readPreset(kind, 'index');
				if (raw === null) return [];
				try {
					const parsed: unknown = JSON.parse(raw);
					return Array.isArray(parsed) ? parsed : [];
				} catch {
					return [];
				}
			},
			read: readPreset,
			write: async (kind, id, content) => {
				try {
					const filePath = await presetPath(kind, id);
					if (!filePath) return false;
					const result = await node.files.writeAtomic(filePath, content);
					return result.status === 'ok';
				} catch {
					return false;
				}
			},
			remove: async (kind, id) => {
				try {
					const filePath = await presetPath(kind, id);
					if (!filePath) return false;
					const result = await node.files.remove(filePath);
					return result.status === 'ok' && result.data;
				} catch {
					return false;
				}
			},
		},
	};

	const dispose = (): Promise<void> => {
		if (disposePromise) return disposePromise;
		closed = true;
		disposePromise = (async () => {
			// Запись, начатая до закрытия, ещё может добавить свой путь в ownedTemp.
			await Promise.allSettled([...pendingTemp]);
			await Promise.all([...ownedTemp].map(removeOwnedTemp));
		})();
		return disposePromise.finally(() => {
			disposePromise = null;
		});
	};

	return { host, dispose };
}
