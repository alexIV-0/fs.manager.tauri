// ─────────────────────────────────────────────────────────────────────────────
// PLAYGROUND-КОНФИГ — локальная отладка JSX в After Effects. Файл локальный (.gitignore).
//
//   1. Запусти `yarn jsx:watch` (или разово `yarn jsx:play`).
//   2. В `script` укажи имя dev-скрипта (файл jsx/dev/<script>.ts, без расширения).
//   3. В `inObj` вставь объект параметров. Готовый объект печатается в logwin
//      приложения при реальном запуске плагина: строка "[aeProcess] inObj → ..." —
//      просто скопируй его сюда.
//   4. Открой сгенерированный jsx/_playground/__run.jsx и нажми F5
//      (конфиг «AE: playground» из .vscode/launch.json). `debugger;` и брейкпоинты
//      ловятся прямо в After Effects.
//   5. Правишь dev-скрипт или этот конфиг → watch пересобирает __run.jsx → F5 снова.
// ─────────────────────────────────────────────────────────────────────────────

// Имя dev-скрипта (файл jsx/dev/<script>.ts), который хочешь гонять.
export const script = 'autoNews(sw)';

// Параметры — подставятся вместо `var inObj = {}` внутри скрипта (как в продакшене).
export const inObj = {
	clearName: 'news-1',
	curItem: 'news-1',
	findTime: '21.10-15.51',
	localFolder: '/Users/aleksey.ivanov/Desktop/work-local',
	mainFolderName: 'newMainFolder',
	mainFolderPath: '/Users/aleksey.ivanov/Desktop/newMainFolder',
	mainWorkFolder: '/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews',
	pathForDelete: '/Users/aleksey.ivanov/Desktop/newMainFolder/autoNews/IN/news-1',
	projectPathGD: '/Users/aleksey.ivanov/Desktop/newMainFolder/autoNews',
	typeOfFile: {
		video: ['avi', 'mov', 'mp4', 'mpeg', 'mpg', 'm2v', 'm4v', 'ts', 'mxf', 'wmv', 'mkv', 'webm'],
		audio: ['wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg', 'aiff', 'aif', 'opus', 'wma'],
		image: ['jpg', 'jpeg', 'png', 'tiff', 'tga', 'pdf', 'gif', 'pgf', 'bmp', 'webp', 'svg'],
		text: ['txt', 'json', 'md', 'log', 'yaml', 'yml', 'xml', 'ini', 'toml', 'env'],
		title: ['vtt', 'lrc', 'srt'],
		xlsx: ['xlsx', 'tsv', 'csv'],
		aep: ['aep'],
		moho: ['moho'],
		ai: ['ai', 'eps'],
		psd: ['psd', 'psb'],
		scripts: ['js', 'jsx', 'lua'],
		arhive: ['zip', 'rar', '7zip'],
		doc: ['doc', 'docx'],
		link: ['url'],
	},
	year: '2026',
	aeInput: {
		video: ['/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/21.10-15.51/original/01 Ведущий - 004 — копия.mp4'],
		pic: [
			'/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/21.10-15.51/original/01 Картинки новостей - Screenshot 2026-10-06 181804 (1).png',
		],
		newsText: [],
		title: ['/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/21.10-15.51/news-1 (normalized).json'],
		project: ['/Users/aleksey.ivanov/Desktop/newMainFolder/autoNews/options/aeProject/project 1 template (v26).aep'],
		firstPic: [],
	},
	targetPath: '/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/21.10-15.51/aeFin/15.51 - news-1 (Wf7)',
};
