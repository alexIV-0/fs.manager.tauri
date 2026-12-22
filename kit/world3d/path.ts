// Значение мира по пути поля схемы (`schema.ts`): `camera.sway.amount`, `lights.key.intensity`,
// `objects.chart.props.step`, `floor.repeat.0`. Сегмент внутри списка — число (номер) или id
// элемента (`lights.key` — источник света с id `key`). Редактор сайта правит мир только так —
// своих знаний о полях мира у него нет. Без three.js.

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function indexIn(list: unknown[], seg: string): number {
	if (/^\d+$/.test(seg)) return Number(seg);
	return list.findIndex((item) => isRecord(item) && item.id === seg);
}

/** Значение по пути; нет такого — undefined. */
export function worldValue(world: unknown, path: string): unknown {
	let cur: unknown = world;
	for (const seg of path.split('.')) {
		if (Array.isArray(cur)) {
			const i = indexIn(cur, seg);
			cur = i >= 0 ? cur[i] : undefined;
		} else if (isRecord(cur)) cur = cur[seg];
		else return undefined;
	}
	return cur;
}

/**
 * Новый мир с этим значением по пути (вход не меняется, копируются только узлы на пути). Пути нет
 * (нет элемента списка с таким id) — тот же мир. Недостающий объект на пути создаётся.
 */
export function setWorldValue<T>(world: T, path: string, value: unknown): T {
	const segs = path.split('.');
	const step = (node: unknown, i: number): unknown => {
		const seg = segs[i];
		const last = i === segs.length - 1;
		if (Array.isArray(node)) {
			const at = indexIn(node, seg);
			if (at < 0 || at > node.length) return node;
			const copy = node.slice();
			copy[at] = last ? value : step(node[at], i + 1);
			return copy;
		}
		const rec = isRecord(node) ? node : {};
		return { ...rec, [seg]: last ? value : step(rec[seg], i + 1) };
	};
	return step(world, 0) as T;
}
