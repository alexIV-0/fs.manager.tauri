// Состояние конструктора в режиме v2: plugin.json целиком, описание ноды (текущее, сохранённое и
// загруженное при открытии — для предупреждения о формате), закрытые пути, run.ts. И «Сохранить»:
// plugin.json и run.ts — файлами, node.ts — точечной правкой через node-source `write`.

import { useCallback, useMemo, useState } from 'react';
import { joinPath } from '@/Utils/joinPath';
import { commands, unwrap } from '@/Utils/specta';
import type { NodeBody, V2Manifest, V2Plugin } from './model';
import { sameJson, settingsFormatChanges } from './model';
import { refusalText, writeNodeSource } from './nodeSource';

/** Что сейчас лежит на диске (после загрузки или сохранения). */
interface Saved {
	manifest: V2Manifest;
	node: NodeBody;
	runTs: string | null;
}

export interface V2SaveResult {
	ok: boolean;
	msg: string;
	/** Полный текст (подсказка у строки статуса). */
	detail?: string;
}

export function useV2Builder() {
	const [plugin, setPlugin] = useState<V2Plugin | null>(null);
	const [manifest, setManifest] = useState<V2Manifest | null>(null);
	const [node, setNode] = useState<NodeBody | null>(null);
	const [runTs, setRunTs] = useState<string | null>(null);
	const [saved, setSaved] = useState<Saved | null>(null);
	/** Меняется при каждой загрузке — вкладки по нему пересоздаются. */
	const [loadKey, setLoadKey] = useState(0);

	const load = useCallback((data: V2Plugin) => {
		setPlugin(data);
		setManifest(data.manifest);
		setNode(data.node);
		setRunTs(data.runTs);
		setSaved({ manifest: data.manifest, node: data.node, runTs: data.runTs });
		setLoadKey((k) => k + 1);
	}, []);

	const manifestChanged = !!manifest && !!saved && !sameJson(manifest, saved.manifest);
	const nodeChanged = !!node && !!saved && !sameJson(node, saved.node);
	const runChanged = !!saved && runTs !== saved.runTs;

	/** Правки, которые меняют формат сохранённых настроек (сравнение с описанием при открытии). */
	const formatChanges = useMemo(() => (plugin && node ? settingsFormatChanges(plugin.node, node) : []), [plugin, node]);

	const save = useCallback(async (): Promise<V2SaveResult> => {
		if (!plugin || !manifest || !node || !saved) return { ok: false, msg: 'Плагин v2 не загружен' };
		// Снимок: пока идёт сохранение, правки могут продолжаться — сохранёнными считаем именно его.
		const snap = { manifest, node, runTs };
		const folder = plugin.folderPath;
		const folderName = folder.split(/[\\/]/).pop() || folder;
		const written: string[] = [];
		try {
			if (!sameJson(snap.manifest, saved.manifest)) {
				unwrap(await commands.writeFileAtomic(joinPath(folder, 'plugin.json'), `${JSON.stringify(snap.manifest, null, '\t')}\n`));
				setSaved((s) => (s ? { ...s, manifest: snap.manifest } : s));
				written.push('plugin.json');
			}
			if (snap.runTs !== null && snap.runTs !== saved.runTs) {
				unwrap(await commands.writeFileAtomic(joinPath(folder, 'run.ts'), snap.runTs));
				setSaved((s) => (s ? { ...s, runTs: snap.runTs } : s));
				written.push('run.ts');
			}
			if (!sameJson(snap.node, saved.node)) {
				const res = await writeNodeSource(snap.manifest.id, snap.node);
				if (!res.ok) {
					const text = refusalText(res);
					const done = written.length ? ` (${written.join(', ')} сохранены)` : '';
					return { ok: false, msg: `node.ts не сохранён: ${text}${done}`, detail: res.errors.join('\n') };
				}
				setSaved((s) => (s ? { ...s, node: snap.node } : s));
				if (res.changed) written.push('node.ts');
			}
		} catch (e: any) {
			const done = written.length ? ` (${written.join(', ')} сохранены)` : '';
			const text = `${e?.message ?? e}`;
			return { ok: false, msg: `${text}${done}`, detail: text };
		}
		return { ok: true, msg: written.length ? `Сохранено → ${folderName}: ${written.join(', ')}` : `Без изменений → ${folderName}`, detail: folder };
	}, [plugin, manifest, node, runTs, saved]);

	return {
		plugin,
		manifest,
		node,
		runTs,
		loadKey,
		load,
		setManifest,
		setNode,
		setRunTs,
		manifestChanged,
		nodeChanged,
		runChanged,
		formatChanges,
		save,
	};
}

export type V2Builder = ReturnType<typeof useV2Builder>;
