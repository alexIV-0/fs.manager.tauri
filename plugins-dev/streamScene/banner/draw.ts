// Баннер (add-stream-reactions Д5): заголовок — крупно, со свечением цветом события; подпись — заглавными; появление —
// сдвиг и масштаб (въезжает снизу вверх, растёт), уход — растворяется. Рисование — чистая функция состояния очереди
// (`queue.ts`): тот же вид — тот же набор вызовов холста. Шрифт — `SceneFontV1` (загружает слой, как у текста).

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { Rect } from '../geometry';
import { cssFont } from '../text';
import type { BannerView } from './queue';

export type BannerDrawProps = {
	family: string;
	titleSize: number;
	subtitleSize: number;
	glow: boolean;
	uppercaseSubtitle: boolean;
	enterSec: number;
};

/** Цвет без альфы: `#RRGGBBAA` → `#RRGGBB`; иное — как есть. */
export const solidColor = (hex: string): string => (/^#[0-9a-f]{8}$/i.test(hex) ? hex.slice(0, 7) : hex);

/** Сдвиг при появлении — доля высоты рамки (0 → на месте). */
const ENTER_SHIFT = 0.12;
const ENTER_SCALE = 0.86;

export function drawBanner(ctx: LayerContext2D, props: BannerDrawProps, box: Rect, view: BannerView, color: string): void {
	if (!(box.w > 0 && box.h > 0)) return;
	const k = view.leaving ? 1 - view.leave : view.enter;
	const alpha = view.leaving ? 1 - view.leave : view.enter;
	const scale = view.leaving ? 1 - 0.04 * view.leave : ENTER_SCALE + (1 - ENTER_SCALE) * view.enter;
	const dy = view.leaving ? -0.02 * box.h * view.leave : (1 - view.enter) * ENTER_SHIFT * box.h;
	const cx = box.x + box.w / 2;
	const cy = box.y + box.h / 2;
	const title = props.uppercaseSubtitle && view.item.subtitle ? view.item.subtitle.toUpperCase() : view.item.subtitle;
	ctx.save();
	ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
	ctx.translate(cx, cy + dy);
	ctx.scale(scale, scale);
	ctx.translate(-cx, -cy);
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'center';
	const fill = solidColor(color);
	// Заголовок — верхние 62 % рамки, подпись — под ним.
	const titleY = box.y + box.h * 0.36 - (view.item.subtitle ? 0 : box.h * 0.1);
	ctx.font = cssFont(props.titleSize, props.family);
	if (props.glow) {
		ctx.shadowColor = color;
		ctx.shadowBlur = props.titleSize * 0.45;
		ctx.fillStyle = fill;
		ctx.fillText(view.item.title, cx, titleY);
		ctx.shadowBlur = props.titleSize * 0.2;
		ctx.fillText(view.item.title, cx, titleY);
		ctx.shadowColor = 'rgba(0,0,0,0)';
		ctx.shadowBlur = 0;
	} else {
		ctx.fillStyle = fill;
		ctx.fillText(view.item.title, cx, titleY);
	}
	if (title) {
		ctx.font = cssFont(props.subtitleSize, props.family);
		ctx.fillStyle = fill;
		ctx.fillText(title, cx, box.y + box.h * 0.72);
	}
	ctx.restore();
}
