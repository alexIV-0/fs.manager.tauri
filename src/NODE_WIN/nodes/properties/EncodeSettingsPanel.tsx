// src/NODE_WIN/nodes/properties/EncodeSettingsPanel.tsx
//
// Переиспользуемая панель render-настроек (контейнер/кодек/preset/CRF/pix_fmt) на базе
// общего ffmpegCaps. Живёт в попапе «настройки кодирования» в шапке ноды (NodeEncodeSettings)
// — это настройка ВЫХОДА ноды, а не параметр картинки, поэтому в окне превью её нет.
// Аргументы ffmpeg по этим настройкам строит buildEncodeArgs.

import { useEffect, useState } from 'react';
import { cn } from '@kit/ui/cn';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import {
	EncodeSettings,
	VIDEO_PRESETS,
	VIDEO_CODECS,
	ENCODE_CONTAINERS,
	alphaAvailable,
	videoCodecsForContainer,
	pixFmtsFor,
	type VideoCodecId,
} from '@kit/media/ffmpegCaps';
import { pickHwEncoder, HW_DEFAULT_BITRATE_MBPS, type HwCaps } from '@/Utils/hwaccel';
import { ensureHwCaps } from '@/Utils/hwCapsLoad';
import { CheckRow, GearHint, LabeledRow, NumBox, gearSelClass } from './GearPopover';

const CODEC_LABELS: Record<string, string> = {
	h264: 'H.264', h265: 'H.265', vp9: 'VP9', av1: 'AV1', prores: 'ProRes', dnxhd: 'DNxHD', hap: 'Hap', hap_q: 'Hap Q', copy: 'Copy',
};

