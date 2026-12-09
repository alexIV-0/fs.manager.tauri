// src/NODE_WIN/nodes/properties/PanelSlider.tsx

import { useRef, useState, useCallback, useEffect, memo } from 'react';

interface PanelSliderProps {
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	/** Если true — при ручном вводе значение не зажимается по min/max */
	noClamp?: boolean;
	onChange: (value: number) => void;
}

function PanelSlider({ label, value, min, max, step = 1, noClamp = false, onChange }: PanelSliderProps) {
	const trackRef = useRef<HTMLDivElement>(null);
	const isDragging = useRef(false);
	const [isEditing, setIsEditing] = useState(false);
	const [inputVal, setInputVal] = useState(String(value));

	// Синхронизируем inputVal когда value меняется снаружи
	useEffect(() => {
		if (!isEditing) {
			setInputVal(String(value));
		}
	}, [value, isEditing]);

	const clamp = useCallback((v: number) => Math.min(max, Math.max(min, v)), [min, max]);

	const posFromEvent = useCallback(
		(clientX: number): number => {
			if (!trackRef.current) return value;
			const rect = trackRef.current.getBoundingClientRect();
			const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
			const raw = min + ratio * (max - min);
			const stepped = Math.round(raw / step) * step;
			return clamp(parseFloat(stepped.toFixed(10)));
		},
		[min, max, step, value, clamp],
	);

	const handleMouseDown = useCallback(
		(e: React.MouseEvent) => {
			if (isEditing) return;
			e.preventDefault();
			isDragging.current = true;

			const newVal = posFromEvent(e.clientX);
			onChange(newVal);

			const onMove = (ev: MouseEvent) => {
				if (!isDragging.current) return;
				onChange(posFromEvent(ev.clientX));
			};

			const onUp = () => {
				isDragging.current = false;
				window.removeEventListener('mousemove', onMove);
				window.removeEventListener('mouseup', onUp);
			};

			window.addEventListener('mousemove', onMove);
			window.addEventListener('mouseup', onUp);
		},
		[posFromEvent, onChange, isEditing],
	);

	// Двойной клик — переходим в режим ввода
	const handleDoubleClick = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			setIsEditing(true);
			setInputVal(String(value));
		},
		[value],
	);

	const handleInputBlur = useCallback(() => {
		setIsEditing(false);
		const parsed = parseFloat(inputVal);
		if (!isNaN(parsed)) {
			onChange(noClamp ? parsed : clamp(parsed));
		} else {
			setInputVal(String(value));
		}
	}, [inputVal, value, onChange, clamp, noClamp]);

	const handleInputKeyDown = useCallback(
		(e: React.KeyboardEvent<HTMLInputElement>) => {
			e.stopPropagation();
			if (e.key === 'Enter') {
				(e.target as HTMLInputElement).blur();
			}
			if (e.key === 'Escape') {
				setIsEditing(false);
				setInputVal(String(value));
			}
		},
		[value],
	);

	const percent = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

	return (
		<div className='mb-2'>
			<div className='mb-0.5 flex items-center justify-between'>
				<span className='select-none text-[0.6875rem] text-ws-4'>{label}</span>

				{/* Значение — клик для ручного ввода */}
				{isEditing ? (
					<input
						autoFocus
						value={inputVal}
						onChange={(e) => setInputVal(e.target.value)}
						onBlur={handleInputBlur}
						onKeyDown={handleInputKeyDown}
						className='w-[52px] rounded-3 border border-border bg-ws-control px-1 py-px text-right font-mono text-[0.6875rem] text-ws-2 outline-none focus:border-ring'
					/>
				) : (
					<span
						className='cursor-text select-none rounded-2 px-1 font-mono text-[0.6875rem] text-ws-2 hover:bg-ws-control'
						onDoubleClick={handleDoubleClick}
						title='Double click to edit'
					>
						{value}
					</span>
				)}
			</div>

			{/* Track */}
			<div
				ref={trackRef}
				onMouseDown={handleMouseDown}
				onDoubleClick={handleDoubleClick}
				className={`relative h-1 select-none rounded-full bg-ws-bubble ${isEditing ? 'cursor-default' : 'cursor-pointer'}`}
			>
				{/* Fill */}
				<div className='pointer-events-none absolute left-0 top-0 h-full rounded-full bg-ws-4' style={{ width: `${percent}%` }} />

				{/* Thumb */}
				<div
					className='pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ws-2'
					// Тень — инлайн: файл лежит в nodes/, а там классы теней запрещены (node-win:check).
					style={{ left: `${percent}%`, boxShadow: '0 1px 4px rgba(0,0,0,0.5)' }}
				/>
			</div>
		</div>
	);
}

export default memo(PanelSlider);
