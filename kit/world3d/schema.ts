// Поля мира для редактора сайта (design Д2; сайт add-chart-3d Д4): группы полей (`NodeField` с
// путём в `id`, `path.ts`) по разделам хозяина — «Камера» (`camera`), «Свет и окружение»
// (`lights`), «Пол» (`floor`), «Сцена 3D» (`world`: туман, свечение, качество), фон под миром (`background`, у «Графиков» — в разделе «Фон»)
// — и поля типов объектов (`object`, путь от объекта: `props.step`). Условия показа (`showIf`)
// ссылаются на те же пути. Сайт не знает полей мира: что показать и в каких пределах — только отсюда.
//
// «Тонкая настройка» (решение владельца 2026-12-21): группа с `fine: true` — под свёрнутой строкой в
// конце раздела; без неё — основные поля (5–8 на раздел), сверху. Разбивка — design add-chart-3d
// «Основные поля и тонкая настройка». Без three.js.
//
// Поля, которых нет в схеме (цель камеры, толчок, «шторм», MSAA отдельно от качества, что держать
// в кадре), живут в формате и умолчаниях; в редактор — когда появится то, что их включает
// (эффекты, состояния рынка).

import type { LocalText, NodeField } from '../plugin/contract';

export type WorldSection = 'camera' | 'lights' | 'floor' | 'world' | 'background' | 'object';

/** `fine` — «Тонкая настройка»: свёрнуто под основными полями раздела. */
export type WorldFieldGroup = { id: string; section: WorldSection; title: LocalText; fields: NodeField[]; fine?: boolean };

export type WorldObjectTypeSchema = {
	type: string;
	title: LocalText;
	/** Группы свойств объекта: пути — от объекта (`props.step`, `transform.position.0`). */
	groups: WorldFieldGroup[];
};

export type WorldSchema = { version: 1; groups: WorldFieldGroup[]; objectTypes: WorldObjectTypeSchema[] };

const L = (ru: string, en: string): LocalText => ({ ru, en });
const opt = (value: string, ru: string, en: string) => ({ value, label: L(ru, en) });
const when = (param: string, ...values: (string | boolean)[]) => ({ param, in: values });
const slider = (id: string, label: LocalText, def: number, min: number, max: number, step: number, extra: Partial<NodeField> = {}): NodeField => ({ id, kind: 'slider', label, default: def, min, max, step, ...extra });
const colorField = (id: string, label: LocalText, def: string, extra: Partial<NodeField> = {}): NodeField => ({ id, kind: 'color', label, default: def, ...extra });
const check = (id: string, label: LocalText, def: boolean, extra: Partial<NodeField> = {}): NodeField => ({ id, kind: 'checkbox', label, default: def, ...extra });

/** Поля положения источника света: x, y, z. */
const position = (light: string, def: [number, number, number]): NodeField[] =>
	(['X', 'Y', 'Z'] as const).map((axis, i) => slider(`lights.${light}.position.${i}`, L(`Положение ${axis}`, `Position ${axis}`), def[i], -30, 30, 0.1));

