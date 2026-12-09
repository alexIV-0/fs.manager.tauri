// «В библиотеку» (openspec/changes/add-preset-library, design Д1, Д5; спека «Запись пресета из
// программы»). Весь граф или выделенное → граф «Плейграунда» → новый пресет в выбранной
// библиотеке и папке либо новая версия пресета, из которого открыт черновик. Отчёт перевода —
// до отправки.
//
// Учётки: в пресете сайта это «сервис → учётка сайта/команды» (`assertPresetAccounts`), а не
// метки сейфа программы. Новая версия несёт учётки, которые пришли с пресетом; новый пресет —
// без учёток, их выбирают в «Плейграунде». Отказ `invalid-account` показывается словами.

import { useEffect, useMemo, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Textarea } from '@kit/ui/textarea';
import { Loader2 } from 'lucide-react';
import { toPlaygroundGraph, type DescriptionLookup, type FlowGraph } from '@/Utils/playgroundGraph';
import { folderTree, presetCreate, presetGet, presetList, presetProblemText, presetSaveVersion, presetScopes, type PresetFolder, type PresetScope } from '@/Utils/presetApi';
import { isDraftPath, readDraftSource, writeDraftSource, type DraftSource } from '@/Utils/scenarioDrafts';
import { usePathStore } from '@/Store/Node/usePathStore';
import { ReportList } from './ConversionReport';
import { scopeLabel } from './LibraryPresetsTab';

const NO_FOLDER = '__root__';

