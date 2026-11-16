// Preview — показывает выход подключённой ноды после прогона. Выхода нет,
// в очередь исполнения не попадает, финальной не бывает. См. utils/previewNode.ts.
export const PREVIEW_INPUT_PROPERTY = {
	id: 'in',
	controlType: 'link',
	controlProps: {
		label: 'Input',
		tooltip: 'Подключите любой выход любой ноды — здесь появится её результат после прогона.',
		value: '',
	},
	isInput: true,
	acceptedTypes: ['all'],
	required: false,
	outputType: 'accepted',
};

export const preview = {
	id: 'preview',
	type: 'preview',
	position: { x: 0, y: 0 },
	width: 320,
	height: 260,
	data: {
		colorType: 'main',
		isFinal: false,
		label: 'Preview',
		comment: '',
		properties: [PREVIEW_INPUT_PROPERTY],
		isValid: true,
	},
};
