// =========================================================================================
// случайное правдоподобное имя/ник
//
// Собирает имя по одному из 15 паттернов (имя, имя+фамилия, прилагательное+животное,
// технический ник и т.д.), затем случайно меняет регистр и иногда дописывает цифры.
//
// Без аргументов.
// → строка вида 'ColdFox88', 'John Smith', 'xX_michael', 'CYBERNINJA42'
//
// При переносе из старого проекта словари вынесены из тела функции в константы модуля:
// раньше девять массивов пересоздавались на каждый вызов. Состав словарей не менялся —
// в suffixes намеренно оставлены дубли ('777', '99'), они смещают вероятность.
// =========================================================================================

var FIRST_NAMES = [
	'john', 'jane', 'michael', 'emily', 'david', 'sarah', 'robert', 'lisa',
	'william', 'jennifer', 'james', 'elizabeth', 'richard', 'maria', 'charles',
	'susan', 'thomas', 'karen', 'christopher', 'nancy', 'daniel', 'betty',
	'matthew', 'margaret', 'anthony', 'sandra', 'mark', 'ashley', 'donald',
	'kimberly', 'steven', 'dorothy', 'paul', 'michelle', 'andrew', 'carol',
	'joshua', 'amanda', 'kevin', 'melissa',
];

var LAST_NAMES = [
	'smith', 'johnson', 'williams', 'brown', 'jones', 'garcia', 'miller',
	'davis', 'rodriguez', 'martinez', 'hernandez', 'lopez', 'gonzalez',
	'wilson', 'anderson', 'thomas', 'taylor', 'moore', 'jackson', 'martin',
	'lee', 'perez', 'thompson', 'white', 'harris', 'sanchez', 'clark',
	'ramirez', 'lewis', 'robinson', 'walker', 'young', 'allen', 'king',
	'wright', 'scott', 'torres', 'nguyen', 'hill', 'flores',
];

// пустые строки в начале — чтобы префикс/суффикс часто не добавлялся вовсе
var PREFIXES = [
	'', '', '', '', 'xX_', 'pro_', 'super', 'mr.', 'mrs.', 'dr.', 'anon',
	'user', 'admin', 'guest', 'test', 'real', 'the', 'official', 'not', 'go',
];

var SUFFIXES = [
	'', '', '', '', '_123', '777', '2023', '2024', '01', '007', '88', '99',
	'123', '456', '789', '666', '777', '99', 'x', 'hd', 'yt', 'tv', 'live',
];

var SEPARATORS = ['', '@', '#', '', '.', '_', '-', '', ''];

var NICK_PREFIXES = [
	'tech', 'game', 'code', 'web', 'digital', 'cyber', 'net', 'virtual',
	'cloud', 'data', 'ai', 'byte', 'dev', 'hack', 'soft', 'hard', 'meta',
	'neon', 'quantum', 'nova',
];

var NICK_SUFFIXES = [
	'master', 'pro', 'guru', 'ninja', 'lord', 'king', 'queen', 'boss', 'champ',
	'wizard', 'hunter', 'rider', 'maker', 'coder', 'player', 'streamer',
	'creator', 'builder', 'explorer', 'pioneer',
];

var ADJECTIVES = [
	'cool', 'fast', 'smart', 'quick', 'bold', 'brave', 'calm', 'clever', 'epic',
	'fierce', 'gentle', 'happy', 'lucky', 'mighty', 'quiet', 'rapid', 'silent',
	'swift', 'wise', 'young',
];

var NOUNS = [
	'tiger', 'eagle', 'wolf', 'dragon', 'phoenix', 'falcon', 'hawk', 'raven',
	'fox', 'lion', 'bear', 'panther', 'shark', 'viper', 'jaguar', 'shadow',
	'storm', 'fire', 'ice', 'stone',
];

var OCCUPATIONS = [
	'engineer', 'developer', 'designer', 'artist', 'writer', 'doctor',
	'teacher', 'student', 'gamer', 'streamer', 'hacker', 'coder', 'analyst',
	'scientist', 'researcher', 'architect', 'builder', 'creator', 'explorer',
	'traveler',
];

var COLORS = [
	'red', 'green', 'gold', 'silver', 'purple', 'orange', 'pink', 'gray',
	'cyan', 'magenta', 'violet', 'crimson', 'emerald', 'sapphire', 'ruby',
	'amber', 'jet',
];

