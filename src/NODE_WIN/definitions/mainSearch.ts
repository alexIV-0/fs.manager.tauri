export const mainSearch = {
	id: 'mainSearch',
	type: 'mainSearch',
	position: { x: 0, y: 0 },
	width: 350,
	height: 480,
	data: {
		colorType: 'main',
		// Явный false — как у всех нод, кроме saveFileOnGD. Для источника флаг всё равно
		// инертен (у него всегда есть исходящее ребро), но отсутствие поля означало бы
		// legacy-правило, и новая нода светилась бы зелёной.
		isFinal: false,
		label: 'Search IN',
		comment: 'Описание процесса автоматизации в общих чертах',
		properties: [
			{
				id: `recursiveSearch`,
				controlType: 'checkbox',
				controlProps: {
					label: 'Recursive Search',
					tooltip: 'Recursive Search',
					value: false,
				},
				outputType: 'boolean',
			},
			{
				id: `searchType`,
				controlType: 'autocomplete',
				controlProps: {
					label: 'Search Type',
					tooltip: 'Тип файлов для поиска. Может быть только один тип',
					options: ['#typeOfFile', 'folders'],
					value: [],
					optionsOnly: true,
				},
				isOutput: true,
				outputType: 'array',
				required: true,
			},
			{
				id: `deleteAfter`,
				controlType: 'checkbox',
				controlProps: {
					label: 'Delete after process',
					tooltip: 'Delete original file(s) after process',
					value: false,
				},
				outputType: 'boolean',
			},
		],
		output: {
			functionName: 'collectFilesFromFolderFunc',
			sourceProperty: 'searchType',
		},

		// Во флоу только одна — вторую вставить не дадут (utils/singletonGuard.ts).
		// Но УДАЛИТЬ можно, и это осознанно: флоу автопостинга обходится без поиска
		// вовсе, там корень не нужен. До 2026-09-23 здесь стоял `isUnique: true`, и он
		// запрещал удаление заодно с выключением — то есть лишнюю ноду нельзя было
		// убрать, только выключить.
		//
		// СТАРЫЕ ПРОЕКТЫ ОСТАЮТСЯ КАК ЕСТЬ (решение владельца 2026-09-23). Загруженный
		// флоу не перевалидируется (NODE_WIN/CLAUDE.md), поэтому в уже сохранённых
		// options.json у этой ноды по-прежнему лежат `isUnique: true` и
		// `deletable: false` — и там она остаётся неудаляемой. Это не недоделка и не
		// повод писать миграцию: новое правило действует с новых флоу.
		// Вставку дубля это не ослабляет — guard читает определение из палитры, а не
		// данные ноды из файла, поэтому вторую не пустит и в старом проекте.
		singleton: true,
		required: true,
		// Выключение (Power в шапке) — пауза обработки проекта без удаления корня.
		disablable: true,
		isValid: false,
	},
};
