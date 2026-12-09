// Арифметика вписывания кадра — общая для canvas/DOM превью программы и окон плагинов.
// Старый путь src/NODE_WIN/utils/viewTransform.ts реэкспортирует этот модуль.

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
	padding: number;
}

function fitScale({ source, area, padding }: FitArgs): number {
	return Math.min((area.w - padding) / source.w, (area.h - padding) / source.h);
}

function usable(...sizes: Size[]): boolean {
	return sizes.every((s) => s && s.w > 0 && s.h > 0);
}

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
	prevSource: Size;
	prevTransform: ViewTransform;
}

export function refitPreservingView(args: RefitArgs): ViewTransform | null {
	const { prevSource, prevTransform, source, area, padding } = args;
	if (!usable(source, area)) return null;
	if (!usable(prevSource) || !(prevTransform.scale > 0)) return fitTransform(args);
	const zoomRatio = prevTransform.scale / fitScale({ source: prevSource, area, padding });
	if (!Number.isFinite(zoomRatio) || zoomRatio <= 0) return fitTransform(args);
	const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
	const nx = clamp01((area.w / 2 - prevTransform.offsetX) / (prevSource.w * prevTransform.scale));
	const ny = clamp01((area.h / 2 - prevTransform.offsetY) / (prevSource.h * prevTransform.scale));
	const scale = fitScale({ source, area, padding }) * zoomRatio;
	return {
		scale,
		offsetX: area.w / 2 - nx * source.w * scale,
		offsetY: area.h / 2 - ny * source.h * scale,
	};
}
