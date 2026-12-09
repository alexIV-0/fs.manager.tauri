/**
 * Частота дискретизации звука через ffmpeg — для плагинов v2 (move-plugins-to-v2, волна 2).
 *
 * Зачем: `MediaInfo` договора (`ctx.ffmpeg.probe`) частоты не знает, а плагинам огибающей
 * (`music2signal`, `speech2signal`) она нужна до основного прохода — окно `asetnsamples`
 * задаётся в сэмплах (`n = частота × окно`). У v1 частота шла из `ffmpeg.getInfo` программы
 * (`audioSampleRate`); плагину v2 это недоступно ни на машине, ни на сайте.
 *
 * Как: первый звуковой поток, один кадр, муксер `framecrc` в текстовый файл временной
 * папки. Его шапка — `#tb 0: 1/<частота>` и `#sample_rate 0: <частота>` (ffmpeg 3+; проверено
 * на 7.1). Файл плагин читает `ctx.files.readText` — тот же код на машине и на сайте.
 *
 * Появится `sampleRate` в `MediaInfo` — этот проход не нужен.
 */

/** Аргументы ffmpeg: шапка `framecrc` первого звукового потока в файл `out`. */
export function sampleRateProbeArgs(input: string, out: string): string[] {
	return ['-hide_banner', '-v', 'error', '-i', input, '-map', '0:a:0', '-frames:a', '1', '-f', 'framecrc', '-y', out];
}

/** Частота из вывода `framecrc` (`#sample_rate 0:`, иначе `#tb 0: 1/N`) или `null`. */
export function sampleRateFromFramecrc(text: string): number | null {
	const rate = text.match(/^#sample_rate 0:\s*(\d+)/m) ?? text.match(/^#tb 0:\s*1\/(\d+)/m);
	const n = rate ? Number(rate[1]) : NaN;
	return Number.isFinite(n) && n > 0 ? n : null;
}
