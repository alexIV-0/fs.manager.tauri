// titleAss в kit: прежние публичные пути и конкретные результаты parsers/settings/phrases/ASS/measure.

export default async function titleAssCase(t) {
	const { expectEqual, loadTs, notes } = t;
	const next = await loadTs('kit/media/titleAss/index.ts', 'title-ass-kit');
	const previous = await loadTs('src/Utils/titleAss/index.ts', 'title-ass-old-reexport');
	const srt = '1\n00:00:01,000 --> 00:00:02,500\nHello <i>world</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond line';
	const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA &amp; B &lt;test&gt;';
	const json = JSON.stringify({ transcription: [{ text: ' Hello words ', offsets: { from: 100, to: 900 }, tokens: [{ text: 'Hello', offsets: { from: 100, to: 400 } }, { text: '[SIL]', offsets: { from: 400, to: 500 } }, { text: 'words', offsets: { from: 500, to: 900 } }] }] });
	expectEqual('titleAss: detect', [next.detectFormat(srt), next.detectFormat(vtt), next.detectFormat(json), next.detectFormat('text')], ['srt', 'vtt', 'jsonfull', 'unknown']);
	expectEqual('titleAss: SRT', next.parseSubtitles(srt), [
		{ fromMs: 1000, toMs: 2500, text: 'Hello world' },
		{ fromMs: 3000, toMs: 4000, text: 'Second line' },
	]);
	expectEqual('titleAss: VTT entities', next.parseSubtitles(vtt), [{ fromMs: 1000, toMs: 2000, text: 'A & B <test>' }]);
	expectEqual('titleAss: JSON words', next.parseSubtitles(json), [{ fromMs: 100, toMs: 900, text: 'Hello words', words: [{ text: 'Hello', fromMs: 100, toMs: 400 }, { text: 'words', fromMs: 500, toMs: 900 }] }]);

	const settings = next.defaultTitleSettings();
	settings.landscape.position.vAlign = 'center';
	settings.landscape.background = { ...settings.landscape.background, paddingX: undefined, paddingY: undefined, padding: 14 };
	const normalized = next.normalizeTitleSettings(settings);
	expectEqual('titleAss: normalize legacy', [normalized.landscape.position.vAlign, normalized.landscape.background.paddingX, normalized.landscape.background.paddingY], ['middle', 14, 14]);
	expectEqual('titleAss: format and scale', [
		next.pickBestFormatKey(1080, 1920, normalized),
		next.pickBestFormatKey(1000, 1000, normalized),
		next.adaptSettingsToVideo(normalized, 960, 540).scaled.text.size,
	], ['portrait', 'square', 30]);

	const measureWidth = (text) => text.length * 10;
	expectEqual('titleAss: preview wrap', next.buildPreviewLines('one two three', 55, 2, measureWidth), ['one', 'two']);
	const canvasCtx = { measureText: (text) => ({ width: text.length * 10 }) };
	expectEqual('titleAss: canvas wrap', next.wrapText(canvasCtx, 'one two three', 55, 2), ['one', 'two']);
	const pathCalls = [];
	const pathCtx = Object.fromEntries(['beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'closePath'].map((name) => [name, (...args) => pathCalls.push([name, ...args])]));
	next.roundRect(pathCtx, 1, 2, 100, 50, 5);
	expectEqual('titleAss: canvas roundRect', [pathCalls[0], pathCalls.at(-1), pathCalls.length], [['beginPath'], ['closePath'], 11]);
	const phrases = next.buildPhrases(next.parseSubtitles(srt), 300, 2, false, (text) => text.length * 20);
	expectEqual('titleAss: phrases not empty', phrases.length > 0 && phrases.every((p) => p.lines.length > 0), true);
	const measurer = { width: (text) => text.length * 30, ascent: 54, descent: 15, exact: true, note: 'test' };
	const ass = next.buildAssFile([next.buildPreviewPhrase(['Hello'])], normalized.landscape, 'Arial', measurer);
	expectEqual('titleAss: ASS concrete', [ass.includes('[V4+ Styles]'), ass.includes('Style: Default,Arial'), ass.includes('Dialogue:'), ass.includes('Hello')], [true, true, true, true]);
	expectEqual('titleAss: old path reexports same ASS', previous.buildAssFile([previous.buildPreviewPhrase(['Hello'])], normalized.landscape, 'Arial', measurer), ass);
	const fallback = await next.createMeasurer(null, 'Arial', 60, false, false, String);
	expectEqual('titleAss: no DOM fallback', [fallback.exact, fallback.note, fallback.width('abc'), fallback.ascent, fallback.descent], [false, 'нет DOM', 3 * 60 * 0.55, 54, 15]);
	const badFont = await next.resolveAssFontName('/definitely/missing.ttf', 'Missing', String);
	expectEqual('titleAss: bad font is explicit error', [badFont.info, typeof badFont.error], [null, 'string']);
	notes.push('titleAss: kit и старый переэкспорт — SRT/VTT/JSONFull, settings, phrases, ASS, measure и ошибка шрифта');
}
