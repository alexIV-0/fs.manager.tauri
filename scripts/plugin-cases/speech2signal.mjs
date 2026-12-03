// speech2signal 0.2 против 0.1 (move-plugins-to-v2, волна 2). Сверка та же, что у music2signal
// (`signalCase` в scripts/plugin-cases/music2signal.mjs — там описание): машина целиком против
// бандла 0.1 с подменённым ffmpeg (вывод astats у 0.1 — stdout, у 0.2 — файл), upgrade, SiteContext.
// Своё здесь — блок arousal и его поле.

import path from 'path';
import { fileURLToPath } from 'url';
import { signalCase } from './music2signal.mjs';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';

export default async function speech2signalCase(t) {
	await signalCase(t, {
		id: ID,
		exportName: 'speech2signalFunc',
		suffix: 'speech2signal',
		defaults: { windowMs: 100, arousalBlockMs: 1000, saveToFile: true },
		pick: (json) => json.speech?.length > 0 && json.arousal?.length > 0,
		upgrades: [
			[{ windowMs: 200, arousalBlockMs: 500, saveToFile: true, targetPath: [] }, '0.1', { windowMs: 200, arousalBlockMs: 500, saveToFile: true, targetPath: [] }],
			[{ windowMs: '150', arousalBlockMs: '2000', saveToFile: 'false' }, '0.1', { windowMs: 150, arousalBlockMs: 2000, saveToFile: false }],
			[{ arousalBlockMs: '2000' }, '0.2', { arousalBlockMs: '2000' }],
		],
		cases: [
			{ name: 'по умолчанию, запасное имя', settings: {}, fallbackName: true },
			{ name: 'блок 500, окно 50, маска имени', settings: { arousalBlockMs: 500, windowMs: 50, targetPath: ['$clearName'] } },
			{ name: 'блок вне границ — 1000, строкой', settings: { arousalBlockMs: 9999, saveToFile: false } },
			{ name: 'строки-числа, галочка «false»', settings: { arousalBlockMs: '2000', windowMs: '120', saveToFile: 'false' } },
			{ name: 'путь со связи', settings: { targetPath: ['$clearName'] }, links: { targetPath: ['/out'] } },
			{ name: 'один вход — без номера', settings: { targetPath: ['OUT', '$clearName'] }, inputs: [`${IN}/stem 2.wav`] },
		],
	});
}
