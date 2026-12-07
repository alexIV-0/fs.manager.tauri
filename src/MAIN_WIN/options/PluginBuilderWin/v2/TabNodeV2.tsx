// Вкладка «Нода» (v2): слева строки ноды и выход, в центре живое превью, справа форма выбранного
// и под ней его JSON (граница между ними тянется). Ширины колонок и высота формы тянутся мышью и
// помнятся (localStorage). Описание правится целиком (`onChange(node)`); в node.ts его пишет
// node-source при «Сохранить». Значения в превью — локальные: по ним список помечает строки,
// скрытые условием показа.

import { useCallback, useMemo, useState } from 'react';
import { arrayMove } from '@dnd-kit/sortable';
import type { FieldKind, NodeCustomInputs, NodeDescription, NodeField, NodePort } from '@kit/plugin/contract';
import { fieldVisible, type FieldLike } from '@kit/plugin/fields';
import { repeatAddId } from '@/Utils/pluginNodeV2';
import type { ItemGroup, NodeBody, Selection, V2Manifest } from './model';
import { applyItemJson, applyNodeJson, isLocked, itemFrozen, makeItem, nodeJsonOf, propertyIds, sameJson } from './model';
import { NodeItemList } from './NodeItemList';
import { NodePreviewV2, type PreviewValues } from './NodePreviewV2';
import { CustomInputsPanel, NodePanel, PortPanel } from './NodeSettings';
import { FieldPanel } from './FieldSettings';
import { ItemJsonEditor, type JsonApplyResult } from './ItemJsonEditor';
import { ResizeHandle, usePersistentSize } from './ui';

/** Строковое значение ключа манифеста (для превью). */
function str(v: unknown): string | undefined {
	return typeof v === 'string' && v !== '' ? v : undefined;
}

type AnyItem = NodePort | NodeField;

