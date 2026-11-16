import { IconButton, Tooltip } from '@mui/material';
import { useReactFlow, useStore } from '@xyflow/react';
import { Database, Play } from 'lucide-react';
import { memo, useCallback } from 'react';

import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { computeSignatures } from '@/NODE_WIN/utils/nodeSignature';
import { PREVIEW_TYPE } from '@/NODE_WIN/utils/previewNode';
import { runNodeTest } from '@/PROCESSING/runNodeTest';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { usePathStore } from '@/Store/Node/usePathStore';

// Кнопка ▶ «запустить эту ноду» и значок запомненного результата
// (ideasAndTest/NODE_PREVIEW_AND_SINGLE_RUN_PLAN.md, этап 3).

const NOT_RUNNABLE = new Set(['description', PREVIEW_TYPE]);

// Подписи всего графа — одна на снимок nodes/edges, общая для всех шапок:
// иначе каждая нода на каждом тике перетаскивания считала бы граф заново.
let sigMemo: { nodes: unknown; edges: unknown; item: string; sigs: Map<string, string> } | null = null;
function signaturesFor(nodes: any[], edges: any[], item: string): Map<string, string> {
	if (sigMemo && sigMemo.nodes === nodes && sigMemo.edges === edges && sigMemo.item === item) return sigMemo.sigs;
	sigMemo = { nodes, edges, item, sigs: computeSignatures(nodes, edges, item) };
	return sigMemo.sigs;
}

function NodeTestRun({ textColor }: { textColor: string }) {
	const nodeId = useNodeContext();
	const { toObject } = useReactFlow();
	const { path } = usePathStore();
	const nodeType = useStore((s) => s.nodeLookup.get(nodeId)?.type);
	const busy = isScanningStore((s) => s.isScanningProcess);

	const testItem = useProcessingStatus_store((s) => (path ? s.testItems[path] : undefined));
	const entry = useProcessingStatus_store((s) => s.nodeOutputs[nodeId]);
	const currentSig = useStore((s) => (testItem ? signaturesFor(s.nodes, s.edges, testItem).get(nodeId) : undefined));

	const run = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			if (!path) return;
			void runNodeTest(path, toObject() as any, nodeId);
		},
		[path, toObject, nodeId],
	);

	if (!nodeType || NOT_RUNNABLE.has(nodeType)) return null;

	// Значок только у результатов теста: у полного прогона подписи нет, и «свежесть»
	// его результата для этого файла неизвестна.
	const cacheState = entry?.sig ? (entry.sig === currentSig ? 'fresh' : 'stale') : null;

	return (
		<>
			{cacheState && (
				<Tooltip
					title={
						cacheState === 'fresh'
							? 'Результат запомнен — при тестовом запуске ниже по цепочке эта нода не пересчитывается'
							: 'Настройки или вход изменились — при следующем тесте нода пересчитается'
					}
					placement='top'
					arrow
				>
					<span style={{ display: 'flex', marginRight: 4, opacity: cacheState === 'fresh' ? 1 : 0.4, color: textColor }}>
						<Database size={15} strokeWidth={2} />
					</span>
				</Tooltip>
			)}
			<Tooltip title='Тестовый запуск: первый файл из IN, только нужная цепочка, без финальных действий' placement='top' arrow>
				<span style={{ display: 'flex' }}>
					<IconButton onClick={run} disabled={busy || !path} size='small' sx={{ color: textColor, opacity: busy ? 0.3 : 1, transition: 'none' }}>
						<Play size={16} strokeWidth={2} />
					</IconButton>
				</span>
			</Tooltip>
		</>
	);
}

export default memo(NodeTestRun);
