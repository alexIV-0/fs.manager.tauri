import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@kit/ui/tabs';
import { Cloud, File, FolderCog, KeyRound, Plug, Save, Settings, Waypoints } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PluginSortableList } from './plugin/PluginSortableList';
import TabMain from './tabs/TabMain';
import TabNodes from './tabs/TabNodes';
import TabPaths from './tabs/TabPaths';
import TabStorage from './tabs/TabStorage';
import TabKeys from './tabs/TabKeys';
import TabTypes from './tabs/TabTypes';
import { appSettings_client } from '@/Store/Settings/appSettings_client';
import type { AppSettings } from '@/types/appSettings';
import { getVersion } from '@tauri-apps/api/app';
import { plugin_Store } from '@/Store/MainWin/plugin_store';
import { useStore } from 'zustand';

// Тонкая полоса прокрутки панели вкладки; бегунок светлеет при наведении.
const SCROLLBAR =
	'[&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:rounded [&::-webkit-scrollbar-track]:bg-ws-well [&::-webkit-scrollbar-thumb]:rounded [&::-webkit-scrollbar-thumb]:bg-ws-bubble [&::-webkit-scrollbar-thumb:hover]:bg-ws-4';

// Вкладка: иконка над подписью, без подложки; выбранная — цветом акцента.
const TAB_TRIGGER =
	'min-w-[5.5rem] flex-col gap-1 rounded-none px-4 py-2 text-sm font-medium uppercase text-ws-4 hover:text-ws-2 data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none';

interface TabPanelProps {
	children?: React.ReactNode;
	index: number;
}

function CustomTabPanel(props: TabPanelProps) {
	const { children, index } = props;

	// Radix сам прячет неактивную вкладку и не рисует её содержимое — как прежний `value === index`.
	return (
		<TabsContent value={String(index)} className='mt-0 h-full overflow-hidden focus-visible:ring-0 focus-visible:ring-offset-0'>
			<div className={`h-full min-h-full overflow-auto border-b border-border px-9 py-2.5 ${SCROLLBAR}`}>{children}</div>
		</TabsContent>
	);
}

interface OptionsPopoverProps {
	open: boolean;
	handleClose: () => void;
}

export default function OptionsPopover({ open, handleClose }: OptionsPopoverProps) {
	const [tabIndex, setTabIndex] = useState(0);
	const [version, setVersion] = useState('');

	const settings = appSettings_client((s) => s.settings);
	const setFull = appSettings_client((s) => s.setFull);

	const plugins = useStore(plugin_Store, (s) => s.plugins);
	const hasUpdaterPlugin = plugins.some((p) => p.id === 'updater' && p.enabled && p.exists);
	const loaded = appSettings_client((s) => s.loaded);
	const load = appSettings_client((s) => s.load);
	const [draft, setDraft] = useState<AppSettings>(settings);
	// Ref всегда содержит свежий draft — исключает stale-closure при асинхронном сохранении.
	const draftRef = useRef(draft);
	draftRef.current = draft;

	useEffect(() => {
		if (!loaded) load();
	}, [loaded, load]);

	// При открытии модалки синхронизируем черновик с актуальным стором.
	useEffect(() => {
		if (open) setDraft(settings);
	}, [open, settings]);

	useEffect(() => {
		getVersion()
			.then(setVersion)
			.catch(() => {});
	}, []);

	const handleChange = (newValue: string) => {
		setTabIndex(Number(newValue));
	};

	const commitAndClose = async () => {
		try {
			await setFull(draftRef.current);
		} catch (e) {
			console.warn('[Options] failed to save settings on close:', e);
		}
		handleClose();
	};

	// Сохраняем при любом закрытии модалки (включая Esc).
	const handleModalClose = () => {
		void commitAndClose();
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) handleModalClose();
			}}
		>
			<DialogContent
				showClose={false}
				aria-describedby={undefined}
				className='flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 overflow-hidden rounded border-2 border-border bg-background p-0 sm:rounded'
			>
				<DialogTitle className='sr-only'>Настройки</DialogTitle>
				<Tabs value={String(tabIndex)} onValueChange={handleChange} className='flex min-h-0 flex-1 flex-col'>
					<div className='relative shrink-0'>
						{version && (
							<div className='pointer-events-none absolute left-3 top-[1.125rem] -translate-y-1/2 select-none text-[0.72rem] text-foreground opacity-[0.35]'>
								v{version}
							</div>
						)}
						<TabsList className='flex h-auto w-full justify-center rounded-none border-b border-border bg-transparent p-0'>
							<TabsTrigger value='0' className={TAB_TRIGGER}>
								<Settings strokeWidth={0.8} size={42} />
								Main
							</TabsTrigger>
							<TabsTrigger value='1' className={TAB_TRIGGER}>
								<FolderCog strokeWidth={0.8} size={42} />
								Paths
							</TabsTrigger>
							<TabsTrigger value='2' className={TAB_TRIGGER}>
								<File strokeWidth={0.8} size={42} />
								Types
							</TabsTrigger>
							<TabsTrigger value='3' className={TAB_TRIGGER}>
								<Waypoints strokeWidth={0.8} size={42} />
								Nodes
							</TabsTrigger>
							<TabsTrigger value='4' className={TAB_TRIGGER}>
								<Plug strokeWidth={0.8} size={42} />
								{hasUpdaterPlugin ? 'Plug & Update' : 'Plug'}
							</TabsTrigger>
							<TabsTrigger value='5' className={TAB_TRIGGER}>
								<Cloud strokeWidth={0.8} size={42} />
								Storage
							</TabsTrigger>
							<TabsTrigger value='6' className={TAB_TRIGGER}>
								<KeyRound strokeWidth={0.8} size={42} />
								Keys
							</TabsTrigger>
						</TabsList>
						<Button
							size='sm'
							onClick={commitAndClose}
							className='absolute right-3 top-1/2 h-7 -translate-y-1/2 gap-1.5 px-3 text-[0.8rem] [&_svg]:size-3.5'
						>
							<Save />
							Сохранить
						</Button>
					</div>

					<div className='flex min-h-0 flex-grow flex-col overflow-hidden'>
						<CustomTabPanel index={0}>
							<TabMain draft={draft} setDraft={setDraft} />
						</CustomTabPanel>
						<CustomTabPanel index={1}>
							<TabPaths />
						</CustomTabPanel>
						<CustomTabPanel index={2}>
							<TabTypes />
						</CustomTabPanel>
						<CustomTabPanel index={3}>
							<TabNodes />
						</CustomTabPanel>
						<CustomTabPanel index={4}>
							<PluginSortableList />
						</CustomTabPanel>
						<CustomTabPanel index={5}>
							<TabStorage />
						</CustomTabPanel>
						<CustomTabPanel index={6}>
							<TabKeys />
						</CustomTabPanel>
					</div>
				</Tabs>
			</DialogContent>
		</Dialog>
	);
}
