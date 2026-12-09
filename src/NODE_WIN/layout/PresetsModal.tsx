import { memo, useState, useEffect, useCallback, useMemo } from 'react';
import { Badge } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { BookmarkPlus, Check, CloudUpload, FileOutput, Loader2, LogIn, LogOut, Save, Search, Trash2, X } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@kit/ui/tabs';
import { useNodes, useReactFlow } from '@xyflow/react';
import { nanoid } from 'nanoid';
import { migrateTimecodeSeconds } from '../utils/migrateTimecodeSeconds';
import { joinPath } from '@/Utils/joinPath';
import { tauriAPI } from '@/Utils/tauri-api';
import { commands, unwrap } from '@/Utils/specta';
import { basename, dirname } from '@/Utils/path';
import { usePathStore } from '@/Store/Node/usePathStore';
import { fromPlaygroundGraph, toPlaygroundGraph, type DescriptionLookup, type FlowGraph } from '@/Utils/playgroundGraph';
import { loadPluginDescriptions } from '@/Utils/presetApi';
import { buildPresetFile, parsePresetFile, presetFileName, PRESET_FILE_FORMAT } from '@/Utils/presetFile';
import LibraryPresetsTab from './presets/LibraryPresetsTab';
import LibrarySaveDialog from './presets/LibrarySaveDialog';
import DraftsTab from './presets/DraftsTab';
import { addFlow, applyFlowKeepingProject, reportIsEmpty } from './presets/presetFlow';

// ── Types ─────────────────────────────────────────────────────────────────────

