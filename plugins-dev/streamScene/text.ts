// Текстовый слой (design Д6, таблица add-stream-tool Д14): текст в рамке слоя, перенос по
// словам по ширине рамки, строки — по `\n`; выравнивание по ширине рамки, кегль `size` в пикселях
// холста; тень — под заливкой, обводка — поверх заливки.

import type { LayerContext2D } from '../../kit/plugin/contract';
import type { Rect } from './geometry';
import type { TextProps } from './props';

/** Межстрочный интервал в кеглях. */
export const LINE_HEIGHT = 1.2;

const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math']);

/** Общее семейство CSS (`sans-serif`…) — не шрифт из карточки, запасной ему не нужен. */
export function isGenericFamily(family: string): boolean {
	return GENERIC_FAMILIES.has(family.trim().toLowerCase());
}

/** Строка `font` холста: семейство из карточки (или системы) и запасное `sans-serif`. */
export function cssFont(size: number, family: string): string {
	const px = `${Math.round(size * 100) / 100}px`;
	if (isGenericFamily(family)) return `${px} ${family.trim().toLowerCase()}`;
	return `${px} "${family.replace(/["\\]/g, '')}", sans-serif`;
}

/** Строки текста: по `\n`, длинные — переносом по словам по ширине `maxWidth`. */
export function layoutLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
	const out: string[] = [];
	for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
		const words = para.split(/(\s+)/).filter((w) => w.length > 0);
		let line = '';
		for (const word of words) {
			const candidate = line + word;
			if (line && /\S/.test(word) && maxWidth > 0 && measure(candidate.trimEnd()) > maxWidth) {
				out.push(line.trimEnd());
				line = word;
			} else {
				line = candidate;
			}
		}
		out.push(line.trimEnd());
	}
	return out;
}

/** Нарисовать текст слоя в рамке `box` шрифтом `font` (строка CSS). */
export function drawText(ctx: LayerContext2D, props: TextProps, box: Rect, font: string): void {
	if (!props.text) return;
	ctx.font = font;
	ctx.textBaseline = 'top';
	ctx.textAlign = props.align;
	const x = props.align === 'center' ? box.x + box.w / 2 : props.align === 'right' ? box.x + box.w : box.x;
	const lines = layoutLines(props.text, box.w, (s) => ctx.measureText(s).width);
	const step = props.size * LINE_HEIGHT;
	// Половина межстрочного интервала — над первой строкой, как у строки CSS.
	const top = box.y + (step - props.size) / 2;
	lines.forEach((line, i) => {
		if (!line) return;
		const y = top + i * step;
		if (props.shadow) {
			ctx.shadowColor = props.shadow.color;
			ctx.shadowBlur = props.shadow.blur;
			ctx.shadowOffsetX = props.shadow.dx;
			ctx.shadowOffsetY = props.shadow.dy;
		}
		ctx.fillStyle = props.color;
		ctx.fillText(line, x, y);
		if (props.shadow) {
			ctx.shadowColor = 'rgba(0,0,0,0)';
			ctx.shadowBlur = 0;
			ctx.shadowOffsetX = 0;
			ctx.shadowOffsetY = 0;
		}
		if (props.outline) {
			ctx.lineJoin = 'round';
			ctx.lineWidth = props.outline.width;
			ctx.strokeStyle = props.outline.color;
			ctx.strokeText(line, x, y);
		}
	});
}
