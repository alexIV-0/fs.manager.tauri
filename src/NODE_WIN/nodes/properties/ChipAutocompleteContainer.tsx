import { cn } from '@kit/ui/cn';
import { PropsWithChildren, useEffect, useRef } from 'react';

interface ChipAutocompleteContainerProps extends PropsWithChildren {
	onClickAway: (event: MouseEvent | TouchEvent) => void;
	boxRef: React.RefObject<HTMLDivElement | null>;
	onClick: React.MouseEventHandler<HTMLDivElement>;
	isFocused?: boolean;
}

/**
 * Рамка поля с метками: метки, строка ввода и выпадающий список (Popover в портале).
 *
 * «Клик снаружи» ловится здесь же — так раньше работал ClickAwayListener MUI: слушатель
 * click / touchend на документе. Клик по выпадашке снаружи не считается, хотя она
 * лежит в портале: React-событие идёт по дереву компонентов и успевает пометить клик
 * как «свой» (флаг insideReactTree) до того, как его увидит документ.
 */
export default function ChipAutocompleteContainer(props: ChipAutocompleteContainerProps) {
	const { boxRef } = props;
	const insideReactTree = useRef(false);
	const onClickAwayRef = useRef(props.onClickAway);

	useEffect(() => {
		onClickAwayRef.current = props.onClickAway;
	});

	useEffect(() => {
		// Слушатель включается в следующей задаче — чтобы не поймать клик, который смонтировал поле.
		let activated = false;
		let moved = false;
		const timer = setTimeout(() => {
			activated = true;
		}, 0);

		const handleClickAway = (event: MouseEvent | TouchEvent) => {
			const inside = insideReactTree.current;
			insideReactTree.current = false;
			const box = boxRef.current;
			if (!activated || !box) return;
			// Клик по полосе прокрутки окна — не клик снаружи.
			if ('clientX' in event) {
				const root = document.documentElement;
				if (root.clientWidth < event.clientX || root.clientHeight < event.clientY) return;
			}
			if (moved) {
				moved = false;
				return;
			}
			const target = event?.target as Node | null;
			// If the click is inside the box, don't trigger onClickAway
			if (inside || box.contains(target)) return;
			onClickAwayRef.current(event);
		};
		const handleTouchMove = () => {
			moved = true;
		};

		document.addEventListener('click', handleClickAway);
		document.addEventListener('touchend', handleClickAway);
		document.addEventListener('touchmove', handleTouchMove);
		return () => {
			clearTimeout(timer);
			document.removeEventListener('click', handleClickAway);
			document.removeEventListener('touchend', handleClickAway);
			document.removeEventListener('touchmove', handleTouchMove);
		};
	}, [boxRef]);

	return (
		<div
			ref={boxRef}
			className={cn(
				// relative — контекст позиционирования, если понадобится
				'nodrag relative flex w-full cursor-text flex-wrap items-center gap-1.5 rounded-md border bg-ws-control p-1.5',
				props.isFocused ? 'border-ring' : 'border-foreground/10',
			)}
			onClick={(e) => {
				insideReactTree.current = true;
				props.onClick(e);
			}}
			onTouchEnd={() => {
				insideReactTree.current = true;
			}}
		>
			{props.children}
		</div>
	);
}
