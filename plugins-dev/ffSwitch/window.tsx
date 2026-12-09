// Полное окно ffSwitch 0.2: прежние VideoAdjustEdit + host-only ручные медиа и hardware.
// Сохранённые project-relative fg/bgFilePath разрешает хозяин (media.resolve), новый выбор
// идёт через media.pick и сохраняется storedPath хозяина; подключённый вход даёт
// media.input. Никаких команд, сторов и общего fs.

import { useEffect, useState } from 'react';
import type { WindowMedia, WindowProps } from '../../kit/plugin/contract';
import type { HwCaps } from '../../kit/media/hwEncode';
import { Button } from '../../kit/ui/button';
import { VideoAdjustPanel } from './controls';
import { FfSwitchPreview } from './preview';
import { defaultVideoAdjustSettings, normalizeVideoAdjustSettings, type VideoAdjustSettings } from './settings';
import { BG_PORT, FG_PORT, manualPreviewActive, pickPreviewMedia, resolveSavedPreviewMedia, type ManualSlot } from './windowModel';

type Props = WindowProps<Record<string, unknown>>;

export default function FfSwitchWindow({ value, onChange, inputs, host, lang }: Props) {
	const settings = normalizeVideoAdjustSettings(value);
	const [manualFg, setManualFg] = useState<WindowMedia | null>(null);
	const [manualBg, setManualBg] = useState<WindowMedia | null>(null);
	const [manualOverride, setManualOverride] = useState({ fg: false, bg: false });
	const [hwCaps, setHwCaps] = useState<HwCaps | null>(null);
	const [message, setMessage] = useState('');
	const update = (next: VideoAdjustSettings) => onChange(next as unknown as Record<string, unknown>);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const fgConnected = inputs.some((input) => input.port === FG_PORT);
	const bgConnected = inputs.some((input) => input.port === BG_PORT);
	const inputName = (port: string) => inputs.find((input) => input.port === port)?.name ?? '';

	// Как 0.1: сохранённые ручные файлы проверяются при открытии окна.
	useEffect(() => {
		let alive = true;
		resolveSavedPreviewMedia(host, settings).then((resolved) => {
			if (!alive) return;
			setManualFg(resolved.fg);
			setManualBg(resolved.bg);
		}).catch(() => {});
		return () => {
			alive = false;
		};
	}, [host]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		let alive = true;
		host.hardware().then((caps) => { if (alive) setHwCaps(caps as HwCaps | null); }).catch(() => {});
		return () => {
			alive = false;
		};
	}, [host]);

	const pick = async (slot: ManualSlot) => {
		setMessage('');
		try {
			const picked = await pickPreviewMedia(host, settings, slot);
			if (!picked) return;
			if (slot === 'fg') setManualFg(picked.media);
			else setManualBg(picked.media);
			setManualOverride((old) => ({ ...old, [slot]: true }));
			update(picked.settings);
		} catch (error) {
			setMessage(error instanceof Error ? error.message : String(error));
		}
	};

	// Результат входа выигрывает у сохранённого файла, ручной выбор — у входа, до закрытия окна.
	const fgManualActive = manualPreviewActive(manualFg, manualOverride.fg, fgConnected);
	const bgManualActive = manualPreviewActive(manualBg, manualOverride.bg, bgConnected);
	const fgName = fgManualActive ? manualFg?.name ?? '' : inputName(FG_PORT);
	const bgName = bgManualActive ? manualBg?.name ?? '' : inputName(BG_PORT);
	return (
		<div className='flex h-full min-h-[520px] flex-col bg-background text-foreground'>
			<div className='flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3'>
				<div className='text-xs text-muted-foreground'>
					FG: {fgName || t('не подключён', 'not connected')} · BG: {settings.useFgAsBg ? t('как FG', 'same as FG') : bgName || t('цвет / не подключён', 'color / not connected')}
				</div>
				<Button
					variant='ghost'
					size='sm'
					onClick={() => {
						setManualFg(null);
						setManualBg(null);
						setManualOverride({ fg: false, bg: false });
						update(defaultVideoAdjustSettings());
					}}
				>
					{t('Сбросить настройки', 'Reset settings')}
				</Button>
			</div>
			{message && <div className='border-b border-border px-4 py-2 text-xs text-destructive'>{message}</div>}
			<div className='flex min-h-0 flex-1 flex-col lg:flex-row'>
				<div className='flex min-h-[320px] min-w-0 flex-1 flex-col'>
					<FfSwitchPreview settings={settings} onChange={update} inputs={inputs} host={host} manualFg={manualFg} manualBg={manualBg} manualOverride={manualOverride} />
				</div>
				<aside className='w-full shrink-0 overflow-y-auto border-t border-border p-4 lg:w-[350px] lg:border-l lg:border-t-0'>
					<VideoAdjustPanel
						settings={settings}
						onChange={update}
						bgConnected={bgName !== ''}
						fgFileName={fgName}
						bgFileName={bgName}
						onFgFile={() => { void pick('fg'); }}
						onBgFile={() => { void pick('bg'); }}
						hwCaps={hwCaps}
						lang={lang}
					/>
				</aside>
			</div>
		</div>
	);
}
