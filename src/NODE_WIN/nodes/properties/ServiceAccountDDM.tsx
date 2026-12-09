// ServiceAccountDDM — поле выбора УЧЁТКИ внешнего сервиса (ключ вендора).
//
// Рендерится из GenericProperty для ddm, у которого в options есть `#services:<слаг>`.
// Контракт: `ideasAndTest/VENDOR_KEYS_CONTRACT.md` §6.2.
//
// ── Что здесь важно и почему
//
// В значении свойства лежит МЕТКА учётки, а не секрет. Метка уезжает в
// `options.json` проекта, а тот синхронизируется на сайт и едет в задаче на чужую
// машину — секрет там оказаться не должен ни при каких обстоятельствах. Сам ключ
// живёт в сейфе (`vault_*`) и достаётся только в момент вызова вендора.
//
// Форма заведения одна на все сервисы: поля берутся из описания сервиса
// (`src/Utils/vendorServices.ts`), а не пишутся под каждого вендора отдельно.
// Двадцать сервисов не должны означать двадцать окон.

import { DDMProperty } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { selectedVaultTeam } from '@/Utils/vaultTeam';
import {
	SERVICE_ADD_OPTION,
	SERVICE_REFRESH_OPTION,
	getVendorService,
	serviceSlugFromOptions,
} from '@/Utils/vendorServices';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { Textarea } from '@kit/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SimpleDDMProperty from './SimpleDDM';

// Окно диалога как у MUI `maxWidth='sm'`: до 600 px, по высоте не больше окна — тело
// прокручивается, заголовок и кнопки остаются на месте.
const DIALOG_CLASS = 'flex max-h-[calc(100vh-4rem)] max-w-[600px] flex-col border-border';
const DIALOG_BODY_CLASS = 'flex min-h-0 flex-col gap-3 overflow-y-auto';

interface Props {
	property: DDMProperty;
	onChange: (value: string) => void;
}

/** Метаданные учётки, которые нужны этому контролу. Секрета среди них нет. */
interface AccountMeta {
	label: string;
	source: string;
	hint: string;
	expired?: boolean;
	stale?: boolean;
}

