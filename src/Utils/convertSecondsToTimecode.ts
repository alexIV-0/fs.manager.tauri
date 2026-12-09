// Перенесено в kit/utils/timecode.ts (add-plugin-catalog, решение 2): там её берут и плагины v2.
// Здесь — только переэкспорт, чтобы старые импорты (в том числе исходники плагинов v1) не сломались.
export { convertSecondsToTimecode } from '../../kit/utils/timecode';
