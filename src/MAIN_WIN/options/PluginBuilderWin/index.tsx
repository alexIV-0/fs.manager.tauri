// Билдер плагинов — модалка главного окна (только dev). Два режима по формату плагина:
//   v1 — вкладки plugin.json, поля (ui.json), код;
//   v2 (`apiVersion: 2`) — plugin.json, «Нода» (описание из node.ts), «Код» (run.ts); состояние
//   и сохранение — v2/useV2Builder.ts, node.ts правит node-скрипт точечно (add-v2-plugin-builder).
// Плагин читается из plugins-dev, сохраняется туда же, «Build & Load» собирает его и загружает
// в программу. Компонент остаётся смонтированным между открытиями, поэтому правки не теряются.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, FilePlus, Hammer, Save, X } from 'lucide-react';
import { emit } from '@tauri-apps/api/event';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Separator } from '@kit/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@kit/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { joinPath } from '@/Utils/joinPath';
import { commands, unwrap } from '@/Utils/specta';
import { clearPluginCache } from '@/PluginAPI/loader';
import { Tab1PluginJson } from './Tab1PluginJson';
import { Tab2UiBuilder } from './Tab2UiBuilder';
import { Tab3ScriptPreview } from './Tab3ScriptPreview';
import { LoadPluginDialog } from './LoadPluginDialog';
import type { PluginJsonData, UiJsonData } from './types';
import { DEFAULT_PLUGIN_JSON, makeDefaultUiJson, generateScriptTemplate, normalizeUiJson } from './types';
import { useV2Builder } from './v2/useV2Builder';
import type { V2Plugin } from './v2/model';
import { TabPluginJsonV2 } from './v2/TabPluginJsonV2';
import { TabNodeV2 } from './v2/TabNodeV2';
import { TabCodeV2 } from './v2/TabCodeV2';
import { NewPluginDialog } from './v2/NewPluginDialog';
import { FormatWarning } from './v2/FormatWarning';

// В режиме v2 те же значения: 'plugin' — plugin.json, 'ui' — «Нода», 'script' — «Код» (run.ts).
type BuilderTab = 'plugin' | 'ui' | 'script';

interface PluginBuilderProps {
	/** Открыта ли модалка. Сам компонент между открытиями не размонтируется. */
	open: boolean;
	onClose: () => void;
}

// Глубокое сравнение объектов для отслеживания изменений
function deepEqual(a: any, b: any): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/** Не пускаем рабочие клавиши билдера в главное окно; Esc закрывает модалку, F12 — DevTools. */
function isolateKeys(e: React.KeyboardEvent) {
	if (e.key !== 'F12' && e.key !== 'Escape') e.stopPropagation();
}

const toolbarButton = 'h-7 shrink-0 gap-1.5 px-2.5 text-xs [&_svg]:size-3';

/** Подпись вкладки с точкой «есть несохранённые правки». */
function TabLabel({ text, changed }: { text: string; changed: boolean }) {
	return (
		<span className='relative inline-flex'>
			{text}
			{changed && <span className='absolute -right-2 -top-1 h-1.5 w-1.5 rounded-full bg-warning' />}
		</span>
	);
}

