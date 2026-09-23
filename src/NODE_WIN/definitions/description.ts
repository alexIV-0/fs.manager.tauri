// import { automatizationTypes } from '../../utils/searchTypes';

export const description = {
	id: 'description',
	type: 'description',
	position: { x: 0, y: 500 },
	width: 350,
	height: 480,
	data: {
		label: 'Description',
		colorType: 'main',
		isFinal: false,
		properties: [
			{
				id: `contact`,
				controlType: 'autocomplete',
				controlProps: {
					label: 'Contact',
					tooltip: 'Контактное лицо, к кому можно обратиться по поводу этой песочницы',
					options: ['#historyValue(contactNames)'],
					multiSelect: true,
					value: [],
				},
				required: false,
				outputType: 'array',
			},
			{
				id: `payBase`,
				controlType: 'ddm',
				controlProps: {
					label: 'Отталкиваемся от',
					tooltip: 'От чего сайт считает оплату: финал, исходник, время обработки или сам прогон',
					options: ['output', 'source', 'render', 'fixed'],
					value: 'output',
				},
				required: true,
				outputType: 'string',
			},
			{
				id: `payMeter`,
				controlType: 'ddm',
				controlProps: {
					label: 'Считаем в',
					tooltip: 'Секунды, штуки или объём. При payBase = fixed не используется',
					options: ['sec', 'count', 'bytes'],
					value: 'sec',
				},
				required: true,
				outputType: 'string',
			},
		],
		comment: 'Описание процесса автоматизации в общих чертах',
		isValid: false,
		// ЕДИНСТВЕННАЯ нода, которую нельзя удалить (`isUnique` + `deletable: false`).
		// Она не шаг обработки, а контекст всего флоу: в неё пишутся дополнительные пути
		// и данные, которыми пользуются остальные ноды. Без неё флоу не работает вообще,
		// поэтому у неё нет ни крестика, ни смысла быть второй.
		isUnique: true,
		singleton: true,
		required: true,
	},
	deletable: false,
};
