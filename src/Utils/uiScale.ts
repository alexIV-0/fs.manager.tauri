/**
 * Настройка вида программы ползунками (openspec/changes/move-program-ui-to-tailwind, design §2).
 *
 * Три множителя: размер шрифта (font-size у <html>, на него опираются все `rem`), скругления
 * (`--radius-scale`) и отступы (`--space`) — последние два те же, что у сайта. Хранятся в
 * localStorage: он общий у всех окон программы, и событие `storage` доносит правку из
 * настроек главного окна до остальных окон сразу.
 */
export type UiScale = { font: number; radius: number; space: number };

export const UI_SCALE_KEY = 'ui-scale';
export const UI_SCALE_DEFAULT: UiScale = { font: 1, radius: 1, space: 1 };
export const UI_SCALE_LIMITS: Record<keyof UiScale, { min: number; max: number; step: number }> = {
	font: { min: 0.8, max: 1.3, step: 0.05 },
	radius: { min: 0, max: 2, step: 0.1 },
	space: { min: 0.6, max: 1.5, step: 0.05 },
};

const clamp = (key: keyof UiScale, value: unknown): number => {
	const n = typeof value === 'number' && Number.isFinite(value) ? value : UI_SCALE_DEFAULT[key];
	const { min, max } = UI_SCALE_LIMITS[key];
	return Math.min(max, Math.max(min, n));
};

export function readUiScale(): UiScale {
	try {
		const raw = JSON.parse(localStorage.getItem(UI_SCALE_KEY) ?? 'null') as Partial<UiScale> | null;
		return {
			font: clamp('font', raw?.font),
			radius: clamp('radius', raw?.radius),
			space: clamp('space', raw?.space),
		};
	} catch {
		return { ...UI_SCALE_DEFAULT };
	}
}

function apply(scale: UiScale) {
	const root = document.documentElement;
	root.style.fontSize = `${16 * scale.font}px`;
	root.style.setProperty('--radius-scale', String(scale.radius));
	root.style.setProperty('--space', String(scale.space));
}

/** Сохранить и применить в этом окне; остальные окна получат событие `storage`. */
export function writeUiScale(scale: UiScale) {
	const next = { font: clamp('font', scale.font), radius: clamp('radius', scale.radius), space: clamp('space', scale.space) };
	localStorage.setItem(UI_SCALE_KEY, JSON.stringify(next));
	apply(next);
}

let subscribed = false;

/** Вызывается при старте каждого окна: применить сохранённое и следить за правками из других окон. */
export function initUiScale() {
	apply(readUiScale());
	if (subscribed) return;
	subscribed = true;
	window.addEventListener('storage', (event) => {
		if (event.key === UI_SCALE_KEY) apply(readUiScale());
	});
}
