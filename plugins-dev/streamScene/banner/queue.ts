// Очередь баннеров сцены (add-stream-reactions Д5, задача 5.1; §5 образца): чистый модуль без DOM. Время — время
// такта (с). До `max` (5) ожидающих, каждый висит `showSec` (3,3 с), между баннерами `gapSec` (0,65 с); лишние
// обычные отбрасываются (старейший не показанный); срочный встаёт перед обычными и обрывает текущий обычный (тот
// уходит за `LEAVE_SEC`, 0,2 с), показывается сразу. Появление — сдвиг и масштаб за `enterSec` (в рисовании).
// Один и тот же ряд поступлений — та же очередь (случайности нет).

/** Обычный баннер, который обрывают, уходит столько секунд (образец: 0,2). */
export const LEAVE_SEC = 0.2;

export type BannerItem = { id: number; title: string; subtitle?: string; color: string; urgent: boolean; ruleId: string };

export type QueueState = {
	/** Счётчик id. */
	lastId: number;
	/** Текущий баннер и с какого такта показан. */
	current: (BannerItem & { shownFrom: number }) | null;
	/** Обычный баннер, который обрывают: уходит с `leaveFrom`. */
	leaving: (BannerItem & { leaveFrom: number }) | null;
	/** Ожидающие: срочные впереди обычных, в порядке поступления. */
	queue: BannerItem[];
	/** Когда можно показать следующий (после паузы); `null` — сразу. */
	nextAt: number | null;
};

export type QueueConfig = { max: number; showSec: number; gapSec: number };

export const emptyQueue = (): QueueState => ({ lastId: 0, current: null, leaving: null, queue: [], nextAt: null });

/** Продвинуть очередь до такта `t`: ушедший исчез, текущий кончился — пауза, следующий начался. */
export function stepQueue(state: QueueState, t: number, cfg: QueueConfig): QueueState {
	let { current, leaving, queue, nextAt } = state;
	if (leaving && t >= leaving.leaveFrom + LEAVE_SEC - 1e-9) leaving = null;
	if (current && t >= current.shownFrom + cfg.showSec - 1e-9) {
		// Баннер кончился: пауза между баннерами, затем следующий.
		nextAt = current.shownFrom + cfg.showSec + Math.max(0, cfg.gapSec);
		current = null;
	}
	if (!current && queue.length && (nextAt === null || t >= nextAt - 1e-9)) {
		current = { ...queue[0], shownFrom: t };
		queue = queue.slice(1);
		nextAt = null;
	}
	return leaving === state.leaving && current === state.current && queue === state.queue && nextAt === state.nextAt ? state : { lastId: state.lastId, current, leaving, queue, nextAt };
}

/** Срочный баннер всегда в очередь (вперёд); обычный — если ожидающих обычных меньше `max`, иначе вместо старейшего обычного. */
function enqueue(queue: BannerItem[], item: BannerItem, cfg: QueueConfig): { queue: BannerItem[]; dropped: BannerItem | null } {
	if (item.urgent) {
		const firstOrdinary = queue.findIndex((q) => !q.urgent);
		const at = firstOrdinary < 0 ? queue.length : firstOrdinary;
		return { queue: [...queue.slice(0, at), item, ...queue.slice(at)], dropped: null };
	}
	const ordinary = queue.filter((q) => !q.urgent);
	if (ordinary.length < cfg.max) return { queue: [...queue, item], dropped: null };
	// Переполнение: старейший не показанный обычный отбрасывается, новый встаёт в конец.
	const oldest = ordinary[0];
	return { queue: [...queue.filter((q) => q !== oldest), item], dropped: oldest };
}

/** Поступление баннера на такте `t`. */
export function pushBanner(state: QueueState, item: Omit<BannerItem, 'id'>, t: number, cfg: QueueConfig): { state: QueueState; dropped: BannerItem | null } {
	const stepped = stepQueue(state, t, cfg);
	const full: BannerItem = { ...item, id: stepped.lastId + 1 };
	if (item.urgent && stepped.current && !stepped.current.urgent) {
		// Срочный обрывает текущий обычный: тот уходит, срочный показывается сразу.
		return { state: { lastId: full.id, current: { ...full, shownFrom: t }, leaving: { ...stepped.current, leaveFrom: t }, queue: stepped.queue, nextAt: stepped.nextAt }, dropped: null };
	}
	if (!stepped.current && stepped.queue.length === 0 && (stepped.nextAt === null || t >= stepped.nextAt - 1e-9)) {
		// Очередь пуста и пауза прошла (или её не было) — сразу на экран.
		return { state: { lastId: full.id, current: { ...full, shownFrom: t }, leaving: stepped.leaving, queue: [], nextAt: null }, dropped: null };
	}
	const { queue, dropped } = enqueue(stepped.queue, full, cfg);
	return { state: { ...stepped, lastId: full.id, queue }, dropped };
}

export type BannerView = { item: BannerItem & { shownFrom: number }; age: number; enter: number; leaving: boolean; leave: number };

/** Что рисовать на такте `t`: текущий (`enter` 0…1 за `enterSec`) и уходящий (`leave` 0…1); нет — `null`. */
export function bannerView(state: QueueState, t: number, enterSec: number): { current: BannerView | null; leaving: BannerView | null } {
	const ease = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
	const view = (b: BannerItem & { shownFrom: number }, leaving: boolean, leave: number): BannerView => ({ item: b, age: t - b.shownFrom, enter: ease((t - b.shownFrom) / Math.max(1e-3, enterSec)), leaving, leave });
	return {
		current: state.current ? view(state.current, false, 0) : null,
		leaving: state.leaving ? view({ ...state.leaving, shownFrom: state.leaving.leaveFrom }, true, Math.min(1, Math.max(0, (t - state.leaving.leaveFrom) / LEAVE_SEC))) : null,
	};
}
