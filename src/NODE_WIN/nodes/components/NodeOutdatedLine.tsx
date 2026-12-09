// NodeOutdatedLine — строка под шапкой ноды, чья линия плагина устарела:
// «Устаревшая версия 0.1» и кнопка «Обновить до 0.2» (add-plugin-catalog, решение 3а).
//
// Нода старой линии работает как раньше; переводит её только человек — кнопкой
// (`hooks/useUpgradeNode.ts`), граф после этого он же и сохраняет. У встроенных нод и у нод
// последней линии строки нет.
//
// Подписи по-русски, как у служебных строк программы в нодах («Показать на сайте»,
// «Комментарий…»); английские подписи — у свойств из описаний плагинов.

import { memo, useCallback, useMemo, useState } from 'react';
import { useNodesData } from '@xyflow/react';
import { ArrowUpCircle, TriangleAlert } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { getNewerLineDefinition, useNodeDefinitionsRevision } from '@/NODE_WIN/definitions';
import type { CustomNode } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpgradeNode } from '@/NODE_WIN/hooks/useUpgradeNode';
import { pluginIdOfNode } from '@/NODE_WIN/utils/legacyNodeTypes';

function NodeOutdatedLine() {
	const nodeId = useNodeContext();
	const node = useNodesData(nodeId) as Pick<CustomNode, 'data' | 'type'> | null;
	// Старый тип v1 без своей линии (`copyItem`) — id плагина по таблице (legacyNodeTypes.ts).
	const pluginId = node ? pluginIdOfNode(node) : undefined;
	const pluginVersion = node?.data?.pluginVersion;

	// Определения перестраивает `plugins-changed` (новый набор принёс линию, ручную сборку
	// сняли) — ревизия пересчитывает пометку без перезапуска окна. Граф при этом не
	// трогается: нода остаётся на своей линии, пока человек не нажмёт «Обновить».
	const definitionsRevision = useNodeDefinitionsRevision();
	const newerLine = useMemo(
		() => (pluginId && pluginVersion ? (getNewerLineDefinition(pluginId, pluginVersion)?.pluginVersion ?? null) : null),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[pluginId, pluginVersion, definitionsRevision],
	);

	const upgradeNode = useUpgradeNode();
	const [busy, setBusy] = useState(false);

	const handleUpgrade = useCallback(
		async (e: React.MouseEvent) => {
			// Иначе клик уходит в react-flow и выделяет ноду.
			e.stopPropagation();
			setBusy(true);
			try {
				await upgradeNode(nodeId);
			} finally {
				setBusy(false);
			}
		},
		[nodeId, upgradeNode],
	);

	if (!newerLine) return null;

	return (
		<div className='nodrag flex flex-row items-center gap-2 px-3'>
			<TriangleAlert size={14} strokeWidth={2} className='shrink-0 text-warning' />
			<span className='min-w-0 flex-1 truncate text-xs font-medium text-warning'>Устаревшая версия {pluginVersion}</span>
			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						variant='outline'
						size='sm'
						onClick={handleUpgrade}
						disabled={busy}
						className='h-7 shrink-0 gap-1.5 border-warning/60 bg-transparent px-2 text-xs text-warning hover:border-warning hover:bg-ws-control hover:text-warning active:scale-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-current [&_svg]:size-3.5'
					>
						<ArrowUpCircle strokeWidth={2} />
						Обновить до {newerLine}
					</Button>
				</TooltipTrigger>
				{/* Портал — подсказка не масштабируется с холстом и не прячется под соседней нодой. */}
				<TooltipContent side='top' className='max-w-[320px] text-xs'>
					Установлена версия {newerLine} этого плагина. Кнопка переведёт настройки ноды на неё и перенесёт связи;
					связь, которой в новой версии нет места, будет снята. Граф не сохраняется — проверьте и сохраните
					сами, Ctrl+Z вернёт как было.
				</TooltipContent>
			</Tooltip>
		</div>
	);
}

export default memo(NodeOutdatedLine);
