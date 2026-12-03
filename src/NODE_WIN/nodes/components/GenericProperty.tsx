import { Property, OverlaySettingsProperty, VideoAdjustmentProperty, KeyingProperty, ConvertSettingsProperty, PluginWindowProperty as PluginWindowPropertyType } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useUpdateFlow } from '@/NODE_WIN/hooks/useUpdateFlow';
import { useNodesData, useUpdateNodeInternals } from '@xyflow/react';
import { memo, useEffect, useRef } from 'react';
import { fieldVisible, type FieldLike } from '@kit/plugin/fields';
import CheckboxProperty from '../properties/Checkbox';
import ChipAutocompleteProperty from '../properties/ChipAutocompleteProperty';
import CustomSlider from '../properties/CustomSlider';
import TextProperty from '../properties/LinkProperty';
import TimeCode from '../properties/TimeCode';
import ValueRange from '../properties/ValueRange';
import LoopGroupProperty from './LoopGroupProperty';
import TextEditPropertyComponent from '../properties/TextEditProperty';
import AddNewPropertyButton from '../properties/AddNewPropertyButton';
import SimpleDDMProperty from '../properties/SimpleDDM';
import ServiceAccountDDM from '@/NODE_WIN/nodes/properties/ServiceAccountDDM';
import { SERVICE_TAG_PREFIX } from '@/Utils/vendorServices';
import VkAccountDDM from '../properties/VkAccountDDM';
import YoutubeAccountDDM from '../properties/YoutubeAccountDDM';
import TgAccountDDM from '../properties/TgAccountDDM';
import TgChannelsProperty from '../properties/TgChannelsProperty';
import TgSourceProperty from '../properties/TgSourceProperty';
import CollectProperty from '../properties/CollectProperty';
import FolderRequirementsPropertyComponent from '../properties/FolderRequirementsProperty';
import PathNavigator from '../properties/PathNavigator';
import JsonNavigator from '../properties/JsonNavigator';
import AddPathPropertyButton from '../properties/AddPathPropertyButton';
import OverlaySettingsPropertyComponent from '../properties/OverlaySettingsProperty';
import VideoAdjustmentPropertyComponent from '../properties/VideoAdjustmentProperty';
import KeyingPropertyComponent from '../properties/KeyingProperty';
import ConvertPropertyComponent from '../properties/ConvertProperty';
import TitleSettingsProperty from '../properties/TitleSettingsProperty';
import PluginWindowPropertyComponent from '../properties/PluginWindowProperty';

