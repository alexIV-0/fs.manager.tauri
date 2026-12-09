// Вкладка «Библиотека» окна «Пресеты» (openspec/changes/add-preset-library, design Д1).
//
// Пресеты библиотеки сайта, к которой подключён токен программы: выбор библиотеки, дерево
// папок, список; «Применить», «Добавить», «Открыть черновиком», «Выгрузить файлом». Граф
// приходит в формате «Плейграунда» и переводится в вид окна нод (`fromPlaygroundGraph`) —
// что не перенеслось, показывается отчётом до действия.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@kit/ui/badge';
import { Input } from '@kit/ui/input';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Folder, FolderOpen, Loader2, RefreshCw, Search } from 'lucide-react';
import { fromPlaygroundGraph, type DescriptionLookup, type FlowGraph, type GraphReport } from '@/Utils/playgroundGraph';
import { folderTree, presetGet, presetList, presetProblemText, presetScopes, type PresetFolder, type PresetMeta, type PresetScope } from '@/Utils/presetApi';
import { buildPresetFile, presetFileName } from '@/Utils/presetFile';
import { createDraft } from '@/Utils/scenarioDrafts';
import { commands, unwrap } from '@/Utils/specta';
import { joinPath } from '@/Utils/joinPath';
import { ConversionReportDialog } from './ConversionReport';
import { reportIsEmpty } from './presetFlow';

const SCOPE_KEY = 'presets-library-scope';

/** Действие над пресетом, которое ждёт решения по отчёту перевода. */
type Pending = { report: GraphReport; title: string; run: () => void | Promise<void> };

export const scopeLabel = (scope: PresetScope) => (scope.kind === 'site' ? 'Библиотека сайта' : scope.name);

