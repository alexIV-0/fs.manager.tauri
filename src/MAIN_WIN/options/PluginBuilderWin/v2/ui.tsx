// Кусочки интерфейса конструктора v2: строка панели с пометкой «задано кодом», подпись ru/en,
// флажок, метки-переключатели, правка JSON-значения с проверкой, показ «прочих» ключей,
// границы колонок, которые тянут мышью (размер помнится в localStorage).
// Вид — как у панелей v1 (jsonUi.tsx): строки «"ключ": значение».

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Checkbox } from '@kit/ui/checkbox';
import { cn } from '@kit/ui/cn';
import type { LocalText } from '@kit/plugin/contract';
import { JsonComment, JsonField, ToggleChip, jsonInputClass } from '../jsonUi';
import { composeText, textEn, textRu } from './model';

export const LOCKED_TEXT = 'задано кодом — правьте в node.ts';

/** Колонка ключей панели настроек. */
const keyCol = 'min-w-[96px] text-right';

/** Поле ввода строки: без рамки, линия снизу — в фокусе. */
export const lineInput = cn(jsonInputClass, 'border-b border-ws-4/30 text-xs text-ws-1 focus:border-ring disabled:cursor-not-allowed disabled:opacity-60');
export const numClass = 'h-6 w-[84px] border-transparent shadow-none focus-within:border-ring';
export const numInputClass = 'px-1 font-mono text-xs text-warning';

/** Пометка закрытого: правится только в node.ts. */
export function LockedNote({ className }: { className?: string }) {
	return (
		<span className={cn('inline-flex items-center gap-1 font-mono text-[0.625rem] text-warning', className)}>
			<Lock className='h-2.5 w-2.5 shrink-0' />
			{LOCKED_TEXT}
		</span>
	);
}

/**
 * Строка панели. `locked` — значение задано кодом: элементы ввода внутри выключаются
 * (`fieldset disabled`), под значением — пометка.
 */
export function Row({ label, locked = false, children }: { label: string; locked?: boolean; children?: ReactNode }) {
	return (
		<JsonField label={label} small labelClassName={keyCol}>
			<fieldset disabled={locked} className='m-0 flex min-w-0 flex-1 flex-wrap items-center gap-1.5 border-0 p-0'>
				{children}
				{locked && <LockedNote className='basis-full' />}
			</fieldset>
		</JsonField>
	);
}

/** Флажок; снятый — `undefined` (ключ удаляется), отмеченный — true. */
export function Flag({ checked, onChange, disabled }: { checked: boolean; onChange: (v: true | undefined) => void; disabled?: boolean }) {
	return <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true ? true : undefined)} className='my-0.5 h-3.5 w-3.5' />;
}

/** Подпись ru/en. Строка остаётся строкой, пока нет en (`composeText`). */
export function LocalTextInputs({
	value,
	onChange,
	optional = false,
	multiline = false,
	disabled = false,
}: {
	value: LocalText | undefined;
	onChange: (v: LocalText | undefined) => void;
	optional?: boolean;
	multiline?: boolean;
	disabled?: boolean;
}) {
	const ru = textRu(value);
	const en = textEn(value);
	const set = (nextRu: string, nextEn: string) => onChange(composeText(value, nextRu, nextEn, optional));
	const cls = cn(lineInput, 'w-full', multiline && 'min-h-[3.2rem] resize-y rounded border border-ws-4/30 px-1.5 py-1');
	return (
		<div className='flex w-full min-w-0 flex-col gap-0.5'>
			{(['ru', 'en'] as const).map((lang) => (
				<div key={lang} className='flex min-w-0 items-start gap-1.5'>
					<span className='w-4 shrink-0 pt-1 font-mono text-[0.625rem] text-ws-4'>{lang}</span>
					{multiline ? (
						<textarea
							value={lang === 'ru' ? ru : en}
							disabled={disabled}
							placeholder={lang === 'en' ? '= ru' : ''}
							onChange={(e) => (lang === 'ru' ? set(e.target.value, en) : set(ru, e.target.value))}
							className={cls}
						/>
					) : (
						<input
							value={lang === 'ru' ? ru : en}
							disabled={disabled}
							placeholder={lang === 'en' ? '= ru' : ''}
							onChange={(e) => (lang === 'ru' ? set(e.target.value, en) : set(ru, e.target.value))}
							className={cls}
						/>
					)}
				</div>
			))}
		</div>
	);
}

/**
 * Метки-переключатели (несколько значений). `min` — сколько обязательно оставить выбранными.
 * `ToggleChip` — не элемент формы, поэтому `disabled` передаётся явно (fieldset его не выключит).
 */
export function ChipPicker<T extends string>({
	all,
	value,
	onChange,
	disabled = false,
	min = 0,
	hints,
}: {
	all: readonly T[];
	value: readonly T[];
	onChange: (next: T[]) => void;
	disabled?: boolean;
	min?: number;
	hints?: Partial<Record<T, string>>;
}) {
	return (
		<div className='flex flex-wrap gap-1'>
			{all.map((item) => {
				const active = value.includes(item);
				return (
					<ToggleChip
						key={item}
						active={active}
						title={hints?.[item]}
						className={cn(disabled && 'cursor-not-allowed opacity-60')}
						onClick={
							disabled
								? undefined
								: () => {
										if (active && value.length <= min) return;
										// Порядок — как в словаре, а не как нажимали.
										onChange(all.filter((x) => (x === item ? !active : value.includes(x))));
									}
						}
					>
						{item}
					</ToggleChip>
				);
			})}
		</div>
	);
}

/**
 * Значение JSON-ом: правка текста, разбор на лету. Неверный JSON (или `validate` вернул ошибку) —
 * красная строка, значение не меняется. Пусто — `undefined` (ключ удаляется).
 */
