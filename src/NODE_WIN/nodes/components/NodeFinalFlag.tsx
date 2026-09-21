import { Tooltip, IconButton } from '@mui/material';
import { useNodesData, useReactFlow, useStore } from '@xyflow/react';
import { CheckSquare, Square } from 'lucide-react';
import { memo, useCallback } from 'react';

import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';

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
	const hasOutgoing = useStore((s) => s.edges.some((e) => e.source === nodeId && (e.data as any)?.active !== false));
	const explicit = node?.data?.isFinal;
	const isFinal = hasOutgoing ? false : typeof explicit === 'boolean' ? explicit : true;
	return { hasOutgoing, isFinal };
}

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

	const title =
		hasOutgoing ? 'Нода отдаёт результат дальше по ребру — финальной быть не может'
		: isFinal ? 'Финальная нода: результат учитывается в статистике и заливается'
		: 'Не финальная: результат никуда не учитывается';

	return (
		<Tooltip title={title} placement='top' arrow>
			{/* span — чтобы Tooltip работал и на disabled-кнопке */}
			<span style={{ marginLeft: 'auto', display: 'flex' }}>
				<IconButton
					onClick={handleToggle}
					disabled={hasOutgoing}
					size='small'
					sx={{ color: textColor, opacity: hasOutgoing ? 0.25 : 1, transition: 'none' }}
				>
					{isFinal ? <CheckSquare size={16} strokeWidth={2} /> : <Square size={16} strokeWidth={2} />}
				</IconButton>
			</span>
		</Tooltip>
	);
}

export default memo(NodeFinalFlag);