export default function LibraryPresetsTab({
	lookup,
	onApply,
	onAdd,
	onOpenDraft,
}: {
	lookup: DescriptionLookup | null;
	onApply: (flow: FlowGraph) => void;
	onAdd: (flow: FlowGraph) => void;
	onOpenDraft: (path: string) => void;
}) {
	const [scopes, setScopes] = useState<PresetScope[] | null>(null);
	const [scopeKey, setScopeKey] = useState<string>(() => localStorage.getItem(SCOPE_KEY) ?? '');
	const [folders, setFolders] = useState<PresetFolder[]>([]);
	const [presets, setPresets] = useState<PresetMeta[]>([]);
	const [folderId, setFolderId] = useState<string>('');
	const [query, setQuery] = useState('');
	const [loading, setLoading] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [pending, setPending] = useState<Pending | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const loadScopes = useCallback(async () => {
		setProblem(null);
		const res = await presetScopes();
		if (!res.ok) {
			setScopes([]);
			setProblem(presetProblemText(res.problem, res.message));
			return;
		}
		setScopes(res.data);
		setScopeKey((prev) => (res.data.some((s) => s.key === prev) ? prev : (res.data[0]?.key ?? '')));
	}, []);

	useEffect(() => {
		void loadScopes();
	}, [loadScopes]);

	const loadList = useCallback(async (key: string) => {
		if (!key) return;
		setLoading(true);
		setProblem(null);
		try {
			const res = await presetList(key);
			if (!res.ok) {
				setFolders([]);
				setPresets([]);
				setProblem(presetProblemText(res.problem, res.message));
				return;
			}
			setFolders(res.data.folders);
			setPresets(res.data.presets);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!scopeKey) return;
		localStorage.setItem(SCOPE_KEY, scopeKey);
		setFolderId('');
		setQuery('');
		void loadList(scopeKey);
	}, [scopeKey, loadList]);

	const tree = useMemo(() => folderTree(folders), [folders]);
	const shown = useMemo(() => {
		const needle = query.trim().toLocaleLowerCase('ru');
		return presets.filter((preset) => {
			if (folderId && preset.folderId !== folderId) return false;
			if (!needle) return true;
			return [preset.name, preset.description, ...preset.nodeTypes, ...preset.plugins.map((p) => `${p.id}@${p.line}`)]
				.join('\n')
				.toLocaleLowerCase('ru')
				.includes(needle);
		});
	}, [presets, folderId, query]);

	/** Пресет → граф окна нод; отчёт до действия, если что-то не переносится. */
	const withPreset = useCallback(
		async (preset: PresetMeta, title: string, act: (flow: FlowGraph, full: { version: number; scope: string }) => void | Promise<void>) => {
			if (!lookup) return;
			setBusyId(preset.id);
			setNotice(null);
			try {
				const res = await presetGet(preset.id);
				if (!res.ok) {
					setNotice(presetProblemText(res.problem, res.message));
					return;
				}
				const { flow, report } = fromPlaygroundGraph(res.data.preset.graph, lookup);
				const run = () => act(flow, { version: res.data.preset.currentVersion, scope: res.data.scope || scopeKey });
				if (!flow.nodes.length) {
					setPending({ report, title: 'Ничего не переносится в программу', run: () => setPending(null) });
					return;
				}
				if (reportIsEmpty(report)) await run();
				else setPending({ report, title, run });
			} finally {
				setBusyId(null);
			}
		},
		[lookup, scopeKey],
	);

	const exportFile = useCallback(async (preset: PresetMeta) => {
		setBusyId(preset.id);
		setNotice(null);
		try {
			const res = await presetGet(preset.id);
			if (!res.ok) {
				setNotice(presetProblemText(res.problem, res.message));
				return;
			}
			const folders = unwrap(await commands.selectFolders({ multiSelect: false }));
			if (!folders?.length) return;
			const file = buildPresetFile({ name: preset.name, description: preset.description, graph: res.data.preset.graph });
			unwrap(await commands.writeFileAtomic(joinPath(folders[0], presetFileName(preset.name)), JSON.stringify(file, null, 2)));
			setNotice(`Выгружено: ${presetFileName(preset.name)}`);
		} catch (e) {
			setNotice(`Не выгружено: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			setBusyId(null);
		}
	}, []);

	if (scopes === null) {
		return (
			<div className='flex justify-center py-8'>
				<Loader2 className='h-6 w-6 animate-spin text-primary' />
			</div>
		);
	}

	return (
		<div className='flex min-h-0 flex-1 flex-col gap-2 px-4 pb-4'>
			<div className='flex items-center gap-2'>
				<Select value={scopeKey} onValueChange={setScopeKey} disabled={!scopes.length}>
					<SelectTrigger className='h-8 w-64'>
						<SelectValue placeholder='Библиотека' />
					</SelectTrigger>
					<SelectContent>
						{scopes.map((s) => (
							<SelectItem key={s.key} value={s.key}>
								{scopeLabel(s)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<div className='relative min-w-0 flex-1'>
					<Search className='pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ws-4' />
					<Input aria-label='Поиск по пресетам' placeholder='Поиск по пресетам' value={query} onChange={(event) => setQuery(event.target.value)} className='h-8 pl-7 text-xs' />
				</div>
				<Button variant='ghost' size='icon' title='Обновить' onClick={() => (scopes.length ? void loadList(scopeKey) : void loadScopes())} className='h-8 w-8 shrink-0 [&_svg]:size-4'>
					<RefreshCw />
				</Button>
				{!lookup && <span className='text-xs text-ws-4'>Читаю установленные плагины…</span>}
			</div>

			{problem && <p className='rounded border border-border p-2 text-xs text-ws-3'>{problem}</p>}
			{notice && <p className='text-xs text-ws-3'>{notice}</p>}

			<div className='flex min-h-0 flex-1 gap-3'>
				{/* Дерево папок: «Все» + разделы библиотеки с назначением «пресеты». */}
				<div className='w-52 shrink-0 overflow-auto border-r border-border pr-2'>
					<FolderRow title='Все пресеты' depth={0} active={folderId === ''} onClick={() => setFolderId('')} />
					{tree.map(({ folder, depth }) => (
						<FolderRow key={folder.id} title={folder.title} depth={depth + 1} active={folderId === folder.id} onClick={() => setFolderId(folder.id)} />
					))}
				</div>

				<div className='min-w-0 flex-1 overflow-auto'>
					{loading ? (
						<div className='flex justify-center py-8'>
							<Loader2 className='h-6 w-6 animate-spin text-primary' />
						</div>
					) : shown.length === 0 ? (
						<p className='py-6 text-center text-sm opacity-50'>{problem ? '' : 'Пресетов нет'}</p>
					) : (
						<ul>
							{shown.map((preset) => (
								<li key={preset.id} className='mb-1 flex min-h-12 items-start gap-2 rounded border border-border p-2 hover:bg-ws-1/[0.06]'>
									<div className='flex min-w-0 flex-1 flex-col gap-0.5'>
										<p className='truncate text-sm font-medium text-ws-2'>
											{preset.name} <span className='text-xs font-normal text-ws-4'>v{preset.currentVersion}</span>
										</p>
										{preset.description && <span className='line-clamp-2 text-xs text-muted-foreground'>{preset.description}</span>}
										<div className='mt-0.5 flex flex-wrap gap-1'>
											{preset.visibility === 'team' && (
												<Badge variant='outline' className='h-[18px] rounded-full border-border px-1.5 py-0 text-[0.65rem] font-normal text-ws-2'>
													публичный
												</Badge>
											)}
											{preset.plugins.map((p) => (
												<Badge key={`${p.id}@${p.line}`} variant='outline' className='h-[18px] rounded-full border-border px-1.5 py-0 text-[0.65rem] font-normal text-ws-3'>
													#{p.id}
												</Badge>
											))}
										</div>
									</div>
									<div className='flex shrink-0 flex-wrap items-center justify-end gap-1'>
										{busyId === preset.id && <Loader2 className='h-4 w-4 animate-spin text-primary' />}
										<RowButton disabled={!lookup || busyId !== null} title='Заменить граф (поиск и описание проекта остаются)' onClick={() => void withPreset(preset, 'Применить — не всё перенесётся', (flow) => onApply(flow))}>
											Применить
										</RowButton>
										<RowButton disabled={!lookup || busyId !== null} title='Добавить ноды пресета к графу' onClick={() => void withPreset(preset, 'Добавить — не всё перенесётся', (flow) => onAdd(flow))}>
											Добавить
										</RowButton>
										<RowButton
											disabled={!lookup || busyId !== null}
											title='Открыть копией на этом компьютере, без облака'
											onClick={() =>
												void withPreset(preset, 'Черновик — не всё перенесётся', async (flow, full) => {
													const path = await createDraft(flow, { name: preset.name, scope: full.scope, presetId: preset.id, version: full.version });
													onOpenDraft(path);
												})
											}
										>
											Черновиком
										</RowButton>
										<RowButton disabled={busyId !== null} title='Сохранить файлом yuver-preset' onClick={() => void exportFile(preset)}>
											Выгрузить
										</RowButton>
									</div>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>

			<ConversionReportDialog
				report={pending?.report ?? null}
				title={pending?.title ?? ''}
				onCancel={() => setPending(null)}
				onContinue={() => {
					const run = pending?.run;
					setPending(null);
					void run?.();
				}}
			/>
		</div>
	);
}

function FolderRow({ title, depth, active, onClick }: { title: string; depth: number; active: boolean; onClick: () => void }) {
	return (
		<button
			type='button'
			onClick={onClick}
			style={{ paddingLeft: 4 + depth * 12 }}
			className={cn('flex w-full items-center gap-1.5 rounded py-1 pr-1 text-left text-xs', active ? 'bg-ws-1/15 text-ws-1' : 'text-ws-3 hover:bg-ws-1/[0.06]')}
		>
			{active ? <FolderOpen size={14} className='shrink-0' /> : <Folder size={14} className='shrink-0' />}
			<span className='truncate'>{title}</span>
		</button>
	);
}

function RowButton({ children, title, onClick, disabled }: { children: React.ReactNode; title: string; onClick: () => void; disabled?: boolean }) {
	return (
		<Button variant='ghost' title={title} disabled={disabled} onClick={onClick} className='h-[22px] min-w-0 px-2 py-0.5 text-[0.7rem] uppercase text-ws-4 hover:bg-ws-1/10 hover:text-ws-2'>
			{children}
		</Button>
	);
}
