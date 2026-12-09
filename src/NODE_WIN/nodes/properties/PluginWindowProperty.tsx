// Поле `window` плагина v2: кнопка в ноде и React-окно из window.js.
// Само окно ничего не знает о программе: только WindowProps и PluginWindowHost
// (kit/plugin/contract.ts). Здесь — хозяин NODE_WIN и запись onChange в граф.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useEdges, useNodesData, useReactFlow } from '@xyflow/react';
import { Settings2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import type { PluginWindowHost, PortType, WindowInput, WindowProps } from '@kit/plugin/contract';
import type { PatternElement } from '@/Store/MainWin/pathPattern_store';
import type { CustomNodeData, PluginWindowProperty, Property } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { loadPluginWindowBuild, resolvePluginBuild } from '@/PluginAPI/loader';
import { mediaInfoFromHost } from '@/PluginAPI/machineContext';
import { commands } from '@/Utils/specta';
import { ensureHwCaps } from '@/Utils/hwCapsLoad';
import { isEdgeActive } from '@/NODE_WIN/utils/edgeActive';
import { resolveSpySourceId } from '@/NODE_WIN/utils/previewNode';
import ModalPropertyHeader from './ModalPropertyHeader';
import { nodeWinHost } from './host';
import { createMachineWindowHost } from './pluginWindowHost';

const MEDIA_EXT = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'wmv', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff']);

type LoadedWindow = ComponentType<WindowProps<Record<string, unknown>>>;

function firstMedia(output: unknown): string {
	for (const value of Array.isArray(output) ? output : [output]) {
		if (typeof value !== 'string') continue;
		const ext = value.split('.').pop()?.toLowerCase() ?? '';
		if (MEDIA_EXT.has(ext)) return value;
	}
	return '';
}

function fileName(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}

function portType(property: Property, actual: unknown): PortType {
	const candidates = [actual, ...(Array.isArray(actual) ? actual : []), ...(property.acceptedTypes ?? [])];
	for (const value of candidates) {
		if (['image', 'video', 'audio', 'path', 'timecode'].includes(String(value))) return value as PortType;
		if (value === 'text' || value === 'string') return 'text';
		if (value === 'json') return 'json';
		if (value === 'file' || value === 'files') return 'file';
	}
	return 'file';
}

/** Пути подключённых входов — из последнего результата исходных нод, как в *Edit. */
function useWindowInputs(nodeId: string): { inputs: WindowInput[]; paths: Record<string, string> } {
	const edges = useEdges();
	const node = useNodesData(nodeId);
	const { getNode } = useReactFlow();
	const outputs = useProcessingStatus_store((s) => s.nodeOutputs);
	return useMemo(() => {
		const inputs: WindowInput[] = [];
		const paths: Record<string, string> = {};
		const properties = ((node?.data as CustomNodeData | undefined)?.properties ?? []) as Property[];
		for (const property of properties) {
			if (!property.isInput || property.controlType !== 'link') continue;
			const edge = edges.find((e) => e.target === nodeId && e.targetHandle === property.id && isEdgeActive(e));
			if (!edge) continue;
			const sourceId = resolveSpySourceId(edge.source, getNode, edges);
			const path = firstMedia(outputs[sourceId]?.output);
			if (!path) continue;
			const source = getNode(sourceId)?.data as CustomNodeData | undefined;
			const computed = (source?.computedOutput as Record<string, { type?: unknown }> | undefined)?.[edge.sourceHandle ?? '']?.type;
			paths[property.id] = path;
			inputs.push({ port: property.id, type: portType(property, computed), name: fileName(path), media: null });
		}
		return { inputs, paths };
	}, [node?.data, edges, getNode, outputs, nodeId]);
}

/** Договор окна поверх общего host.tsx; отсутствие файла/возможности → null. */
function usePluginWindowHost(
	pluginId: string,
	paths: Record<string, string>,
	open: boolean,
	projectPath: string,
	fileTypes: PatternElement[],
): PluginWindowHost | null {
	const pathsRef = useRef(paths);
	const projectPathRef = useRef(projectPath);
	const fileTypesRef = useRef(fileTypes);
	pathsRef.current = paths;
	projectPathRef.current = projectPath;
	fileTypesRef.current = fileTypes;

	const base = useMemo<Pick<PluginWindowHost, 'frame' | 'inputUrl' | 'probe'>>(
		() => ({
			frame: async (spec) => {
				try {
					const inputs = [];
					for (const input of spec.inputs) {
						// Явный path — файл ручного превью (media.pick/resolve); иначе подключённый порт.
						const path = input.path ?? (input.port !== undefined ? pathsRef.current[input.port] : undefined);
						if (!path) return null;
						inputs.push({ path: await nodeWinHost.files.ensureLocal(path), seek: input.seek });
					}
					const result = await nodeWinHost.preview.renderFrame({
						inputs,
						filterGraph: spec.filterGraph,
						complex: spec.complex,
						outLabel: spec.outLabel ?? null,
						time: spec.time,
						maxDim: spec.maxDim ?? null,
						namespace: pluginId,
					});
					return result.status === 'ok' ? nodeWinHost.files.url(result.data.path) : null;
				} catch {
					return null;
				}
			},
			inputUrl: async (port) => {
				const path = pathsRef.current[port];
				if (!path) return null;
				try {
					const local = await nodeWinHost.files.ensureLocal(path);
					// mediaPreview даёт кадр и для видео; asset-URL самого видео в <img> не показать.
					const preview = await nodeWinHost.files.mediaPreview(local);
					return preview.status === 'ok' ? preview.data : nodeWinHost.files.url(local);
				} catch {
					return null;
				}
			},
			probe: async (port) => {
				const path = pathsRef.current[port];
				if (!path) return null;
				try {
					return mediaInfoFromHost(await nodeWinHost.files.probe(await nodeWinHost.files.ensureLocal(path)));
				} catch {
					return null;
				}
			},
		}),
		[pluginId],
	);

	// Отдельный экземпляр на каждое открытие: dispose при закрытии/размонтировании
	// не может удалить temp следующего открытия. Хуки здесь не вызываются — только refs.
	const instance = useMemo(
		() =>
			open
				? createMachineWindowHost({
						node: nodeWinHost,
						getProjectPath: () => projectPathRef.current,
						getFileTypes: () => fileTypesRef.current,
						getInputPath: (port) => pathsRef.current[port] ?? null,
						loadHardware: ensureHwCaps,
						pickDirectory: (options) => commands.selectFolders(options),
					})
				: null,
		[open, pluginId],
	);

	useEffect(() => {
		if (!instance) return;
		return () => {
			void instance.dispose();
		};
	}, [instance]);

	return useMemo(() => (instance ? { ...base, ...instance.host } : null), [base, instance]);
}

function PluginWindowPropertyComponent({ property }: { property: PluginWindowProperty }) {
	const nodeId = useNodeContext();
	const { updateNodeProperty } = useUpdateFlow();
	const [open, setOpen] = useState(false);
	const [Window, setWindow] = useState<LoadedWindow | null>(null);
	const [error, setError] = useState('');
	const { pluginId, pluginVersion } = property.controlProps;
	const { inputs, paths } = useWindowInputs(nodeId);
	// Единственные хуки внутреннего host вызываются синхронно в React-компоненте.
	const projectPath = nodeWinHost.useProjectPath();
	const fileTypes = nodeWinHost.useFileTypes();
	const host = usePluginWindowHost(pluginId, paths, open, projectPath, fileTypes);

	useEffect(() => {
		if (!open || Window) return;
		let alive = true;
		setError('');
		// Линия ноды разрешается в сборку resolver'ом (use-plugin-catalog): окно
		// открывается из той же папки, что и исполнение, включая starter-набор.
		resolvePluginBuild(pluginId, pluginVersion)
			.then((resolution) => loadPluginWindowBuild(resolution))
			.then((component) => {
				if (alive) setWindow(() => component);
			})
			.catch((e) => {
				if (alive) setError(e instanceof Error ? e.message : String(e));
			});
		return () => {
			alive = false;
		};
	}, [open, Window, pluginId, pluginVersion]);

	const onChange = useCallback(
		(next: Record<string, unknown>) => {
			// Единственная дверь NODE_WIN: updateNode → controlled flow → Undo/Redo (Ctrl+Z).
			// Граф на диске не сохраняем — это делает человек кнопкой сохранения.
			updateNodeProperty(nodeId, property.id, next);
		},
		[nodeId, property.id, updateNodeProperty],
	);
	const value = property.controlProps.value && typeof property.controlProps.value === 'object' ? property.controlProps.value : {};

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<ModalPropertyHeader property={property} />
			<Button variant='outline' size='sm' onClick={() => setOpen(true)} className='h-8 justify-start bg-transparent px-2.5 text-base'>
				<Settings2 size={16} strokeWidth={1.5} />
				Настроить
			</Button>
			{open && (
				<Dialog open onOpenChange={setOpen}>
					<DialogContent aria-describedby={undefined} className='flex h-[85vh] w-[92vw] max-w-6xl flex-col gap-3 overflow-hidden border-border bg-background p-4'>
						<DialogHeader className='shrink-0'>
							<DialogTitle className='pr-8 text-sm font-medium text-foreground'>{property.controlProps.label ?? pluginId}</DialogTitle>
						</DialogHeader>
						{/* :root src/ui-theme.css уже задаёт --background, --primary и остальные
						    переменные темы; .ffw-window — граница всех селекторов window.css. */}
						<div className='ffw-window min-h-0 flex-1 overflow-auto bg-background font-sans text-foreground'>
							{error ? (
								<div className='p-4 text-sm text-destructive'>Окно плагина не открылось: {error}</div>
							) : Window && host ? (
								<Window value={value} onChange={onChange} inputs={inputs} host={host} lang='en' />
							) : (
								<div className='p-4 text-sm text-muted-foreground'>Загрузка окна…</div>
							)}
						</div>
					</DialogContent>
				</Dialog>
			)}
		</div>
	);
}

export default memo(PluginWindowPropertyComponent);
