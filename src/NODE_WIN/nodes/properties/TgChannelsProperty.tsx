// TgChannelsProperty — поле `channels` ноды постинга в Telegram (мультивыбор каналов).
//
// Рендерится из GenericProperty для autocomplete, у которого options содержат '#tgChannels'.
// Bot API НЕ умеет перечислять каналы бота (нет аналога groups.get), поэтому канал
// добавляется вручную: вводим @handle/id → валидируем tg_get_chat (бот должен быть админом
// с правом постить) → сохраняем в каталог аккаунта (account_add_channel, токен не трогаем)
// → авто-выбираем в ноде. Сам мультивыбор/чипы — переиспользуем ChipAutocompleteProperty.

import { Property } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { usePathStore } from '@/Store/Node/usePathStore';
import { useNodeId, useReactFlow } from '@xyflow/react';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { Plus, Search } from 'lucide-react';
import { useCallback, useState } from 'react';
import ChipAutocompleteProperty from './ChipAutocompleteProperty';

const PLATFORM = 'telegram';

// Окно диалога как у MUI `maxWidth='sm'`: до 600 px, по высоте не больше окна — тело
// прокручивается, заголовок и кнопки остаются на месте.
const DIALOG_CLASS = 'flex max-h-[calc(100vh-4rem)] max-w-[600px] flex-col border-border';
const DIALOG_BODY_CLASS = 'flex min-h-0 flex-col gap-3 overflow-y-auto';

// Текстовая кнопка под полем (бывший `Button variant='text'` MUI). Кнопка живёт внутри ноды,
// поэтому фокус — рамкой: кольцо kit/ui это box-shadow, а его в нодах гасит node-win.css.
const LINK_BUTTON =
	'h-7 gap-1 px-2 text-xs font-medium text-primary hover:bg-primary/10 hover:text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-ring [&_svg]:size-3.5';

interface Props {
	property: Property;
	onChange: (value: string[]) => void;
}

function mainFolderFromPath(path: string | undefined): string {
	if (!path) return '';
	const parts = path.split(/[\\/]+/).filter(Boolean);
	return parts.length >= 2 ? parts[parts.length - 2] : '';
}

// Читаемая метка канала для значения ноды (title); chat_id плагин резолвит из каталога.
// Fallback на @username/id, если title пуст.
function channelLabel(c: { id?: number | null; title?: string | null; username?: string | null }): string {
	if (c?.title) return c.title;
	if (c?.username) return `@${c.username}`;
	return c?.id != null ? String(c.id) : '';
}

