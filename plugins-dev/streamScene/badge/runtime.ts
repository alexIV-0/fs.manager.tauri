// Слой «Плашка» во время работы (add-scene-widgets 7.2; design Д11): `BadgeRuntime` рядом с `TextRuntime` —
// шрифты (`font`, `numberFont`) через `host.loadFonts` с тем же кешем и предупреждениями, что у текста; данные
// источника — последние за такт (сцена опросила его до рисования, Д3); рисование — чистая функция `drawBadge`.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import { readBadge, readBox } from '../props';
import { Runtime, type Frame, type SceneLayer } from '../runtime';
import { drawBadge } from './draw';

export class BadgeRuntime extends Runtime {
	async load(): Promise<void> {
		this.warnings = await this.core.badgeFontWarnings(this.layer);
	}

	async retarget(next: SceneLayer): Promise<() => void> {
		const warnings = await this.core.badgeFontWarnings(next);
		return () => {
			this.layer = next;
			this.warnings = warnings;
		};
	}

	draw(ctx: LayerContext2D, frame: Frame): void {
		const props = readBadge(this.layer.props);
		const box = readBox(this.layer);
		if (!(box.w > 0 && box.h > 0)) return;
		drawBadge(ctx, { props, box, signals: this.core.sourceSignals(props.source), bind: this.core.bindContextOf(props.source, props.lang, props.utcOffset), t: frame.t, now: frame.now });
	}
}
