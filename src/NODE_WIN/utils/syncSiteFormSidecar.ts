// syncSiteFormSidecar — синк options/onSiteFolderCheckForm.json при сохранении флоу с нодой checkFolder.
//
// Зачем отдельный файл, а не чтение options.json сайтом. options.json — это ГРАФ:
// ноды, рёбра, координаты, свойства всех плагинов. Чтобы достать оттуда форму сборки,
// сайту пришлось бы знать внутреннее устройство редактора нод — как называется
// controlType, где лежит value, чем отличается динамическое свойство от статического.
// Это второй читатель модели нод, и любая правка редактора ломала бы сайт молча.
//
// onSiteFolderCheckForm.json — СКОМПИЛИРОВАННЫЙ артефакт: граф остаётся источником истины, а сюда
// кладётся уже готовый ответ на вопрос «какую форму показать человеку». Тот же приём,
// что у `syncPostSourcesSidecar` и `syncTgSearchSidecar`, и по той же причине.
//
// Логика: есть включённая нода checkFolder → пишем файл; нет или выключена → удаляем
// (нода в графе остаётся). Наличие файла = «этот проект собирается папками», и сайт по
// нему решает, показывать ли кнопку «+ Новый элемент».
//
// Никогда не бросает — ошибка синка не должна ломать сохранение графа.

import { commands, unwrap } from '@/Utils/specta';
import { joinPath } from '@/Utils/joinPath';
import { readFileTypesSnapshot } from '@/Utils/fileTypesSnapshot';
import { rowTypes } from '@/NODE_WIN/definitions/types';

const CHECK_FOLDER_NODE_TYPE = 'checkFolder';

/**
 * Версия формата. Поднимать при несовместимой правке — сайт сверяет и отказывается читать чужое.
 * 2 — у строки `types: string[]` вместо `type: string` (несколько типов на слот).
 */
const SITE_FORM_VERSION = 2;

function propValue(node: any, id: string): any {
	const props = node?.data?.properties ?? [];
	return props.find((p: any) => p?.id === id)?.controlProps?.value;
}

/**
 * Строка требования в том виде, в каком её читает сайт.
 *
 * Поля те же, что в редакторе (`FolderRequirementRow`), но берём их явным списком, а не
 * копируем строку целиком: в редакторе у строки может появиться служебное поле, которому
 * на сайте делать нечего, и уехало бы оно туда само.
 */
function normalizeRow(row: any): any {
	const out: any = {
		id: String(row?.id ?? ''),
		label: typeof row?.label === 'string' ? row.label : '',
		tooltip: typeof row?.tooltip === 'string' ? row.tooltip : '',
		// Старые графы хранят `type` — отдаём уже списком.
		types: rowTypes(row),
		op: row?.op === '=' ? '=' : '>=',
		// Ноль при `>=` — необязательное поле; поднять его до 1 значило бы сделать
		// поле обязательным на сайте («Не хватает: …»).
		count: Number.isFinite(row?.count) && row.count >= (row?.op === '=' ? 1 : 0) ? Math.floor(row.count) : 1,
	};
	if (Array.isArray(row?.children) && row.children.length > 0) {
		out.children = row.children.map(normalizeRow);
	}
	return out;
}

export async function syncSiteFormSidecar(path: string, flow: any): Promise<void> {
	try {
		if (!path) return;
		const sidecarPath = joinPath(path, 'options', 'onSiteFolderCheckForm.json');
		const nodes: any[] = Array.isArray(flow?.nodes) ? flow.nodes : [];
		const found = nodes.filter((n) => n?.type === CHECK_FOLDER_NODE_TYPE && n?.data?.disabled !== true);

		// Вторая такая нода — неоднозначный граф: две разные формы под одну папку.
		// Редактор её добавить не даёт (`utils/singletonGuard.ts`), но флоу мог приехать
		// из старого проекта или быть поправлен руками. Отдать сайту ОДНУ из двух наугад
		// хуже, чем не отдать ничего: он молча построил бы не ту форму.
		if (found.length > 1) {
			console.error(
				`[syncSiteFormSidecar] во флоу ${found.length} нод ${CHECK_FOLDER_NODE_TYPE} — ` +
					`форма не собрана, onSiteFolderCheckForm.json удалён. Оставьте одну.`,
			);
			const exists = unwrap(await commands.checkFilePath(sidecarPath, null));
			if (exists) await commands.deleteItem(sidecarPath);
			return;
		}

		const node = found[0];

		// Ноды нет или выключена → удалить файл (если есть) и выйти.
		if (!node) {
			const exists = unwrap(await commands.checkFilePath(sidecarPath, null));
			if (exists) await commands.deleteItem(sidecarPath);
			return;
		}

		const rawRows = (propValue(node, 'requirements') ?? {})?.rows;
		const rows = Array.isArray(rawRows) ? rawRows.map(normalizeRow) : [];

		// Пустое дерево — форму строить не из чего. Файл всё равно пишем: сайту нужно
		// отличать «граф собирается папками, но состав не задан» от «ноды нет вовсе»,
		// иначе он молча покажет кнопку, ведущую в пустой диалог.
		const template = (propValue(node, 'folderNameTemplate') ?? '') as string;

		// Словарь типов едет сюда же: сайт сверяет по нему расширение файла, который
		// человек перетащил в слот. Второй раз читать его из options.json незачем.
		let fileTypes: Record<string, string[]> = {};
		try {
			fileTypes = await readFileTypesSnapshot();
		} catch (e) {
			console.warn('[syncSiteFormSidecar] не удалось собрать снимок типов файлов:', e);
		}

		const sidecar = {
			version: SITE_FORM_VERSION,
			element: {
				nodeType: CHECK_FOLDER_NODE_TYPE,
				// Пусто — сайт возьмёт имя ноды.
				folderNameTemplate: template,
				nodeLabel: (node?.data?.label ?? '') as string,
				rows,
			},
			fileTypes,
		};

		await commands.writeFileAtomic(sidecarPath, JSON.stringify(sidecar, null, 2));
	} catch (e) {
		console.error('[syncSiteFormSidecar] ошибка синка onSiteFolderCheckForm.json:', e);
	}
}
