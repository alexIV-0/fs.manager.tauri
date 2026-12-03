// Загрузка плагина из plugins-dev: список папок с поиском, чтение plugin.json, ui.json и кода.
import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import type { PluginJsonData, UiJsonData } from './types';
import { joinPath } from '@/Utils/joinPath';
import { commands, unwrap } from '@/Utils/specta';
import { BuilderDialog, dialogButtonClass } from './jsonUi';

interface LoadPluginDialogProps {
	open: boolean;
	onClose: () => void;
	onLoad: (data: { pluginJson: PluginJsonData; uiJson: UiJsonData; scriptContent: string | null; folderPath: string }) => void;
}

export function LoadPluginDialog({ open, onClose, onLoad }: LoadPluginDialogProps) {
	const [plugins, setPlugins] = useState<string[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [query, setQuery] = useState('');

	useEffect(() => {
		if (!open) return;
		setQuery('');
		setLoading(true);
		setError(null);
		(async () => {
			try {
				const devPath = unwrap(await commands.getPluginsDevPath());
				const result: any = unwrap(await commands.getSomeFromFolder(devPath, [{ type: 'folders', ext: [] }]));
				const folders: string[] = result?.folders ?? [];
				setPlugins(folders.filter((f) => !f.startsWith('_')));
			} catch (e: any) {
				setError(e.message);
			} finally {
				setLoading(false);
			}
		})();
	}, [open]);

	const visiblePlugins = useMemo(() => {
		const sorted = [...plugins].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
		const q = query.trim().toLowerCase();
		if (!q) return sorted;
		return sorted.filter((name) => name.toLowerCase().includes(q));
	}, [plugins, query]);

	const handleSelect = async (folderName: string) => {
		try {
			const devPath = unwrap(await commands.getPluginsDevPath());
			const folderPath = joinPath(devPath, folderName);

			const pjRaw = unwrap(await commands.readFileSync(joinPath(folderPath, 'plugin.json')));
			const pluginJson: PluginJsonData = JSON.parse(pjRaw);

			const ujRaw = unwrap(await commands.readFileSync(joinPath(folderPath, 'ui.json')));
			const uiJson: UiJsonData = JSON.parse(ujRaw);

			let scriptContent: string | null = null;
			try {
				const scriptName = pluginJson.main.replace('.js', '.ts');
				scriptContent = unwrap(await commands.readFileSync(joinPath(folderPath, scriptName)));
			} catch {
				/* no script yet */
			}

			onLoad({ pluginJson, uiJson, scriptContent, folderPath });
			onClose();
		} catch (e: any) {
			setError(`Ошибка загрузки: ${e.message}`);
		}
	};

	return (
		<BuilderDialog
			open={open}
			onClose={onClose}
			title='Загрузить плагин из plugins-dev'
			className='max-w-md'
			footer={
				<Button variant='ghost' className={dialogButtonClass} onClick={onClose}>
					Отмена
				</Button>
			}
		>
			<div className='flex max-h-[60vh] flex-col'>
				<div className='shrink-0 border-b border-border pb-2'>
					<Input
						variant='box'
						autoFocus
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder='Поиск...'
						className='h-8 text-[0.8125rem]'
					/>
				</div>
				<div className='min-h-0 flex-1 overflow-auto'>
					{loading && (
						<div className='flex justify-center p-4'>
							<Loader2 className='h-5 w-5 animate-spin text-ws-3' />
						</div>
					)}
					{error && <div className='px-2 py-2 text-xs text-destructive'>{error}</div>}
					{!loading &&
						visiblePlugins.map((name) => (
							<button
								key={name}
								type='button'
								onClick={() => handleSelect(name)}
								className='block w-full border-b border-border px-2 py-2 text-left text-[0.8125rem] text-ws-1 hover:bg-ws-hover'
							>
								{name}
							</button>
						))}
					{!loading && plugins.length === 0 && !error && (
						<div className='p-4 text-center text-xs text-ws-4'>Нет плагинов в plugins-dev</div>
					)}
					{!loading && plugins.length > 0 && visiblePlugins.length === 0 && (
						<div className='p-4 text-center text-xs text-ws-4'>Ничего не найдено</div>
					)}
				</div>
			</div>
		</BuilderDialog>
	);
}