export default function LibrarySaveDialog({ open, onClose, lookup }: { open: boolean; onClose: () => void; lookup: DescriptionLookup | null }) {
	const reactFlow = useReactFlow();
	const path = usePathStore((s) => s.path);
	const [scopes, setScopes] = useState<PresetScope[] | null>(null);
	const [scopeKey, setScopeKey] = useState('');
	const [folders, setFolders] = useState<PresetFolder[]>([]);
	const [folderId, setFolderId] = useState(NO_FOLDER);
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	const [isPublic, setIsPublic] = useState(false);
	const [selectedOnly, setSelectedOnly] = useState(false);
	const [draft, setDraft] = useState<DraftSource | null>(null);
	const [asVersion, setAsVersion] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(null);

	const selectedCount = reactFlow.getNodes().filter((n) => n.selected).length;

	useEffect(() => {
		if (!open) return;
		setMessage(null);
		setName('');
		setDescription('');
		setIsPublic(false);
		setSelectedOnly(false);
		setFolderId(NO_FOLDER);
		void (async () => {
			const source = (await isDraftPath(path)) ? await readDraftSource(path) : null;
			setDraft(source);
			setAsVersion(Boolean(source?.presetId));
			if (source) setName(source.name);
			const res = await presetScopes();
			if (!res.ok) {
				setScopes([]);
				setMessage(presetProblemText(res.problem, res.message));
				return;
			}
			setScopes(res.data);
			const preferred = source?.scope && res.data.some((s) => s.key === source.scope) ? source.scope : (localStorage.getItem('presets-library-scope') ?? '');
			setScopeKey(res.data.some((s) => s.key === preferred) ? preferred : (res.data[0]?.key ?? ''));
		})();
	}, [open, path]);

	useEffect(() => {
		if (!open || !scopeKey) return;
		void presetList(scopeKey).then((res) => setFolders(res.ok ? res.data.folders : []));
	}, [open, scopeKey]);

	/** Граф, который уйдёт: весь или выделенное (связи — только внутри выделения). */
	const flow = useMemo<FlowGraph>(() => {
		if (!open) return { nodes: [], edges: [] };
		const nodes = reactFlow.getNodes();
		const edges = reactFlow.getEdges();
		if (!selectedOnly) return { nodes, edges } as unknown as FlowGraph;
		const ids = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
		return { nodes: nodes.filter((n) => ids.has(n.id)), edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)) } as unknown as FlowGraph;
	}, [open, selectedOnly, reactFlow]);

	const converted = useMemo(() => (lookup ? toPlaygroundGraph(flow, lookup) : null), [flow, lookup]);
	const versionAllowed = Boolean(draft?.presetId && draft.scope === scopeKey);
	const willVersion = asVersion && versionAllowed;
	const canSave = Boolean(converted && converted.graph.nodes.length > 0 && scopeKey && (willVersion || name.trim()) && !busy);

	const save = async () => {
		if (!converted || !canSave) return;
		setBusy(true);
		setMessage(null);
		try {
			if (willVersion && draft?.presetId) {
				// Учётки — те, что у пресета сейчас: метки сейфа программы сайту не подходят.
				const current = await presetGet(draft.presetId);
				if (!current.ok) return setMessage(presetProblemText(current.problem, current.message));
				const res = await presetSaveVersion(draft.presetId, converted.graph, current.data.preset.accounts);
				if (!res.ok) return setMessage(presetProblemText(res.problem, res.message));
				await writeDraftSource(path, { ...draft, version: res.data.currentVersion });
				setMessage(`Сохранена версия ${res.data.currentVersion} пресета «${res.data.name}»`);
			} else {
				const res = await presetCreate({
					scope: scopeKey,
					folderId: folderId === NO_FOLDER ? null : folderId,
					name: name.trim(),
					description: description.trim(),
					graph: converted.graph,
					accounts: {},
					visibility: isPublic ? 'team' : 'owner',
				});
				if (!res.ok) return setMessage(presetProblemText(res.problem, res.message));
				// Черновик без источника становится черновиком этого пресета: следующее «В библиотеку» — новой версией.
				if (draft && !draft.presetId) await writeDraftSource(path, { ...draft, name: res.data.name, scope: scopeKey, presetId: res.data.id, version: res.data.currentVersion });
				setMessage(`Пресет «${res.data.name}» сохранён в библиотеку`);
			}
		} finally {
			setBusy(false);
		}
	};

	const tree = folderTree(folders);

	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent aria-describedby={undefined} className='w-[560px] max-w-[560px] gap-3 rounded-sm border-border bg-ws-panel p-5 sm:rounded-sm'>
				<DialogTitle className='text-base font-medium tracking-normal'>В библиотеку сайта</DialogTitle>

				{scopes === null ? (
					<Loader2 className='h-5 w-5 animate-spin text-primary' />
				) : (
					<>
						<div className='flex flex-col gap-1'>
							<span className='text-xs text-ws-4'>Библиотека</span>
							<Select value={scopeKey} onValueChange={setScopeKey} disabled={!scopes.length}>
								<SelectTrigger className='h-8'>
									<SelectValue placeholder='Нет доступных библиотек' />
								</SelectTrigger>
								<SelectContent>
									{scopes.map((s) => (
										<SelectItem key={s.key} value={s.key}>
											{scopeLabel(s)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						{versionAllowed && (
							<label className='flex items-center gap-2 text-sm text-ws-2'>
								<Checkbox checked={asVersion} onCheckedChange={(v) => setAsVersion(v === true)} />
								Новой версией пресета «{draft?.name}» (сейчас v{draft?.version})
							</label>
						)}

						{!willVersion && (
							<>
								<div className='flex flex-col gap-1'>
									<span className='text-xs text-ws-4'>Папка</span>
									<Select value={folderId} onValueChange={setFolderId}>
										<SelectTrigger className='h-8'>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value={NO_FOLDER}>Без папки</SelectItem>
											{tree.map(({ folder, depth }) => (
												<SelectItem key={folder.id} value={folder.id}>
													{`${'  '.repeat(depth)}${folder.title}`}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<Input placeholder='Название' value={name} onChange={(e) => setName(e.target.value)} className='h-8' maxLength={120} />
								<Textarea placeholder='Описание' value={description} onChange={(e) => setDescription(e.target.value)} className='min-h-16 text-sm' maxLength={2000} />
								<label className='flex items-center gap-2 text-sm text-ws-2'>
									<Checkbox checked={isPublic} onCheckedChange={(v) => setIsPublic(v === true)} />
									Публичный — видит вся команда (иначе только вы)
								</label>
							</>
						)}

						<label className='flex items-center gap-2 text-sm text-ws-2'>
							<Checkbox checked={selectedOnly} disabled={selectedCount < 1} onCheckedChange={(v) => setSelectedOnly(v === true)} />
							Только выделенные ноды ({selectedCount})
						</label>

						{!lookup ? (
							<p className='text-xs text-ws-4'>Читаю установленные плагины…</p>
						) : converted ? (
							<div className='flex flex-col gap-1'>
								<span className='text-xs text-ws-4'>
									Уйдёт нод: {converted.graph.nodes.length}, связей: {converted.graph.edges.length}
								</span>
								<ReportList report={converted.report} />
							</div>
						) : null}
					</>
				)}

				{message && <p className='text-xs text-ws-2'>{message}</p>}

				<div className='flex justify-end gap-2'>
					<Button variant='ghost' onClick={onClose}>
						Закрыть
					</Button>
					<Button disabled={!canSave} onClick={() => void save()}>
						{busy ? <Loader2 className='h-4 w-4 animate-spin' /> : willVersion ? 'Сохранить версию' : 'Сохранить'}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
