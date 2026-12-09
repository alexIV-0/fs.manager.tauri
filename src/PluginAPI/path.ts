// Полифил node:path для renderer'а. Чистая реализация переехала в kit, чтобы тот же
// код был доступен плагинам v2 без импорта из src. Старое место сохраняет API v1.
export * from '../../kit/utils/path';
import path from '../../kit/utils/path';
export default path;