function PropertyControl({ property }: { property: Property }) {
	const nodeId = useNodeContext();
	const updateNodeInternals = useUpdateNodeInternals();
	const { updateNodeProperty } = useUpdateFlow();

	const handleChange = (value: any) => {
		updateNodeProperty(nodeId, property.id, value);
	};

	const renderControl = () => {
		switch (property.controlType) {
			case 'checkbox':
				return <CheckboxProperty property={property} onChange={(_, checked) => handleChange(checked)} />;
			case 'autocomplete':
				return property.controlProps.options?.includes('#tgChannels') ? (
					<TgChannelsProperty property={property} onChange={handleChange} />
				) : (
					<ChipAutocompleteProperty property={property} onChange={handleChange} />
				);
			case 'ddm':
				// Учётка внешнего сервиса — тег параметризован слагом, поэтому startsWith,
				// а не includes (VENDOR_KEYS_CONTRACT.md §6.2).
				if (property.controlProps.options?.some((o) => typeof o === 'string' && o.startsWith(SERVICE_TAG_PREFIX)))
					return <ServiceAccountDDM property={property} onChange={handleChange} />;
				if (property.controlProps.options?.includes('#vkAccounts'))
					return <VkAccountDDM property={property} onChange={handleChange} />;
				if (property.controlProps.options?.includes('#youtubeAccounts'))
					return <YoutubeAccountDDM property={property} onChange={handleChange} />;
				if (property.controlProps.options?.includes('#tgAccounts'))
					return <TgAccountDDM property={property} onChange={handleChange} />;
				if (property.controlProps.options?.includes('#tgSources'))
					return <TgSourceProperty property={property} onChange={handleChange} />;
				return <SimpleDDMProperty property={property} onChange={handleChange} />;
			case 'link':
				return <TextProperty property={property} />;
			case 'addLink':
				return <AddNewPropertyButton property={property} />;
			case 'slider':
				return <CustomSlider property={property} onChange={handleChange} />;
			case 'timecode':
				return <TimeCode property={property} onChange={handleChange} />;
			case 'valueRange':
				return <ValueRange property={property} onChange={handleChange} />;
			case 'loop':
				return <LoopGroupProperty property={property} />;
			case 'textedit':
				return <TextEditPropertyComponent property={property} />;
			case 'titleSettings':
				return <TitleSettingsProperty property={property} />;
			case 'pathNavigator':
				return <PathNavigator property={property} onChange={handleChange} />;
			case 'jsonNavigator':
				return <JsonNavigator property={property} onChange={handleChange} />;
			case 'addPathLink':
				return <AddPathPropertyButton property={property} />;
			case 'overlaySettings':
				return <OverlaySettingsPropertyComponent property={property as OverlaySettingsProperty} />;
			case 'pluginWindow':
				return <PluginWindowPropertyComponent property={property as PluginWindowPropertyType} />;
			case 'videoAdjustment':
				return <VideoAdjustmentPropertyComponent property={property as VideoAdjustmentProperty} />;
			case 'keying':
				return <KeyingPropertyComponent property={property as KeyingProperty} />;
			case 'convertSettings':
				return <ConvertPropertyComponent property={property as ConvertSettingsProperty} />;
			case 'collectScheme':
				return <CollectProperty property={property} />;
			case 'folderRequirements':
				return <FolderRequirementsPropertyComponent property={property} />;
			// Невидимое свойство: существует ради попапа «настройки кодирования» в шапке ноды
			// (`NodeEncodeSettings`). Ветка явная, а не через `default`, чтобы при чтении
			// свитча было видно, что тип учтён и рисовать его не забыли.
			case 'encodeSettings':
				return null;
			default:
				return null;
		}
	};

	return renderControl();
}

/** Значение свойства для условий показа: у выбора бывает массив — берём первый. */
function conditionValue(property: Property): unknown {
	const value = (property.controlProps as { value?: unknown } | undefined)?.value;
	return Array.isArray(value) ? value[0] : value;
}

/**
 * Свойство с условием показа (`showIf`, только у нод плагинов v2). Читает значения всех
 * свойств своей ноды и рисует контрол, только пока условие выполнено. Смысл условия — общий
 * с сайтом (`kit/plugin/fields.ts`): по цепочке, скрытое поле условие `in` не выполняет.
 *
 * Подписка на данные ноды — только здесь: у свойств без условия её нет, и лишних
 * перерисовок у нод v1 не появляется.
 */
function ConditionalProperty({ property }: { property: Property }) {
	const nodeId = useNodeContext();
	const updateNodeInternals = useUpdateNodeInternals();
	const node = useNodesData(nodeId);
	const properties = ((node?.data as { properties?: Property[] } | undefined)?.properties ?? []) as Property[];

	const values: Record<string, unknown> = {};
	const fields: FieldLike[] = [];
	for (const p of properties) {
		values[p.id] = conditionValue(p);
		if (p.showIf) fields.push({ id: p.id, showIf: p.showIf });
	}
	const visible = fieldVisible({ id: property.id, showIf: property.showIf }, values, fields);

	// Свойство появилось или пропало — высота ноды и места хендлов другие: без пересчёта
	// рёбра приходят в старые позиции (см. NODE_WIN/CLAUDE.md, useUpdateNodeInternals).
	const shown = useRef(visible);
	useEffect(() => {
		if (shown.current === visible) return;
		shown.current = visible;
		updateNodeInternals(nodeId);
	}, [visible, nodeId, updateNodeInternals]);

	return visible ? <PropertyControl property={property} /> : null;
}

/**
 * Движок свойств ноды. Свойство с условием показа — через `ConditionalProperty`, остальные
 * рисуются сразу. Развилка — по разным компонентам, а не условным хуком.
 */
function GenericProperty({ property }: { property: Property }) {
	return property.showIf ? <ConditionalProperty property={property} /> : <PropertyControl property={property} />;
}

export default memo(GenericProperty);
