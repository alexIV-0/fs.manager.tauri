// Арифметика вписывания кадра в область просмотра — общая для обоих превью-хуков.
//
// Хуков два, и слить их нельзя: `useCanvasTransform` отдаёт трансформ в рисование
// ВНУТРИ canvas, `useViewportTransform` — в CSS-бокс обычного DOM-узла; hit-test,
// курсоры и порядок слоёв там устроены несовместимо. А вот формулы у них общие, и
// разъехаться им нельзя: одно и то же переключение формата в двух соседних модалках
// обязано двигать кадр одинаково.

export interface ViewTransform {
	scale: number;
	offsetX: number;
	offsetY: number;
}

export interface Size {
	w: number;
	h: number;
}

interface FitArgs {
	source: Size;
	area: Size;
	/** Поля вокруг кадра, в пикселях области. */
	padding: number;
}

/** Масштаб, при котором кадр целиком помещается в область. */
function fitScale({ source, area, padding }: FitArgs): number {
	return Math.min((area.w - padding) / source.w, (area.h - padding) / source.h);
}

/** Годится ли пара размеров для расчёта: нули дают Infinity и NaN. */
function usable(...sizes: Size[]): boolean {
	return sizes.every((s) => s && s.w > 0 && s.h > 0);
}

/** Вписать кадр целиком и по центру области. `null` — считать не из чего. */
export function fitTransform(args: FitArgs): ViewTransform | null {
	if (!usable(args.source, args.area)) return null;
	const scale = fitScale(args);
	return {
		scale,
		offsetX: (args.area.w - args.source.w * scale) / 2,
		offsetY: (args.area.h - args.source.h * scale) / 2,
	};
}

interface RefitArgs extends FitArgs {
	/** Кадр, на который смотрели до смены, и вид на него. */
	prevSource: Size;
	prevTransform: ViewTransform;
}

/**
 * Пересчитать вид под кадр ДРУГОГО размера, сохранив приближение и точку интереса.
 *
 * Зачем не простое вписывание: переключают формат обычно затем, чтобы посмотреть
 * на ОДНО И ТО ЖЕ место — как легла та же подпись в вертикальном кадре. Вписывание
 * каждый раз отбрасывало бы к общему плану, и приближаться пришлось бы заново.
 *
 * Сохраняем две величины, обе ОТНОСИТЕЛЬНЫЕ, потому что кадры разной формы и
 * абсолютные величины между ними не значат ничего:
 *   • кратность приближения к вписанному (3× от «весь кадр» остаётся 3×);
 *   • точку в центре экрана в долях кадра (0.5, 0.8 — низ по центру).
 *
 * Доли зажимаем в [0, 1]: уехав паном за край старого кадра, в новом мы бы смотрели
 * в пустоту — то есть ровно в ту потерянность, от которой уходим.
 *
 * Приближение ровно по вписыванию (кратность ≈ 1) даёт тот же ответ, что и
 * `fitTransform`, — отдельно этот случай не разбираем.
 */
export function refitPreservingView(args: RefitArgs): ViewTransform | null {
	const { prevSource, prevTransform, source, area, padding } = args;
	if (!usable(source, area)) return null;
	// Прошлого кадра не было, или вид на него ещё не считали, — переносить не с чего,
	// и это нормальный первый шаг, а не сбой: вписываем.
	if (!usable(prevSource) || !(prevTransform.scale > 0)) return fitTransform(args);

	const zoomRatio = prevTransform.scale / fitScale({ source: prevSource, area, padding });
	if (!Number.isFinite(zoomRatio) || zoomRatio <= 0) return fitTransform(args);

	const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
	// Центр области в долях СТАРОГО кадра.
	const nx = clamp01((area.w / 2 - prevTransform.offsetX) / (prevSource.w * prevTransform.scale));
	const ny = clamp01((area.h / 2 - prevTransform.offsetY) / (prevSource.h * prevTransform.scale));

	const scale = fitScale({ source, area, padding }) * zoomRatio;
	return {
		scale,
		// Та же доля нового кадра — в центр области.
		offsetX: area.w / 2 - nx * source.w * scale,
		offsetY: area.h / 2 - ny * source.h * scale,
	};
}
