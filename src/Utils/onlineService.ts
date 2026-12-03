// Переэкспорт: функции перенесены в kit/utils/onlineService.ts (move-plugins-to-v2,
// волна 5) — они чистые и нужны плагинам v2 (AI*), которым импорт из src/ запрещён.
// Тип http-параметра стал структурным (`AliveHttp`): настоящий PluginContext['http']
// ему удовлетворяет, а kit не импортирует src/ даже типами.
export { attemptsExhaustedError, ensureServiceAlive } from '../../kit/utils/onlineService';
export type { AliveHttp } from '../../kit/utils/onlineService';
