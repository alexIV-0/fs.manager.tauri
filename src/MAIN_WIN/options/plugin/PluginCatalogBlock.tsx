// PluginCatalogBlock — шапка «Настройки → Plugins» про каталог (use-plugin-catalog, 5.5;
// design, решение 8): какой набор действует (current с сайта или стартовый из
// установщика), подключение к сайту, время и итог последней проверки, кнопка
// «Проверить сейчас». Только показ: состояние и проверку даёт `usePluginCatalogStatus`.
//
// Не отдельный элемент интерфейса, а часть вкладки — вынесена из `PluginSortableList`,
// чтобы список не разрастался. Оформление — как у соседнего `AppUpdaterAccordion`.

import React from 'react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { AlertCircle, Loader2, Package, RefreshCw } from 'lucide-react';
import type { CatalogCheckResult, PluginCatalogStatus } from '@/bindings';
import { plural, sinceText, whenText } from '@/MAIN_WIN/Storage/syncText';
import type { ManualCheck } from './usePluginCatalogStatus';

const PLUGIN_FORMS: [string, string, string] = ['плагин', 'плагина', 'плагинов'];

/** «только что» / «5 мин назад»; время — мс Unix. */
function ago(ms: number): string {
	return Date.now() - ms < 60_000 ? 'только что' : sinceText(ms / 1000);
}

/** Итог проверки коротко — для строки «Последняя проверка …». */
function resultText(result: CatalogCheckResult | null, status: PluginCatalogStatus): string {
	switch (result) {
		case 'installed':
			return status.currentSet != null ? `установлен набор ${status.currentSet}` : 'набор установлен';
		case 'unchanged':
			return 'набор не изменился';
		case 'noSet':
			return 'сайт пока не назначил набор этой машине';
		case 'failed':
			return 'не удалась';
		case 'disabled':
			return 'каталог выключен';
		case 'notConnected':
			return 'нет подключения к сайту';
		default:
			return 'итог неизвестен';
	}
}

/** Итог «Проверить сейчас» подробно — с тем, что скачано, и с причиной сбоя. */
function manualCheckText(mc: ManualCheck): { text: string; tone: 'ok' | 'error' | 'muted' } {
	if (mc.kind === 'error') return { text: `Проверить не удалось: ${mc.error}`, tone: 'error' };
	const { check } = mc;
	switch (check.result) {
		case 'installed': {
			const r = check.report;
			if (!r) return { text: 'Готово: установлен новый набор.', tone: 'ok' };
			return {
				text: `Готово: установлен набор ${r.setNumber} — скачано ${plural(r.installed, ['сборка', 'сборки', 'сборок'])}, уже были на месте ${r.reused}.`,
				tone: 'ok',
			};
		}
		case 'unchanged':
			return {
				text: `Готово: ${check.status.currentSet != null ? `набор ${check.status.currentSet}` : 'набор'} актуален, ничего не скачивалось.`,
				tone: 'ok',
			};
		case 'noSet':
			return { text: 'Готово: сайт не назначил этой машине набор — работают установленные плагины.', tone: 'ok' };
		case 'failed':
			return {
				text: `Проверка не удалась${check.error ? `: ${check.error}` : ''}. Текущий набор не изменён.`,
				tone: 'error',
			};
		case 'disabled':
			return {
				text: 'Проверка не выполнялась: в режиме разработки каталог выключен (включает YUVER_PLUGIN_CATALOG_LIVE=1).',
				tone: 'muted',
			};
		case 'notConnected':
			return { text: 'Проверка не выполнялась: нет подключения к сайту.', tone: 'muted' };
	}
}

/** Сколько разных сборок в наборе (сборка может лежать и в папке установки, и в starter). */
function countBuilds(status: PluginCatalogStatus, pick: 'inCurrent' | 'inStarter'): number {
	return new Set(status.builds.filter((b) => b[pick]).map((b) => b.key)).size;
}

interface Props {
	status: PluginCatalogStatus | null;
	loadError: string | null;
	checkingNow: boolean;
	manualCheck: ManualCheck | null;
	onCheckNow: () => void;
}

