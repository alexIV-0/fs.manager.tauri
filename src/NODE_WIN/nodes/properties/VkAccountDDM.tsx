// VkAccountDDM — обёртка над SimpleDDM для поля `account` ноды постинга.
//
// Рендерится из GenericProperty для ddm, у которого options содержат '#vkAccounts'.
// SimpleDDM остаётся чисто презентационным; вся VK-логика — здесь.
//
// Два пути добавления аккаунта:
//   • «Add New Account» → vkAuthOpen (окно логина VK) → событие 'vk-auth-result'
//     (token+userId) → vkValidateToken → accountSave → выбор аккаунта.
//   • «Вставить токен вручную» → модалка: логин в обычном браузере (надёжно, без
//     троттлинга webview) → скопировать blank.html#access_token=... → вставить →
//     парсим токен → vkValidateToken → accountSave.
//
// ⚠️ Phase 1: аккаунт сохраняется как PROFILE (targetType:'profile'). Профиль/
// сообщество (+ список админ-групп) — Phase 2.

import { DDMProperty } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { usePathStore } from '@/Store/Node/usePathStore';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Label } from '@kit/ui/label';
import { Textarea } from '@kit/ui/textarea';
import { useCallback, useEffect, useRef, useState } from 'react';
import SimpleDDMProperty from './SimpleDDM';

const ADD_NEW = 'Add New Account'; // вход через окно логина VK
const ADD_PASTE = 'Вставить токен вручную'; // обход троттлинга: логин в браузере + вставка
const PLATFORM = 'vk';

// Окно диалога как у MUI `maxWidth='sm'`: до 600 px, по высоте не больше окна — тело
// прокручивается, заголовок и кнопки остаются на месте.
const DIALOG_CLASS = 'flex max-h-[calc(100vh-4rem)] max-w-[600px] flex-col border-border';
const DIALOG_BODY_CLASS = 'flex min-h-0 flex-col gap-3 overflow-y-auto';

// authorize-URL для ручного входа в браузере (тот же, что в vk_auth_open).
// Kate Mobile (2685278) — offline-токен не привязан к IP. Только Video (без Клипов).
const AUTH_URL =
	'https://oauth.vk.com/authorize?client_id=2685278' +
	'&scope=video,wall,groups,offline,photos,docs' +
	'&response_type=token' +
	'&redirect_uri=https://oauth.vk.com/blank.html&v=5.199';

interface VkAuthResult {
	token: string;
	userId: number;
	expiresIn: number;
}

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