export default function EncodeSettingsPanel({ value, onChange }: { value: EncodeSettings; onChange: (e: EncodeSettings) => void }) {
	// Плагины-композеры всегда перекодируют → 'copy' не предлагаем.
	const codecs: VideoCodecId[] = videoCodecsForContainer(value.container).filter((c) => c !== 'copy');
	const caps = VIDEO_CODECS[value.codec];
	// Альфа — не «ещё один pix_fmt», а отдельный вопрос: у ProRes это профиль 4444, у Hap —
	// `-format hap_alpha`, у VP9 — yuva420p. Поэтому тумблер, а список pix_fmt под него.
	const canAlpha = alphaAvailable(value.container, value.codec);
	const wantAlpha = canAlpha && Boolean(value.alpha);
	const pixFmts = pixFmtsFor(value.codec, wantAlpha);
	const selClass = cn(gearSelClass, 'min-w-[150px]');
	const itemClass = 'font-mono text-[0.8125rem]';

	// Возможности железа ЭТОЙ машины. Спрашиваем при открытии попапа: панель — редкий
	// экран, а ответ кеширован в Rust по версии ffmpeg, так что это чтение файла.
	//
	// Показываем галочку только когда энкодер под выбранный кодек реально нашёлся: на
	// маке без NVIDIA или при выборе ProRes предлагать «ускорить» нечестно — включение
	// ничего бы не изменило, а выглядело бы как поломка.
	const [hwCaps, setHwCapsLocal] = useState<HwCaps | null>(null);
	useEffect(() => {
		let alive = true;
		ensureHwCaps().then((c) => alive && setHwCapsLocal(c));
		return () => {
			alive = false;
		};
	}, []);
	const hwEnc = pickHwEncoder(value.codec, wantAlpha, hwCaps);
	const hwOn = Boolean(value.hw) && Boolean(hwEnc);

	return (
		<>
			<LabeledRow label='container'>
				<Select
					value={value.container}
					onValueChange={(c) => {
						const cs: VideoCodecId[] = videoCodecsForContainer(c).filter((x) => x !== 'copy');
						onChange({ ...value, container: c, codec: cs.includes(value.codec) ? value.codec : (cs[0] ?? 'h264') });
					}}
				>
					<SelectTrigger className={selClass}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{ENCODE_CONTAINERS.map((c) => (
							<SelectItem key={c} value={c} className={itemClass}>
								{c === 'original' ? 'original (как у источника)' : c.toUpperCase()}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</LabeledRow>

			<LabeledRow label='codec'>
				<Select value={value.codec} onValueChange={(c) => onChange({ ...value, codec: c as VideoCodecId })}>
					<SelectTrigger className={selClass}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{codecs.map((c) => (
							<SelectItem key={c} value={c} className={itemClass}>
								{CODEC_LABELS[c] ?? c}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</LabeledRow>

			{caps?.preset && (
				<LabeledRow label='preset'>
					<Select value={value.preset} onValueChange={(p) => onChange({ ...value, preset: p })}>
						<SelectTrigger className={selClass}>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{VIDEO_PRESETS.map((p) => (
								<SelectItem key={p} value={p} className={itemClass}>
									{p}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</LabeledRow>
			)}

			{caps?.quality === 'crf' && (
				<>
					<LabeledRow label='crf'>
						<NumBox value={value.crf} onChange={(v) => onChange({ ...value, crf: v })} integer min={0} max={51} />
					</LabeledRow>
					<GearHint>// 0 = lossless, 51 = worst</GearHint>
				</>
			)}

			{canAlpha && (
				<>
					<CheckRow
						label='alpha (прозрачность)'
						checked={wantAlpha}
						onChange={(v) => onChange({ ...value, alpha: v })}
					/>
					<GearHint>
						{value.codec === 'hap'
							? '// Hap Alpha; Hap Q альфу не несёт вовсе'
							: value.codec === 'prores'
								? '// ProRes 4444 (профиль 4444 вместо HQ)'
								: '// yuva420p'}
					</GearHint>
				</>
			)}

			{/* Hap Q альфы не несёт вовсе — без этой строки «где галочка alpha?» выясняется
			    только опытным путём, на уже отрендеренном файле. */}
			{value.codec === 'hap_q' && <GearHint>// Hap Q без альфы; нужна прозрачность → codec Hap</GearHint>}

			{pixFmts.length > 0 && (
				<LabeledRow label='pix_fmt'>
					<Select
						value={pixFmts.includes(value.pixFmt) ? value.pixFmt : pixFmts[0]}
						onValueChange={(p) => onChange({ ...value, pixFmt: p })}
					>
						<SelectTrigger className={selClass}>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{pixFmts.map((p) => (
								<SelectItem key={p} value={p} className={itemClass}>
									{p}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</LabeledRow>
			)}

			{/* Аппаратный энкод. Хранится намерение (`hw: true`), а не имя энкодера: флоу
			    собирают здесь, а исполняют и на воркере с другой картой, где `h264_nvenc`
			    из файла обернулся бы «Unknown encoder». Машина без железа кодирует на CPU. */}
			{hwEnc && (
				<>
					<CheckRow
						label={`аппаратный энкод (${hwEnc.backend})`}
						checked={hwOn}
						onChange={(v) => onChange({ ...value, hw: v })}
					/>
					<GearHint>
						{hwOn
							? `// ${hwEnc.id}; выигрыш от 2+ параллельных ffmpeg, на одном файле его нет`
							: '// GPU-энкод: та же скорость, но CPU свободен под другие задачи'}
					</GearHint>
					{/* Первый вопрос при виде этой галочки — «а если задача уедет на машину без
					    железа?». Ответ должен стоять здесь, а не в документации: там его никто
					    не найдёт в момент, когда решает. */}
					{hwOn && (
						<GearHint>// на машине без железа шаг кодируется на CPU; вес файла будет другим</GearHint>
					)}
					{hwOn && hwEnc.quality_mode === 'bitrate' && (
						<>
							<LabeledRow label='hw битрейт, Мбит/с'>
								<NumBox
									value={value.hwBitrateMbps ?? HW_DEFAULT_BITRATE_MBPS}
									onChange={(v) => onChange({ ...value, hwBitrateMbps: v })}
									integer
									min={1}
									max={200}
								/>
							</LabeledRow>
							{/* Не прихоть: этот энкодер отвечает `qscale not available for
							    encoder, use -b:v` — индекса качества у него нет вовсе, и crf
							    выше на него не влияет. */}
							<GearHint>// у этого энкодера нет crf — качество задаётся битрейтом</GearHint>
						</>
					)}
					{hwOn && value.pixFmt !== 'yuv420p' && (
						<GearHint>// hw-энкод идёт только в yuv420p; при другом pix_fmt рендер уйдёт на CPU</GearHint>
					)}
				</>
			)}
		</>
	);
}
