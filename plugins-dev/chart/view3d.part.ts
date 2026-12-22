// Часть сборки `view3d.part.js` плагина «График» (openspec/changes/add-chart-3d, design Д2, Д4):
// 3D-движок `kit/world3d/engine` вместе с three.js и аддонами. Грузится только для 3D-стиля —
// `env.loadPart('view3d')` из `layer.js` (`view3d.ts`); плоский график её не запрашивает.
// Один ESM без импортов, сжатый (сборщик минифицирует только части).

export { createWorld3d } from '../../kit/world3d/engine/world';
export const VIEW3D_PART_VERSION = 1;