export function TabNodeV2({
	node,
	onChange,
	manifest,
	locked,
	hasUpgrade,
}: {
	node: NodeBody;
	onChange: (node: NodeBody) => void;
	manifest: V2Manifest;
	locked: readonly string[];
	hasUpgrade: boolean;
}) {
	const [selection, setSelection] = useState<Selection>({ kind: 'node' });
	const [leftWidth, setLeftWidth] = usePersistentSize('pluginBuilder.v2.leftWidth', 260, 180, 520);
	const [rightWidth, setRightWidth] = usePersistentSize('pluginBuilder.v2.rightWidth', 440, 300, 800);
	const [formHeight, setFormHeight] = usePersistentSize('pluginBuilder.v2.formHeight', 420, 120, 2000);
	const [previewValues, setPreviewValues] = useState<PreviewValues>({});

	const items = (group: ItemGroup) => node[group] as AnyItem[];
	const setItems = (group: ItemGroup, list: AnyItem[]) => onChange({ ...node, [group]: list } as NodeBody);

	const moveItem = (group: ItemGroup, from: number, to: number) => {
		if (isLocked(locked, group)) return;
		setItems(group, arrayMove(items(group), from, to));
		// Выбор идёт за элементом.
		setSelection((sel) => {
			if (sel.kind !== group) return sel;
			if (sel.index === from) return { kind: group, index: to };
			if (from < sel.index && sel.index <= to) return { kind: group, index: sel.index - 1 };
			if (to <= sel.index && sel.index < from) return { kind: group, index: sel.index + 1 };
			return sel;
		});
	};

	const addItem = (group: ItemGroup, kind?: FieldKind) => {
		if (isLocked(locked, group)) return;
		const list = [...items(group), makeItem(group, node, kind)];
		setItems(group, list);
		setSelection({ kind: group, index: list.length - 1 });
	};

	const deleteItem = (group: ItemGroup, index: number) => {
		const item = items(group)[index];
		if (!item || isLocked(locked, group) || itemFrozen(locked, group, item.id)) return;
		setItems(
			group,
			items(group).filter((_, i) => i !== index),
		);
		setSelection((sel) => {
			if (sel.kind !== group) return sel;
			if (sel.index === index) return { kind: 'node' };
			return sel.index > index ? { kind: group, index: sel.index - 1 } : sel;
		});
	};

	const updateItem = (group: ItemGroup, index: number, item: AnyItem) =>
		setItems(
			group,
			items(group).map((it, i) => (i === index ? item : it)),
		);

	// Описание для превью — с id и линией из plugin.json, как его соберёт сборщик.
	const desc = useMemo<NodeDescription>(() => ({ id: manifest.id, line: manifest.version, ...node }), [manifest.id, manifest.version, node]);

	const selectedItem: AnyItem | NodeCustomInputs | undefined =
		selection.kind === 'node' ? undefined : selection.kind === 'customInputs' ? node.customInputs?.[selection.index] : items(selection.kind)[selection.index];
	const sel: Selection = selectedItem ? selection : { kind: 'node' };

	// Свойства NODE_WIN выбранного элемента: у повторяемого входа есть ещё кнопка «+».
	const selectedPropIds = useMemo(() => {
		if (!selectedItem || sel.kind === 'outputs' || sel.kind === 'node') return [];
		const port = sel.kind === 'inputs' ? (selectedItem as NodePort) : undefined;
		return port?.repeat ? [selectedItem.id, repeatAddId(selectedItem.id)] : [selectedItem.id];
	}, [selectedItem, sel.kind]);

	const pickFromPreview = useCallback(
		(propId: string | null) => {
			if (propId === null) return setSelection({ kind: 'node' });
			const fi = node.fields.findIndex((f) => f.id === propId);
			if (fi >= 0) return setSelection({ kind: 'fields', index: fi });
			const ii = node.inputs.findIndex((p) => p.id === propId || repeatAddId(p.id) === propId);
			if (ii >= 0) return setSelection({ kind: 'inputs', index: ii });
			const ci = (node.customInputs ?? []).findIndex((c) => c.id === propId);
			if (ci >= 0) return setSelection({ kind: 'customInputs', index: ci });
			setSelection({ kind: 'node' });
		},
		[node.fields, node.inputs, node.customInputs],
	);

	const onPreviewValues = useCallback((values: PreviewValues) => setPreviewValues((prev) => (sameJson(prev, values) ? prev : values)), []);

	// Поля, скрытые сейчас условием показа, — по значениям превью (как ConditionalProperty).
	const hiddenFieldIds = useMemo(() => {
		const like: FieldLike[] = node.fields.map((f) => ({ id: f.id, showIf: f.showIf }));
		return new Set(node.fields.filter((f) => f.showIf && !fieldVisible({ id: f.id, showIf: f.showIf }, previewValues, like)).map((f) => f.id));
	}, [node.fields, previewValues]);

	/** id, занятые другими элементами (входы, поля и customInputs — одно пространство). */
	const takenBy = (group: ItemGroup, index: number): string[] => {
		if (group === 'outputs') return node.outputs.filter((_, i) => i !== index).map((p) => p.id);
		// propertyIds: сначала входы, потом поля — место самого элемента в общем списке.
		const own = group === 'inputs' ? index : node.inputs.length + index;
		return propertyIds(node).filter((_, i) => i !== own);
	};

	// ── Форма и JSON выбранного ──
	let form;
	let json: { key: string; title: string; value: unknown; readOnly?: boolean; apply: (parsed: unknown) => JsonApplyResult };
	if (sel.kind === 'node' || !selectedItem) {
		form = <NodePanel node={node} onChange={onChange} locked={locked} hasUpgrade={hasUpgrade} manifestColorType={str(manifest.colorType)} />;
		json = {
			key: 'node',
			title: 'описание ноды без списков (строки и выход — слева)',
			value: nodeJsonOf(node),
			apply: (parsed) => {
				const r = applyNodeJson(node, parsed, locked);
				if (!r.ok) return { error: r.error };
				onChange(r.value);
				return { notice: r.notice };
			},
		};
	} else if (sel.kind === 'customInputs') {
		form = <CustomInputsPanel group={selectedItem as NodeCustomInputs} />;
		json = { key: `customInputs:${sel.index}`, title: 'кнопка «+» — правьте в node.ts', value: selectedItem, readOnly: true, apply: () => ({ error: 'только просмотр' }) };
	} else {
		const group = sel.kind;
		const index = sel.index;
		const item = selectedItem as AnyItem;
		const frozen = itemFrozen(locked, group, item.id);
		form =
			group === 'fields' ? (
				<FieldPanel
					key={`fields:${index}`}
					field={item as NodeField}
					onChange={(f) => updateItem('fields', index, f)}
					locked={locked}
					frozen={frozen}
					taken={takenBy('fields', index)}
					fields={node.fields}
				/>
			) : (
				<PortPanel
					key={`${group}:${index}`}
					group={group}
					port={item as NodePort}
					onChange={(p) => updateItem(group, index, p)}
					locked={locked}
					frozen={frozen}
					taken={takenBy(group, index)}
					siteOnly={group === 'outputs' && index > 0}
				/>
			);
		json = {
			key: `${group}:${index}`,
			title: group === 'fields' ? 'поле целиком' : group === 'inputs' ? 'вход целиком' : 'выход целиком',
			value: item,
			readOnly: isLocked(locked, `${group}.${item.id}`),
			apply: (parsed) => {
				const r = applyItemJson(group, item, parsed, locked);
				if (!r.ok) return { error: r.error };
				updateItem(group, index, r.value);
				return { notice: r.notice };
			},
		};
	}

	return (
		<div className='flex h-full overflow-hidden'>
			<div className='shrink-0 overflow-hidden bg-ws-panel' style={{ width: leftWidth }}>
				<NodeItemList
					node={node}
					locked={locked}
					selection={sel}
					hiddenFieldIds={hiddenFieldIds}
					onSelect={setSelection}
					onMove={moveItem}
					onAdd={addItem}
					onDelete={deleteItem}
				/>
			</div>
			<ResizeHandle axis='x' value={leftWidth} onChange={setLeftWidth} />

			<NodePreviewV2
				desc={desc}
				colorType={str(manifest.colorType)}
				cost={str(manifest.cost)}
				costUnit={str(manifest.costUnit)}
				selectedPropIds={selectedPropIds}
				onPick={pickFromPreview}
				onValues={onPreviewValues}
			/>

			<ResizeHandle axis='x' value={rightWidth} onChange={setRightWidth} invert />
			<div className='flex shrink-0 flex-col overflow-hidden bg-ws-panel' style={{ width: rightWidth }}>
				{/* JSON внизу остаётся не меньше 120px */}
				<div className='shrink-0 overflow-hidden' style={{ height: formHeight, maxHeight: 'calc(100% - 120px)' }}>
					{form}
				</div>
				<ResizeHandle axis='y' value={formHeight} onChange={setFormHeight} />
				<div className='min-h-0 flex-1'>
					<ItemJsonEditor editorKey={json.key} title={json.title} value={json.value} readOnly={json.readOnly} onApply={json.apply} />
				</div>
			</div>
		</div>
	);
}
