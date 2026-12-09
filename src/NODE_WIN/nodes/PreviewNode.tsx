import type { Property } from '@/NODE_WIN/definitions/types';
import { PREVIEW_INPUT_PROPERTY } from '@/NODE_WIN/definitions/preview';
import { NodeContextProvider } from '@/NODE_WIN/hooks/useNodeContext';
import { GenericProperty, NodeHeader, NodeResize, NodeShell } from './components';
import { isEdgeActive } from '@/NODE_WIN/utils/edgeActive';
import { resolveSpySourceId } from '@/NODE_WIN/utils/previewNode';
import { openPreview } from '@/PROCESSING/utils/fileSystemActions';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { toFileUrl } from '@/Utils/mediaUtils';
import { commands } from '@/bindings';
import { unwrap } from '@/Utils/specta';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { NodeProps, useEdges, useReactFlow } from '@xyflow/react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';

// Preview — показывает последний выход подключённой ноды (из `node:done`, см.
// useProcessingStatus_store.nodeOutputs). Выхода нет, в обработке не участвует —
// ideasAndTest/NODE_PREVIEW_AND_SINGLE_RUN_PLAN.md.

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'svg'];
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'];
const AUDIO_EXT = ['mp3', 'wav', 'aac', 'm4a', 'ogg', 'flac', 'opus'];
const TEXT_EXT = ['txt', 'json', 'srt', 'vtt', 'ass', 'md', 'csv', 'xml', 'log', 'jsx', 'js'];

// Мелкие кнопки-иконки под превью: без фона и масштаба на нажатие, фокус — обводкой
// (тени внутри ноды гасит node-win.css). Размер иконки задаёт сама иконка.
const PREVIEW_ICON_BUTTON =
	'h-auto w-auto p-0 text-ws-3 hover:bg-transparent hover:text-ws-1 active:scale-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring [&_svg]:size-auto';

type Kind = 'image' | 'video' | 'audio' | 'text' | 'file' | 'value';

function kindOf(item: unknown): Kind {
	if (typeof item !== 'string' || !/[\\/]/.test(item)) return 'value';
	const ext = item.split('.').pop()?.toLowerCase() ?? '';
	if (IMAGE_EXT.includes(ext)) return 'image';
	if (VIDEO_EXT.includes(ext)) return 'video';
	if (AUDIO_EXT.includes(ext)) return 'audio';
	if (TEXT_EXT.includes(ext)) return 'text';
	return 'file';
}

function asText(v: unknown): string {
	return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
}

function useTextContent(path: string | null): string {
	const [text, setText] = useState('');
	useEffect(() => {
		if (!path) return;
		let alive = true;
		commands
			.readFileSync(path)
			.then(unwrap)
			.then((t) => alive && setText(t))
			.catch((e) => alive && setText(`Не удалось прочитать файл: ${e}`));
		return () => {
			alive = false;
		};
	}, [path]);
	return text;
}

function PreviewBody({ item, textColor }: { item: unknown; textColor: string }) {
	const kind = kindOf(item);
	const path = typeof item === 'string' ? item : '';
	const fileText = useTextContent(kind === 'text' ? path : null);
	const [open, setOpen] = useState(false);
	// Ширина = ширина ноды, высота — по пропорциям самого файла.
	const fit = { width: '100%', height: 'auto', display: 'block' };

	if (kind === 'image') return <img src={toFileUrl(path)} style={fit} draggable={false} />;
	if (kind === 'video') return <video key={path} src={toFileUrl(path)} style={fit} controls muted loop className='nodrag' />;
	if (kind === 'audio')
		return (
			<div className='flex items-center p-2'>
				<audio key={path} src={toFileUrl(path)} controls style={{ width: '100%' }} className='nodrag' />
			</div>
		);

	const full = kind === 'text' ? fileText : kind === 'file' ? path : asText(item);
	return (
		<>
			<div
				className='nodrag nowheel max-h-[240px] overflow-auto whitespace-pre-wrap break-all p-2 font-mono text-[0.6875rem]'
				onDoubleClick={() => setOpen(true)}
				style={{ color: textColor }}
			>
				{full.slice(0, 4000)}
			</div>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className='flex max-h-[90vh] max-w-[900px] flex-col' aria-describedby={undefined}>
					<DialogHeader>
						<DialogTitle className='break-all pr-6 text-sm font-medium'>{kind === 'value' ? 'Результат' : path}</DialogTitle>
					</DialogHeader>
					<div className='min-h-0 overflow-auto'>
						<pre className='m-0 select-text whitespace-pre-wrap break-all text-xs'>{full}</pre>
					</div>
				</DialogContent>
			</Dialog>
		</>
	);
}