export default function PluginBuilder({ open, onClose }: PluginBuilderProps) {
	const [tab, setTab] = useState<BuilderTab>('plugin');
	const [resetKey, setResetKey] = useState(0);
	const [pluginJson, setPluginJson] = useState<PluginJsonData>({ ...DEFAULT_PLUGIN_JSON });
	const [uiJson, setUiJson] = useState<UiJsonData>(makeDefaultUiJson);
	const [scriptContent, setScriptContent] = useState<string | null>(null);
	const [loadedPath, setLoadedPath] = useState<string | null>(null);
	const [loadDialogOpen, setLoadDialogOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [building, setBuilding] = useState(false);
	const [status, setStatus] = useState<{ type: 'success' | 'error'; msg: string; fullPath?: string } | null>(null);
	/** Формат открытого плагина. */
	const [mode, setMode] = useState<'v1' | 'v2'>('v1');
	const v2 = useV2Builder();
	const [newDialogOpen, setNewDialogOpen] = useState(false);

	// Состояния для отслеживания изменений
	const [pluginJsonChanged, setPluginJsonChanged] = useState(false);
	const [uiJsonChanged, setUiJsonChanged] = useState(false);
	const [scriptChanged, setScriptChanged] = useState(false);

	// Рефы для хранения исходных значений
	const initialPluginJsonRef = useRef<PluginJsonData | null>(null);
	const initialUiJsonRef = useRef<UiJsonData | null>(null);
	const initialScriptRef = useRef<string | null>(null);

	// Синхронизация name (Tab1) ↔ label (Tab2): активна пока они не разошлись вручную
	const [nameLabelLinked, setNameLabelLinked] = useState(true);
	const nameLabelLinkedRef = useRef(true);
	nameLabelLinkedRef.current = nameLabelLinked;
	const pluginJsonRef = useRef(pluginJson);
	pluginJsonRef.current = pluginJson;

	// Фокус — в билдер при открытии: рабочие клавиши не уходят в главное окно.
	const rootRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (open) rootRef.current?.focus();
	}, [open]);

	const handleLoad = (data: { pluginJson: PluginJsonData; uiJson: UiJsonData; scriptContent: string | null; folderPath: string }) => {
		setMode('v1');
		setPluginJson(data.pluginJson);
		const normalized = normalizeUiJson(data.uiJson);
		setUiJson(normalized);
		setScriptContent(data.scriptContent);
		setLoadedPath(data.folderPath);
		setStatus(null);
		// Сохраняем исходные значения
		initialPluginJsonRef.current = { ...data.pluginJson };
		initialUiJsonRef.current = { ...normalized };
		initialScriptRef.current = data.scriptContent;
		// Сбрасываем флаги изменений
		setPluginJsonChanged(false);
		setUiJsonChanged(false);
		setScriptChanged(false);
		// Синхронизация name↔label: активна только если они совпадают при загрузке
		const linked = data.pluginJson.name === normalized.data.label;
		setNameLabelLinked(linked);
		nameLabelLinkedRef.current = linked;
	};

	// Обёртки для отслеживания изменений
	const handlePluginJsonChange = useCallback((data: PluginJsonData) => {
		setPluginJson(data);
		// id → type (всегда), name → label (пока линк активен) — один вызов setUiJson
		setUiJson((prev) => {
			const nextType = data.id;
			const nextLabel = nameLabelLinkedRef.current ? data.name : prev.data.label;
			if (prev.type === nextType && prev.data.label === nextLabel) return prev;
			if (initialUiJsonRef.current) setUiJsonChanged(true);
			return { ...prev, type: nextType, data: { ...prev.data, label: nextLabel } };
		});
		if (initialPluginJsonRef.current && !deepEqual(data, initialPluginJsonRef.current)) {
			setPluginJsonChanged(true);
		} else {
			setPluginJsonChanged(false);
		}
	}, []);

	const handleUiJsonChange = useCallback((data: UiJsonData) => {
		setUiJson(data);
		// Если label изменился и расходится с name — рвём линк
		if (nameLabelLinkedRef.current && data.data.label !== pluginJsonRef.current.name) {
			setNameLabelLinked(false);
			nameLabelLinkedRef.current = false;
		}
		if (initialUiJsonRef.current && !deepEqual(data, initialUiJsonRef.current)) {
			setUiJsonChanged(true);
		} else {
			setUiJsonChanged(false);
		}
	}, []);

	const handleScriptChange = useCallback((content: string | null) => {
		setScriptContent(content);
		if (initialScriptRef.current !== null && content !== initialScriptRef.current) {
			setScriptChanged(true);
		} else {
			setScriptChanged(false);
		}
	}, []);

	const handleNew = useCallback(() => {
		setPluginJson({ ...DEFAULT_PLUGIN_JSON });
		setUiJson(makeDefaultUiJson());
		setScriptContent(null);
		setLoadedPath(null);
		setStatus(null);
		initialPluginJsonRef.current = null;
		initialUiJsonRef.current = null;
		initialScriptRef.current = null;
		setPluginJsonChanged(false);
		setUiJsonChanged(false);
		setScriptChanged(false);
		setNameLabelLinked(true);
		nameLabelLinkedRef.current = true;
		setResetKey((k) => k + 1);
		setTab('plugin');
	}, []);

	const v2Load = v2.load;
	const handleLoadV2 = useCallback(
		(data: V2Plugin) => {
			v2Load(data);
			setMode('v2');
			setStatus(null);
		},
		[v2Load],
	);

	const getTargetFolder = async (): Promise<string> => {
		if (loadedPath) {
			// If id was changed after loading/saving, follow the new id
			const loadedFolder = loadedPath.split(/[\\/]/).pop();
			if (loadedFolder === pluginJson.id) return loadedPath;
		}
		const devPath = unwrap(await commands.getPluginsDevPath());
		return joinPath(devPath, pluginJson.id);
	};

	const handleSave = async () => {
		setSaving(true);
		setStatus(null);
		try {
			const folder = await getTargetFolder();

			// Сохраняем только изменённые файлы
			if (pluginJsonChanged || !initialPluginJsonRef.current) {
				unwrap(await commands.writeFileAtomic(joinPath(folder, 'plugin.json'), JSON.stringify(pluginJson, null, '\t')));
			}
			if (uiJsonChanged || !initialUiJsonRef.current) {
				unwrap(await commands.writeFileAtomic(joinPath(folder, 'ui.json'), JSON.stringify(uiJson, null, '\t')));
			}
			if (scriptChanged || !initialScriptRef.current) {
				const scriptName = pluginJson.main.replace('.js', '.ts');
				const scriptPath = joinPath(folder, scriptName);
				unwrap(
					await commands.writeFileAtomic(
						scriptPath,
						scriptContent ?? generateScriptTemplate(pluginJson.main.replace(/\.js$/, 'Func')),
					),
				);
			}

			// Обновляем исходные значения после сохранения
			initialPluginJsonRef.current = { ...pluginJson };
			initialUiJsonRef.current = { ...uiJson };
			initialScriptRef.current = scriptContent;
			setPluginJsonChanged(false);
			setUiJsonChanged(false);
			setScriptChanged(false);

			setLoadedPath(folder);
			// Показываем только имя папки куда сохранился плагин
			const folderName = folder.split(/[\\/]/).pop() || folder;
			setStatus({ type: 'success', msg: `Сохранено → ${folderName}`, fullPath: folder });
		} catch (e: any) {
			setStatus({ type: 'error', msg: e.message });
		} finally {
			setSaving(false);
		}
	};

	/** v2: сохранить; отказ — в строку статуса, сборка тогда не идёт. */
	const saveV2 = async (): Promise<boolean> => {
		setSaving(true);
		setStatus(null);
		try {
			const res = await v2.save();
			setStatus({ type: res.ok ? 'success' : 'error', msg: res.msg, fullPath: res.detail });
			return res.ok;
		} finally {
			setSaving(false);
		}
	};

	const handleBuild = async () => {
		// Сборка общая (plugin_build собирает и v2); id и линия — из plugin.json открытого режима.
		const target = mode === 'v2' && v2.manifest ? { id: v2.manifest.id, version: v2.manifest.version } : { id: pluginJson.id, version: pluginJson.version };
		if (mode === 'v2') {
			if (!(await saveV2())) return;
		} else {
			await handleSave();
		}
		setBuilding(true);
		setStatus(null);
		try {
			const result = await window.tauriAPI.invoke<{
				success: boolean;
				stdout?: string;
				stderr?: string;
				error?: string;
			}>('plugin_build', target.id);
			if (result.success) {
				// Кэш загрузчика этого окна (манифест, run.js, окно v2) — иначе превью конструктора и
				// окно плагина в нём брали бы прежнюю сборку той же линии.
				clearPluginCache(target.id, target.version);
				// Пере-собранную версию сначала выгружаем: load_plugin_internal при уже
				// загруженном ключе молча выходит и не перечитывает свежий ui.json/manifest.
				try {
					await window.plugins.unloadPlugin(target.id, target.version);
				} catch {
					/* не был загружен — нормально */
				}
				try {
					await window.plugins.loadPlugin(`${target.id}@${target.version}`);
				} catch (e: any) {
					setStatus({ type: 'error', msg: `Собрано, но не загрузилось: ${e?.message ?? e}` });
					return;
				}
				// Просим все окна перечитать список плагинов (палитра нод + список в настройках).
				await emit('plugins-changed', { id: target.id, version: target.version });
				setStatus({ type: 'success', msg: `Собрано и загружено: ${target.id}@${target.version}` });
			} else {
				setStatus({ type: 'error', msg: result.error ?? result.stderr ?? 'Build failed' });
			}
		} catch (e: any) {
			setStatus({ type: 'error', msg: e.message });
		} finally {
			setBuilding(false);
		}
	};

	const isBusy = saving || building;
	const isV2 = mode === 'v2' && !!v2.manifest && !!v2.node && !!v2.plugin;

	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex h-[90%] w-[90%] max-w-none flex-col gap-0 overflow-hidden rounded border-2 border-border bg-ws-well p-0 sm:rounded'
			>
				<DialogTitle className='sr-only'>Билдер плагинов</DialogTitle>
				<div
					ref={rootRef}
					tabIndex={-1}
					onKeyDown={isolateKeys}
					onKeyUp={isolateKeys}
					className='flex h-full w-full flex-col overflow-hidden bg-ws-well text-ws-1 outline-none'
				>
			<Tabs value={tab} onValueChange={(v) => setTab(v as BuilderTab)} className='flex min-h-0 flex-1 flex-col'>
				{/* ── Панель инструментов ── */}
				<div className='flex h-11 shrink-0 items-center gap-2 border-b border-border bg-ws-panel px-3'>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button variant='ghost' className={toolbarButton} onClick={onClose}>
								<X />
								Закрыть
							</Button>
						</TooltipTrigger>
						<TooltipContent className='text-xs'>Закрыть билдер; несохранённые правки останутся до следующего открытия</TooltipContent>
					</Tooltip>

					<Separator orientation='vertical' className='mx-1 h-5' />

					<Button variant='outline' className={toolbarButton} onClick={() => setNewDialogOpen(true)} disabled={isBusy}>
						<FilePlus />
						Новый
					</Button>

					<Button variant='outline' className={toolbarButton} onClick={() => setLoadDialogOpen(true)} disabled={isBusy}>
						<ArrowDownToLine />
						Загрузить
					</Button>

					<Separator orientation='vertical' className='mx-1 h-5' />

					{isV2 ? (
						<TabsList className='h-8 bg-ws-control p-0.5'>
							<TabsTrigger value='plugin' className='h-7 px-3 text-xs'>
								<TabLabel text='plugin.json' changed={v2.manifestChanged} />
							</TabsTrigger>
							<TabsTrigger value='ui' className='h-7 px-3 text-xs'>
								<TabLabel text='Нода' changed={v2.nodeChanged} />
							</TabsTrigger>
							<TabsTrigger value='script' className='h-7 px-3 text-xs'>
								<TabLabel text='Код' changed={v2.runChanged} />
							</TabsTrigger>
						</TabsList>
					) : (
						<TabsList className='h-8 bg-ws-control p-0.5'>
							<TabsTrigger value='plugin' className='h-7 px-3 text-xs'>
								<TabLabel text='plugin.json' changed={pluginJsonChanged} />
							</TabsTrigger>
							<TabsTrigger value='ui' className='h-7 px-3 text-xs'>
								<TabLabel text='ui.json' changed={uiJsonChanged} />
							</TabsTrigger>
							<TabsTrigger value='script' className='h-7 px-3 text-xs'>
								<TabLabel text='script' changed={scriptChanged} />
							</TabsTrigger>
						</TabsList>
					)}
					<span className='font-mono text-[0.625rem] text-ws-4' title='Формат открытого плагина'>
						{isV2 ? 'v2' : 'v1'}
					</span>

					<div className='min-w-0 flex-1' />

					{status && (
						<Tooltip>
							<TooltipTrigger asChild>
								<span
									className={cn(
										'max-w-[320px] truncate text-[0.6875rem]',
										status.type === 'success' ? 'text-success' : 'text-destructive',
										status.fullPath ? 'cursor-help' : 'cursor-default',
									)}
								>
									{status.msg}
								</span>
							</TooltipTrigger>
							{status.fullPath && <TooltipContent className='text-xs'>{status.fullPath}</TooltipContent>}
						</Tooltip>
					)}

					<Button
						variant='outline'
						className={cn(toolbarButton, 'border-warning/40 text-warning hover:bg-warning/10 hover:text-warning')}
						onClick={handleBuild}
						disabled={isBusy}
					>
						<Hammer />
						{building ? 'Сборка...' : 'Build & Load'}
					</Button>

					<Button className={toolbarButton} onClick={isV2 ? () => void saveV2() : handleSave} disabled={isBusy}>
						<Save />
						{saving ? 'Сохранение...' : 'Сохранить'}
					</Button>
				</div>

				{/* ── v2: предупреждение о формате сохранённых настроек — над вкладками ── */}
				{isV2 && <FormatWarning changes={v2.formatChanges} />}

				{/* ── Содержимое вкладок (неактивная вкладка размонтируется, как раньше) ── */}
				{isV2 && v2.manifest && v2.node && v2.plugin ? (
					<>
						<TabsContent value='plugin' className='mt-0 min-h-0 flex-1 overflow-auto focus-visible:ring-0 focus-visible:ring-offset-0'>
							<TabPluginJsonV2 manifest={v2.manifest} onChange={v2.setManifest} />
						</TabsContent>
						<TabsContent value='ui' className='mt-0 min-h-0 flex-1 overflow-hidden focus-visible:ring-0 focus-visible:ring-offset-0'>
							<TabNodeV2
								key={`v2-node-${v2.loadKey}`}
								node={v2.node}
								onChange={v2.setNode}
								manifest={v2.manifest}
								locked={v2.plugin.locked}
								hasUpgrade={v2.plugin.hasUpgrade}
							/>
						</TabsContent>
						<TabsContent value='script' className='mt-0 min-h-0 flex-1 overflow-hidden focus-visible:ring-0 focus-visible:ring-offset-0'>
							<TabCodeV2 key={`v2-code-${v2.loadKey}`} value={v2.runTs} onChange={v2.setRunTs} />
						</TabsContent>
					</>
				) : (
				<>
				<TabsContent value='plugin' className='mt-0 min-h-0 flex-1 overflow-auto focus-visible:ring-0 focus-visible:ring-offset-0'>
					<Tab1PluginJson data={pluginJson} onChange={handlePluginJsonChange} />
				</TabsContent>
				<TabsContent value='ui' className='mt-0 min-h-0 flex-1 overflow-hidden focus-visible:ring-0 focus-visible:ring-offset-0'>
					<Tab2UiBuilder key={`${loadedPath ?? 'new'}-${resetKey}`} uiJson={uiJson} onChange={handleUiJsonChange} />
				</TabsContent>
				<TabsContent value='script' className='mt-0 min-h-0 flex-1 overflow-hidden focus-visible:ring-0 focus-visible:ring-offset-0'>
					<Tab3ScriptPreview
						key={`script-${resetKey}`}
						pluginJson={pluginJson}
						scriptContent={scriptContent}
						onScriptChange={handleScriptChange}
					/>
				</TabsContent>
				</>
				)}
			</Tabs>

			<LoadPluginDialog open={loadDialogOpen} onClose={() => setLoadDialogOpen(false)} onLoad={handleLoad} onLoadV2={handleLoadV2} />
			<NewPluginDialog
				open={newDialogOpen}
				onClose={() => setNewDialogOpen(false)}
				onNewV1={() => {
					handleNew();
					setMode('v1');
				}}
				onCreatedV2={(data) => {
					handleLoadV2(data);
					setTab('ui');
					setStatus({ type: 'success', msg: `Создан плагин v2: ${data.manifest.id}`, fullPath: data.folderPath });
				}}
			/>
				</div>
			</DialogContent>
		</Dialog>
	);
}