interface PresetItem {
	name: string;
	filePath: string;
	description: string;
	tags: string[];
	valid: boolean;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

const api = tauriAPI;

async function getPressetDir(): Promise<string> {
	const userData = unwrap(await commands.getUserDataPath());
	const dir = joinPath(userData, 'pressets');
	unwrap(await commands.testAndCreateFolder(dir));
	return dir;
}

async function loadAllPresets(): Promise<PresetItem[]> {
	const dir = await getPressetDir();

	let fileNames: string[] = [];
	try {
		const result = unwrap(await commands.getSomeFromFolder(dir, [{ type: 'json', ext: ['json'] }])) as any;
		fileNames = result.json ?? [];
	} catch {
		return [];
	}

	const presets: PresetItem[] = [];
	for (const fileName of fileNames) {
		try {
			const filePath = joinPath(dir, fileName);
			const raw = unwrap(await commands.readFileSync(filePath));
			const flow = JSON.parse(raw);
			const name = fileName.replace(/\.json$/, '');
			const descNode = flow.nodes?.find((n: any) => n.type === 'description');
			const comment: string = descNode?.data?.comment ?? '';
			const excluded = new Set(['main', 'helpers']);
			const tags: string[] = [
				...new Set(
					(flow.nodes as any[])
						?.filter((n: any) => !excluded.has(n.data?.colorType))
						.map((n: any) => n.data?.pluginId)
						.filter(Boolean) ?? [],
				),
			];
			presets.push({ name, filePath, description: comment, tags, valid: isValidPresetFlow(flow) });
		} catch {
			/* skip invalid files */
		}
	}
	return presets;
}

async function getUniqueName(dir: string, baseName: string): Promise<string> {
	const exists = async (name: string) => {
		const p = joinPath(dir, `${name}.json`);
		try {
			return !!unwrap(await commands.checkFilePath(p, null));
		} catch {
			return false;
		}
	};
	if (!(await exists(baseName))) return baseName;
	let i = 1;
	while (await exists(`${baseName}_${i}`)) i++;
	return `${baseName}_${i}`;
}

function isValidPresetFlow(flow: any): boolean {
	if (!flow || !Array.isArray(flow.nodes)) return false;
	return flow.nodes.some((n: any) => n.type === 'mainSearch') && flow.nodes.some((n: any) => n.type === 'description');
}

// ── Вид ───────────────────────────────────────────────────────────────────────

/** Кнопка-значок с подсказкой (вместо MUI IconButton + Tooltip). span — чтобы подсказка
 *  работала и у выключенной кнопки. */
function IconAction({
	title,
	onClick,
	disabled,
	children,
}: {
	title: string;
	onClick: () => void;
	disabled?: boolean;
	children: React.ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className='inline-flex shrink-0'>
					<Button
						variant='ghost'
						size='icon'
						onClick={onClick}
						disabled={disabled}
						className='h-[30px] w-[30px] rounded-full text-ws-2 hover:bg-ws-1/10 hover:text-ws-1 [&_svg]:size-[18px]'
					>
						{children}
					</Button>
				</span>
			</TooltipTrigger>
			<TooltipContent className='text-xs'>{title}</TooltipContent>
		</Tooltip>
	);
}

/** Текстовая кнопка строки пресета (Apply / Add / Update). */
const ROW_BUTTON = 'h-[22px] min-w-0 px-2 py-0.5 text-[0.7rem] uppercase text-ws-4 hover:bg-ws-1/10 hover:text-ws-2';

/** Метка-тег пресета. */
const TAG = 'h-5 cursor-default rounded-full px-1.5 py-0 text-[0.65rem] font-normal';

// ── SaveNameModal ─────────────────────────────────────────────────────────────

interface SaveNameModalProps {
	open: boolean;
	onClose: () => void;
	onConfirm: (name: string) => void;
}

function SaveNameModal({ open, onClose, onConfirm }: SaveNameModalProps) {
	const [value, setValue] = useState('');

	useEffect(() => {
		if (open) setValue('');
	}, [open]);

	const handleConfirm = () => {
		if (value.trim()) onConfirm(value.trim());
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='w-[500px] max-w-[500px] gap-0 rounded-sm border-border bg-ws-panel p-6 sm:rounded-sm'
			>
				<DialogTitle className='mb-4 text-base font-medium tracking-normal'>Save current flow as preset</DialogTitle>
				<div className='flex flex-row items-center gap-2'>
					<Input
						placeholder='Preset name...'
						value={value}
						onChange={(e) => setValue(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Enter') handleConfirm();
							if (e.key === 'Escape') onClose();
						}}
						autoFocus
						className='h-9'
					/>
					<IconAction title='Save' onClick={handleConfirm} disabled={!value.trim()}>
						<Check size={18} />
					</IconAction>
					<IconAction title='Cancel' onClick={onClose}>
						<X size={18} />
					</IconAction>
				</div>
			</DialogContent>
		</Dialog>
	);
}

// ── PresetsModal ──────────────────────────────────────────────────────────────

interface PresetsModalProps {
	open: boolean;
	onClose: () => void;
}

function PresetsModal({ open, onClose }: PresetsModalProps) {
	const reactFlow = useReactFlow();
	const [presets, setPresets] = useState<PresetItem[]>([]);
	const [search, setSearch] = useState('');
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [activeTags, setActiveTags] = useState<Set<string>>(new Set());
	const [loading, setLoading] = useState(false);
	const [saveModalOpen, setSaveModalOpen] = useState(false);
	const [saveMode, setSaveMode] = useState<'all' | 'selected'>('all');
	// Библиотека сайта и черновики (add-preset-library): вкладка, описания сборок для перевода
	// графа, окно «В библиотеку», строка-итог импорта/экспорта файлов сайта.
	const [tab, setTab] = useState<'local' | 'library' | 'drafts'>('local');
	const [lookup, setLookup] = useState<DescriptionLookup | null>(null);
	const [libSaveOpen, setLibSaveOpen] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const currentPath = usePathStore((s) => s.path);
	const addPath = usePathStore((s) => s.addPath);

	const allNodes = useNodes();
	const selectedNodeCount = useMemo(() => allNodes.filter((n) => n.selected).length, [allNodes]);

	const loadPresets = useCallback(async () => {
		setLoading(true);
		try {
			setPresets(await loadAllPresets());
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (open) {
			setSearch('');
			setSelected(new Set());
			setActiveTags(new Set());
			setSaveModalOpen(false);
			setSaveMode('all');
			setNotice(null);
			setLookup(null);
			loadPresets();
			// Описания установленных сборок v2 — для перевода графа в формат сайта и обратно.
			loadPluginDescriptions()
				.then(setLookup)
				.catch(() => setLookup(() => undefined));
		}
	}, [open, loadPresets]);

	// Collect all unique tags across all presets
	const allTags = useMemo(() => {
		const tagSet = new Set<string>();
		presets.forEach((p) => p.tags.forEach((t) => tagSet.add(t)));
		return [...tagSet].sort();
	}, [presets]);

	// Filter: name search AND all active tags must be present (AND logic)
	const filtered = presets.filter((p) => {
		const matchSearch = p.name.toLowerCase().includes(search.toLowerCase());
		const matchTags = activeTags.size === 0 || [...activeTags].every((t) => p.tags.includes(t));
		return matchSearch && matchTags;
	});

	const toggleTag = (tag: string) =>
		setActiveTags((prev) => {
			const next = new Set(prev);
			next.has(tag) ? next.delete(tag) : next.add(tag);
			return next;
		});

	// ── Save current flow (full or selected only) ─────────────────────────────
	const handleSaveConfirm = useCallback(
		async (name: string) => {
			let flow: { nodes: any[]; edges: any[]; viewport: any };
			if (saveMode === 'selected') {
				const allRfNodes = reactFlow.getNodes();
				const allRfEdges = reactFlow.getEdges();
				const selNodes = allRfNodes.filter((n) => n.selected);
				const selIds = new Set(selNodes.map((n) => n.id));
				const selEdges = allRfEdges.filter((e) => selIds.has(e.source) && selIds.has(e.target));
				flow = {
					nodes: selNodes.map((n) => ({ ...n, selected: false })),
					edges: selEdges.map((e) => ({ ...e, selected: false })),
					viewport: reactFlow.getViewport(),
				};
			} else {
				flow = reactFlow.toObject() as any;
			}
			const dir = await getPressetDir();
			const finalName = await getUniqueName(dir, name);
			const filePath = joinPath(dir, `${finalName}.json`);
			unwrap(await commands.writeFileAtomic(filePath, JSON.stringify(flow, null, 2)));
			setSaveModalOpen(false);
			loadPresets();
		},
		[reactFlow, loadPresets, saveMode],
	);

	// ── Apply preset: replace entire flow ─────────────────────────────────────
	const handleApplyPreset = useCallback(
		async (preset: PresetItem) => {
			try {
				const raw = unwrap(await commands.readFileSync(preset.filePath));
				const flow = JSON.parse(raw);
				if (flow.nodes) reactFlow.setNodes(migrateTimecodeSeconds(flow.nodes));
				if (flow.edges) reactFlow.setEdges(flow.edges ?? []);
				if (flow.viewport) reactFlow.setViewport(flow.viewport);
				onClose();
			} catch {
				/* skip on read error */
			}
		},
		[reactFlow, onClose],
	);

	// ── Add preset: append all nodes/edges except mainSearch & description ────
	const handleAddPreset = useCallback(
		async (preset: PresetItem) => {
			try {
				const raw = unwrap(await commands.readFileSync(preset.filePath));
				const flow = JSON.parse(raw);
				if (!Array.isArray(flow.nodes)) {
					onClose();
					return;
				}

				const excludedTypes = new Set(['mainSearch', 'description']);
				const candidateNodes = migrateTimecodeSeconds(flow.nodes).filter((n: any) => !excludedTypes.has(n.type));
				if (!candidateNodes.length) {
					onClose();
					return;
				}

				const idMap = new Map<string, string>();
				candidateNodes.forEach((n: any) => idMap.set(n.id, `n_${nanoid(6)}`));

				const newNodes = candidateNodes.map((n: any) => ({
					...n,
					id: idMap.get(n.id)!,
					selected: true,
				}));

				const newEdges = (Array.isArray(flow.edges) ? flow.edges : [])
					.filter((e: any) => idMap.has(e.source) && idMap.has(e.target))
					.map((e: any) => ({
						...e,
						id: `e_${nanoid(6)}`,
						source: idMap.get(e.source)!,
						target: idMap.get(e.target)!,
						selected: true,
					}));

				reactFlow.setNodes((curr) => [...curr.map((n) => ({ ...n, selected: false })), ...newNodes]);
				reactFlow.setEdges((curr) => [...curr.map((e) => ({ ...e, selected: false })), ...newEdges]);
				onClose();
			} catch {
				/* skip on read error */
			}
		},
		[reactFlow, onClose],
	);

	// ── Update preset: overwrite preset file with current flow ────────────────
	const handleUpdatePreset = useCallback(
		async (preset: PresetItem) => {
			try {
				const flow = reactFlow.toObject();
				unwrap(await commands.writeFileAtomic(preset.filePath, JSON.stringify(flow, null, 2)));
				onClose();
			} catch {
				/* skip on write error */
			}
		},
		[reactFlow, onClose],
	);

	// ── Import from files ─────────────────────────────────────────────────────
	const handleImport = useCallback(async () => {
		const files = unwrap(await commands.selectFiles({
			multiSelect: true,
			filters: [{ name: 'JSON Flow Files / yuver-preset', extensions: ['json'] }],
		}));
		if (!files?.length) return;
		const dir = await getPressetDir();
		let imported = 0;
		const skipped: string[] = [];
		for (const filePath of files) {
			try {
				const raw = unwrap(await commands.readFileSync(filePath));
				const parsedJson = JSON.parse(raw);
				// Файл сайта (`yuver-preset`, add-preset-library design Д6) — переводим в граф окна нод.
				if (parsedJson?.format === PRESET_FILE_FORMAT) {
					const parsed = parsePresetFile(parsedJson);
					if (!parsed.ok || !lookup) {
						skipped.push(`${basename(filePath)}: ${parsed.ok ? 'плагины ещё не прочитаны' : parsed.problem}`);
						continue;
					}
					const { flow: converted, report } = fromPlaygroundGraph(parsed.file.graph, lookup);
					if (!converted.nodes.length) {
						skipped.push(`${basename(filePath)}: ни одна нода не переносится в программу`);
						continue;
					}
					if (!reportIsEmpty(report)) skipped.push(`${basename(filePath)}: не перенесено нод ${report.nodes.length}`);
					const finalName = await getUniqueName(dir, parsed.file.name);
					const flowFile = { nodes: converted.nodes, edges: converted.edges, viewport: { x: 0, y: 0, zoom: 1 } };
					unwrap(await commands.writeFileAtomic(joinPath(dir, `${finalName}.json`), JSON.stringify(flowFile, null, 2)));
					imported++;
					continue;
				}
				const flow = parsedJson;
				if (!isValidPresetFlow(flow)) continue;
				const baseName = basename(filePath, '.json');
				const finalName = await getUniqueName(dir, baseName);
				const destPath = joinPath(dir, `${finalName}.json`);
				unwrap(await commands.writeFileAtomic(destPath, JSON.stringify(flow, null, 2)));
				imported++;
			} catch {
				/* skip invalid */
			}
		}
		if (imported > 0) loadPresets();
		setNotice(skipped.length ? `Загружено: ${imported}. ${skipped.join('; ')}` : imported ? `Загружено: ${imported}` : null);
	}, [loadPresets, lookup]);

	// ── Export selected as site files (yuver-preset) ──────────────────────────
	const handleExportForSite = useCallback(async () => {
		if (!selected.size || !lookup) return;
		const folders = unwrap(await commands.selectFolders({ multiSelect: false }));
		if (!folders?.length) return;
		const done: string[] = [];
		const problems: string[] = [];
		for (const preset of presets) {
			if (!selected.has(preset.name)) continue;
			try {
				const flow = JSON.parse(unwrap(await commands.readFileSync(preset.filePath))) as FlowGraph;
				const { graph, report } = toPlaygroundGraph({ nodes: flow.nodes ?? [], edges: flow.edges ?? [] }, lookup);
				if (!graph.nodes.length) {
					problems.push(`${preset.name}: нет нод плагинов v2`);
					continue;
				}
				const file = buildPresetFile({ name: preset.name, description: preset.description, graph });
				unwrap(await commands.writeFileAtomic(joinPath(folders[0], presetFileName(preset.name)), JSON.stringify(file, null, 2)));
				done.push(preset.name);
				if (report.nodes.length) problems.push(`${preset.name}: не перенесено нод ${report.nodes.length}`);
			} catch (e) {
				problems.push(`${preset.name}: ${e instanceof Error ? e.message : String(e)}`);
			}
		}
		setNotice(`Выгружено для сайта: ${done.length}${problems.length ? `. ${problems.join('; ')}` : ''}`);
	}, [selected, presets, lookup]);

	// ── Export selected to folder ─────────────────────────────────────────────
	const handleExport = useCallback(async () => {
		if (!selected.size) return;
		const folders = unwrap(await commands.selectFolders({ multiSelect: false }));
		if (!folders?.length) return;
		const destDir = folders[0];
		for (const preset of presets) {
			if (!selected.has(preset.name)) continue;
			const destPath = joinPath(destDir, `${preset.name}.json`);
			unwrap(await commands.copyItem(preset.filePath, destPath, { overwrite: true }));
		}
	}, [selected, presets]);

	// ── Delete ────────────────────────────────────────────────────────────────
	const handleDelete = useCallback(async (preset: PresetItem) => {
		unwrap(await commands.deleteItem(preset.filePath));
		setPresets((prev) => prev.filter((p) => p.filePath !== preset.filePath));
		setSelected((prev) => {
			const next = new Set(prev);
			next.delete(preset.name);
			return next;
		});
	}, []);

	// ── Rename ────────────────────────────────────────────────────────────────
	const handleRename = useCallback(
		async (preset: PresetItem, newName: string) => {
			const trimmed = newName.trim();
			if (!trimmed || trimmed === preset.name) return;
			const dir = dirname(preset.filePath);
			const newPath = joinPath(dir, `${trimmed}.json`);
			unwrap(await commands.renameFile(preset.filePath, newPath));
			loadPresets();
		},
		[loadPresets],
	);

	const toggleSelect = (name: string) =>
		setSelected((prev) => {
			const next = new Set(prev);
			next.has(name) ? next.delete(name) : next.add(name);
			return next;
		});

	return (
		<>
			<Dialog
				open={open}
				onOpenChange={(next) => {
					if (!next) onClose();
				}}
			>
				<DialogContent
					aria-describedby={undefined}
					showClose={false}
					className='flex max-h-[85vh] w-[80vw] max-w-[800px] flex-col gap-0 overflow-hidden rounded-sm border-border bg-ws-panel p-0 sm:rounded-sm'
				>
					<Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className='flex min-h-0 flex-1 flex-col'>
					{/* Header */}
					<div className='shrink-0 p-4 pb-3'>
						<div className='mb-3 flex items-center gap-3'>
							<DialogTitle className='text-base font-semibold tracking-normal'>Pressets</DialogTitle>
							<TabsList className='h-8'>
								<TabsTrigger value='local' className='text-xs'>
									На этом компьютере
								</TabsTrigger>
								<TabsTrigger value='library' className='text-xs'>
									Библиотека
								</TabsTrigger>
								<TabsTrigger value='drafts' className='text-xs'>
									Черновики
								</TabsTrigger>
							</TabsList>
							<div className='ml-auto'>
								<IconAction title='В библиотеку сайта (весь граф или выделенное)' onClick={() => setLibSaveOpen(true)}>
									<CloudUpload size={18} />
								</IconAction>
							</div>
						</div>

						{/* Search + action buttons */}
						{tab === 'local' && (
						<div className='flex flex-row items-center gap-2'>
							<div className='relative flex-1'>
								<Search size={16} className='pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 text-muted-foreground' />
								<Input placeholder='Search...' value={search} onChange={(e) => setSearch(e.target.value)} className='h-8 pl-7' />
							</div>
							<IconAction
								title='Save current flow'
								onClick={() => {
									setSaveMode('all');
									setSaveModalOpen(true);
								}}
							>
								<Save size={18} />
							</IconAction>
							<IconAction
								title='Сохраняем только выделенные ноды'
								disabled={selectedNodeCount < 2}
								onClick={() => {
									setSaveMode('selected');
									setSaveModalOpen(true);
								}}
							>
								<BookmarkPlus size={18} />
							</IconAction>
							<IconAction title='Import presets' onClick={handleImport}>
								<LogIn size={18} className='rotate-90' />
							</IconAction>
							<IconAction
								title={selected.size ? `Export ${selected.size} preset(s)` : 'Select presets to export'}
								onClick={handleExport}
								disabled={!selected.size}
							>
								<LogOut size={18} className='-rotate-90' />
							</IconAction>
							<IconAction
								title={selected.size ? `Выгрузить ${selected.size} для сайта (yuver-preset)` : 'Отметьте пресеты, чтобы выгрузить для сайта'}
								onClick={handleExportForSite}
								disabled={!selected.size || !lookup}
							>
								<FileOutput size={18} />
							</IconAction>
						</div>
						)}

						{/* Tag filter row */}
						{tab === 'local' && allTags.length > 0 && (
							<div className='flex flex-wrap gap-1 pt-3'>
								{allTags.map((tag) => (
									<Badge
										key={tag}
										role='button'
										variant='outline'
										onClick={() => toggleTag(tag)}
										className={cn(
											TAG,
											'cursor-pointer',
											activeTags.has(tag)
												? 'border-transparent bg-ws-1/15 text-ws-1 hover:bg-ws-1/20'
												: 'border-border text-ws-3 hover:bg-ws-1/[0.06]',
										)}
									>
										#{tag}
									</Badge>
								))}
							</div>
						)}
						{notice && <p className='pt-2 text-xs text-ws-3'>{notice}</p>}
					</div>

					{/* List */}
					<TabsContent value='local' className='mt-0 flex-1 overflow-auto px-4 pb-4'>
						{loading ? (
							<div className='flex justify-center py-8'>
								<Loader2 className='h-6 w-6 animate-spin text-primary' />
							</div>
						) : filtered.length === 0 ? (
							<p className='py-6 text-center text-sm opacity-50'>{search || activeTags.size ? 'No matching presets' : 'No presets yet'}</p>
						) : (
							<ul>
								{filtered.map((preset) => (
									<PresetListItem
										key={preset.filePath}
										preset={preset}
										isSelected={selected.has(preset.name)}
										onToggleSelect={() => toggleSelect(preset.name)}
										onDelete={() => handleDelete(preset)}
										onRename={(name) => handleRename(preset, name)}
										onApply={() => handleApplyPreset(preset)}
										onAdd={() => handleAddPreset(preset)}
										onUpdate={() => handleUpdatePreset(preset)}
									/>
								))}
							</ul>
						)}
					</TabsContent>

					<TabsContent value='library' className='mt-0 flex min-h-0 flex-1 flex-col'>
						{tab === 'library' && (
							<LibraryPresetsTab
								lookup={lookup}
								onApply={(flow) => {
									applyFlowKeepingProject(reactFlow, flow);
									onClose();
								}}
								onAdd={(flow) => {
									addFlow(reactFlow, flow);
									onClose();
								}}
								onOpenDraft={(path) => {
									addPath(path);
									onClose();
								}}
							/>
						)}
					</TabsContent>

					<TabsContent value='drafts' className='mt-0 flex min-h-0 flex-1 flex-col'>
						{tab === 'drafts' && (
							<DraftsTab
								currentPath={currentPath}
								onOpen={(path) => {
									addPath(path);
									onClose();
								}}
							/>
						)}
					</TabsContent>
					</Tabs>
				</DialogContent>
			</Dialog>

			<LibrarySaveDialog open={libSaveOpen} onClose={() => setLibSaveOpen(false)} lookup={lookup} />

			{/* Save name modal — separate, small, on top */}
			<SaveNameModal open={saveModalOpen} onClose={() => setSaveModalOpen(false)} onConfirm={handleSaveConfirm} />
		</>
	);
}

// ── PresetListItem ────────────────────────────────────────────────────────────

interface PresetListItemProps {
	preset: PresetItem;
	isSelected: boolean;
	onToggleSelect: () => void;
	onDelete: () => void;
	onRename: (newName: string) => void;
	onApply: () => void;
	onAdd: () => void;
	onUpdate: () => void;
}

function PresetListItem({ preset, isSelected, onToggleSelect, onDelete, onRename, onApply, onAdd, onUpdate }: PresetListItemProps) {
	const [editing, setEditing] = useState(false);
	const [editValue, setEditValue] = useState(preset.name);

	const commitRename = () => {
		setEditing(false);
		onRename(editValue);
	};

	return (
		<li
			className={cn(
				'mb-1 flex min-h-12 cursor-default items-start gap-1 rounded border p-1 transition-colors',
				isSelected ? 'border-ws-4 bg-ws-1/[0.16] hover:bg-ws-1/[0.16]' : 'border-border bg-transparent hover:bg-ws-1/[0.08]',
			)}
		>
			{/* Checkbox for export selection */}
			<Checkbox
				checked={isSelected}
				onCheckedChange={() => onToggleSelect()}
				onClick={(e) => e.stopPropagation()}
				tabIndex={-1}
				className='ml-1 mt-2 shrink-0 border-ws-4'
			/>

			{/* Name / Description / Tags */}
			<div className='flex min-w-0 flex-1 flex-col gap-0.5 py-1'>
				{editing ? (
					<Input
						value={editValue}
						onChange={(e) => setEditValue(e.target.value)}
						onBlur={commitRename}
						onKeyDown={(e) => {
							if (e.key === 'Enter') commitRename();
							if (e.key === 'Escape') {
								setEditing(false);
								setEditValue(preset.name);
							}
						}}
						onClick={(e) => e.stopPropagation()}
						autoFocus
						className='mb-0.5 h-7'
					/>
				) : (
					<p
						className='cursor-text select-none truncate text-base font-medium text-ws-2 hover:underline'
						onDoubleClick={(e) => {
							e.stopPropagation();
							setEditing(true);
							setEditValue(preset.name);
						}}
					>
						{preset.name}
					</p>
				)}

				{/* Double-click on description → apply preset */}
				{preset.description && (
					<span
						onDoubleClick={(e) => {
							e.stopPropagation();
							onApply();
						}}
						className='cursor-pointer select-none overflow-hidden text-ellipsis text-xs text-muted-foreground hover:opacity-80'
					>
						{preset.description}
					</span>
				)}

				{preset.tags.length > 0 && (
					<div className='mt-0.5 flex flex-wrap gap-1'>
						{preset.tags.map((tag) => (
							<Badge key={tag} variant='outline' className={cn(TAG, 'h-[18px] border-border text-ws-2')}>
								#{tag}
							</Badge>
						))}
					</div>
				)}
			</div>

			{/* Right side: Apply / Add / Update + Delete */}
			<div className='mt-0.5 flex shrink-0 items-center gap-1'>
				<Tooltip>
					<TooltipTrigger asChild>
						<span className='inline-flex'>
							<Button
								variant='ghost'
								disabled={!preset.valid}
								onClick={(e) => {
									e.stopPropagation();
									onApply();
								}}
								className={ROW_BUTTON}
							>
								Apply
							</Button>
						</span>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>
						{preset.valid ? 'Replace flow with this preset' : 'Preset has no mainSearch/description'}
					</TooltipContent>
				</Tooltip>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							onClick={(e) => {
								e.stopPropagation();
								onAdd();
							}}
							className={ROW_BUTTON}
						>
							Add
						</Button>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Append preset nodes to current flow (excluding mainSearch & description)</TooltipContent>
				</Tooltip>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							onClick={(e) => {
								e.stopPropagation();
								onUpdate();
							}}
							className={ROW_BUTTON}
						>
							Update
						</Button>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Overwrite this preset with current flow</TooltipContent>
				</Tooltip>
				<Button
					variant='ghost'
					size='icon'
					onClick={(e) => {
						e.stopPropagation();
						onDelete();
					}}
					className='h-[26px] w-[26px] shrink-0 rounded-full p-1 text-ws-4 hover:bg-transparent hover:text-destructive [&_svg]:size-[18px]'
				>
					<Trash2 strokeWidth={1.2} size={18} />
				</Button>
			</div>
		</li>
	);
}

export default memo(PresetsModal);
