// repeatCopy.ts — копии входа, которые добавляет «+» (`addLink`, только Link).
//
// Копия — свойство-связь `dynLink_…` с подписью «New Link N» (в исполнении она лежит по
// подписи). У ноды v2 «+» стоит под повторяемым входом и имеет id `<порт>__add`
// (`repeatAddId`, utils pluginNodeV2.ts): тогда копия принимает те же типы, что сам вход.
// У нод v1 входа при «+» нет — копия принимает любой тип (`all`), как всегда.
//
// Общее для кнопки «+» (`AddNewPropertyButton`) и перевода ноды кнопкой «Обновить»
// (`upgradeNode.ts`), чтобы копии из обоих мест были одинаковыми.

import { repeatAddId } from '@/Utils/pluginNodeV2';
import type { LinkProperty, Property } from '../definitions/types';

/** Повторяемый вход ноды v2, к которому относится «+» с id `addId`; у «+» нод v1 — нет. */
export function repeatPortOf(properties: readonly Property[], addId: string): Property | undefined {
	return properties.find((p) => p.controlType === 'link' && p.isInput === true && repeatAddId(p.id) === addId);
}

/** Типы, которые принимает копия входа под «+» с id `addId`: типы повторяемого входа или любой. */
export function repeatCopyTypes(properties: readonly Property[], addId: string): string[] {
	const types = repeatPortOf(properties, addId)?.acceptedTypes;
	return types && types.length > 0 ? [...types] : ['all'];
}

/** Копия входа — как её создаёт «+». */
export function linkCopy(id: string, label: string, acceptedTypes: readonly string[] = ['all'], tooltip = ''): LinkProperty {
	return {
		id,
		controlType: 'link',
		controlProps: { label, tooltip, value: '', editLabel: true },
		isInput: true,
		isOutput: false,
		acceptedTypes: [...acceptedTypes],
		isDynamic: true,
		outputType: 'accepted',
		required: true,
	};
}