// Извлекает токен из вставленного URL (blank.html#access_token=...) или сырого токена.
function parseToken(input: string): { token: string; userId: number } | null {
	const t = input.trim();
	if (!t) return null;
	const m = t.match(/access_token=([^&\s#]+)/);
	if (m) {
		const uid = t.match(/user_id=(\d+)/);
		return { token: m[1], userId: uid ? parseInt(uid[1], 10) : 0 };
	}
	// вставили сам токен (vk1.../vk2... — длинная строка без пробелов)
	if (/^\S{20,}$/.test(t)) return { token: t, userId: 0 };
	return null;
}

export default function VkAccountDDM({ property, onChange }: Props) {
	const path = usePathStore((s) => s.path);
	const [refreshKey, setRefreshKey] = useState(0);
	const unlistenRef = useRef<UnlistenFn | null>(null);

	// модалка ручной вставки токена
	const [pasteOpen, setPasteOpen] = useState(false);
	const [pasteText, setPasteText] = useState('');
	const [pasteBusy, setPasteBusy] = useState(false);
	const [pasteError, setPasteError] = useState('');

	const cleanup = useCallback(() => {
		if (unlistenRef.current) {
			unlistenRef.current();
			unlistenRef.current = null;
		}
	}, []);

	useEffect(() => cleanup, [cleanup]);

	// Сохранить аккаунт по токену (общий для webview-потока и ручной вставки).
	const saveAccount = useCallback(
		async (mainFolderName: string, token: string, userIdHint: number) => {
			let name = userIdHint ? `id${userIdHint}` : 'vk account';
			let userId = userIdHint;
			const user = unwrap(await commands.vkValidateToken(token)) as any; // бросит при невалидном токене
			const full = `${user?.first_name ?? ''} ${user?.last_name ?? ''}`.trim();
			if (full) name = full;
			if (user?.id) userId = user.id;

			const account = {
				name,
				platform: PLATFORM,
				tokenSource: 'kate_mobile',
				accessToken: token,
				userId,
				targetType: 'profile',
				targetId: userId,
			};
			unwrap(await commands.accountSave(mainFolderName, PLATFORM, account as any));
			onChange(name);
			setRefreshKey((k) => k + 1);
			return name;
		},
		[onChange],
	);

	const startAddFlow = useCallback(async () => {
		const mainFolderName = mainFolderFromPath(path);
		if (!mainFolderName) {
			console.warn('[VkAccountDDM] нет главной папки (открой проект) — добавление недоступно');
			return;
		}
		cleanup();
		try {
			unlistenRef.current = await listen<VkAuthResult>('vk-auth-result', async (event) => {
				cleanup();
				const token = event.payload?.token;
				const userId = event.payload?.userId ?? 0;
				if (!token) return;
				try {
					await saveAccount(mainFolderName, token, userId);
				} catch (e) {
					console.error('[VkAccountDDM] не удалось сохранить аккаунт:', e);
				}
			});
			unwrap(await commands.vkAuthOpen(null, false));
		} catch (e) {
			console.error('[VkAccountDDM] не удалось открыть окно логина VK:', e);
			cleanup();
		}
	}, [path, cleanup, saveAccount]);

	const savePastedToken = useCallback(async () => {
		const mainFolderName = mainFolderFromPath(path);
		if (!mainFolderName) {
			setPasteError('Открой проект — нет главной папки.');
			return;
		}
		const parsed = parseToken(pasteText);
		if (!parsed) {
			setPasteError('Не нашёл токен. Вставь адрес blank.html#access_token=… или сам токен.');
			return;
		}
		setPasteBusy(true);
		setPasteError('');
		try {
			await saveAccount(mainFolderName, parsed.token, parsed.userId);
			setPasteOpen(false);
			setPasteText('');
		} catch (e) {
			setPasteError('Токен невалиден или не сохранился: ' + String(e));
		} finally {
			setPasteBusy(false);
		}
	}, [path, pasteText, saveAccount]);

	const handleChange = useCallback(
		(value: string) => {
			if (value === ADD_NEW) {
				setRefreshKey((k) => k + 1);
				startAddFlow();
				return;
			}
			if (value === ADD_PASTE) {
				setRefreshKey((k) => k + 1);
				setPasteError('');
				setPasteText('');
				setPasteOpen(true);
				return;
			}
			onChange(value);
		},
		[onChange, startAddFlow],
	);

	const handleOptionDelete = useCallback(
		async (name: string) => {
			const mainFolderName = mainFolderFromPath(path);
			if (!mainFolderName) return;
			try {
				unwrap(await commands.accountDelete(mainFolderName, PLATFORM, name));
				if (property.controlProps.value === name) onChange('');
				setRefreshKey((k) => k + 1);
			} catch (e) {
				console.error('[VkAccountDDM] не удалось удалить аккаунт:', e);
			}
		},
		[path, onChange, property.controlProps.value],
	);

	// удаляемы только реальные аккаунты, не спец-пункты
	const isDeletable = useCallback((opt: string) => opt !== ADD_NEW && opt !== ADD_PASTE, []);

	return (
		<>
			<SimpleDDMProperty
				key={refreshKey}
				property={property}
				onChange={handleChange}
				onOptionDelete={handleOptionDelete}
				isOptionDeletable={isDeletable}
			/>

			<Dialog open={pasteOpen} onOpenChange={(o) => !o && setPasteOpen(false)}>
				<DialogContent showClose={false} aria-describedby={undefined} className={DIALOG_CLASS}>
					<DialogHeader>
						<DialogTitle>Вставить токен VK</DialogTitle>
					</DialogHeader>

					<div className={DIALOG_BODY_CLASS}>
						<p className='text-sm text-muted-foreground'>
							1. Открой страницу входа VK в браузере (там логин работает без капчи/троттлинга).
							<br />
							2. Войди → попадёшь на пустую страницу <code>blank.html#access_token=…</code>.
							<br />
							3. Скопируй адрес из строки браузера и вставь сюда (можно вставить и сам токен).
						</p>

						<Button
							size='sm'
							variant='outline'
							className='border-border bg-transparent'
							onClick={() => commands.shellOpenPath(AUTH_URL).catch(() => {})}
						>
							Открыть страницу входа в браузере
						</Button>

						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='vk-paste-token' className='text-xs font-normal text-muted-foreground'>
								blank.html#access_token=…  или токен
							</Label>
							<Textarea
								id='vk-paste-token'
								value={pasteText}
								onChange={(e) => setPasteText(e.target.value)}
								rows={3}
								autoFocus
							/>
						</div>

						{pasteError && <p className='text-sm text-destructive'>{pasteError}</p>}
					</div>

					<DialogFooter>
						<Button variant='ghost' onClick={() => setPasteOpen(false)} disabled={pasteBusy}>
							Отмена
						</Button>
						<Button onClick={savePastedToken} disabled={pasteBusy}>
							{pasteBusy ? 'Проверка…' : 'Сохранить'}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
