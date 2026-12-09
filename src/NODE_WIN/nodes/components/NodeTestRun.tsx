import { Button } from '@kit/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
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

// Кнопка-иконка шапки — тот же вид, что у кнопок в NodeHeader: притушена до наведения,
// без фона и масштаба на нажатие, фокус — обводкой (тени внутри ноды гасит node-win.css).
const HEADER_ICON_BUTTON =
	'h-[26px] w-[26px] rounded-full p-0 opacity-55 hover:bg-transparent hover:opacity-100 active:scale-100 disabled:opacity-30 focus-visible:outline focus-visible:outline-1 focus-visible:outline-current [&_svg]:size-auto';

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
				<Tooltip>
					<TooltipTrigger asChild>
						<span style={{ display: 'flex', marginRight: 4, opacity: cacheState === 'fresh' ? 1 : 0.4, color: textColor }}>
							<Database size={15} strokeWidth={2} />
						</span>
					</TooltipTrigger>
					{/* Портал — подсказка не должна масштабироваться с холстом и прятаться под соседней нодой. */}
						<TooltipContent side='top' className='max-w-[300px] text-xs'>
							{cacheState === 'fresh'
								? 'Результат запомнен — при тестовом запуске ниже по цепочке эта нода не пересчитывается'
								: 'Настройки или вход изменились — при следующем тесте нода пересчитается'}
						</TooltipContent>
				</Tooltip>
			)}
			<Tooltip>
				<TooltipTrigger asChild>
					<span style={{ display: 'flex' }}>
						<Button
							variant='ghost'
							size='icon'
							onClick={run}
							disabled={busy || !path}
							className={HEADER_ICON_BUTTON}
							style={{ color: textColor, transition: 'none' }}
						>
							<Play size={16} strokeWidth={2} />
						</Button>
					</span>
				</TooltipTrigger>
					<TooltipContent side='top' className='max-w-[300px] text-xs'>
						Тестовый запуск: первый файл из IN, только нужная цепочка, без финальных действий
					</TooltipContent>
			</Tooltip>
		</>
	);
}

export default memo(NodeTestRun);