function PreviewNode(props: NodeProps) {
	const nodeId = props.id;
	const edges = useEdges();
	const { getNode } = useReactFlow();
	// Ноды, созданные до появления свойства, его не несут — подставляем из определения.
	const inputProperty = ((props.data.properties as Property[]) ?? []).find((p) => p.id === 'in') ?? (PREVIEW_INPUT_PROPERTY as unknown as Property);

	const incoming = edges.find((e) => e.target === nodeId && e.targetHandle === 'in' && isEdgeActive(e));
	const sourceId = incoming ? resolveSpySourceId(incoming.source, getNode as any, edges) : null;
	const entry = useProcessingStatus_store((s) => (sourceId ? s.nodeOutputs[sourceId] : undefined));

	const items = useMemo<unknown[]>(() => {
		if (!entry) return [];
		const o = entry.output;
		return (Array.isArray(o) ? o : [o]).filter((x) => x != null && x !== '');
	}, [entry]);

	const [index, setIndex] = useState(0);
	useEffect(() => setIndex(0), [entry]);
	const cur = Math.min(index, items.length - 1);
	const item = items[cur];
	const isFile = typeof item === 'string' && kindOf(item) !== 'value';

	return (
		<NodeContextProvider nodeId={nodeId}>
			<NodeShell nodeId={nodeId} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
				<NodeHeader />
				<GenericProperty property={inputProperty} />
				<div className='mx-4 overflow-hidden rounded bg-ws-well text-ws-2'>
					{!incoming ? (
						<Hint text='Подключите выход любой ноды' />
					) : items.length === 0 ? (
						<Hint text='Результата ещё нет — запустите ноду-источник' />
					) : (
						<PreviewBody item={item} textColor='hsl(var(--ws-text-2))' />
					)}
				</div>
				{items.length > 0 && (
					<div className='-mt-2 mb-2 mx-4 flex min-w-0 flex-row items-center gap-1'>
						<span className='min-w-0 flex-1 truncate text-[0.6875rem] text-ws-4'>
							{isFile ? (item as string).split(/[\\/]/).pop() : ''}
						</span>
						{items.length > 1 && (
							<>
								<Button variant='ghost' size='icon' className={PREVIEW_ICON_BUTTON} onClick={() => setIndex(Math.max(0, cur - 1))}>
									<ChevronLeft size={16} />
								</Button>
								<span className='text-[0.6875rem] text-ws-3'>
									{cur + 1}/{items.length}
								</span>
								<Button
									variant='ghost'
									size='icon'
									className={PREVIEW_ICON_BUTTON}
									onClick={() => setIndex(Math.min(items.length - 1, cur + 1))}
								>
									<ChevronRight size={16} />
								</Button>
							</>
						)}
						{isFile && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant='ghost' size='icon' className={PREVIEW_ICON_BUTTON} onClick={() => openPreview(item as string)}>
										<ExternalLink size={14} />
									</Button>
								</TooltipTrigger>
								{/* Портал — подсказка не должна масштабироваться с холстом и прятаться под соседней нодой. */}
									<TooltipContent className='text-xs'>Открыть в окне просмотра</TooltipContent>
							</Tooltip>
						)}
					</div>
				)}
				<NodeResize followSkin />
			</NodeShell>
		</NodeContextProvider>
	);
}

function Hint({ text }: { text: string }) {
	return (
		<div className='flex h-[120px] items-center justify-center p-3 text-center'>
			<span className='text-xs text-ws-4'>{text}</span>
		</div>
	);
}

export default memo(PreviewNode);
