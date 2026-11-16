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
import { Box, Dialog, DialogContent, DialogTitle, IconButton, Stack, Tooltip, Typography } from '@mui/material';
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
			<Box sx={{ display: 'flex', alignItems: 'center', p: 1 }}>
				<audio key={path} src={toFileUrl(path)} controls style={{ width: '100%' }} className='nodrag' />
			</Box>
		);

	const full = kind === 'text' ? fileText : kind === 'file' ? path : asText(item);
	return (
		<>
			<Box
				className='nodrag nowheel'
				onDoubleClick={() => setOpen(true)}
				sx={{ maxHeight: 240, overflow: 'auto', p: 1, fontFamily: 'monospace', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: textColor }}
			>
				{full.slice(0, 4000)}
			</Box>
			<Dialog open={open} onClose={() => setOpen(false)} maxWidth='md' fullWidth>
				<DialogTitle sx={{ fontSize: 14 }}>{kind === 'value' ? 'Результат' : path}</DialogTitle>
				<DialogContent>
					<Box component='pre' sx={{ fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all', m: 0, userSelect: 'text' }}>
						{full}
					</Box>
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
				<Box sx={{ mx: 2, borderRadius: 1, overflow: 'hidden', bgcolor: '#151515', color: '#ccc' }}>
					{!incoming ? (
						<Hint text='Подключите выход любой ноды' />
					) : items.length === 0 ? (
						<Hint text='Результата ещё нет — запустите ноду-источник' />
					) : (
						<PreviewBody item={item} textColor='#ddd' />
					)}
				</Box>
				{items.length > 0 && (
					<Stack direction='row' alignItems='center' gap={0.5} sx={{ mx: 2, mb: 1, mt: -1, minWidth: 0 }}>
						<Typography sx={{ fontSize: 11, color: '#888', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
							{isFile ? (item as string).split(/[\\/]/).pop() : ''}
						</Typography>
						{items.length > 1 && (
							<>
								<IconButton size='small' sx={{ color: '#aaa', p: 0 }} onClick={() => setIndex(Math.max(0, cur - 1))}>
									<ChevronLeft size={16} />
								</IconButton>
								<Typography sx={{ fontSize: 11, color: '#aaa' }}>
									{cur + 1}/{items.length}
								</Typography>
								<IconButton size='small' sx={{ color: '#aaa', p: 0 }} onClick={() => setIndex(Math.min(items.length - 1, cur + 1))}>
									<ChevronRight size={16} />
								</IconButton>
							</>
						)}
						{isFile && (
							<Tooltip title='Открыть в окне просмотра'>
								<IconButton size='small' sx={{ color: '#aaa', p: 0 }} onClick={() => openPreview(item as string)}>
									<ExternalLink size={14} />
								</IconButton>
							</Tooltip>
						)}
					</Stack>
				)}
				<NodeResize followSkin />
			</NodeShell>
		</NodeContextProvider>
	);
}

function Hint({ text }: { text: string }) {
	return (
		<Box sx={{ height: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', p: 1.5, textAlign: 'center' }}>
			<Typography sx={{ fontSize: 12, color: '#888' }}>{text}</Typography>
		</Box>
	);
}

export default memo(PreviewNode);
