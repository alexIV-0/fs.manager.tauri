/**
 * Секунды → таймкод `ЧЧ:ММ:СС:КК` (с fps) или `ЧЧ:ММ:СС,ммм` (без fps).
 *
 * Перенесено из `src/Utils/convertSecondsToTimecode.ts` (add-plugin-catalog, решение 2):
 * чистая функция нужна и плагинам v2, которым модули программы недоступны. Старый путь
 * остался переэкспортом — своей копии у программы нет.
 */
export function convertSecondsToTimecode(seconds: number, fps?: number): string {
	// Общий расчёт времени
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const secs = Math.floor(seconds % 60);

	let frameOrMillis;
	if (fps !== undefined) {
		// Расчёт кадра
		frameOrMillis = Math.round((seconds % 1) * fps);
	} else {
		// Расчёт миллисекунд
		frameOrMillis = Math.round((seconds % 1) * 1000);
	}

	// Форматирование в строку
	const timecodeParts = [String(hours).padStart(2, '0'), String(minutes).padStart(2, '0'), String(secs).padStart(2, '0')];

	const timecode = timecodeParts.join(':');

	// Добавляем миллисекунды через запятую, если fps не указан
	if (fps === undefined) {
		return `${timecode},${String(frameOrMillis).padStart(3, '0')}`;
	} else {
		return `${timecode}:${String(frameOrMillis).padStart(2, '0')}`;
	}
}

/**
 * Преобразует таймкод (строку вида "00:01:30", "01:30", "90" и т.п.) в секунды.
 * Поддерживает форматы:
 *   - "HH:MM:SS"      → 3600*H + 60*M + S
 *   - "MM:SS"          → 60*M + S
 *   - "SS" или число   → просто секунды
 *   - "HH:MM:SS:FF"   → кадры игнорируются (или можно учесть через fps)
 */
export function convertTimecodeToSeconds(value: unknown): number {
	if (value === null || value === undefined || value === '') return 0;

	// Если уже число — возвращаем как есть
	if (typeof value === 'number') return value;

	const str = String(value).trim();
	if (str === '') return 0;

	// Пробуем просто распарсить как число (например, "90" или "90.5")
	const asNum = Number(str);
	if (!isNaN(asNum) && str !== '') return asNum;

	// Разбиваем по ":"
	const parts = str.split(':').map((p) => parseFloat(p) || 0);

	switch (parts.length) {
		case 1:
			// "SS"
			return parts[0];
		case 2:
			// "MM:SS"
			return parts[0] * 60 + parts[1];
		case 3:
			// "HH:MM:SS"
			return parts[0] * 3600 + parts[1] * 60 + parts[2];
		case 4:
			// "HH:MM:SS:FF" — кадры игнорируем (для точности нужен fps)
			return parts[0] * 3600 + parts[1] * 60 + parts[2];
		default:
			return 0;
	}
}
