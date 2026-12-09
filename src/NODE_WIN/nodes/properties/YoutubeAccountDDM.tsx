// YoutubeAccountDDM — обёртка над SimpleDDM для поля `account` (канал) ноды autoPostYT.
//
// Рендерится из GenericProperty для ddm, у которого options содержат '#youtubeAccounts'.
// Модель B (BYO credentials): пользователь заводит СВОЙ Google Cloud проект (см. гайд
// ideasAndTest/YT_SETUP_2_USER.md), вводит client_id/client_secret и логинится своим Google —
// мы получаем и храним refresh_token канала.
//
// Поток «Добавить канал»:
//   диалог (имя канала + client_id + client_secret) → youtubeAuthStart (системный браузер +
//   loopback + PKCE, возвращает refresh/access-токены напрямую) → accountSave → выбор канала.
//   (В отличие от VK, событие слушать не нужно — команда async и сама возвращает результат.)

import { DDMProperty } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { usePathStore } from '@/Store/Node/usePathStore';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { useCallback, useState } from 'react';
import SimpleDDMProperty from './SimpleDDM';

const ADD_NEW = 'Добавить канал'; // совпадает с пунктом в plugins-dev/autoPostYT/ui.json
const PLATFORM = 'youtube';

// Окно диалога как у MUI `maxWidth='sm'`: до 600 px, по высоте не больше окна — тело
// прокручивается, заголовок и кнопки остаются на месте.
const DIALOG_CLASS = 'flex max-h-[calc(100vh-4rem)] max-w-[600px] flex-col border-border';
const DIALOG_BODY_CLASS = 'flex min-h-0 flex-col gap-3 overflow-y-auto';

interface Props {
	property: DDMProperty;
	onChange: (value: string) => void;
}

// path = "…/mainFolder/projectName" → mainFolderName = предпоследний сегмент
function mainFolderFromPath(path: string | undefined): string {
	if (!path) return '';
	const parts = path.split(/[\\/]+/).filter(Boolean);
	return parts.length >= 2 ? parts[parts.length - 2] : '';
}

export default function YoutubeAccountDDM({ property, onChange }: Props) {
	const path = usePathStore((s) => s.path);
	const [refreshKey, setRefreshKey] = useState(0);

	// диалог добавления канала
	const [addOpen, setAddOpen] = useState(false);
	const [name, setName] = useState('');
	const [clientId, setClientId] = useState('');
	const [clientSecret, setClientSecret] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const startAuth = useCallback(async () => {
		const mainFolderName = mainFolderFromPath(path);
		if (!mainFolderName) {
			setError('Открой проект — нет главной папки.');
			return;
		}
		const nm = name.trim();
		const cid = clientId.trim();
		const secret = clientSecret.trim();
		if (!nm || !cid || !secret) {
			setError('Заполни имя канала, Client ID и Client Secret.');
			return;
		}
		setBusy(true);
		setError('');
		try {
			// Откроется системный браузер — пользователь входит и выбирает канал.
			const rec = unwrap(await commands.youtubeAuthStart(cid, secret)) as any;
			const refreshToken = rec?.refreshToken;
			if (!refreshToken) {
				setError('Не получен refresh-токен. Проверь client_id/secret и попробуй снова.');
				return;
			}
			const account = {
				name: nm,
				platform: PLATFORM,
				clientId: cid,
				clientSecret: secret,
				refreshToken,
				accessToken: rec?.accessToken ?? '',
				accessTokenExpiry: rec?.accessTokenExpiry ?? 0,
			};
			unwrap(await commands.accountSave(mainFolderName, PLATFORM, account as any));
			onChange(nm);
			setRefreshKey((k) => k + 1);
			setAddOpen(false);
			setName('');
			setClientId('');
			setClientSecret('');
		} catch (e) {
			setError('Не удалось авторизоваться: ' + String(e));
		} finally {
			setBusy(false);
		}
	}, [path, name, clientId, clientSecret, onChange]);

	const handleChange = useCallback(
		(value: string) => {
			if (value === ADD_NEW) {
				setRefreshKey((k) => k + 1); // сбросить выбор ddm обратно
				setError('');
				setAddOpen(true);
				return;
			}
			onChange(value);
		},
		[onChange],
	);

	const handleOptionDelete = useCallback(
		async (optName: string) => {
			const mainFolderName = mainFolderFromPath(path);
			if (!mainFolderName) return;
			try {
				unwrap(await commands.accountDelete(mainFolderName, PLATFORM, optName));
				if (property.controlProps.value === optName) onChange('');
				setRefreshKey((k) => k + 1);
			} catch (e) {
				console.error('[YoutubeAccountDDM] не удалось удалить канал:', e);
			}
		},
		[path, onChange, property.controlProps.value],
	);

	// удаляемы только реальные каналы, не спец-пункт
	const isDeletable = useCallback((opt: string) => opt !== ADD_NEW, []);

	return (
		<>
			<SimpleDDMProperty
				key={refreshKey}
				property={property}
				onChange={handleChange}
				onOptionDelete={handleOptionDelete}
				isOptionDeletable={isDeletable}
			/>

			<Dialog open={addOpen} onOpenChange={(o) => !o && !busy && setAddOpen(false)}>
				<DialogContent showClose={false} aria-describedby={undefined} className={DIALOG_CLASS}>
					<DialogHeader>
						<DialogTitle>Добавить YouTube-канал</DialogTitle>
					</DialogHeader>

					<div className={DIALOG_BODY_CLASS}>
						<p className='text-sm text-muted-foreground'>
							Нужны Client ID и Client Secret из твоего Google Cloud проекта (тип OAuth-клиента
							Desktop app). Как их получить — см. гайд <code>YT_SETUP_2_USER.md</code>. После нажатия
							«Войти» откроется браузер — выбери нужный канал и разреши доступ.
						</p>

						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='yt-channel-name' className='text-xs font-normal text-muted-foreground'>
								Имя канала (как показывать в списке)
							</Label>
							<Input id='yt-channel-name' value={name} onChange={(e) => setName(e.target.value)} autoFocus />
						</div>
						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='yt-client-id' className='text-xs font-normal text-muted-foreground'>
								Client ID
							</Label>
							<Input id='yt-client-id' value={clientId} onChange={(e) => setClientId(e.target.value)} />
						</div>
						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='yt-client-secret' className='text-xs font-normal text-muted-foreground'>
								Client Secret
							</Label>
							<Input id='yt-client-secret' value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
						</div>

						{busy && <p className='text-sm text-muted-foreground'>Открыт браузер — войди в Google и выбери канал…</p>}
						{error && <p className='text-sm text-destructive'>{error}</p>}
					</div>

					<DialogFooter>
						<Button variant='ghost' onClick={() => setAddOpen(false)} disabled={busy}>
							Отмена
						</Button>
						<Button onClick={startAuth} disabled={busy}>
							{busy ? 'Ожидание входа…' : 'Войти'}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
