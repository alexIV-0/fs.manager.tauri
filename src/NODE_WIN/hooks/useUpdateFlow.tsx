import { useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { CustomNodeData, Property } from '../definitions/types';
import { isValueValid } from '../utils/validation';
import { getPropertyValueAndType } from '../utils/getPropertyData';
import { outputTypesOf, selectedTypesOf } from '../utils/selectedTypeOf';
import { afterFlowCommit } from '../utils/afterFlowCommit';
import { useCascadeValidation } from './useCascadeValidation';

type OutputMap = Record<string, { value: any; type: any; types?: string[] }> | null;

/** Сменился ли тип какого-либо выхода (список типов как множество). */
function outputTypesChanged(before: OutputMap, after: OutputMap): boolean {
	const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
	for (const k of keys) {
		const a = outputTypesOf(before?.[k]);
		const b = outputTypesOf(after?.[k]);
		if (a.length !== b.length || !a.every((t) => b.includes(t))) return true;
	}
	return false;
}

export const useUpdateFlow = () => {
	const reactFlow = useReactFlow();
	const { cascadeValidation } = useCascadeValidation();

	const updateNodeProperty = useCallback(
		(nodeId: string, propertyId: string, value: any) => {
			// Выход до правки: если тип выхода сменится, пересчитаем ноды ниже, а связи на входы,
			// которые новый тип не принимают, каскад снимет с сообщением.
			const before = ((reactFlow.getNode(nodeId)?.data as CustomNodeData | undefined)?.computedOutput ?? null) as OutputMap;
			// Обновляем ноду
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;

				// Обновляем конкретное property
				const nodeProperties = nodeData.properties.map((p) => {
					if (p.id !== propertyId) return p;
					return { ...p, controlProps: { ...p.controlProps, value } };
				}) as Property[];

				// Проверяем валидность ноды
				const isValid = nodeProperties.filter((p) => p.required).every(isValueValid);

				// Получаем output property
				const outputPropertyId = nodeData.output?.sourceProperty;
				const outputProperty = outputPropertyId ? nodeProperties.find((p) => p.id === outputPropertyId) : null;

				// ✅ Вычисляем computedOutput
				let computedOutput: Record<string, { value: any; type: any; types?: string[] }> | null = null;
				if (isValid && outputProperty) {
					const data: { value: any; type: any; types?: string[] } = getPropertyValueAndType(outputProperty);
					// Тип выхода — по тем же правилам, что в useCascadeValidation: иначе правка любого
					// поля затирала тип, и проверка связи (validateConnection) отклоняла коннект.
					// link + accepted: тип приходит от ноды на входе, а не из значения (это путь файла).
					if (outputProperty.controlType === 'link' && outputProperty.outputType === 'accepted') {
						const edge = reactFlow.getEdges().find((e) => e.target === nodeId && e.targetHandle === outputProperty.id);
						const source = edge ? (reactFlow.getNode(edge.source)?.data as CustomNodeData | undefined) : undefined;
						const sourceOut = (source?.computedOutput as Record<string, { type: any; types?: string[] }> | null)?.[edge?.sourceHandle ?? ''];
						const sourceType = sourceOut?.type;
						if (sourceType) data.type = Array.isArray(sourceType) ? sourceType[0] : sourceType;
						// Выход-список (video + audio) проходит дальше целиком.
						const inherited = outputTypesOf(sourceOut);
						if (inherited.length > 1) data.types = inherited;
					}
					// Тип выхода задан отдельным свойством (Array works: фильтр по типу файла);
					// меток несколько — выход несёт все, пусто — запасной тип описания (`typeFallback`).
					const overrides = selectedTypesOf(nodeProperties, nodeData.output?.typeFromProperty);
					if (overrides.length > 0) {
						data.type = overrides[0];
						if (overrides.length > 1) data.types = overrides;
						else delete data.types;
					} else if (nodeData.output?.typeFromProperty && nodeData.output?.typeFallback) {
						data.type = nodeData.output.typeFallback;
						delete data.types;
					}
					computedOutput = { [outputPropertyId as string]: data };
				}

				return {
					...node,
					data: {
						...nodeData,
						properties: nodeProperties,
						isValid,
						computedOutput, // ✅ Записываем в node.data
					},
				};
			});

			// updateNode только ставит правку в очередь — тип выхода читаем после коммита.
			afterFlowCommit(() => {
				const after = ((reactFlow.getNode(nodeId)?.data as CustomNodeData | undefined)?.computedOutput ?? null) as OutputMap;
				if (outputTypesChanged(before, after)) cascadeValidation(nodeId, { includeStart: false, startBefore: before });
			});
		},
		[reactFlow, cascadeValidation],
	);

	return { updateNodeProperty };
};