var ANIMALS = [
	'fox', 'wolf', 'eagle', 'lion', 'tiger', 'bear', 'hawk', 'raven', 'owl',
	'shark', 'dolphin', 'panther', 'jaguar', 'leopard', 'falcon', 'phoenix',
	'dragon', 'unicorn', 'griffin', 'hydra',
];

/** случайный элемент массива */
function pick(_arr: string[]) {
	return _arr[Math.floor(Math.random() * _arr.length)];
}

/** первая буква заглавная, остальное строчными */
function capitalize(_word: string) {
	return _word.charAt(0).toUpperCase() + _word.slice(1).toLowerCase();
}

/** каждое слово с заглавной; _sep — разделитель, по которому резать */
function capitalizeParts(_name: string, _sep: string) {
	var parts = _name.split(_sep);
	for (var i = 0; i < parts.length; i++) {
		parts[i] = capitalize(parts[i]);
	}
	return parts.join(_sep);
}

export function generateRandomName() {
	var pattern = Math.floor(Math.random() * 15);
	var name = '';

	switch (pattern) {
		case 0: // только имя
			name = pick(FIRST_NAMES);
			break;

		case 1: // имя и фамилия
			name = pick(FIRST_NAMES) + ' ' + pick(LAST_NAMES);
			break;

		case 2: // имя с числом
			name = pick(FIRST_NAMES) + Math.floor(Math.random() * 1000);
			break;

		case 3: // прилагательное + существительное
			name = pick(ADJECTIVES) + pick(NOUNS);
			break;

		case 4: // технический префикс + суффикс
			name = pick(NICK_PREFIXES) + pick(NICK_SUFFIXES);
			break;

		case 5: // прилагательное + профессия
			name = pick(ADJECTIVES) + pick(OCCUPATIONS);
			break;

		case 6: // префикс + имя (префикс может быть пустым)
			var prefix = pick(PREFIXES);
			var fName = pick(FIRST_NAMES);
			name = prefix ? prefix + fName : fName;
			break;

		case 7: // имя + суффикс
			name = pick(FIRST_NAMES) + pick(SUFFIXES);
			break;

		case 8: // инициалы + число
			var initial1 = pick(FIRST_NAMES).charAt(0).toUpperCase();
			var initial2 = pick(LAST_NAMES).charAt(0).toUpperCase();
			name = initial1 + initial2 + Math.floor(Math.random() * 100);
			break;

		case 9: // имя и фамилия через разделитель
			var sep = pick(SEPARATORS);
			var fn = pick(FIRST_NAMES);
			var ln = pick(LAST_NAMES);
			name = sep ? fn + sep + ln : fn + ' ' + ln;
			break;

		case 10: // технический ник с цифрой
			name = pick(NICK_PREFIXES) + pick(OCCUPATIONS) + Math.floor(Math.random() * 10);
			break;

		case 11: // цвет + животное
			name = pick(COLORS) + pick(ANIMALS);
			break;

		case 12: // цвет + существительное
			name = pick(COLORS) + pick(NOUNS);
			break;

		case 13: // прилагательное_существительное
			name = pick(ADJECTIVES) + '_' + pick(NOUNS);
			break;

		default: // ник с префиксом, суффиксом и числом
			name = pick(NICK_PREFIXES) + pick(NICK_SUFFIXES) + Math.floor(Math.random() * 100);
			break;
	}

	// регистр
	var register = Math.floor(Math.random() * 4);
	switch (register) {
		case 0:
			name = capitalize(name);
			break;

		case 1:
			// каждое слово с заглавной — разделитель ищем по порядку
			if (name.indexOf(' ') !== -1) {
				name = capitalizeParts(name, ' ');
			} else if (name.indexOf('_') !== -1) {
				name = capitalizeParts(name, '_');
			} else if (name.indexOf('-') !== -1) {
				name = capitalizeParts(name, '-');
			} else {
				name = capitalize(name);
			}
			break;

		case 2:
			name = name.toUpperCase();
			break;

		default:
			name = name.toLowerCase();
			break;
	}

	// в 30% случаев дописываем цифры, но не поверх уже имеющегося числа на конце
	if (Math.random() > 0.7 && !name.match(/\d{2,}$/)) {
		var randomNum = Math.floor(Math.random() * 10000);
		if (randomNum < 1000) {
			name += randomNum;
		} else if (Math.random() > 0.5) {
			name += Math.floor(Math.random() * 100);
		}
	}

	return name;
}
