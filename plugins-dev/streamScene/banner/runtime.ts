// Слой «Баннер» во время работы (add-stream-reactions 5.1): рамка и стиль — свойства слоя; что показывать — очередь
// сцены (`core.bannerView(t)`); шрифт — через `host.loadFonts`, как у текста. Слой скрыт или его нет — баннеры не
// рисуются (очередь всё равно идёт, время — время такта).

import type { LayerContext2D } from '../../../kit/plugin/contract';
import { readBannerProps } from '../reactions/parse';
import { readBox } from '../props';
import { Runtime, type Frame, type SceneLayer } from '../runtime';
import { drawBanner, type BannerDrawProps } from './draw';

export class BannerRuntime extends Runtime {
	async load(): Promise<void> {
		this.warnings = await this.core.fontWarnings(this.layer);
	}

	async retarget(next: SceneLayer): Promise<() => void> {
		const warnings = await this.core.fontWarnings(next);
		return () => {
			this.layer = next;
			this.warnings = warnings;
		};
	}

	draw(ctx: LayerContext2D, frame: Frame): void {
		const props = readBannerProps(this.layer.props);
		if (!props.ok) return;
		const view = this.core.bannerView(frame.t);
		if (!view.current && !view.leaving) return;
		const draw: BannerDrawProps = { family: props.value.font.family, titleSize: props.value.titleSize, subtitleSize: props.value.subtitleSize, glow: props.value.glow, uppercaseSubtitle: props.value.uppercaseSubtitle, enterSec: props.value.enterSec };
		const box = readBox(this.layer);
		if (view.leaving) drawBanner(ctx, draw, box, view.leaving, view.leaving.item.color);
		if (view.current) drawBanner(ctx, draw, box, view.current, view.current.item.color);
	}
}
