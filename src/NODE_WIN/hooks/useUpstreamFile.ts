// Файл для превью в редакторах нод (Overlay, Keying, Convert, Title, VideoAdjust) —
// из запомненного результата ноды, подключённой к входу `handleIds` этой ноды
// (useProcessingStatus_store.nodeOutputs, его же показывает Preview).
//
// В настройки ничего не пишется: это только подстановка в зону превью. Нет результата,
// файл пропал или это не картинка/видео — '' (редактор берёт свой сохранённый файл).

import { useEdges, useReactFlow } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { isEdgeActive } from '@/NODE_WIN/utils/edgeActive';
import { resolveSpySourceId } from '@/NODE_WIN/utils/previewNode';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { commands, unwrap } from '@/Utils/specta';
import { useNodeContext } from './useNodeContext';

const MEDIA_EXT = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'wmv', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff']);

function firstMedia(output: unknown): string {
	const arr = Array.isArray(output) ? output : [output];
	for (const v of arr) {
		if (typeof v !== 'string') continue;
		const ext = v.split('.').pop()?.toLowerCase() ?? '';
		if (MEDIA_EXT.has(ext)) return v;
	}
	return '';
}

/** `handleIds` — id входов-кандидатов по порядку; берётся первый подключённый. */
export function useUpstreamFile(handleIds: string[]): string {
	const nodeId = useNodeContext();
	const edges = useEdges();
	const { getNode } = useReactFlow();
	const key = handleIds.join('|');

	const sourceId = useMemo(() => {
		for (const h of key.split('|')) {
			const e = edges.find((x) => x.target === nodeId && x.targetHandle === h && isEdgeActive(x));
			if (e) return resolveSpySourceId(e.source, getNode, edges);
		}
		return null;
	}, [edges, nodeId, key, getNode]);

	const candidate = useProcessingStatus_store((s) => (sourceId ? firstMedia(s.nodeOutputs[sourceId]?.output) : ''));
	const [path, setPath] = useState('');

	useEffect(() => {
		let alive = true;
		if (!candidate) {
			setPath('');
			return;
		}
		commands
			.checkFilePath(candidate, null)
			.then((r) => alive && setPath(unwrap(r) ? candidate : ''))
			.catch(() => alive && setPath(''));
		return () => {
			alive = false;
		};
	}, [candidate]);

	return path;
}

/**
 * Подстановка в превью редактора: пока пользователь сам не выбрал файл, показываем
 * результат ноды на входе (`apply`). Сохранённый файл редактора грузится асинхронно —
 * перед применением он спрашивает `upstreamWins()`, чтобы не перебить подстановку.
 * Ручной выбор (`markManual`) выключает подстановку до закрытия редактора.
 */
export function useUpstreamPreview(handleIds: string[], apply: (path: string) => void) {
	const upstream = useUpstreamFile(handleIds);
	const manual = useRef(false);
	const current = useRef(upstream);
	current.current = upstream;
	const applyRef = useRef(apply);
	applyRef.current = apply;

	useEffect(() => {
		if (upstream && !manual.current) applyRef.current(upstream);
	}, [upstream]);

	return useMemo(
		() => ({
			upstreamWins: () => !!current.current && !manual.current,
			markManual: () => {
				manual.current = true;
			},
		}),
		[],
	);
}