export const worldSchema: WorldSchema = {
	version: 1,
	groups: [
		// ── «Камера»: поворот, высота, расстояние, следование, покачивание; тонко — угол обзора и сдвиги взгляда.
		{
			id: 'camera',
			section: 'camera',
			title: L('Камера', 'Camera'),
			fields: [
				slider('camera.azimuth', L('Поворот вокруг, рад', 'Orbit angle, rad'), 1, -3.14, 3.14, 0.01, {
					hint: L('0 — смотрит прямо на ленту, 1 — в ¾ (как в образце)', '0 — straight at the strip, 1 — three-quarter view (as in the reference)'),
				}),
				slider('camera.height', L('Высота камеры', 'Camera height'), 1.1, -4, 12, 0.05),
				slider('camera.distance', L('Расстояние', 'Distance'), 9.4, 2, 40, 0.1),
				slider('camera.follow', L('Следование за ценой', 'Follow the price'), 0.4, 0, 1, 0.05, {
					hint: L('0 — взгляд на середину графика, 1 — на живую цену', '0 — at the chart middle, 1 — at the live price'),
				}),
				slider('camera.sway.amount', L('Покачивание', 'Sway'), 1, 0, 4, 0.05, { hint: L('1 — как в образце, 0 — неподвижно', '1 — as in the reference, 0 — still') }),
			],
		},
		{
			id: 'camera-fine',
			section: 'camera',
			fine: true,
			title: L('Камера', 'Camera'),
			fields: [
				slider('camera.fov', L('Угол обзора, °', 'Field of view, °'), 30, 10, 90, 1),
				slider('camera.lookOffset.0', L('Сдвиг взгляда вдоль ленты', 'Look shift along the strip'), -3.4, -12, 6, 0.05, {
					hint: L('Меньше — живая свеча правее в кадре', 'Lower — the live candle sits further right'),
				}),
				slider('camera.lookOffset.1', L('Сдвиг взгляда по высоте', 'Look shift up/down'), 0, -6, 6, 0.05),
			],
		},
		// ── «Свет и окружение»: общая яркость и ключевой свет; тонко — положения, цвета, отражения, тонмаппинг.
		{
			id: 'light',
			section: 'lights',
			title: L('Свет', 'Light'),
			fields: [
				slider('environment.exposure', L('Общая яркость (экспозиция)', 'Overall brightness (exposure)'), 1, 0.2, 3, 0.05),
				colorField('lights.key.color', L('Ключевой свет', 'Key light'), '#FFFFFF'),
				slider('lights.key.intensity', L('Ключевой — сила', 'Key — intensity'), 2.3, 0, 8, 0.05),
				slider('lights.rim.intensity', L('Контровой — сила', 'Rim — intensity'), 1.2, 0, 8, 0.05),
				slider('lights.sky.intensity', L('Небо и земля — сила', 'Sky and ground — intensity'), 0.35, 0, 4, 0.05),
				slider('environment.intensity', L('Сила отражений', 'Reflection strength'), 0.5, 0, 3, 0.05, { showIf: when('environment.reflections', 'room') }),
			],
		},
		{
			id: 'lights-fine',
			section: 'lights',
			fine: true,
			title: L('Источники света', 'Light sources'),
			fields: [
				...position('key', [-4, 10, 9]),
				colorField('lights.rim.color', L('Контровой свет', 'Rim light'), '#7FB2FF'),
				...position('rim', [6, 3, -8]),
				colorField('lights.sky.color', L('Небо', 'Sky'), '#9FB4D0'),
				colorField('lights.sky.groundColor', L('Земля', 'Ground'), '#05070B'),
			],
		},
		{
			id: 'environment-fine',
			section: 'lights',
			fine: true,
			title: L('Окружение', 'Environment'),
			fields: [
				{
					id: 'environment.reflections',
					kind: 'segmented',
					label: L('Отражения', 'Reflections'),
					default: 'room',
					options: [opt('room', 'Комната', 'Room'), opt('none', 'Нет', 'None')],
				},
				{
					id: 'environment.toneMapping',
					kind: 'segmented',
					label: L('Тонмаппинг', 'Tone mapping'),
					default: 'aces',
					options: [opt('aces', 'ACES (кино)', 'ACES (film)'), opt('none', 'Нет', 'None')],
				},
			],
		},
		// ── Фон под миром: у «Графиков» — в разделе «Фон» (одно место для фона).
		{
			id: 'background',
			section: 'background',
			title: L('Фон', 'Background'),
			fields: [
				{
					id: 'environment.background.kind',
					kind: 'segmented',
					label: L('Фон', 'Background'),
					default: 'color',
					options: [opt('color', 'Цвет', 'Color'), opt('radial', 'Пятно', 'Radial'), opt('transparent', 'Прозрачный', 'Transparent')],
					hint: L('Прозрачный — под миром видно слои сцены ниже', 'Transparent — scene layers below show through'),
				},
				colorField('environment.background.colors.0', L('Цвет фона', 'Background color'), '#05070B', { showIf: when('environment.background.kind', 'radial', 'color') }),
				colorField('environment.background.colors.1', L('Цвет пятна', 'Spot color'), '#101724', { showIf: when('environment.background.kind', 'radial') }),
			],
		},
		// ── «Пол»: всё главное о поле — сверху (владелец не нашёл настроек пола в «Сцене 3D», 2026-12-21).
		{
			id: 'floor',
			section: 'floor',
			title: L('Пол', 'Floor'),
			fields: [
				check('floor.visible', L('Показывать пол', 'Show the floor'), true),
				colorField('floor.color', L('Цвет пола', 'Floor color'), '#05070B', { showIf: when('floor.visible', true) }),
				slider('floor.opacity', L('Непрозрачность пола', 'Floor opacity'), 1, 0, 1, 0.01, {
					showIf: when('floor.visible', true),
					hint: L('С фоном «Прозрачный» сквозь пол видно слои сцены ниже; сетка и свечение остаются', 'With a transparent background the scene layers below show through the floor; the grid and glow stay'),
				}),
				check('floor.grid', L('Сетка на полу', 'Floor grid'), true, { showIf: when('floor.visible', true) }),
				colorField('floor.gridColor', L('Цвет сетки', 'Grid color'), '#788CAA', { showIf: when('floor.grid', true) }),
				slider('floor.gridOpacity', L('Непрозрачность сетки', 'Grid opacity'), 0.22, 0, 1, 0.01, { showIf: when('floor.grid', true) }),
				slider('floor.glow', L('Сила свечения пола', 'Floor glow strength'), 0.32, 0, 1.5, 0.01, { showIf: when('floor.glowUnder', 'chart') }),
			],
		},
		{
			id: 'floor-fine',
			section: 'floor',
			fine: true,
			title: L('Пол', 'Floor'),
			fields: [
				slider('floor.repeat.0', L('Сетка: повтор по ширине', 'Grid repeat across'), 4, 0.5, 16, 0.5, { showIf: when('floor.grid', true) }),
				slider('floor.repeat.1', L('Сетка: повтор в глубину', 'Grid repeat in depth'), 2, 0.5, 16, 0.5, { showIf: when('floor.grid', true) }),
				{
					id: 'floor.glowUnder',
					kind: 'segmented',
					label: L('Свечение под живой свечой', 'Glow under the live candle'),
					hint: L('Цветом тренда графика', 'In the chart trend color'),
					default: 'chart',
					options: [opt('chart', 'Есть', 'On'), opt('', 'Нет', 'Off')],
					showIf: when('floor.visible', true),
				},
			],
		},
		// ── «Сцена 3D»: туман, свечение, качество; тонко — цвет тумана, порог и радиус свечения, виньетка.
		{
			id: 'scene',
			section: 'world',
			title: L('Сцена', 'Scene'),
			fields: [
				check('fog.visible', L('Показывать туман', 'Show fog'), true, { hint: L('Убирает прошлое вдали: растворяет или красит цветом тумана', 'Hides the past in the distance: dissolves it or paints it in the fog color') }),
				{
					id: 'fog.fade',
					kind: 'segmented',
					label: L('Туман', 'Fog'),
					hint: L('«Растворять» — дальние свечи теряют непрозрачность, и сквозь них виден фон или слои сцены ниже; «Цветом» — красятся цветом тумана', '“Dissolve” — far candles lose opacity and the background or scene layers below show through; “Color” — painted in the fog color'),
					default: 'transparent',
					options: [opt('transparent', 'Растворять', 'Dissolve'), opt('color', 'Цветом', 'Color')],
					showIf: when('fog.visible', true),
				},
				slider('fog.far', L('Туман до', 'Fog to'), 25, 1, 120, 0.5, { showIf: when('fog.visible', true) }),
				check('post.bloom.enabled', L('Свечение (bloom)', 'Bloom'), true),
				slider('post.bloom.strength', L('Сила свечения', 'Bloom strength'), 0.6, 0, 3, 0.05, { showIf: when('post.bloom.enabled', true) }),
				{
					id: 'quality',
					kind: 'segmented',
					label: L('Качество 3D', '3D quality'),
					hint: L('Высокое — сглаживание ×4 и полное свечение; среднее — ×2 и свечение в половину; низкое — без сглаживания и отражений', 'High — MSAA ×4 and full bloom; medium — ×2 and half-res bloom; low — no MSAA and no reflections'),
					default: 'high',
					options: [opt('high', 'Высокое', 'High'), opt('medium', 'Среднее', 'Medium'), opt('low', 'Низкое', 'Low')],
				},
			],
		},
		{
			id: 'fog-fine',
			section: 'world',
			fine: true,
			title: L('Туман', 'Fog'),
			fields: [
				colorField('fog.color', L('Цвет тумана', 'Fog color'), '#05070B', { showIf: { all: [when('fog.visible', true), when('fog.fade', 'color')] }, hint: L('Только с туманом «Цветом»', 'Only with fog “Color”') }),
				slider('fog.near', L('Туман от', 'Fog from'), 9, 0, 60, 0.5, { showIf: when('fog.visible', true) }),
			],
		},
		{
			id: 'post-fine',
			section: 'world',
			fine: true,
			title: L('Обработка кадра', 'Post-processing'),
			fields: [
				slider('post.bloom.radius', L('Радиус свечения', 'Bloom radius'), 0.55, 0, 1, 0.01, { showIf: when('post.bloom.enabled', true) }),
				slider('post.bloom.threshold', L('Порог свечения', 'Bloom threshold'), 0.8, 0, 1.5, 0.01, { showIf: when('post.bloom.enabled', true) }),
				slider('post.vignette', L('Виньетка', 'Vignette'), 0.7, 0, 1, 0.01),
				slider('post.leftShade', L('Затемнение слева', 'Left shade'), 0.97, 0, 1, 0.01, { hint: L('Под плашками и заголовком', 'Under badges and the title') }),
				slider('post.mood.strength', L('Настроение по тренду', 'Trend mood'), 0.16, 0, 0.6, 0.01, {
					hint: L('Зелёное или красное свечение кадра по тренду', 'Green or red frame glow by trend'),
				}),
			],
		},
	],
	objectTypes: [
		{
			type: 'chart',
			title: L('График', 'Chart'),
			groups: [
				// «Свечи 3D»: шаг, ширина, высота, выделение живой свечи; тонко — материал, масштаб цены, линии.
				{
					id: 'candles',
					section: 'object',
					title: L('Свечи 3D', '3D candles'),
					fields: [
						slider('props.step', L('Шаг свечей', 'Candle spacing'), 0.42, 0.15, 1.2, 0.01),
						slider('props.width', L('Ширина свечи', 'Candle width'), 0.27, 0.05, 1, 0.01),
						slider('props.height', L('Высота графика', 'Chart height'), 3.6, 1, 8, 0.05),
						slider('props.liveScale', L('Живая свеча — крупнее в', 'Live candle — scale'), 1.12, 1, 1.6, 0.01),
						slider('props.liveEmissive', L('Живая свеча — свечение', 'Live candle — glow'), 0.7, 0, 2, 0.01),
						slider('props.emissive', L('Свечение свечей', 'Candle glow'), 0.16, 0, 1.5, 0.01),
					],
				},
				{
					id: 'candles-fine',
					section: 'object',
					fine: true,
					title: L('Свечи 3D', '3D candles'),
					fields: [
						slider('props.base', L('Над полом', 'Above the floor'), 1, 0, 4, 0.05),
						slider('props.roughness', L('Шероховатость', 'Roughness'), 0.22, 0, 1, 0.01),
						slider('props.clearcoat', L('Лак', 'Clearcoat'), 1, 0, 1, 0.01),
						slider('props.wick', L('Толщина тени', 'Wick thickness'), 0.032, 0.005, 0.12, 0.001),
						slider('props.growSec', L('Новая свеча вырастает, с', 'New candle grows, s'), 0.5, 0, 2, 0.05),
						slider('props.rangeCandles', L('Масштаб по последним свечам', 'Scale by last candles'), 36, 5, 200, 1),
						slider('props.rangePad', L('Запас масштаба, %', 'Scale margin, %'), 20, 0, 100, 1),
						check('props.gridLines', L('Линии цен', 'Price lines'), true),
						colorField('props.gridColor', L('Цвет линий цен', 'Price line color'), '#8FA3BF', { showIf: when('props.gridLines', true) }),
						slider('props.gridOpacity', L('Непрозрачность линий цен', 'Price line opacity'), 0.13, 0, 1, 0.01, { showIf: when('props.gridLines', true) }),
						check('props.priceLine', L('Линия текущей цены', 'Current price line'), true),
					],
				},
			],
		},
	],
};
