import { addIndexOf } from '../prototips/addIndexOf';

// =========================================================================================
// достать эффекты слоя по их именам
//
// Имя эффекта — то, что видно в панели Effect Controls (его можно переименовать
// прямо в шаблоне, и тогда искать надо по новому имени).
//
// _layer    — слой. У слоёв без группы эффектов (камера, свет, аудио) её просто нет —
//             функция вернёт пустой словарь, а не упадёт
// _nameArr  — список искомых имён, например ['Both Channels', 'Glow']
// → словарь { имя эффекта: Property }. Ненайденных ключей в словаре НЕТ.
//   Одноимённые эффекты на одном слое затирают друг друга — останется последний
//
// Побочных эффектов нет. Ставит полифил Array.prototype.indexOf, если его нет.
// =========================================================================================
export function getEffectsFromLayer(_layer: any, _nameArr: string[]) {
	//@ts-ignore
	if (typeof [].indexOf !== 'function') {
		addIndexOf();
	}

	var eff: any = {};
	var effects = _layer.property('ADBE Effect Parade');

	// у камеры, света и аудиослоя группы эффектов нет — property() отдаст null
	if (!effects) {
		return eff;
	}

	for (var i = 1; i <= effects.numProperties; i++) {
		var effName = effects.property(i).name;
		//@ts-ignore
		var zz = _nameArr.indexOf(effName);

		if (zz != -1) {
			eff[effName] = effects.property(i);
		}
	}

	return eff;
}
