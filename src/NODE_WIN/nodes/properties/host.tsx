/**
 * `host` окна настроек — всё, что окно (`*Edit`) берёт у программы, одним объектом.
 *
 * Зачем (openspec/changes/move-node-win-to-tailwind, design §4): окно не зовёт `commands.*`
 * и сторы напрямую, только `host`. Тогда окно потом переносится в плагин (`window.tsx`,
 * openspec/changes/add-portable-plugins) переносом файла: на сайте `host` даст сайт.
 *
 * Здесь — реализация NODE_WIN: тонкие обёртки над нынешними вызовами, без новой логики.
 * Набор шире договора окна в add-portable-plugins (там пока renderFrame/listFonts/probe) —
 * это то, что окнам реально нужно (собрано при переписывании окон); договор поправляется по этому списку.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { usePathStore } from '@/Store/Node/usePathStore';
import { typeOfFile_store, pathPattern_store, type PatternElement } from '@/Store/MainWin/pathPattern_store';
import {
	commands,
	type Result,
	type SelectFilesOptions,
	type JsonValue,
	type PreviewRenderSpec,
	type PreviewFrameResult,
	type PreviewAudioSpec,
	type PreviewAudioResult,
	type FontInfo,
} from '@/bindings';
import { ffmpeg as hostFfmpeg, type VideoFileInfo } from '@/PluginAPI/host';
import { toFileUrl } from '@/Utils/mediaUtils';
import { ensureLocal } from '@/Utils/storageSeam';
import { listProjectFonts, ensureProjectFont, stashFontsInProject, type ProjectFont } from '@/Utils/projectFonts';
import { getPresetsDir } from '@/NODE_WIN/utils/getPresetDir';
import { usePreviewCache } from './usePreviewCache';

export type WindowHost = {
	/** Папка текущего проекта (пусто — граф ещё не привязан к проекту). */
	useProjectPath: () => string;
	/** Словарь типов файлов (расширения по типам) — из общих словарей. */
	useFileTypes: () => PatternElement[];
	/** Маски путей — из общих словарей. */
	usePathPatterns: () => PatternElement[];
	/** Кадр превью и состояние ячеек таймлайна (на машине — `preview_render_frame`). */
	usePreview: typeof usePreviewCache;
	/** Разовый рендер — когда очередь по ячейкам `usePreview` не подходит (точный кадр, кусок звука). */
	preview: {
		renderFrame: (spec: PreviewRenderSpec) => Promise<Result<PreviewFrameResult, string>>;
		renderAudio: (spec: PreviewAudioSpec) => Promise<Result<PreviewAudioResult, string>>;
	};
	files: {
		/** Проверить путь (и имя внутри него); ответ — найденный путь или ошибка. */
		check: (path: string, name: string | null) => Promise<Result<string, string>>;
		/** Ссылка на превью медиафайла для показа в окне. */
		mediaPreview: (filePath: string) => Promise<Result<string, string>>;
		/** Выбор файлов в системном окне. */
		pick: (options: SelectFilesOptions | null) => Promise<Result<string[], string>>;
		read: (filePath: string) => Promise<Result<string, string>>;
		write: (filePath: string, content: string) => Promise<Result<JsonValue, string>>;
		writeAtomic: (filePath: string, content: string) => Promise<Result<JsonValue, string>>;
		remove: (itemPath: string) => Promise<Result<boolean, string>>;
		tmpDir: () => Promise<string>;
		/** Сведения о файле: стороны кадра с учётом поворота, длительность, потоки. */
		probe: (filePath: string) => Promise<VideoFileInfo>;
		/** Ссылка, которую можно отдать <img>/<video>. */
		url: (filePath: string) => string;
		/** Докачать файл из облака, если он есть только в каталоге; ответ — локальный путь. */
		ensureLocal: (filePath: string) => Promise<string>;
		/** Папка пресетов окна (`textPresets`, `titlePresets`). */
		presetsDir: (kind: string) => Promise<string>;
	};
	fonts: {
		/** Подгрузить файл шрифта для показа; ответ — имя семейства или null. */
		load: (fontPath: string) => Promise<Result<string | null, string>>;
		/** Шрифты, установленные в системе. */
		systemList: () => Promise<Result<FontInfo[], string>>;
		/** Шрифты в папке проекта (`options/fonts`). */
		projectList: (projectPath: string) => Promise<ProjectFont[]>;
		/** Найти шрифт в проекте, а нет — скопировать туда из системы; null — не нашёлся. */
		ensureInProject: (projectPath: string, fontName: string) => Promise<ProjectFont | null>;
		/** Положить в проект шрифты, которые использует окно (при сохранении). */
		stashInProject: (projectPath: string, fontNames: string[]) => Promise<void>;
	};
};

/** Реализация NODE_WIN: те же вызовы, что окна делали сами. */
export const nodeWinHost: WindowHost = {
	useProjectPath: () => usePathStore((s) => s.path),
	useFileTypes: () => typeOfFile_store((s) => s.patternStore),
	usePathPatterns: () => pathPattern_store((s) => s.patternStore),
	usePreview: usePreviewCache,
	preview: {
		renderFrame: (spec) => commands.previewRenderFrame(spec),
		renderAudio: (spec) => commands.previewRenderAudio(spec),
	},
	files: {
		check: (path, name) => commands.checkFilePath(path, name),
		mediaPreview: (filePath) => commands.readMediaPreview(filePath),
		pick: (options) => commands.selectFiles(options),
		read: (filePath) => commands.readFileSync(filePath),
		write: (filePath, content) => commands.writeFile(filePath, content),
		writeAtomic: (filePath, content) => commands.writeFileAtomic(filePath, content),
		remove: (itemPath) => commands.deleteItem(itemPath),
		tmpDir: () => commands.osTmpdir(),
		probe: (filePath) => hostFfmpeg.getInfo(filePath),
		url: (filePath) => toFileUrl(filePath),
		ensureLocal: (filePath) => ensureLocal(filePath),
		presetsDir: (kind) => getPresetsDir(kind),
	},
	fonts: {
		load: (fontPath) => commands.fontsLoadOne(fontPath),
		systemList: () => commands.fontsGetList(),
		projectList: (projectPath) => listProjectFonts(projectPath),
		ensureInProject: (projectPath, fontName) => ensureProjectFont(projectPath, fontName),
		stashInProject: (projectPath, fontNames) => stashFontsInProject(projectPath, fontNames),
	},
};

const WindowHostContext = createContext<WindowHost>(nodeWinHost);

/** Обёртка для чужого хозяина (сайт, тесты). В NODE_WIN не нужна: по умолчанию — nodeWinHost. */
export function WindowHostProvider({ host, children }: { host: WindowHost; children: ReactNode }) {
	return <WindowHostContext.Provider value={host}>{children}</WindowHostContext.Provider>;
}

export function useWindowHost(): WindowHost {
	return useContext(WindowHostContext);
}
