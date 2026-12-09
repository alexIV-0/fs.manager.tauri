// Vite для живого локального прогона каталога плагинов
// (`npx tauri dev --config src-tauri/tauri.local-catalog.conf.json`).
//
// Отличия от vite.config.ts — только два:
//   - порт 1430: 1420 может быть занят dev-сервером основной копии программы;
//   - своя папка кеша оптимизатора. node_modules рабочей копии — ссылка на общий, а
//     Vite при старте из другого корня видит другой хеш конфига и СТИРАЕТ общий
//     node_modules/.vite — dev-сервер основной копии ломается на следующей перезагрузке.
// Папку кеша можно задать YUVER_VITE_CACHE_DIR; по умолчанию — во временной папке.
//
// Запуск — с `--configLoader runner`: загрузчик по умолчанию ('bundle') пишет
// временный файл в node_modules/.vite-temp, то есть тоже в общий node_modules.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type UserConfig, type UserConfigExport } from 'vite';

// vite.config.ts пользуется __dirname — его подставляет только загрузчик 'bundle'.
// Импорт — на верхнем уровне: загрузчик 'runner' закрывается сразу после загрузки
// этого модуля, и динамический импорт внутри функции конфига уже не сработал бы.
const globals = globalThis as { __dirname?: string };
globals.__dirname ??= path.dirname(fileURLToPath(import.meta.url));
const base = (await import('./vite.config')).default as UserConfigExport;

export default defineConfig(async (env) => {
	const resolved: UserConfig = typeof base === 'function' ? await base(env) : await base;
	return mergeConfig(resolved, {
		cacheDir: process.env.YUVER_VITE_CACHE_DIR || path.join(os.tmpdir(), 'ffw-vite-local-catalog'),
		server: { port: 1430, strictPort: true },
	});
});
