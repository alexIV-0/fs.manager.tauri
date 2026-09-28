import { convertMsToTimeWithFPS } from '../time/convertMsToTimeWithFPS';

// =========================================================================================
// разложить титры по таймлайну композиции
//
// Слой-образец дублируется на каждую запись: копия получает свой текст, своё начало и
// свой конец. Сам образец остаётся нетронутым — удалять его должен вызывающий, когда
// раскладка закончена (иначе последний дубль потеряет источник).
//
// Если передан слой анимации, он дублируется теми же таймингами и с тем же текстом и
// кладётся сразу под свой титр — так пара «текст + его анимация» едет вместе.
//
// _titleLay  — текстовый слой-образец внутри композиции титров
// _cues      — записи вида { from, to, t }, тайминги в МИЛЛИСЕКУНДАХ, по возрастанию.
//              Чинить дыры и нахлёсты заранее: time/normalizeCueTimings
// _animLay   — необязательный слой анимации-образца рядом с титром
// _textField — имя поля с текстом, по умолчанию 't' (так его зовёт whisper)
// → время конца последнего титра В СЕКУНДАХ — по нему обычно подрезают композицию.
//   0, если записей не было
//
// ! СОЗДАЁТ по одному-два слоя на запись. Образцы не трогает и не удаляет.
// =========================================================================================
export function setTitlesByTimings(_titleLay: any, _cues: any[], _animLay?: any, _textField?: string) {
	var textField = typeof _textField == 'undefined' ? 't' : _textField;
	var fps = _titleLay.containingComp.frameRate;
	var lastEnd = 0;

	for (var i = 0; i < _cues.length; i++) {
		var cue = _cues[i];
		var startTime = convertMsToTimeWithFPS(cue.from, fps);
		var outPoint = convertMsToTimeWithFPS(cue.to, fps);
		var text = cue[textField];

		var curTitle = _titleLay.duplicate();
		curTitle.text.sourceText.setValue(text);
		curTitle.startTime = startTime;
		curTitle.outPoint = outPoint;
		curTitle.moveToBeginning();

		if (_animLay) {
			var curAnim = _animLay.duplicate();
			curAnim.text.sourceText.setValue(text);
			curAnim.startTime = startTime;
			curAnim.outPoint = outPoint;
			curAnim.moveAfter(curTitle);
		}

		lastEnd = outPoint;
	}

	return lastEnd;
}
