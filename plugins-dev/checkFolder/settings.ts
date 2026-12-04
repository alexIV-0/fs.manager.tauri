// Общее дерево требований checkFolder 0.2. Чистый модуль: его читают описание,
// исполнение и переносимое окно; формат строк и текст ошибок остаются как у 0.1.

export const FOLDER_TYPE = 'folder';

export interface RequirementRow {
	id: string;
	label?: string;
	tooltip?: string;
	/** Подходит файл любого из типов; подпапка — ровно ['folder']. */
	types?: string[];
	/** Формат старых графов: один тип. Читается как [type]. */
	type?: string;
	op: '=' | '>=';
	count: number;
	exposed?: boolean;
	children?: RequirementRow[];
}

export type RequirementsValue = Record<string, unknown> & { rows: RequirementRow[] };

export function defaultRequirements(): RequirementsValue {
	return { rows: [] };
}

/** Объект 0.1/0.2 (и JSON на случай ручного старого графа) → объект окна. */
export function normalizeRequirements(raw: unknown): RequirementsValue {
	let value = raw;
	if (typeof value === 'string') {
		try {
			value = value ? JSON.parse(value) : null;
		} catch {
			value = null;
		}
	}
	const obj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	return { ...obj, rows: Array.isArray(obj.rows) ? (obj.rows as RequirementRow[]) : [] };
}

/** Типы строки с учётом старого одиночного type; повторы и пустые имена убираются. */
export function rowTypes(row: Pick<RequirementRow, 'types' | 'type'>): string[] {
	const raw = Array.isArray(row.types) ? row.types : typeof row.type === 'string' ? [row.type] : [];
	return [...new Set(raw.filter((t): t is string => typeof t === 'string' && t !== ''))];
}

/** Замена типов строки; legacy type выбрасывается при первой современной правке. */
export function withRequirementTypes(row: RequirementRow, types: string[]): RequirementRow {
	const next = [...new Set(types.filter((type) => typeof type === 'string' && type !== ''))];
	const { type: _legacy, ...rest } = row;
	return { ...rest, types: next };
}

/** folder/file — взаимоисключающие режимы; при возврате к файлу скрытые дети удаляются. */
export function toggleRequirementFolder(row: RequirementRow, lastFileTypes: string[], available: string[]): { row: RequirementRow; lastFileTypes: string[] } {
	const types = rowTypes(row);
	if (!types.includes(FOLDER_TYPE)) return { row: withRequirementTypes(row, [FOLDER_TYPE]), lastFileTypes: types };
	const fallback = lastFileTypes.length > 0 ? lastFileTypes : available[0] ? [available[0]] : [];
	const next = withRequirementTypes(row, fallback);
	delete next.children;
	return { row: next, lastFileTypes: fallback };
}

export function setRequirementCount(row: RequirementRow, rawCount: number): RequirementRow {
	const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;
	return { ...row, count, ...(count === 0 ? { op: '>=' as const } : {}) };
}

export function toggleRequirementOp(row: RequirementRow): RequirementRow {
	if (row.count === 0) return row;
	return { ...row, op: row.op === '=' ? '>=' : '=' };
}

/** Удаление по id на любом уровне, не только в непосредственном списке. */
export function deleteRequirement(rows: RequirementRow[], id: string): RequirementRow[] {
	return rows.filter((row) => row.id !== id).map((row) => row.children ? { ...row, children: deleteRequirement(row.children, id) } : row);
}

export function opHolds(actual: number, op: RequirementRow['op'], expected: number): boolean {
	return op === '=' ? actual === expected : actual >= expected;
}

/** Человекочитаемое имя строки для текста ошибки. */
export function rowName(row: RequirementRow): string {
	const types = rowTypes(row).join(' | ');
	return row.label?.trim() ? `${row.label} (${types})` : types;
}

/** Живой словарь проекта + типы из уже сохранённого дерева, чтобы старые значения не исчезали. */
export function availableFileTypes(fileKinds: Readonly<Record<string, readonly unknown[]>>, rows: RequirementRow[]): string[] {
	const out = new Set(Object.keys(fileKinds));
	const visit = (items: RequirementRow[]) => {
		for (const row of items) {
			for (const type of rowTypes(row)) if (type !== FOLDER_TYPE) out.add(type);
			visit(row.children ?? []);
		}
	};
	visit(rows);
	out.delete(FOLDER_TYPE);
	return [...out];
}
