// FlowIssuesPanel — плашка «ошибки и предупреждения» в правом верхнем углу холста.
//
// Правила — в `utils/flowValidation.ts`. Плашку можно свернуть до значка со счётчиками,
// но не закрыть: пока проблемы есть, значок виден. Пропадает сама, когда их нет.
// Клик по строке — подлёт камеры к ноде и её выделение.
//
// Проверка путей (`utils/flowPathCheck.ts`) — асинхронная и идёт отдельно: только когда
// поменялся набор путей, и ещё раз при возврате фокуса в окно — файл могли положить
// снаружи. Так же устроена проверка внешнего (`utils/flowServiceCheck.ts`): учётки,
// живость серверов, ffmpeg, whisper-модели. И каталог облачного проекта, который не
// смог переехать (`utils/flowDirConflictCheck.ts`): перепроверяется и по событию
// `storage-projects-changed`.
//
// Пересчёт отложен на 300 мс: `useNodes` срабатывает на каждый тик перетаскивания, а
// правила обходят весь граф.

import { memo, useEffect, useMemo, useState } from 'react';
import { Panel, useEdges, useNodes, useReactFlow } from '@xyflow/react';
import { ChevronDown, ChevronUp, CircleAlert, TriangleAlert } from 'lucide-react';
import { cn } from '@kit/ui/cn';
import { usePathStore } from '@/Store/Node/usePathStore';
import { refreshFlowLineResolutions, validateFlow, type FlowIssue } from '../utils/flowValidation';
import { checkPathRefs, collectPathRefs, pathRefsSignature } from '../utils/flowPathCheck';
import { checkServices, collectServiceRefs, serviceRefsSignature } from '../utils/flowServiceCheck';
import { checkDirConflict } from '../utils/flowDirConflictCheck';
import { tauriAPI } from '@/Utils/tauri-api';

function FlowIssuesPanel() {
	const nodes = useNodes();
	const edges = useEdges();
	const { fitView, setNodes } = useReactFlow();
	const [issues, setIssues] = useState<FlowIssue[]>([]);
	const [collapsed, setCollapsed] = useState(false);

	useEffect(() => {
		// Резолв линий — асинхронный (IPC `plugin_resolve`): сначала быстрая синхронная
		// проверка, затем, когда resolver ответил, пересчёт с причинами («обновите
		// программу», «линия отсутствует»). Отмена — чтобы не гонять хвост очереди.
		let cancelled = false;
		const t = setTimeout(() => {
			setIssues(validateFlow(nodes as any, edges));
			refreshFlowLineResolutions(nodes as any).then(() => {
				if (!cancelled) setIssues(validateFlow(nodes as any, edges));
			});
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(t);
		};
	}, [nodes, edges]);

	const projectPath = usePathStore((s) => s.path);
	const [pathIssues, setPathIssues] = useState<FlowIssue[]>([]);
	const [focusTick, setFocusTick] = useState(0);
	const refs = useMemo(() => collectPathRefs(nodes as any, edges, projectPath), [nodes, edges, projectPath]);
	const signature = pathRefsSignature(refs);

	useEffect(() => {
		const onFocus = () => setFocusTick((n) => n + 1);
		window.addEventListener('focus', onFocus);
		return () => window.removeEventListener('focus', onFocus);
	}, []);

	useEffect(() => {
		let cancelled = false;
		const t = setTimeout(() => {
			checkPathRefs(refs).then((found) => !cancelled && setPathIssues(found));
		}, 600);
		return () => {
			cancelled = true;
			clearTimeout(t);
		};
		// refs читаем свежими, но перезапуск — только по подписи набора путей.
	}, [signature, focusTick]);

	const [serviceIssues, setServiceIssues] = useState<FlowIssue[]>([]);
	const serviceRefs = useMemo(() => collectServiceRefs(nodes as any), [nodes]);
	const serviceSignature = serviceRefsSignature(serviceRefs);

	useEffect(() => {
		let cancelled = false;
		const t = setTimeout(() => {
			checkServices(serviceRefs).then((found) => !cancelled && setServiceIssues(found));
		}, 600);
		return () => {
			cancelled = true;
			clearTimeout(t);
		};
	}, [serviceSignature, focusTick]);

	const [dirIssues, setDirIssues] = useState<FlowIssue[]>([]);
	const [projectsTick, setProjectsTick] = useState(0);
	useEffect(() => tauriAPI.onStorageProjectsChanged(() => setProjectsTick((n) => n + 1)), []);
	useEffect(() => {
		let cancelled = false;
		checkDirConflict(projectPath)
			.then((found) => !cancelled && setDirIssues(found))
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [projectPath, focusTick, projectsTick]);

	const all = [...issues, ...pathIssues, ...serviceIssues, ...dirIssues];
	if (all.length === 0) return null;

	const errors = all.filter((i) => i.level === 'error');
	const warnings = all.filter((i) => i.level === 'warning');

	const focus = (nodeId?: string) => {
		if (!nodeId) return;
		// Выделение — change типа `select`, Undo его не записывает (см. useUndoRedo).
		setNodes((ns) => ns.map((n) => (n.selected === (n.id === nodeId) ? n : { ...n, selected: n.id === nodeId })));
		fitView({ nodes: [{ id: nodeId }], duration: 300, maxZoom: 1.2 });
	};

	return (
		<Panel position='top-right' className='nodrag nowheel !m-3'>
			<div
				className={cn(
					'flex max-h-[60vh] flex-col overflow-hidden rounded-sm border bg-ws-well text-[0.7812rem] text-ws-2',
					errors.length ? 'border-destructive' : 'border-warning',
				)}
				style={{ width: collapsed ? 'auto' : 360 }}
			>
				<button
					onClick={() => setCollapsed((c) => !c)}
					title={collapsed ? 'Показать проблемы флоу' : 'Свернуть'}
					className='flex cursor-pointer items-center gap-2.5 border-none bg-transparent px-2.5 py-1.5 text-inherit [font:inherit]'
				>
					{errors.length > 0 && (
						<span className='flex items-center gap-1 text-destructive'>
							<CircleAlert size={14} /> {errors.length}
						</span>
					)}
					{warnings.length > 0 && (
						<span className='flex items-center gap-1 text-warning'>
							<TriangleAlert size={14} /> {warnings.length}
						</span>
					)}
					{!collapsed && <span className='ml-1'>Проблемы флоу</span>}
					<span className='ml-auto flex'>{collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</span>
				</button>

				{!collapsed && (
					<div className='overflow-y-auto border-t border-border'>
						{[...errors, ...warnings].map((issue) => (
							<div
								key={issue.key}
								onClick={() => focus(issue.nodeId)}
								className={cn('flex gap-2 px-2.5 py-1.5 leading-[1.45] hover:bg-ws-hover', issue.nodeId ? 'cursor-pointer' : 'cursor-default')}
							>
								<span className={cn('shrink-0 pt-0.5', issue.level === 'error' ? 'text-destructive' : 'text-warning')}>
									{issue.level === 'error' ? <CircleAlert size={13} /> : <TriangleAlert size={13} />}
								</span>
								<span>{issue.message}</span>
							</div>
						))}
					</div>
				)}
			</div>
		</Panel>
	);
}

export default memo(FlowIssuesPanel);