export function JsonValueInput({
	value,
	onChange,
	validate,
	multiline = false,
	disabled = false,
	placeholder,
}: {
	value: unknown;
	onChange: (v: unknown) => void;
	validate?: (v: unknown) => string | null;
	multiline?: boolean;
	disabled?: boolean;
	placeholder?: string;
}) {
	const toText = (v: unknown) => (v === undefined ? '' : JSON.stringify(v, null, multiline ? 2 : undefined));
	const [text, setText] = useState(() => toText(value));
	const [error, setError] = useState<string | null>(null);
	const focused = useRef(false);

	// Значение поменялось снаружи (сменили вид поля) — показать, но не посреди набора.
	useEffect(() => {
		if (focused.current) return;
		setText(toText(value));
		setError(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [JSON.stringify(value)]);

	const handle = (next: string) => {
		setText(next);
		if (!next.trim()) {
			setError(null);
			onChange(undefined);
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(next);
		} catch (e: any) {
			setError(e?.message ?? 'неверный JSON');
			return;
		}
		const err = validate?.(parsed) ?? null;
		setError(err);
		if (!err) onChange(parsed);
	};

	const cls = cn(lineInput, 'w-full', error && 'border-destructive text-destructive');
	return (
		<div className='flex w-full min-w-0 flex-col gap-0.5'>
			{multiline ? (
				<textarea
					value={text}
					disabled={disabled}
					placeholder={placeholder}
					spellCheck={false}
					onFocus={() => (focused.current = true)}
					onBlur={() => (focused.current = false)}
					onChange={(e) => handle(e.target.value)}
					className={cn(cls, 'min-h-[3.5rem] resize-y rounded border border-ws-4/30 px-1.5 py-1')}
				/>
			) : (
				<input
					value={text}
					disabled={disabled}
					placeholder={placeholder}
					spellCheck={false}
					onFocus={() => (focused.current = true)}
					onBlur={() => (focused.current = false)}
					onChange={(e) => handle(e.target.value)}
					className={cls}
				/>
			)}
			{error && <span className='font-mono text-[0.625rem] text-destructive'>{error}</span>}
		</div>
	);
}

/** Ключи, которые конструктор не правит: показываются как есть. */
export function OtherKeys({ obj, skip, title }: { obj: Record<string, unknown>; skip: readonly string[]; title: string }) {
	const rest = Object.fromEntries(Object.entries(obj).filter(([k, v]) => !skip.includes(k) && v !== undefined));
	if (Object.keys(rest).length === 0) return null;
	return (
		<>
			<JsonComment>{title}</JsonComment>
			<pre className='mx-2 mb-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-ws-well px-2 py-1 font-mono text-[0.6875rem] text-ws-3'>
				{JSON.stringify(rest, null, 2)}
			</pre>
		</>
	);
}

/** Строка-подсказка в форме: какие ещё ключи есть у элемента (их видно и правят в JSON ниже). */
export function OtherKeysNote({ obj, skip }: { obj: Record<string, unknown>; skip: readonly string[] }) {
	const rest = Object.keys(obj).filter((k) => !skip.includes(k) && obj[k] !== undefined);
	if (rest.length === 0) return null;
	return (
		<div className='px-3 pt-2 text-[0.625rem] text-ws-4'>
			ещё: <span className='font-mono text-ws-3'>{rest.join(', ')}</span> — в JSON ниже
		</div>
	);
}

// ── Размеры, которые тянут мышью ─────────────────────────────────────────────

/** Размер в px с границами; хранится в localStorage под `key`. */
export function usePersistentSize(key: string, initial: number, min: number, max: number): [number, (v: number) => void] {
	const clamp = useCallback((v: number) => Math.min(max, Math.max(min, v)), [min, max]);
	const [size, setSize] = useState(() => {
		try {
			const saved = Number(localStorage.getItem(key));
			return Number.isFinite(saved) && saved > 0 ? clamp(saved) : initial;
		} catch {
			return initial;
		}
	});
	const set = useCallback(
		(v: number) => {
			const next = clamp(v);
			setSize(next);
			try {
				localStorage.setItem(key, String(Math.round(next)));
			} catch {
				/* localStorage недоступен — размер живёт до закрытия */
			}
		},
		[key, clamp],
	);
	return [size, set];
}

/**
 * Граница, которую тянут мышью. `axis: 'x'` — вертикальная полоса (ширина колонки), `'y'` —
 * горизонтальная (высота). `invert` — размер растёт, когда тянут влево/вверх.
 */
export function ResizeHandle({ axis, value, onChange, invert = false, className }: { axis: 'x' | 'y'; value: number; onChange: (v: number) => void; invert?: boolean; className?: string }) {
	const onMouseDown = (e: React.MouseEvent) => {
		e.preventDefault();
		const start = axis === 'x' ? e.clientX : e.clientY;
		const startValue = value;
		const prevSelect = document.body.style.userSelect;
		document.body.style.userSelect = 'none';
		const move = (ev: MouseEvent) => {
			const delta = (axis === 'x' ? ev.clientX : ev.clientY) - start;
			onChange(startValue + (invert ? -delta : delta));
		};
		const up = () => {
			document.body.style.userSelect = prevSelect;
			window.removeEventListener('mousemove', move);
			window.removeEventListener('mouseup', up);
		};
		window.addEventListener('mousemove', move);
		window.addEventListener('mouseup', up);
	};
	return (
		<div
			onMouseDown={onMouseDown}
			className={cn(
				'shrink-0 bg-border transition-colors hover:bg-primary',
				axis === 'x' ? 'w-[3px] cursor-ew-resize' : 'h-[5px] cursor-ns-resize',
				className,
			)}
		/>
	);
}
