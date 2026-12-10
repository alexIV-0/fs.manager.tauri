import { Button } from '@kit/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { useNodesData, useReactFlow, useStore } from '@xyflow/react';
import { CheckSquare, Square } from 'lucide-react';
import { memo, useCallback } from 'react';

import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { PREVIEW_TYPE } from '@/NODE_WIN/utils/previewNode';

// Финальная нода = та, чей результат считается результатом витка: её выходы попадают в outFiles,
// заливаются в облако и учитываются в статистике. См. ideasAndTest/PROJECT_CHAINS_LOCAL_PLAN.md §1.
//
// Правило ровно то же, что в движке (PROCESSING/utils/createProcessQueue.ts) — держать синхронно:
// исходящее ребро есть → финалом быть не может; поля нет (старый флоу) → по-старому «нет исходящих
// = финал». Флаг при появлении ребра НЕ стирается, а игнорируется: иначе каждое соединение мутировало
// бы граф и плодило шаг Undo.
export function useFinalState(nodeId: string) {
	const node = useNodesData(nodeId) as any;
	// Неактивные рёбра (выключенная нода) не считаются — так же, как их фильтрует движок.
	// Рёбра в Preview тоже не считаются — она только показывает результат.
	const hasOutgoing = useStore((s) =>
		s.edges.some((e) => e.source === nodeId && (e.data as any)?.active !== false && s.nodeLookup.get(e.target)?.type !== PREVIEW_TYPE),
	);
	const explicit = node?.data?.isFinal;
	const isFinal = hasOutgoing ? false : typeof explicit === 'boolean' ? explicit : true;
	return { hasOutgoing, isFinal };
}

// Кнопка-иконка шапки — тот же вид, что у кнопок в NodeHeader: притушена до наведения,
// без фона и масштаба на нажатие, фокус — обводкой (тени внутри ноды гасит node-win.css).
const HEADER_ICON_BUTTON =
	'h-[26px] w-[26px] rounded-full p-0 opacity-55 hover:bg-transparent hover:opacity-100 active:scale-100 disabled:opacity-30 focus-visible:outline focus-visible:outline-1 focus-visible:outline-current [&_svg]:size-auto';

interface NodeFinalFlagProps {
	textColor: string;
}

function NodeFinalFlag({ textColor }: NodeFinalFlagProps) {
	const nodeId = useNodeContext();
	const { hasOutgoing, isFinal } = useFinalState(nodeId);
	const { setNodes } = useReactFlow();

	const handleToggle = useCallback(
		(e: React.MouseEvent) => {
			// stopPropagation — иначе клик уходит в react-flow и селектит ноду
			e.stopPropagation();
			if (hasOutgoing) return;
			setNodes((nodes) => nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isFinal: !isFinal } } : n)));
		},
		[nodeId, hasOutgoing, isFinal, setNodes],
	);

	// Preview только показывает результат — финальной не бывает, флажок ей не нужен.
	const selfType = (useNodesData(nodeId) as any)?.type;
	if (selfType === PREVIEW_TYPE) return null;

	const title =
		hasOutgoing ? 'Нода отдаёт результат дальше по ребру — финальной быть не может'
		: isFinal ? 'Финальная нода: результат учитывается в статистике и заливается'
		: 'Не финальная: результат никуда не учитывается';

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				{/* span — чтобы Tooltip работал и на disabled-кнопке. Без своего margin-left: auto —
				    к правому краю шапку прижимает блок запуска (NodeHeader), иначе свободное место
				    делилось пополам и «▶ версия» висели посередине. */}
				<span style={{ display: 'flex' }}>
					<Button
						variant='ghost'
						size='icon'
						onClick={handleToggle}
						disabled={hasOutgoing}
						className={HEADER_ICON_BUTTON}
						style={{ color: textColor, transition: 'none' }}
					>
						{isFinal ? <CheckSquare size={16} strokeWidth={2} /> : <Square size={16} strokeWidth={2} />}
					</Button>
				</span>
			</TooltipTrigger>
			{/* Портал — подсказка не должна масштабироваться с холстом и прятаться под соседней нодой. */}
				<TooltipContent side='top' className='max-w-[300px] text-xs'>
					{title}
				</TooltipContent>
		</Tooltip>
	);
}

export default memo(NodeFinalFlag);