export default function ServiceAccountDDM({ property, onChange }: Props) {
	const slug = useMemo(
		() => serviceSlugFromOptions(property.controlProps.options),
		[property.controlProps.options],
	);
	const service = useMemo(() => getVendorService(slug), [slug]);

	// Пересборка списка после записи/удаления/обновления: SimpleDDM резолвит опции на
	// маунте, поэтому меняем key, а не уговариваем его перечитать.
	const [refreshKey, setRefreshKey] = useState(0);

	// Метаданные нужны только для пометок в списке (откуда учётка, не протухла ли).
	// Отдельным запросом, а не из резолва опций: тот отдаёт голые строки, потому что
	// строка пункта — это значение свойства, и дописывать в неё пометку нельзя.
	const [metas, setMetas] = useState<AccountMeta[]>([]);

	const [open, setOpen] = useState(false);
	const [label, setLabel] = useState('');
	const [baseUrl, setBaseUrl] = useState('');
	const [values, setValues] = useState<Record<string, string>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const [toast, setToast] = useState('');

	useEffect(() => {
		if (!slug) return;
		let alive = true;
		commands
			.vaultList(slug, null)
			.then((r) => {
				if (alive) setMetas(unwrap(r) as AccountMeta[]);
			})
			.catch((e) => console.warn('[ServiceAccountDDM] список учёток не прочитался:', e));
		return () => {
			alive = false;
		};
	}, [slug, refreshKey]);

	// Пункт «обновить с сайта» подставляем сами — см. SERVICE_REFRESH_OPTION.
	const effectiveProperty = useMemo(
		() => ({
			...property,
			controlProps: {
				...property.controlProps,
				options: [...(property.controlProps.options ?? []), SERVICE_REFRESH_OPTION],
			},
		}),
		[property],
	);

	const openDialog = useCallback(() => {
		setLabel('');
		setBaseUrl('');
		setValues({});
		setError('');
		setOpen(true);
	}, []);

	const refreshFromSite = useCallback(async () => {
		if (!slug) return;
		try {
			// Метку не передаём: сайт присылает все доступные машине учётки сервиса, а
			// какую взять — решает это самое поле. Иначе не собрать флоу: прогнать
			// локально тестовым ключом и отправить в работу основным.
			const report = unwrap(await commands.vaultSyncFromSite([slug], null, selectedVaultTeam()));
			setRefreshKey((k) => k + 1);
			const parts: string[] = [];
			if (report.issued.length) parts.push(`получено ${report.issued.length}`);
			if (report.fresh.length) parts.push(`актуально ${report.fresh.length}`);
			if (report.unavailable.length) parts.push(`недоступно ${report.unavailable.join(', ')}`);
			if (report.revoked.length) parts.push(`отозвано ${report.revoked.map((r) => r.label).join(', ')}`);
			setToast(parts.length ? parts.join('; ') : 'сайт не прислал ничего по этому сервису');
		} catch (e) {
			// Частая и совершенно нормальная причина — сервис просто не заведён на сайте
			// или сайт недоступен. Текст показываем как есть: по нему и понятно, что чинить.
			setToast(`Не получилось: ${String(e)}`);
		}
	}, [slug]);

	const handleChange = useCallback(
		(value: string) => {
			if (value === SERVICE_ADD_OPTION) {
				// Спец-пункт не должен остаться выбранным значением свойства.
				setRefreshKey((k) => k + 1);
				openDialog();
				return;
			}
			if (value === SERVICE_REFRESH_OPTION) {
				setRefreshKey((k) => k + 1);
				void refreshFromSite();
				return;
			}
			onChange(value);
		},
		[onChange, openDialog, refreshFromSite],
	);

	const save = useCallback(async () => {
		if (!slug) {
			setError('У поля не указан сервис: в options нужен токен вида #services:<слаг>.');
			return;
		}
		const name = label.trim();
		if (!name) {
			setError('Укажи метку — под этим именем учётка будет видна в ноде.');
			return;
		}
		const filled: Record<string, string> = {};
		for (const f of service.fields) {
			const v = (values[f.name] ?? '').trim();
			if (!v) {
				setError(`Поле «${f.label}» не заполнено.`);
				return;
			}
			filled[f.name] = v;
		}

		setBusy(true);
		setError('');
		try {
			// source не передаём: учётка, заведённая руками на этой машине, — локальная.
			// На сайт она не уезжает, срока у неё нет (§6 контракта).
			unwrap(await commands.vaultSave(slug, name, filled, null, null, null, baseUrl.trim() || null));
			setOpen(false);
			onChange(name);
			setRefreshKey((k) => k + 1);
		} catch (e) {
			setError('Не удалось сохранить: ' + String(e));
		} finally {
			setBusy(false);
		}
	}, [slug, label, values, service.fields, onChange]);

	const handleOptionDelete = useCallback(
		async (name: string) => {
			if (!slug) return;
			try {
				unwrap(await commands.vaultDelete(slug, name));
				if (property.controlProps.value === name) onChange('');
				setRefreshKey((k) => k + 1);
			} catch (e) {
				console.error('[ServiceAccountDDM] не удалось удалить учётку:', e);
			}
		},
		[slug, onChange, property.controlProps.value],
	);

	// Удаляемы только настоящие учётки, не спец-пункты.
	const isDeletable = useCallback(
		(opt: string) => opt !== SERVICE_ADD_OPTION && opt !== SERVICE_REFRESH_OPTION,
		[],
	);

	// Откуда учётка и в каком она состоянии. Без этого две метки в списке выглядят
	// одинаково, хотя одна лежит только здесь, а вторая приехала с сайта и может быть
	// отозвана.
	const optionAdornment = useCallback(
		(opt: string) => {
			const meta = metas.find((m) => m.label === opt);
			if (!meta) return null;
			// Цвет пометки — класс темы: «сайт» — акцентом, «локально» — приглушённо, «истёк» — ошибкой.
			const chips: Array<{ text: string; color: string; title: string }> = [];
			if (meta.source === 'site') {
				chips.push({ text: 'сайт', color: 'text-primary/75', title: 'Ключ выдан сайтом, у копии есть срок' });
			} else {
				chips.push({ text: 'локально', color: 'text-foreground/35', title: 'Заведена на этой машине, на сайт не уезжает' });
			}
			if (meta.expired) {
				chips.push({ text: 'истёк', color: 'text-destructive', title: 'Срок копии вышел — нужен новый запрос к сайту' });
			}
			return (
				<div className='pointer-events-none flex flex-row gap-1'>
					{chips.map((c) => (
						<Tooltip key={c.text}>
							<TooltipTrigger asChild>
								<span className={cn('text-[0.625rem] leading-[18px]', c.color)}>{c.text}</span>
							</TooltipTrigger>
							<TooltipContent>{c.title}</TooltipContent>
						</Tooltip>
					))}
					{meta.hint && <span className='text-[0.625rem] leading-[18px] text-foreground/30'>{meta.hint}</span>}
				</div>
			);
		},
		[metas],
	);

	return (
		<>
			<SimpleDDMProperty
				key={refreshKey}
				property={effectiveProperty}
				onChange={handleChange}
				onOptionDelete={handleOptionDelete}
				isOptionDeletable={isDeletable}
				optionAdornment={optionAdornment}
			/>

			<Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
				<DialogContent showClose={false} aria-describedby={undefined} className={DIALOG_CLASS}>
					<DialogHeader>
						<DialogTitle>Учётка: {service.name}</DialogTitle>
					</DialogHeader>

					<div className={DIALOG_BODY_CLASS}>
						{service.note && <p className='text-sm text-muted-foreground'>{service.note}</p>}

						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='service-account-label' className='text-xs font-normal text-muted-foreground'>
								Метка
							</Label>
							<Input id='service-account-label' value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
							<p className='text-xs text-muted-foreground'>
								Как учётка называется в ноде. В проект уезжает только она, ключ — никогда.
							</p>
						</div>

						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='service-account-base-url' className='text-xs font-normal text-muted-foreground'>
								Адрес установки (необязательно)
							</Label>
							<Input
								id='service-account-base-url'
								placeholder='https://comfy-a.local'
								value={baseUrl}
								onChange={(e) => setBaseUrl(e.target.value)}
							/>
							<p className='text-xs text-muted-foreground'>
								Нужен, когда за одним слагом стоит несколько своих серверов: у каждой учётки свой адрес. У
								вендора с одним публичным API оставь пустым — адрес знает плагин.
							</p>
						</div>

						{service.fields.map((f) => (
							<div key={f.name} className='flex flex-col gap-1.5'>
								<Label htmlFor={`service-account-${f.name}`} className='text-xs font-normal text-muted-foreground'>
									{f.label}
								</Label>
								{f.multiline ? (
									<Textarea
										id={`service-account-${f.name}`}
										placeholder={f.placeholder}
										value={values[f.name] ?? ''}
										onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
										rows={3}
									/>
								) : (
									<Input
										id={`service-account-${f.name}`}
										placeholder={f.placeholder}
										value={values[f.name] ?? ''}
										onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
									/>
								)}
							</div>
						))}

						<p className='text-xs text-muted-foreground'>
							Значения уходят в хранилище учётных данных ОС (Keychain / Credential Manager) и на
							сайт не отправляются. Метка, совпавшая с существующей, перезапишет её.
						</p>

						{error && (
							<div role='alert' className='rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive'>
								{error}
							</div>
						)}
					</div>

					<DialogFooter>
						<Button variant='ghost' onClick={() => setOpen(false)} disabled={busy}>
							Отмена
						</Button>
						<Button onClick={save} disabled={busy}>
							Сохранить
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<Toast message={toast} onClose={() => setToast('')} />
		</>
	);
}

/**
 * Короткое сообщение внизу окна — замена `Snackbar` MUI (в kit/ui своего нет).
 * Как прежде: само прячется через 6 с и по щелчку мимо. В портале: внутри ноды
 * `position: fixed` считался бы от сдвинутого полотна, а не от окна.
 */
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
	const boxRef = useRef<HTMLDivElement>(null);
	// Последний `onClose` — в ref: вызывающий передаёт новую стрелку на каждый рендер,
	// и таймер не должен из-за этого начинаться заново.
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	useEffect(() => {
		if (!message) return;
		const timer = window.setTimeout(() => onCloseRef.current(), 6000);
		const onClick = (e: MouseEvent) => {
			if (!boxRef.current?.contains(e.target as Node)) onCloseRef.current();
		};
		document.addEventListener('click', onClick);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener('click', onClick);
		};
	}, [message]);

	if (!message) return null;
	return createPortal(
		<div
			ref={boxRef}
			role='status'
			className='fixed bottom-6 left-1/2 z-50 max-w-[560px] -translate-x-1/2 rounded-md border border-border bg-popover px-4 py-3 text-sm text-popover-foreground'
		>
			{message}
		</div>,
		document.body,
	);
}
