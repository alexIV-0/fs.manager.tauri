// «Новый» плагин: выбор формата. v2 (по умолчанию) — id и имя → node-source `create` (заготовка
// plugins-dev/_template и случай проверки) → загрузка созданного. v1 — прежняя пустая заготовка.

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { BuilderDialog, ToggleChip, dialogButtonClass } from '../jsonUi';
import type { V2Plugin } from './model';
import { PLUGIN_ID_RE, createPluginV2, loadPluginV2, refusalText } from './nodeSource';

export function NewPluginDialog({
	open,
	onClose,
	onNewV1,
	onCreatedV2,
}: {
	open: boolean;
	onClose: () => void;
	onNewV1: () => void;
	onCreatedV2: (data: V2Plugin) => void;
}) {
	const [format, setFormat] = useState<1 | 2>(2);
	const [id, setId] = useState('');
	const [name, setName] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setFormat(2);
		setId('');
		setName('');
		setError(null);
	}, [open]);

	const idOk = PLUGIN_ID_RE.test(id);

	const create = async () => {
		if (format === 1) {
			onNewV1();
			onClose();
			return;
		}
		if (!idOk) return;
		setBusy(true);
		setError(null);
		try {
			const res = await createPluginV2(id, name.trim() || id);
			if (!res.ok) {
				setError(refusalText(res));
				return;
			}
			onCreatedV2(await loadPluginV2(id));
			onClose();
		} catch (e: any) {
			setError(`${e?.message ?? e}`);
		} finally {
			setBusy(false);
		}
	};

	return (
		<BuilderDialog
			open={open}
			onClose={busy ? () => {} : onClose}
			title='Новый плагин'
			className='max-w-md'
			footer={
				<>
					<Button variant='ghost' className={dialogButtonClass} onClick={onClose} disabled={busy}>
						Отмена
					</Button>
					<Button className={dialogButtonClass} onClick={create} disabled={busy || (format === 2 && !idOk)}>
						{busy && <Loader2 className='animate-spin' />}
						{format === 2 ? 'Создать' : 'Пустая заготовка v1'}
					</Button>
				</>
			}
		>
			<div className='flex flex-col gap-3 text-xs'>
				<div className='flex items-center gap-2'>
					<span className='text-ws-3'>Формат:</span>
					<ToggleChip active={format === 2} onClick={() => setFormat(2)}>
						v2 — plugin.json + node.ts + run.ts
					</ToggleChip>
					<ToggleChip active={format === 1} onClick={() => setFormat(1)}>
						v1
					</ToggleChip>
				</div>

				{format === 2 ? (
					<>
						<label className='flex flex-col gap-1'>
							<span className='text-ws-3'>id — папка plugins-dev и тип ноды</span>
							<Input
								variant='box'
								autoFocus
								value={id}
								onChange={(e) => setId(e.target.value.replace(/\s/g, ''))}
								onKeyDown={(e) => {
									if (e.key === 'Enter') void create();
								}}
								placeholder='myNode'
								className='h-8 font-mono text-[0.8125rem]'
							/>
							{id && !idOk && <span className='text-destructive'>Латинская буква в начале, дальше буквы, цифры и «_»</span>}
						</label>
						<label className='flex flex-col gap-1'>
							<span className='text-ws-3'>Имя (name в plugin.json)</span>
							<Input
								variant='box'
								value={name}
								onChange={(e) => setName(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === 'Enter') void create();
								}}
								placeholder={id || 'My Node'}
								className='h-8 text-[0.8125rem]'
							/>
						</label>
						<span className='text-ws-4'>
							Создаётся из заготовки plugins-dev/_template вместе со случаем проверки scripts/plugin-cases/&lt;id&gt;.mjs и сразу открывается.
						</span>
					</>
				) : (
					<span className='text-ws-4'>Прежняя пустая заготовка v1 (plugin.json + ui.json + скрипт). Файлы появятся при первом сохранении.</span>
				)}

				{error && <div className='whitespace-pre-wrap break-words text-destructive'>{error}</div>}
			</div>
		</BuilderDialog>
	);
}
