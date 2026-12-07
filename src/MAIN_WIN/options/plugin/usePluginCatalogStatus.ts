// usePluginCatalogStatus — состояние каталога плагинов для «Настройки → Plugins»
// (use-plugin-catalog, задача 5.5).
//
// Источник — Rust (`plugin_catalog_status`): номера current и starter, итог последней
// проверки, все сборки с источником и пометками. Обновляем:
//   • по `plugins-changed` — смена набора, ручная установка и снятие ручной сборки;
//   • после «Проверить сейчас» — ответ команды уже несёт свежий снимок;
//   • таймером: фоновый виток без смены набора событий не шлёт («набор не изменился»,
//     сбой сети), а время и итог проверки в окне должны быть настоящими. Пока виток идёт
//     (`checking`), опрашиваем чаще — чтобы «Идёт проверка…» не висело минуту.

import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { commands } from '@/Utils/specta';
import type { PluginCatalogCheck, PluginCatalogStatus } from '@/bindings';

const POLL_MS = 60_000;
const POLL_WHILE_CHECKING_MS = 2_000;

/** Итог «Проверить сейчас»: ответ команды или ошибка самого вызова. `at` — `lastCheckAt`
 *  снимка после проверки: пока он не сменился, строка итога относится к этой проверке. */
export type ManualCheck = { at: number | null } & ({ kind: 'done'; check: PluginCatalogCheck } | { kind: 'error'; error: string });

export function usePluginCatalogStatus() {
	const [status, setStatus] = useState<PluginCatalogStatus | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [checkingNow, setCheckingNow] = useState(false);
	const [manualCheck, setManualCheck] = useState<ManualCheck | null>(null);
	const alive = useRef(true);

	const refresh = useCallback(async () => {
		try {
			const r = await commands.pluginCatalogStatus();
			if (!alive.current) return;
			if (r.status === 'ok') {
				setStatus(r.data);
				setLoadError(null);
			} else {
				setLoadError(String(r.error));
			}
		} catch (e) {
			if (alive.current) setLoadError(String(e));
		}
	}, []);

	useEffect(() => {
		alive.current = true;
		refresh();
		const unlistenP = listen('plugins-changed', () => {
			refresh();
		});
		return () => {
			alive.current = false;
			unlistenP.then((un) => un());
		};
	}, [refresh]);

	const backgroundChecking = status?.checking === true;
	useEffect(() => {
		const timer = setInterval(refresh, backgroundChecking ? POLL_WHILE_CHECKING_MS : POLL_MS);
		return () => clearInterval(timer);
	}, [refresh, backgroundChecking]);

	/** Тот же запрос и контур, что у фоновой проверки; частичный набор не активируется (Rust). */
	const checkNow = useCallback(async () => {
		setCheckingNow(true);
		setManualCheck(null);
		try {
			const r = await commands.pluginCatalogCheckNow();
			if (!alive.current) return;
			if (r.status === 'ok') {
				setStatus(r.data.status);
				setManualCheck({ kind: 'done', check: r.data, at: r.data.status.lastCheckAt });
			} else {
				setManualCheck({ kind: 'error', error: String(r.error), at: null });
			}
		} catch (e) {
			if (alive.current) setManualCheck({ kind: 'error', error: String(e), at: null });
		} finally {
			if (alive.current) setCheckingNow(false);
		}
	}, []);

	return { status, loadError, checkingNow, manualCheck, checkNow };
}
