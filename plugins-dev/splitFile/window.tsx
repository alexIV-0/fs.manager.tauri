// Переносимое окно кодирования splitFile 0.2 — прежний EncodeSettingsPanel целиком:
// контейнер, кодек, preset, CRF, alpha, pix_fmt, намерение GPU и битрейт. Реальные hwCaps
// приходят через host.hardware: GPU-строки и quality_mode совпадают со старой панелью.

import { useEffect, useState } from 'react';
import type { WindowProps } from '../../kit/plugin/contract';
import {
	ENCODE_CONTAINERS,
	VIDEO_CODECS,
	VIDEO_PRESETS,
	alphaAvailable,
	pixFmtsFor,
	videoCodecsForContainer,
	type VideoCodecId,
} from '../../kit/media/ffmpegCaps';
import { HW_DEFAULT_BITRATE_MBPS, type HwCaps } from '../../kit/media/hwEncode';
import { Button } from '../../kit/ui/button';
import { Checkbox } from '../../kit/ui/checkbox';
import { NumberInput } from '../../kit/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../kit/ui/select';
import { changeSplitContainer, defaultSplitEncode, normalizeSplitEncode, splitHardwareView } from './settings';

type Props = WindowProps<Record<string, unknown>>;

const CODEC_LABELS: Record<string, string> = {
	h264: 'H.264', h265: 'H.265', vp9: 'VP9', av1: 'AV1', prores: 'ProRes', dnxhd: 'DNxHD', hap: 'Hap', hap_q: 'Hap Q', copy: 'Copy',
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<label className='flex min-h-9 items-center justify-between gap-4 text-sm text-muted-foreground'>
			<span className='shrink-0 font-mono text-xs'>{label}</span>
			<span className='min-w-0 flex-1'>{children}</span>
		</label>
	);
}

function Hint({ children }: { children: React.ReactNode }) {
	return <p className='-mt-1 text-xs leading-relaxed text-muted-foreground'>// {children}</p>;
}

