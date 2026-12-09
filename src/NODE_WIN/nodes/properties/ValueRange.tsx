import { ValueRangeProperty, CustomNodeData, isDynamicProperty, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { Input } from '@kit/ui/input';
import * as SliderPrimitive from '@radix-ui/react-slider';
import { useNodesData, useReactFlow } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import PropertyLabelEditor from './PropertyLabelEditor';
import TooltipOrDelete from './TooltipOrDelete';
import { blueColor } from '@/Store/Color/grayColor';
import { clampForFormat, formatNumeric, normalizeNumeric, numericConfigKey, parseNumeric, valueRangeConfig } from '@/Utils/numericFormat';

interface ValueRangeProps {
	property: ValueRangeProperty;
	onChange?: (value: [number, number]) => void;
}

export default function ValueRange({ property, onChange }: ValueRangeProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const { controlProps } = property;
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const config = valueRangeConfig(controlProps);
	const configKey = numericConfigKey(config);
	const { min: sliderMin, max: sliderMax } = config;
	const minColor = blueColor(40, 80);
	const maxColor = blueColor(70, 80);

	// Получаем статус валидности ноды — реактивно (getNode не подписан на обновления).
	const reactiveData = useNodesData(nodeId)?.data as CustomNodeData | undefined;
	const isNodeValid = reactiveData?.isValid ?? true;

	// Переименование: динамическим — как было, «сайтовым» контролам — новое (см. isPropertyTextEditable)
	const canRename = isPropertyTextEditable(property);
	const tooltip = controlProps?.tooltip ?? '';
	const isDynamic = isDynamicProperty(property);

	const initVal = Array.isArray(controlProps.value) ? controlProps.value : [sliderMin, sliderMax];
	const [range, setRange] = useState<[number, number]>([
		normalizeNumeric(initVal[0] ?? sliderMin, config),
		normalizeNumeric(initVal[1] ?? sliderMax, config),
	]);
	const [startText, setStartText] = useState<string>(() => formatNumeric(range[0], config));
	const [endText, setEndText] = useState<string>(() => formatNumeric(range[1], config));

	// Пересобираем окошки, когда настройки правят снаружи (шестерёнка/pluginBuilder)
	// или значение пришло извне. Без этого смена format/range оставляла бы в полях
	// текст в старом формате до перемонтирования ноды.
	const valueKey = Array.isArray(controlProps.value) ? controlProps.value.join(',') : '';
	useEffect(() => {
		const v = Array.isArray(controlProps.value) ? controlProps.value : [sliderMin, sliderMax];
		const lo = normalizeNumeric(v[0] ?? sliderMin, config);
		const hi = normalizeNumeric(v[1] ?? sliderMax, config);
		setRange([lo, hi]);
		setStartText(formatNumeric(lo, config));
		setEndText(formatNumeric(hi, config));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [configKey, valueKey]);

	// Нормализуем (lo ≤ hi), синхронизируем окошки и сохраняем в ноду.
	// allowOverride — путь ручного ввода: значение можно вывести за границы
	// слайдера, если настройка allowManualOverride включена.
	const commit = useCallback(
		(next: [number, number], allowOverride = false) => {
			const norm = (v: number) => (allowOverride && config.allowManualOverride ? v : clampForFormat(v, config));
			const a = norm(next[0]);
			const b = norm(next[1]);
			const fixed: [number, number] = [Math.min(a, b), Math.max(a, b)];
			setRange(fixed);
			setStartText(formatNumeric(fixed[0], config));
			setEndText(formatNumeric(fixed[1], config));
			onChange?.(fixed);
		},
		[onChange, configKey], // eslint-disable-line react-hooks/exhaustive-deps
	);

	const handleSaveLabel = useCallback(
		(newLabel: string) => {
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const updatedProperties = nodeData.properties.map((p) =>
					p.id !== property.id ? p : { ...p, controlProps: { ...p.controlProps, label: newLabel } },
				);
				return { ...node, data: { ...nodeData, properties: updatedProperties } };
			});
		},
		[nodeId, property.id, reactFlow],
	);

	const handleDelete = useCallback(() => {
		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			return {
				...node,
				data: { ...nodeData, properties: nodeData.properties.filter((p) => p.id !== property.id) },
			};
		});
	}, [nodeId, property.id, reactFlow]);

	// Сам слайдер границы не переступает, даже если ручной ввод вывел значение
	// за них (иначе бегунок уезжает за рельсу).
	const sliderValue: [number, number] = [clampForFormat(range[0], config), clampForFormat(range[1], config)];

	// Какой бегунок схвачен в текущем жесте + «храповик» (peak) значений.
	// grabbed фиксируем на pointerdown по data-index бегунка — это надёжнее, чем индекс,
	// который слайдер сам считает «двигающимся» (при равных значениях/пересечении он
	// может относиться к другому бегунку).
	const dragRef = useRef<{ grabbed: number; lo: number; hi: number } | null>(null);
	// Жест по бегунку уже сохранён на pointerup — повторный onValueCommit того же жеста пропускаем.
	const skipCommitRef = useRef(false);

	const applyRange = (lo: number, hi: number) => {
		setRange([lo, hi]);
		setStartText(formatNumeric(lo, config));
		setEndText(formatNumeric(hi, config));
	};

	const onSliderPointerDown = (e: React.PointerEvent) => {
		const thumb = (e.target as HTMLElement).closest('[data-index]');
		const idx = thumb?.getAttribute('data-index');
		if (idx === '0' || idx === '1') {
			dragRef.current = { grabbed: Number(idx), lo: range[0], hi: range[1] };
		} else {
			dragRef.current = null; // клик по рельсе — обычное поведение
		}
	};

	// Слайдер отдаёт уже отсортированную пару, без «какой бегунок двигался». Позицию пальца
	// находим разностью с тем, что слайдер видел до шага (sliderValue): одно значение он
	// оставил как было, второе — и есть палец.
	const fingerOf = (next: number[], prev: number[]): number | null => {
		const rest = [...prev];
		for (const v of next) {
			const i = rest.indexOf(v);
			if (i >= 0) rest.splice(i, 1);
			else return v;
		}
		return null;
	};

	// Слайдер: live-обновление окошек на drag, сохранение — на commit.
	const onSlider = (v: number[]) => {
		if (v.length !== 2) return;
		const st = dragRef.current;
		if (!st) {
			// Клик по рельсе — просто ставим отсортированные значения.
			applyRange(Math.min(v[0], v[1]), Math.max(v[0], v[1]));
			return;
		}
		const finger = fingerOf(v, sliderValue);
		if (finger === null) return;
		let lo: number;
		let hi: number;
		if (st.grabbed === 0) {
			// Тянем минимум: максимум «храповиком» растёт за ним, но не опускается обратно.
			lo = finger;
			hi = Math.max(st.hi, finger);
		} else {
			// Тянем максимум: минимум «храповиком» падает за ним, но не поднимается обратно.
			hi = finger;
			lo = Math.min(st.lo, finger);
		}
		st.lo = lo;
		st.hi = hi;
		applyRange(lo, hi);
	};
	// Жест по бегунку сохраняем на отпускании сами: слайдер зовёт onValueCommit, только если
	// сдвинулось значение «его» бегунка, а храповик мог поменять другой — тогда сохранение
	// потерялось бы. MUI звал onChangeCommitted на каждое отпускание — так и оставляем.
	const onSliderPointerUp = () => {
		const st = dragRef.current;
		if (!st) return;
		dragRef.current = null;
		commit([st.lo, st.hi]);
		skipCommitRef.current = true;
		queueMicrotask(() => {
			skipCommitRef.current = false;
		});
	};
	// Клик по рельсе и клавиатура.
	const onSliderCommit = (v: number[]) => {
		if (skipCommitRef.current) return;
		const st = dragRef.current;
		dragRef.current = null;
		if (st) {
			commit([st.lo, st.hi]);
		} else if (v.length === 2) {
			commit([v[0], v[1]] as [number, number]);
		}
	};

	// Таймкоду HH:MM:SS нужно больше места, чем числу: 8 монопробельных
	// символов (было рассчитано на MM:SS) + паддинги.
	const boxStyle: React.CSSProperties = {
		width: config.format === 'timecode' ? 96 : 64,
		color: colorTypes.default as string,
	};
	const boxClass = 'h-auto shrink-0 px-1.5 py-1 text-center font-mono text-[0.9rem] md:text-[0.9rem]';

	const handleStartBlur = () => {
		const parsed = parseNumeric(startText, config, config.allowManualOverride);
		if (parsed === null) {
			setStartText(formatNumeric(range[0], config)); // мусор на входе — откат
			return;
		}
		commit([parsed, range[1]], true);
	};

	const handleEndBlur = () => {
		const parsed = parseNumeric(endText, config, config.allowManualOverride);
		if (parsed === null) {
			setEndText(formatNumeric(range[1], config));
			return;
		}
		commit([range[0], parsed], true);
	};

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<div className='relative flex flex-row items-center gap-2'>
				<PropertyLabelEditor label={controlProps?.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />
				<TooltipOrDelete isDynamic={isDynamic} tooltip={tooltip} onDelete={handleDelete} property={property} />
			</div>

			<div className='flex flex-row items-center gap-2'>
				<Input
					value={startText}
					onChange={(e) => setStartText(e.target.value)}
					onBlur={handleStartBlur}
					onKeyDown={(e) => {
						if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
					}}
					placeholder={formatNumeric(sliderMin, config)}
					className={boxClass}
					style={boxStyle}
				/>

				{/* Свой слайдер на примитивах Radix: у Slider из kit/ui бегунки одинаковые, а здесь
				    min/max разного цвета, прямоугольные и стоят встык. */}
				<SliderPrimitive.Root
					value={sliderValue}
					min={sliderMin}
					max={sliderMax}
					step={config.step}
					onPointerDown={onSliderPointerDown}
					onPointerUp={onSliderPointerUp}
					onValueChange={onSlider}
					onValueCommit={onSliderCommit}
					className='relative mx-1 flex h-5 flex-1 touch-none select-none items-center'
				>
					{/* Рельса и полоса диапазона — цветом типа «по умолчанию» с разной прозрачностью.
					    Прозрачность рельсы — отдельным слоем: opacity на самой рельсе погасила бы и
					    полосу внутри неё. */}
					<SliderPrimitive.Track className='relative h-1 w-full grow overflow-hidden'>
						<span className='absolute inset-0 opacity-20' style={{ backgroundColor: colorTypes.default as string }} />
						<SliderPrimitive.Range className='absolute h-full opacity-50' style={{ backgroundColor: colorTypes.default as string }} />
					</SliderPrimitive.Track>
					{/* Бегунки полностью статичны: никаких анимаций и смены стиля на hover.
					    Любое изменение box-shadow/opacity при наведении вызывало перерисовку
					    и мерцание. Цвета min/max и так разные — отдельная подсветка не нужна.
					    Левый (min) сдвинут влево, правый (max) вправо — при равных значениях
					    они стоят встык, а не друг на друге. */}
					{[0, 1].map((index) => (
						<SliderPrimitive.Thumb
							key={index}
							data-index={index}
							className={
								index === 0
									? 'relative -left-1 block h-5 w-2.5 cursor-pointer rounded-2 outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring'
									: 'relative left-1.5 block h-5 w-2.5 cursor-pointer rounded-2 outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring'
							}
							style={{ backgroundColor: isNodeValid ? (index === 0 ? minColor : maxColor) : 'hsl(var(--ws-text-4))' }}
						/>
					))}
				</SliderPrimitive.Root>

				<Input
					value={endText}
					onChange={(e) => setEndText(e.target.value)}
					onBlur={handleEndBlur}
					onKeyDown={(e) => {
						if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
					}}
					placeholder={formatNumeric(sliderMax, config)}
					className={boxClass}
					style={boxStyle}
				/>
			</div>
		</div>
	);
}
