// Полное окно convertFile_v2: один ConvertSettings — источник формата, типа выхода,
// кодеков и превью. Источник медиа (вход → ручной выбор → сохранённый файл), словари и
// аппаратная проба приходят только через PluginWindowHost.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WindowProps } from '../../kit/plugin/contract';
import { DEFAULT_FILE_KINDS } from '../../kit/utils/fileName';
import { storedPathToSave, useWindowSource } from '../../kit/media/windowMedia';
import { Button } from '../../kit/ui/button';
import { ConvertPanel } from './controls';
import { outputModeForExtension } from './graph';
import { ConvertPreview } from './preview';
import { defaultConvertSettings, normalizeConvertSettings, type ConvertSettings } from './settings';
import { CONVERT_MEDIA_EXTENSIONS, CONVERT_PORT } from './windowModel';

type Props = WindowProps<Record<string, unknown>>;

export default function ConvertWindow({ value, onChange, inputs, host, lang }: Props) {
	const settings = normalizeConvertSettings(value);
	const settingsRef = useRef(settings);
	settingsRef.current = settings;
	const input = inputs.find((item) => item.port === CONVERT_PORT) ?? null;
	const savedFilePath = settings.filePath ?? '';
	// Как в 0.1: ручной выбор до закрытия окна → результат входа → сохранённый файл.
	const { source, pick } = useWindowSource({
		host,
		port: CONVERT_PORT,
		connected: !!input,
		connectedName: input?.name ?? '',
		savedPath: savedFilePath,
		extensions: CONVERT_MEDIA_EXTENSIONS,
	});
	const [fileKinds, setFileKinds] = useState<Readonly<Record<string, readonly string[]>>>(DEFAULT_FILE_KINDS);
	const hostRef = useRef(host);
	hostRef.current = host;
	const t = (ru: string, en: string) => lang === 'ru' ? ru : en;
	const update = useCallback((next: ConvertSettings) => onChange(next as unknown as Record<string, unknown>), [onChange]);
	const mode = outputModeForExtension(settings.outputExtension, fileKinds);

	useEffect(() => {
		let alive = true;
		hostRef.current.fileKinds().then((kinds) => { if (alive && kinds && Object.keys(kinds).length) setFileKinds(kinds); }).catch(() => {});
		return () => { alive = false; };
	}, []);

	const selectFile = useCallback(async () => {
		const media = await pick();
		if (!media) return;
		update({ ...settingsRef.current, filePath: storedPathToSave(media) });
	}, [pick, update]);

	return <div className='flex h-full min-h-[480px] flex-col bg-background text-foreground'>
		<div className='flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3'>
			<div><div className='text-sm font-medium'>Convert Settings</div><div className='text-xs text-muted-foreground'>{t('Формат внутри этого объекта сразу определяет тип выхода ноды.', 'The format in this object directly determines the node output type.')}</div></div>
			<Button variant='ghost' size='sm' onClick={() => update({ ...defaultConvertSettings(), filePath: settings.filePath })}>{t('Сбросить настройки', 'Reset settings')}</Button>
		</div>
		<div className='flex min-h-0 flex-1 flex-col lg:flex-row'>
			<div className='flex min-h-[280px] min-w-0 flex-1 flex-col p-4'><ConvertPreview settings={settings} mode={mode} inputs={inputs} host={host} onChange={update} source={source} lang={lang} /></div>
			<aside className='w-full shrink-0 overflow-y-auto border-t border-border p-4 lg:w-[380px] lg:border-l lg:border-t-0'><ConvertPanel settings={settings} mode={mode} onChange={update} host={host} fileKinds={fileKinds} filePath={source.path ?? source.name} onSelectFile={() => { void selectFile(); }} /></aside>
		</div>
	</div>;
}
