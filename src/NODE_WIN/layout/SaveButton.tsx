import { usePathStore } from '@/Store/Node/usePathStore';
import { useSavedState } from '@/Store/Node/useSavedState';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { useEdges, useNodes, useReactFlow, type Edge, type Node } from '@xyflow/react';
import { Loader2, Save } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import { saveFlow } from '@/NODE_WIN/utils/saveFlow';

type DirtyKind = 'saved' | 'layout' | 'structural';

// Подпись «структурной» части флоу: всё, что не относится к расположению нод и состоянию viewport.
function structSig(nodes: Node[], edges: Edge[]): string {
	const sortedNodes = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const sortedEdges = [...edges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return JSON.stringify({
		n: sortedNodes.map((n) => ({
			i: n.id,
			t: n.type,
			p: (n as any).parentId,
			d: n.data,
		})),
		e: sortedEdges.map((e) => ({
			i: e.id,
			s: e.source,
			t: e.target,
			sh: e.sourceHandle,
			th: e.targetHandle,
			ty: e.type,
			d: e.data,
		})),
	});
}

// Подпись «layout»-части: только положение и размеры нод.
function layoutSig(nodes: Node[]): string {
	const sorted = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return JSON.stringify(
		sorted.map((n) => ({
			i: n.id,
			x: n.position?.x,
			y: n.position?.y,
			w: (n as any).width ?? (n.style as any)?.width,
			h: (n as any).height ?? (n.style as any)?.height,
		})),
	);
}

function SaveButton() {
	const reactFlow = useReactFlow();
	const { path } = usePathStore();
	const { savedState } = useSavedState();
	const [isSaving, setIsSaving] = useState(false);
	const isMountedRef = useRef(true);
	const buttonRef = useRef<HTMLButtonElement>(null);

	// Подписки на ноды/эджи — viewport (pan/zoom) сюда не входит.
	const liveNodes = useNodes();
	const liveEdges = useEdges();

	// Подпись последнего сохранённого/загруженного состояния.
	const [savedSig, setSavedSig] = useState<{ struct: string; layout: string } | null>(null);

	useEffect(() => {
		if (!savedState) {
			setSavedSig(null);
			return;
		}
		setSavedSig({
			struct: structSig(savedState.nodes ?? [], savedState.edges ?? []),
			layout: layoutSig(savedState.nodes ?? []),
		});
	}, [savedState]);

	// Раньше тут был useMemo, который на каждый ре-рендер делал 2× JSON.stringify
	// от всех нод/эджей. При drag-нодах это давало ~12 МБ/сек мусора и ~1Hz GC-стуттер.
	// Теперь — отложенный пересчёт через 300мс после последнего изменения.
	// Цвет кнопки не realtime-критичен; пользователю достаточно увидеть индикатор «dirty»
	// через долю секунды после остановки.
	const [dirty, setDirty] = useState<DirtyKind>('saved');

	useEffect(() => {
		if (!savedSig) {
			setDirty('saved');
			return;
		}
		const handle = window.setTimeout(() => {
			if (structSig(liveNodes, liveEdges) !== savedSig.struct) setDirty('structural');
			else if (layoutSig(liveNodes) !== savedSig.layout) setDirty('layout');
			else setDirty('saved');
		}, 300);
		return () => window.clearTimeout(handle);
	}, [liveNodes, liveEdges, savedSig]);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	const handleSaveFlow = useCallback(async () => {
		setIsSaving(true);
		const flow = reactFlow.toObject();
		try {
			// saveFlow бросает намеренно (диск полон, путь отвалился) — без finally
			// кнопка оставалась disabled+loading до перезапуска окна, и человек не
			// узнавал, что граф НЕ сохранён.
			await saveFlow(path, flow);
			setSavedSig({
				struct: structSig(flow.nodes, flow.edges),
				layout: layoutSig(flow.nodes),
			});
		} catch (e) {
			console.error('[SaveButton] не удалось сохранить граф:', e);
		} finally {
			if (isMountedRef.current) setIsSaving(false);
		}
	}, [path, reactFlow]);

	useKeyboardShortcut({
		key: 's',
		eventType: 'keyup',
		target: 'document',
		skipOnInput: false,
		modifiers: { ctrlOrMeta: true },
		callback: () => buttonRef.current?.click(),
	});

	// Цвет кнопки по виду несохранённых правок: структура — зелёный, только раскладка — жёлтый.
	const dirtyClass = useMemo(() => {
		switch (dirty) {
			case 'structural':
				return 'bg-success text-background hover:bg-success/90';
			case 'layout':
				return 'bg-warning text-background hover:bg-warning/90';
			default:
				return '';
		}
	}, [dirty]);

	return (
		<Button
			ref={buttonRef}
			onClick={handleSaveFlow}
			className={cn('absolute bottom-4 left-4 rounded-sm font-medium uppercase', dirtyClass)}
			disabled={isSaving}
		>
			{/* Пока сохраняется — крутилка вместо значка (как loading у прежней кнопки). */}
			{isSaving ? <Loader2 className='animate-spin' /> : <Save strokeWidth={2} />}
			Save
		</Button>
	);
}

export default memo(SaveButton);