export default function TgChannelsProperty({ property, onChange }: Props) {
	const path = usePathStore((s) => s.path);
	const nodeId = useNodeId();
	const { getNode } = useReactFlow();

	const [open, setOpen] = useState(false);
	const [chatText, setChatText] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	// «Найти мои каналы» — авто-обнаружение через getUpdates
	const [discoverBusy, setDiscoverBusy] = useState(false);
	const [status, setStatus] = useState('');

	// Имя выбранного бота — из соседнего поля 'account' этой же ноды.
	const accountName = useCallback((): string => {
		if (!nodeId) return '';
		const node = getNode(nodeId);
		const props = (node?.data as any)?.properties ?? [];
		return props.find((pr: any) => pr.id === 'account')?.controlProps?.value ?? '';
	}, [nodeId, getNode]);

	const addChannel = useCallback(async () => {
		const mainFolderName = mainFolderFromPath(path);
		if (!mainFolderName) {
			setError('Открой проект — нет главной папки.');
			return;
		}
		const acc = accountName();
		if (!acc) {
			setError('Сначала выбери бота в поле Account.');
			return;
		}
		const chat = chatText.trim().replace(/^https?:\/\/t\.me\//i, '@').replace(/^@@/, '@');
		if (!chat) {
			setError('Введи @username канала или его числовой id.');
			return;
		}
		setBusy(true);
		setError('');
		try {
			const token = unwrap(await commands.accountGetToken(mainFolderName, PLATFORM, acc));
			const info = unwrap(await commands.tgGetChat(token, chat)) as any; // бросит, если бот не видит канал
			if (!info?.canPost) {
				setError('Бот не админ канала или нет права «Публиковать сообщения». Добавь бота админом и повтори.');
				return;
			}
			const channel = { id: info.id, title: info.title ?? null, username: info.username ?? null };
			unwrap(await commands.accountAddChannel(mainFolderName, PLATFORM, acc, channel as any));

			// авто-выбор: дописываем читаемое имя канала в значение ноды (если ещё не выбрано)
			const label = channelLabel(channel);
			const raw = property.controlProps.value;
			const current: string[] = Array.isArray(raw) ? raw.map(String) : [];
			if (label && !current.includes(label)) onChange([...current, label]);

			setOpen(false);
			setChatText('');
		} catch (e) {
			setError('Не удалось добавить канал: ' + String(e));
		} finally {
			setBusy(false);
		}
	}, [path, accountName, chatText, property.controlProps.value, onChange]);

	// Авто-обнаружение: бот добавлен админом → находим каналы из getUpdates,
	// сохраняем в каталог и сразу выбираем. Юзеру не нужен chat_id.
	const discoverChannels = useCallback(async () => {
		const mainFolderName = mainFolderFromPath(path);
		if (!mainFolderName) {
			setStatus('Открой проект — нет главной папки.');
			return;
		}
		const acc = accountName();
		if (!acc) {
			setStatus('Сначала выбери бота в поле Account.');
			return;
		}
		setDiscoverBusy(true);
		setStatus('');
		try {
			const token = unwrap(await commands.accountGetToken(mainFolderName, PLATFORM, acc));
			const found = unwrap(await commands.tgDiscoverChannels(token)) as any[];
			const list = Array.isArray(found) ? found : [];
			const postable = list.filter((c) => c?.canPost);
			const noRights = list.filter((c) => !c?.canPost);

			const raw = property.controlProps.value;
			const selected: string[] = Array.isArray(raw) ? raw.map(String) : [];
			for (const c of postable) {
				const channel = { id: c.id, title: c.title ?? null, username: c.username ?? null };
				unwrap(await commands.accountAddChannel(mainFolderName, PLATFORM, acc, channel as any));
				const label = channelLabel(channel);
				if (label && !selected.includes(label)) selected.push(label);
			}
			onChange(selected);

			if (list.length === 0) {
				setStatus('Каналы не найдены. Добавь бота админом в канал и нажми снова.');
			} else {
				const noRightsNote = noRights.length
					? ` Без права постить: ${noRights.length} — включи боту «Публиковать сообщения».`
					: '';
				setStatus(`Найдено и добавлено каналов: ${postable.length}.${noRightsNote}`);
			}
		} catch (e) {
			setStatus('Не удалось найти каналы: ' + String(e));
		} finally {
			setDiscoverBusy(false);
		}
	}, [path, accountName, property.controlProps.value, onChange]);

	return (
		<>
			<ChipAutocompleteProperty property={property} onChange={onChange} />

			<div className='flex flex-col gap-1 px-3'>
				<div className='flex flex-row flex-wrap gap-1'>
					<Button variant='ghost' size='sm' className={LINK_BUTTON} onClick={discoverChannels} disabled={discoverBusy}>
						<Search size={14} />
						{discoverBusy ? 'Поиск…' : 'Найти мои каналы'}
					</Button>
					<Button
						variant='ghost'
						size='sm'
						className={LINK_BUTTON}
						onClick={() => {
							setError('');
							setChatText('');
							setOpen(true);
						}}
					>
						<Plus size={14} />
						Добавить вручную
					</Button>
				</div>
				{status && <span className='text-xs text-muted-foreground'>{status}</span>}
			</div>

			<Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
				<DialogContent showClose={false} aria-describedby={undefined} className={DIALOG_CLASS}>
					<DialogHeader>
						<DialogTitle>Добавить канал Telegram</DialogTitle>
					</DialogHeader>

					<div className={DIALOG_BODY_CLASS}>
						<p className='text-sm text-muted-foreground'>
							1. Добавь бота <b>администратором</b> канала с правом «Публиковать сообщения».
							<br />
							2. Введи <code>@username</code> канала (публичный) или числовой <code>id</code> (приватный,
							вид <code>-100…</code>). Можно вставить ссылку <code>t.me/username</code>.
						</p>

						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='tg-channel-chat' className='text-xs font-normal text-muted-foreground'>
								@username  /  id  /  t.me/username
							</Label>
							<Input id='tg-channel-chat' value={chatText} onChange={(e) => setChatText(e.target.value)} autoFocus />
						</div>

						{error && <p className='text-sm text-destructive'>{error}</p>}
					</div>

					<DialogFooter>
						<Button variant='ghost' onClick={() => setOpen(false)} disabled={busy}>
							Отмена
						</Button>
						<Button onClick={addChannel} disabled={busy}>
							{busy ? 'Проверка…' : 'Добавить'}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
