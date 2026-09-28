import { getDurationInSeconds } from '../randomGen/getDurationInSeconds';
import { getRandomInt } from '../randomGen/getRandomInt';
import { snapToFrame } from '../time/snapToFrame';
import { easeKeyAtIndex } from './easeKeyAtIndex';
import { scaleCurLayer } from './scaleCurLayer';

// =========================================================================================
// проезд по слою от одного края композиции до другого
//
// Простейшее оживление статичной картинки: слой вписывается по 'fill', поэтому ровно
// одна сторона вылезает за кадр — по ней и едем. На другой оси двигаться некуда, там
// появились бы пустые поля, поэтому ось НЕ случайна, она определяется форматом
// картинки. Случаен только КРАЙ, с которого начинается движение.
//
// Ключи не ставятся на края слоя: они отступают от начала и от конца, чтобы движение
// не начиналось и не заканчивалось ровно на стыке с соседним кадром.
//
// ⚠️ Время внутри композиции всегда идёт от 0, поэтому отсчёт ведётся от 0 и от
// _comp.duration, а НЕ от inPoint/outPoint слоя в родительской композиции.
//
// _layer           — слой внутри _comp, который поедет
// _comp            — композиция, в которой он лежит
// _edgeRange       — [min, max] отступа от краёв в секундах; по умолчанию [0.5, 2.5]
// _influenceRange  — [min, max] влияния безье в процентах; по умолчанию [35, 45].
//                    Допустимый диапазон влияния у AE — 0.1..100
// → ничего. ! пишет scale слоя и создаёт два ключа в position
//
// Если формат картинки совпал с форматом композиции, ехать некуда: слой просто
// ставится по центру, ключей не будет.
// =========================================================================================
export function panLayerInComp(_layer: any, _comp: any, _edgeRange?: number[], _influenceRange?: number[]) {
	var edgeRange = typeof _edgeRange == 'undefined' ? [0.5, 2.5] : _edgeRange;
	var influenceRange = typeof _influenceRange == 'undefined' ? [35, 45] : _influenceRange;

	var scalePercent = scaleCurLayer(_layer, 'fill');
	if (scalePercent === null) {
		return;
	}

	var layW = (_layer.width * scalePercent) / 100;
	var layH = (_layer.height * scalePercent) / 100;

	var overflowX = layW - _comp.width;
	var overflowY = layH - _comp.height;

	var centerX = _comp.width / 2;
	var centerY = _comp.height / 2;

	// при 'fill' вылезает ровно одна сторона — по ней и едем
	var isHorizontal = overflowX > overflowY;
	var room = isHorizontal ? overflowX : overflowY;

	if (room < 1) {
		// формат совпал с композицией — двигаться некуда, оставляем статичный кадр
		_layer.transform.position.setValue([centerX, centerY]);
		return;
	}

	var half = room / 2;
	// 0 или 1: слева направо / справа налево, сверху вниз / снизу вверх
	var fromFirstEdge = getRandomInt(1) === 0;
	var shift = fromFirstEdge ? half : -half;

	var fromPos = isHorizontal ? [centerX + shift, centerY] : [centerX, centerY + shift];
	var toPos = isHorizontal ? [centerX - shift, centerY] : [centerX, centerY - shift];

	// отступы от краёв, выровненные по кадру
	var startTime = getDurationInSeconds(edgeRange, _comp.frameRate);
	var endTime = _comp.duration - getDurationInSeconds(edgeRange, _comp.frameRate);

	// короткий слой: отступы не помещаются. Ставить ключи на края нельзя,
	// поэтому вжимаем их пропорционально длительности, сохраняя зазор между ними
	if (endTime - startTime < _comp.frameDuration) {
		startTime = snapToFrame(_comp.duration * 0.2, _comp.frameRate);
		endTime = snapToFrame(_comp.duration * 0.8, _comp.frameRate);
	}

	var position = _layer.transform.position;
	setPanKey(position, startTime, fromPos, influenceRange);
	setPanKey(position, endTime, toPos, influenceRange);
}

// =========================================================================================
// ключ position со сглаживанием по безье
//
// Индекс берётся как numKeys: ключи ставятся по ВОЗРАСТАНИЮ времени, поэтому только
// что добавленный — всегда последний. При другом порядке установки это сломается молча,
// и индекс придётся считать явно.
// =========================================================================================
function setPanKey(_property: any, _time: number, _value: number[], _influenceRange: number[]) {
	var influence = getRandomInt(_influenceRange[0], _influenceRange[1]);
	//@ts-ignore
	var ease = new KeyframeEase(0, influence);

	_property.setValueAtTime(_time, _value);

	var keyIndex = _property.numKeys;
	easeKeyAtIndex(_property, keyIndex, ease);
	//@ts-ignore
	_property.setInterpolationTypeAtKey(keyIndex, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
}
