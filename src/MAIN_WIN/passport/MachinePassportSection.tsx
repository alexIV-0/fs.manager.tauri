// Блок «Эта машина» во вкладке «Пути» (add-machine-passport, design Р10): метки, найденные
// программы с версиями, железо, итог проверки стрима и «Перепроверить». Данные — паспорт из
// Rust (`machine_passport_get`) и событие `machine-passport-changed`.

import type { AppInfo, Passport, StreamCheck } from '@/bindings';
import { commands } from '@/Utils/specta';
import { tauriAPI } from '@/Utils/tauri-api';
import { Badge } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Loader2, RotateCw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { machineBusy, recheckMachinePassport } from './machinePassport';

/** Подписи меток — как на сайте (`MACHINE_LABELS` договора). */
const LABEL_TITLE: Record<string, string> = {
	ffmpeg: 'ffmpeg',
	ae: 'After Effects',
	moho: 'Moho',
	whisper: 'Модели whisper',
	tts: 'Озвучка (TTS)',
	stream: 'Стрим',
};

const SOURCE_TITLE: Record<string, string> = {
	settings: 'путь из настроек',
	autofilled: 'найден и вписан в пути',
	found: 'найден',
	system: 'найден в системе',
};

const OUTLINE_BUTTON = 'h-8 gap-1.5 border-primary/70 px-3 text-[0.8125rem] text-ws-1';

function formatDate(iso: string | null): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Row({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className='flex gap-2 text-xs leading-5'>
			<span className='w-[7.5rem] shrink-0 text-ws-4'>{title}</span>
			<span className='min-w-0 flex-1 text-ws-2'>{children}</span>
		</div>
	);
}

function Status({ ok, children }: { ok: boolean; children: ReactNode }) {
	return <span className={ok ? 'text-success' : 'text-destructive'}>{children}</span>;
}

function AppRow({ title, info, extra, noVersion }: { title: string; info: AppInfo | null; extra?: string; noVersion?: boolean }) {
	if (!info) {
		return (
			<Row title={title}>
				<span className='text-ws-4'>не найден</span>
			</Row>
		);
	}
	const source = info.source ? SOURCE_TITLE[info.source] : null;
	return (
		<Row title={title}>
			<Status ok={info.ok}>{info.ok ? '✓' : '✗'}</Status> {noVersion ? '' : (info.version ?? (info.ok ? 'версия не прочиталась' : ''))}
			{extra ?? ''}
			{!info.ok && info.reason && <span className='text-destructive'> — {info.reason}</span>}
			{(source || info.path) && (
				<span className='block truncate text-ws-4' title={info.path ?? undefined}>
					{[source, info.path].filter(Boolean).join(': ')}
				</span>
			)}
		</Row>
	);
}

function StreamRow({ stream, needed, running }: { stream: StreamCheck | null; needed: boolean; running: boolean }) {
	if (running) {
		return (
			<Row title='Стрим'>
				<span className='flex items-center gap-1 text-ws-3'>
					<Loader2 className='size-3 animate-spin' /> идёт проверка…
				</span>
			</Row>
		);
	}
	const waiting = needed ? (machineBusy() ? 'проверим, когда машина освободится' : 'проверка скоро начнётся') : null;
	if (!stream) {
		return (
			<Row title='Стрим'>
				<span className='text-ws-4'>{waiting ?? 'не проверялся'}</span>
			</Row>
		);
	}
	const speed = stream.speed != null ? `${stream.speed}× реального времени` : null;
	return (
		<Row title='Стрим'>
			<Status ok={stream.ok}>{stream.ok ? '✓ тянет 1080p30' : '✗ не тянет'}</Status>
			{speed && ` — ${speed}`}
			{stream.encoder && `, ${stream.encoder}`}
			{!stream.ok && stream.reason && <span className='block text-destructive'>{stream.reason}</span>}
			<span className='block text-ws-4'>
				{stream.checkedAt && `проверено ${formatDate(stream.checkedAt)}`}
				{waiting && ` · ${waiting}`}
			</span>
		</Row>
	);
}

export function MachinePassportSection() {
	const [passport, setPassport] = useState<Passport | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		commands
			.machinePassportGet()
			.then(setPassport)
			.catch(() => {});
		return tauriAPI.onMachinePassportChanged(setPassport);
	}, []);

	const handleRecheck = async () => {
		setBusy(true);
		try {
			await recheckMachinePassport();
		} finally {
			setBusy(false);
		}
	};

	const hw = passport?.hardware;
	const hardware = hw
		? [
				hw.cpu,
				hw.cores != null ? `${hw.cores} ядер` : null,
				hw.ramGb != null ? `${hw.ramGb} ГБ памяти` : null,
				hw.gpu,
				hw.diskFreeGb != null ? `свободно ${hw.diskFreeGb} ГБ` : null,
				hw.osVersion ? `${hw.os === 'mac' ? 'macOS' : hw.os === 'win' ? 'Windows' : 'Linux'} ${hw.osVersion}` : null,
			]
				.filter(Boolean)
				.join(' · ')
		: '';
	const whisper = passport?.apps.whisper ?? null;
	const tts = passport?.apps.tts ?? null;

	return (
		<div className='px-2 pb-3'>
			<div className='flex items-center justify-between gap-3'>
				<div className='flex flex-col'>
					<span className='text-[0.8125rem] font-medium text-ws-1'>Эта машина</span>
					<span className='text-[0.6875rem] text-ws-4'>
						Метки уходят на сайт: задачи After Effects, Moho, whisper, озвучки и стримы попадают только на машины с нужной меткой.
					</span>
				</div>
				<Button variant='outline' size='sm' disabled={busy || passport?.streamRunning} onClick={handleRecheck} className={OUTLINE_BUTTON}>
					{busy || passport?.streamRunning ? <Loader2 className='animate-spin' /> : <RotateCw />}
					Перепроверить
				</Button>
			</div>

			{!passport ? (
				<p className='mt-2 text-xs text-ws-4'>Паспорт собирается…</p>
			) : (
				<>
					<div className='mt-2 flex flex-wrap gap-1'>
						{passport.labels.length === 0 ? (
							<span className='text-xs text-ws-4'>меток нет</span>
						) : (
							passport.labels.map((label) => (
								<Badge key={label} variant='secondary' className={cn('px-2 py-0 text-[0.6875rem] font-normal')}>
									{LABEL_TITLE[label] ?? label}
								</Badge>
							))
						)}
					</div>
					<div className='mt-2 flex flex-col gap-0.5'>
						<AppRow title='After Effects' info={passport.apps.ae} />
						<AppRow title='Moho' info={passport.apps.moho} />
						<AppRow title='ffmpeg' info={passport.apps.ffmpeg} />
						<AppRow
							title='Модели whisper'
							info={whisper}
							noVersion
							extra={whisper?.models ? `моделей: ${whisper.models}` : undefined}
						/>
						<AppRow title='Озвучка (TTS)' info={tts} noVersion extra={tts?.models ? `моделей: ${tts.models}` : undefined} />
						<Row title='Железо'>{hardware || <span className='text-ws-4'>не удалось узнать</span>}</Row>
						<StreamRow stream={passport.stream} needed={passport.streamNeeded} running={passport.streamRunning} />
					</div>
				</>
			)}
		</div>
	);
}
