// Учётки внешних сервисов — что лежит в сейфе этой машины.
//
// Контракт: `ideasAndTest/VENDOR_KEYS_CONTRACT.md` §6.
//
// Зачем отдельный экран: завести учётку можно прямо в ноде, но увидеть, ЧТО вообще
// лежит в сейфе, оттуда нельзя — надо открыть нужный флоу и найти нужное поле. А
// вопросы «сколько у меня ключей», «этот с сайта или мой», «не протух ли» возникают
// вне всякого флоу.
//
// Секретов здесь нет и быть не может: `vault_list` отдаёт только метаданные, а
// подсказка `••••4f21` существует ровно для того, чтобы узнать ключ глазами, не
// доставая его.

import { Badge } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { CircleAlert, Info, KeyRound, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { VaultAccountMeta, VendorTeam } from '@/bindings';
import { commands, unwrap } from '@/Utils/specta';
import { saveSelectedVaultTeam, selectedVaultTeam } from '@/Utils/vaultTeam';
import { Label } from '@kit/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';

// Метка у строки учётки: источник, загружен ли, свежесть.
const BADGE = 'h-[1.125rem] px-1.5 py-0 text-[0.625rem] font-normal';

/** `expiresAt` в человеческий вид. `null` — у локальных учёток срока нет вовсе. */
function expiryText(a: VaultAccountMeta): string {
	if (a.expiresAt == null) return 'бессрочно';
	if (a.expired) return 'срок вышел';
	const left = a.expiresAt * 1000 - Date.now();
	const hours = Math.floor(left / 3_600_000);
	if (hours >= 1) return `ещё ${hours} ч`;
	const minutes = Math.max(1, Math.floor(left / 60_000));
	return `ещё ${minutes} мин`;
}

export default function TabKeys() {
	const [rows, setRows] = useState<VaultAccountMeta[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
	const [teams, setTeams] = useState<VendorTeam[]>([]);
	const [canPickTeam, setCanPickTeam] = useState(false);
	const [teamId, setTeamId] = useState<string | null>(() => selectedVaultTeam());

	const load = useCallback(async () => {
		setLoading(true);
		try {
			setRows(unwrap(await commands.vaultList(null, null)));
		} catch (e) {
			setMessage({ kind: 'error', text: `Сейф не прочитался: ${String(e)}` });
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const slugs = useMemo(() => [...new Set(rows.map((r) => r.slug))], [rows]);

	const refreshFromSite = useCallback(async (overrideTeam?: string | null) => {
		if (slugs.length === 0) return;
		const requestedTeam = overrideTeam === undefined ? teamId : overrideTeam;
		setBusy(true);
		setMessage(null);
		try {
			// Задачу не называем: здесь обновляется всё, что знаем, а не собирается
			// конкретный прогон. Сайт присылает все доступные машине учётки сервиса —
			// выбирать за ноду он не станет, и это правильно.
			const report = unwrap(await commands.vaultSyncFromSite(slugs, null, requestedTeam));
			setTeams(report.teams ?? []);
			setCanPickTeam(report.siteKeysAllowed === true);
			const parts: string[] = [];
			if (report.issued.length) parts.push(`обновлено ${report.issued.length}`);
			if (report.fresh.length) parts.push(`актуально ${report.fresh.length}`);
			// Платформенные учётки сайт выдаёт только токену `rc_` (его выпускает админ);
			// личный `mch_` получает свои и командные. Без подсказки «недоступно» выглядит
			// как сбой сайта, а это рамка токена.
			if (report.unavailable.length)
				parts.push(
					`недоступно: ${report.unavailable.join(', ')} (платформенные ключи приходят только под токеном машины rc_, выданным админом)`,
				);
			// Отозванные показываем отдельно: их копии мы только что стёрли, и если
			// метка была выбрана в ноде, флоу перестанет стартовать — это надо увидеть.
			if (report.revoked.length)
				parts.push(`отозвано: ${report.revoked.map((r) => `${r.slug}/${r.label}`).join(', ')}`);
			setMessage({ kind: 'info', text: parts.length ? parts.join('; ') : 'сайт не прислал ничего нового' });
			await load();
		} catch (e) {
			if (requestedTeam) {
				// Токен мог смениться: старый выбор не должен навсегда блокировать обновление.
				saveSelectedVaultTeam(null);
				setTeamId(null);
			}
			setMessage({ kind: 'error', text: `Не получилось: ${String(e)}` });
		} finally {
			setBusy(false);
		}
	}, [slugs, load, teamId]);

	const remove = useCallback(
		async (a: VaultAccountMeta) => {
			try {
				unwrap(await commands.vaultDelete(a.slug, a.label));
				await load();
			} catch (e) {
				setMessage({ kind: 'error', text: `Не удалось удалить: ${String(e)}` });
			}
		},
		[load],
	);

	return (
		<div className='flex h-full flex-col gap-3 overflow-auto p-4'>
			<div className='flex flex-row items-center gap-2'>
				<KeyRound size={18} className='text-ws-3' />
				<span className='text-base text-ws-2'>Учётки внешних сервисов</span>
				<div className='flex-1' />
				<Button
					size='sm'
					variant='outline'
					onClick={() => void refreshFromSite()}
					disabled={busy || slugs.length === 0}
					className='h-8 gap-1.5 px-3 text-[0.8125rem] [&_svg]:size-3.5'
				>
					{busy ? <Loader2 className='animate-spin' /> : <RefreshCw />}
					Обновить с сайта
				</Button>
			</div>

			{canPickTeam && teams.length > 0 && (
				<div className='flex max-w-md flex-col gap-1'>
					<Label htmlFor='vault-team' className='text-xs font-normal text-muted-foreground'>Команда</Label>
					<Select
						value={teamId ?? 'site'}
						onValueChange={(value) => {
							const next = value === 'site' ? null : value;
							setTeamId(next);
							saveSelectedVaultTeam(next);
							void refreshFromSite(next);
						}}
					>
						<SelectTrigger id='vault-team' className='h-9'><SelectValue /></SelectTrigger>
						<SelectContent>
							<SelectItem value='site'>Только ключи сайта</SelectItem>
							{teams.map((team) => <SelectItem key={team.id} value={team.id}>{team.title}</SelectItem>)}
						</SelectContent>
					</Select>
					<p className='text-xs text-ws-4'>Выбор действует на отладку без задачи. Под задачу владельца определяет сайт.</p>
				</div>
			)}

			<p className='text-xs text-ws-5'>
				Локальные ключи лежат в хранилище учётных данных ОС; выданные сайтом — только в памяти
				программы и после перезапуска запрашиваются заново. Здесь в любом случае только метки. Кнопка обновляет
				сервисы, которые уже есть в списке: каталог с сайта пока не приезжает, поэтому новый сервис
				появляется здесь после того, как его выберут в ноде. Наши (платформенные) ключи доступны машинным токенам rc_ и админскому
				mch_ с рамкой «вся площадка»; у обычного личного mch_ приходят только его и командные учётки.
			</p>

			{message && (
				<div
					role='alert'
					className={cn(
						'flex items-start gap-2 rounded border px-3 py-2 text-sm',
						message.kind === 'error' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-info/40 bg-info/10 text-info',
					)}
				>
					{message.kind === 'error' ? <CircleAlert size={18} className='mt-px shrink-0' /> : <Info size={18} className='mt-px shrink-0' />}
					<span className='min-w-0 flex-1 break-words text-ws-2'>{message.text}</span>
					<button
						type='button'
						aria-label='Закрыть'
						onClick={() => setMessage(null)}
						className='shrink-0 rounded-sm opacity-70 hover:opacity-100'
					>
						<X size={16} />
					</button>
				</div>
			)}

			{loading ? (
				<Loader2 size={20} className='animate-spin text-primary' />
			) : rows.length === 0 ? (
				<p className='text-sm text-ws-5'>Сейф пуст. Учётка заводится в ноде: поле Account → «Добавить учётку…».</p>
			) : (
				<div className='flex flex-col gap-1'>
					{rows.map((a) => (
						<div
							key={`${a.slug}/${a.label}`}
							className='group flex flex-row items-center gap-2 rounded border border-border/60 px-2 py-1.5'
						>
							<span className='w-40 truncate text-[0.85rem] text-ws-4'>{a.slug}</span>
							<span className='flex-1 truncate text-[0.9rem] text-ws-2'>{a.label}</span>

							<Tooltip>
								<TooltipTrigger asChild>
									<Badge
										variant='outline'
										className={cn(BADGE, a.source === 'site' ? 'border-primary/60 text-primary' : 'border-border text-ws-3')}
									>
										{a.source === 'site' ? 'сайт' : 'локально'}
									</Badge>
								</TooltipTrigger>
								<TooltipContent className='max-w-xs text-xs'>
									{a.source === 'site'
										? 'Выдана сайтом: у копии есть срок, отзыв доезжает пульсом'
										: 'Заведена на этой машине, на сайт не уезжает'}
								</TooltipContent>
							</Tooltip>

							{a.loaded === false && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Badge variant='outline' className={cn(BADGE, 'border-warning/60 text-warning')}>
											не загружен
										</Badge>
									</TooltipTrigger>
									<TooltipContent className='max-w-xs text-xs'>
										Ключи с сайта живут в памяти программы: после перезапуска их надо запросить заново
									</TooltipContent>
								</Tooltip>
							)}

							{a.stale && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Badge variant='outline' className={cn(BADGE, 'border-border text-ws-3')}>
											несвежая
										</Badge>
									</TooltipTrigger>
									<TooltipContent className='max-w-xs text-xs'>
										На сайте меняли секреты — версия не подтверждается, ключ перезапросится
									</TooltipContent>
								</Tooltip>
							)}

							<span className={cn('w-[110px] text-[0.6875rem]', a.expired ? 'text-destructive' : 'text-ws-5')}>{expiryText(a)}</span>

							<Tooltip>
								<TooltipTrigger asChild>
									<span className='w-[90px] truncate text-[0.6875rem] text-ws-5'>{a.hasSecret ? a.hint : 'без ключа'}</span>
								</TooltipTrigger>
								<TooltipContent className='max-w-xs text-xs'>{a.baseUrl || 'Адрес знает сама нода'}</TooltipContent>
							</Tooltip>

							<Button
								variant='ghost'
								size='icon'
								onClick={() => remove(a)}
								className='h-auto w-auto p-0.5 text-ws-5 opacity-0 hover:bg-transparent hover:text-destructive group-hover:opacity-100 [&_svg]:size-3.5'
							>
								<Trash2 />
							</Button>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
