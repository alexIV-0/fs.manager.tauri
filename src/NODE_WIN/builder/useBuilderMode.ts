// Режим окна NODE_WIN: холст или билдер плагинов (только dev).
//
// Откуда приходит режим — команда `open_node_window` (src-tauri/src/commands/window_commands.rs):
//   • новое окно — в адресе: `nodeWin.html?mode=builder` (событие до монтирования React потерялось бы);
//   • уже открытое — событием `node-win-mode` (`'builder'` | `'canvas'`): кнопка «Билдер плагинов»
//     шлёт `builder`, открытие проекта из главного окна — `canvas`.
// В выпускной сборке Rust флаг билдера игнорирует, поэтому сюда `builder` не приходит.
//
// Билдер, однажды открытый, остаётся смонтированным (скрыт, пока виден холст): переход к холсту
// и обратно не теряет несохранённые правки плагина.
import { useCallback, useEffect, useState } from 'react';

export type NodeWinMode = 'canvas' | 'builder';

const MODE_EVENT = 'node-win-mode';

function modeFromUrl(): NodeWinMode {
	return new URLSearchParams(window.location.search).get('mode') === 'builder' ? 'builder' : 'canvas';
}

export function useBuilderMode() {
	const [mode, setMode] = useState<NodeWinMode>(modeFromUrl);
	// Смонтирован ли билдер: true с первого входа и до закрытия окна.
	const [mounted, setMounted] = useState(mode === 'builder');

	useEffect(() => {
		const onMode = (_event: unknown, next: unknown) => {
			if (next === 'builder' || next === 'canvas') setMode(next);
		};
		// Window-scoped подписка (tauri-api): ловит emit_to в это окно.
		window.tauriAPI.on(MODE_EVENT, onMode);
		return () => window.tauriAPI.off(MODE_EVENT, onMode);
	}, []);

	useEffect(() => {
		if (mode === 'builder') setMounted(true);
		// Адрес повторяет режим: перезагрузка окна (F5) возвращает туда же, где были.
		const search = mode === 'builder' ? '?mode=builder' : '';
		if (window.location.search !== search) window.history.replaceState(null, '', window.location.pathname + search);
	}, [mode]);

	const exit = useCallback(() => setMode('canvas'), []);

	return { isBuilder: mode === 'builder', builderMounted: mounted, exitBuilder: exit };
}