export default function SplitEncodeWindow({ value, onChange, host, lang }: Props) {
	const settings = normalizeSplitEncode(value);
	const [hwCaps, setHwCaps] = useState<HwCaps | null>(null);
	useEffect(() => {
		let alive = true;
		host.hardware().then((caps) => { if (alive) setHwCaps(caps as HwCaps | null); }).catch(() => {});
		return () => { alive = false; };
	}, [host]);
	const update = (next: typeof settings) => onChange(next as unknown as Record<string, unknown>);
	const t = (ru: string, en: string) => (lang === 'ru' ? ru : en);
	const codecs = videoCodecsForContainer(settings.container).filter((codec) => codec !== 'copy');
	const caps = VIDEO_CODECS[settings.codec];
	const canAlpha = alphaAvailable(settings.container, settings.codec);
	const wantAlpha = canAlpha && settings.alpha === true;
	const pixFmts = pixFmtsFor(settings.codec, wantAlpha);
	const hardware = splitHardwareView(settings, hwCaps);
	const hwEnc = hardware.encoder;
	const hwOn = hardware.enabled;
	const selectClass = 'h-9 bg-background font-mono text-xs';

	return (
		<div className='mx-auto flex w-full max-w-2xl flex-col gap-3 p-5 text-foreground'>
			<div>
				<h2 className='text-sm font-medium'>{t('Кодирование выходных сегментов', 'Segment encoding')}</h2>
				<p className='mt-1 text-xs text-muted-foreground'>{t('Настройки применяются к каждой части нарезанного файла.', 'These settings apply to every split segment.')}</p>
			</div>

			<Row label='container'>
				<Select value={settings.container} onValueChange={(container) => update(changeSplitContainer(settings, container))}>
					<SelectTrigger className={selectClass}><SelectValue /></SelectTrigger>
					<SelectContent>
						{ENCODE_CONTAINERS.map((container) => <SelectItem key={container} value={container} className='font-mono text-xs'>{container === 'original' ? t('original (как у источника)', 'original (same as source)') : container.toUpperCase()}</SelectItem>)}
					</SelectContent>
				</Select>
			</Row>

			<Row label='codec'>
				<Select value={settings.codec} onValueChange={(codec) => update({ ...settings, codec: codec as VideoCodecId })}>
					<SelectTrigger className={selectClass}><SelectValue /></SelectTrigger>
					<SelectContent>{codecs.map((codec) => <SelectItem key={codec} value={codec} className='font-mono text-xs'>{CODEC_LABELS[codec] ?? codec}</SelectItem>)}</SelectContent>
				</Select>
			</Row>

			{caps?.preset && <Row label='preset'>
				<Select value={settings.preset} onValueChange={(preset) => update({ ...settings, preset })}>
					<SelectTrigger className={selectClass}><SelectValue /></SelectTrigger>
					<SelectContent>{VIDEO_PRESETS.map((preset) => <SelectItem key={preset} value={preset} className='font-mono text-xs'>{preset}</SelectItem>)}</SelectContent>
				</Select>
			</Row>}

			{caps?.quality === 'crf' && <>
				<Row label='crf'><NumberInput value={settings.crf} min={0} max={51} allowEmpty={false} onCommit={(crf) => crf !== null && update({ ...settings, crf })} className='h-9 bg-background' /></Row>
				<Hint>{t('0 = без потерь, 51 = худшее качество', '0 = lossless, 51 = worst')}</Hint>
			</>}

			{canAlpha && <>
				<label className='flex items-center gap-2 text-sm text-muted-foreground'>
					<Checkbox checked={wantAlpha} onCheckedChange={(checked) => update({ ...settings, alpha: checked === true })} />
					{t('alpha (прозрачность)', 'alpha (transparency)')}
				</label>
				<Hint>{settings.codec === 'hap' ? 'Hap Alpha; Hap Q альфу не несёт' : settings.codec === 'prores' ? 'ProRes 4444 (профиль 4444 вместо HQ)' : 'yuva420p'}</Hint>
			</>}
			{settings.codec === 'hap_q' && <Hint>{t('Hap Q без альфы; нужна прозрачность → codec Hap', 'Hap Q has no alpha; choose Hap for transparency')}</Hint>}

			{pixFmts.length > 0 && <Row label='pix_fmt'>
				<Select value={pixFmts.includes(settings.pixFmt) ? settings.pixFmt : pixFmts[0]} onValueChange={(pixFmt) => update({ ...settings, pixFmt })}>
					<SelectTrigger className={selectClass}><SelectValue /></SelectTrigger>
					<SelectContent>{pixFmts.map((pixFmt) => <SelectItem key={pixFmt} value={pixFmt} className='font-mono text-xs'>{pixFmt}</SelectItem>)}</SelectContent>
				</Select>
			</Row>}

			{hwEnc && <>
				<label className='flex items-center gap-2 text-sm text-muted-foreground'>
					<Checkbox checked={hwOn} onCheckedChange={(checked) => update({ ...settings, hw: checked === true })} />
					{t(`аппаратный энкод (${hwEnc.backend})`, `hardware encoder (${hwEnc.backend})`)}
				</label>
				<Hint>{hwOn ? `${hwEnc.id}; ${t('выигрыш от 2+ параллельных ffmpeg; на одном файле его нет', 'benefit starts with 2+ parallel ffmpeg jobs')}` : t('GPU-энкод: та же скорость, но CPU свободен под другие задачи', 'GPU encoding frees CPU for other jobs')}</Hint>
				{hwOn && <Hint>{t('На машине без железа шаг кодируется на CPU; вес файла будет другим.', 'A machine without hardware falls back to CPU; file size will differ.')}</Hint>}
				{hardware.showBitrate && hwEnc && <>
					<Row label='hw bitrate, Mbit/s'><NumberInput value={settings.hwBitrateMbps ?? HW_DEFAULT_BITRATE_MBPS} min={1} max={200} allowEmpty={false} onCommit={(hwBitrateMbps) => hwBitrateMbps !== null && update({ ...settings, hwBitrateMbps })} className='h-9 bg-background' /></Row>
					<Hint>{t('У этого энкодера нет crf — качество задаётся битрейтом.', 'This encoder has no CRF; quality is controlled by bitrate.')}</Hint>
				</>}
				{hardware.pixFmtWarning && <Hint>{t('hw-энкод идёт только в yuv420p; при другом pix_fmt рендер уйдёт на CPU.', 'Hardware encoding requires yuv420p; another pixel format falls back to CPU.')}</Hint>}
			</>}

			<Button type='button' variant='ghost' size='sm' className='self-start' onClick={() => update(defaultSplitEncode())}>{t('Вернуть профиль fastCut', 'Reset to fastCut')}</Button>
		</div>
	);
}