export const PluginCatalogBlock: React.FC<Props> = ({ status, loadError, checkingNow, manualCheck, onCheckNow }) => {
	const busy = checkingNow || status?.checking === true;

	// Главная строка: какой набор действует.
	let headline = 'Набор плагинов';
	let headlineNote: string | null = null;
	let note: { text: string; warn?: boolean } | null = null;
	if (status) {
		if (status.activeSet === 'current' && status.currentSet != null) {
			headline = `Набор ${status.currentSet}`;
			headlineNote = plural(countBuilds(status, 'inCurrent'), PLUGIN_FORMS);
			if (status.siteSet != null && status.siteSet !== status.currentSet) {
				note = { text: `Сайт назначил набор ${status.siteSet}, он ещё не установлен — работает набор ${status.currentSet}.`, warn: true };
			}
		} else if (status.activeSet === 'starter' && status.starterSet != null) {
			headline = `Стартовый набор ${status.starterSet}`;
			headlineNote = plural(countBuilds(status, 'inStarter'), PLUGIN_FORMS);
			note = {
				text:
					status.lastSuccessAt == null
						? 'Из установщика программы: с сайтом ещё не связывались.'
						: 'Из установщика программы: сайт набор этой машине пока не назначал.',
			};
		} else {
			headline = 'Набора плагинов нет';
			note = {
				text: status.isDev
					? 'Режим разработки: плагины берутся из distr-plugins.'
					: 'Работают плагины, поставленные вручную и оставшиеся от версии 0.3.',
			};
		}
	}

	// Подключение к сайту.
	let connection: string | null = null;
	if (status) {
		if (!status.syncEnabled) {
			connection = status.isDev
				? 'Каталог сайта в режиме разработки не опрашивается.'
				: 'Каталог сайта выключен.';
		} else if (status.connected) {
			connection = 'Подключено к сайту — набор проверяется сам раз в 10 минут.';
		} else {
			connection = 'Нет подключения к сайту — набор проверим после подключения, пока работает установленный.';
		}
	}

	// Последняя проверка. Итог «Проверить сейчас» показываем вместо общей строки, пока
	// после неё не было другой проверки.
	const manual =
		manualCheck && (manualCheck.kind === 'error' || manualCheck.at === (status?.lastCheckAt ?? null))
			? manualCheckText(manualCheck)
			: null;
	let lastCheck: { text: string; title?: string; error?: string | null } | null = null;
	if (status && !manual) {
		if (status.checking) lastCheck = { text: 'Идёт проверка набора…' };
		else if (status.lastCheckAt == null) lastCheck = { text: 'Набор ещё не проверялся.' };
		else {
			lastCheck = {
				text: `Последняя проверка ${ago(status.lastCheckAt)}: ${resultText(status.lastResult, status)}.`,
				title: whenText(status.lastCheckAt / 1000),
				error:
					status.lastResult === 'failed'
						? `${status.lastError ?? 'причина неизвестна'}${status.lastSuccessAt != null ? ` (последняя удачная проверка — ${ago(status.lastSuccessAt)})` : ''}`
						: null,
			};
		}
	}

	// Сборки, которые держат незавершённые задачи. Пометка есть и у строки плагина, но
	// сборка линии, которой уже нет в текущем наборе, строки в списке не имеет — сводка
	// здесь показывает и её.
	const held = status ? [...new Set(status.builds.filter((b) => b.heldByTasks.length > 0).map((b) => `${b.id} ${b.version}`))] : [];

	return (
		<div className='mb-2 shrink-0 rounded border border-border bg-ws-panel px-4 py-2'>
			<div className='flex min-h-7 items-center gap-3'>
				<Package size={14} className='shrink-0 text-primary' />
				<span className='text-[0.8rem] font-medium text-ws-2'>{headline}</span>
				{headlineNote && <span className='text-[0.72rem] text-ws-4'>{headlineNote}</span>}
				<Button
					variant='outline'
					size='sm'
					onClick={onCheckNow}
					disabled={busy}
					className='ml-auto h-7 shrink-0 gap-1.5 bg-transparent px-2 text-xs text-ws-2 active:scale-100 [&_svg]:size-3.5'
					title='Спросить у сайта набор плагинов прямо сейчас. Набор, скачанный не целиком, не включается.'
				>
					{busy ? <Loader2 className='animate-spin' /> : <RefreshCw />}
					{busy ? 'Проверяем…' : 'Проверить сейчас'}
				</Button>
			</div>

			<div className='mt-1 flex flex-col gap-0.5 text-[0.72rem] leading-snug text-ws-4'>
				{loadError && (
					<span className='flex items-start gap-1 text-destructive'>
						<AlertCircle size={13} className='mt-px shrink-0' />
						Состояние каталога не прочитано: {loadError}
					</span>
				)}
				{!status && !loadError && <span>Загрузка…</span>}
				{note && <span className={cn(note.warn && 'text-warning')}>{note.text}</span>}
				{connection && <span>{connection}</span>}
				{manual && (
					<span className={cn(manual.tone === 'ok' && 'text-success', manual.tone === 'error' && 'text-destructive')}>{manual.text}</span>
				)}
				{lastCheck && <span title={lastCheck.title}>{lastCheck.text}</span>}
				{lastCheck?.error && <span className='text-destructive'>{lastCheck.error}</span>}
				{held.length > 0 && (
					<span title='Незавершённая задача доделывается на сборках своего набора; уборка их не тронет, пока задача не закончится.'>
						Держат незавершённые задачи: {held.join(', ')}.
					</span>
				)}
				{status?.starterError && (
					<span className='text-warning'>Стартовый набор не прошёл проверку подписи и не используется: {status.starterError}</span>
				)}
			</div>
		</div>
	);
};
