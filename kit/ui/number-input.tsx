
import { useEffect, useRef, useState } from "react"
import { Minus, Plus } from "lucide-react"
import { fieldVariantClass, type FieldVariant } from './field-variant'

import { cn } from './cn'

/**
 * Числовое поле — одно на весь сайт вместо `<input type="number">`.
 *
 * Почему не нативное: у него стрелочки браузера, а очистка поля (Backspace,
 * «выделить всё и удалить») в связке с контролируемым значением тут же
 * подставляет 0 или минимум — набрать новое число поверх нельзя. Здесь:
 *
 * - пока поле в фокусе, хозяин текста — сам ввод: пусто остаётся пустым;
 * - вводятся только цифры (и одна точка, если `decimals > 0`; минус — только
 *   если `min` отрицательный);
 * - границы `min` / `max` применяются при выходе из поля и по Enter, а не посреди
 *   набора: иначе 1080 при `min = 4` не набрать;
 * - − / + — по желанию (`stepper`), слева и справа, как в форме пайплайна.
 *
 * `value: null` — поле пустое; что это значит («по умолчанию», «лимит
 * сервиса»), решает вызывающий. По умолчанию `min = 0`: отрицательных чисел на
 * сайте почти нет, а 0 там, где он есть, значит «без ограничения».
 */
export function NumberInput({
  value,
  onChange,
  onCommit,
  min = 0,
  max,
  step = 1,
  decimals = 0,
  stepper = false,
  autoSize = false,
  allowEmpty = true,
  disabled = false,
  placeholder,
  id,
  title,
  className,
  inputClassName,
  variant,
  "aria-label": ariaLabel,
}: {
  value: number | null
  /** На каждое изменение: разобранное число без границ или `null`, если пусто. */
  onChange?: (value: number | null) => void
  /** При выходе из поля, Enter и − / +: уже в границах (или `null`). */
  onCommit?: (value: number | null) => void
  /** `null` — без нижней границы. */
  min?: number | null
  max?: number
  step?: number
  /** Знаков после точки; 0 — только целые. */
  decimals?: number
  stepper?: boolean
  /** Ширина по тексту, минимум четыре знака; удобно для коротких полей форм. */
  autoSize?: boolean
  /**
   * `false` — пустым поле бывает только пока его правят: ушли из пустого —
   * вернулось прежнее число (количество файлов, колонки таблицы).
   */
  allowEmpty?: boolean
  disabled?: boolean
  placeholder?: string
  id?: string
  title?: string
  /** Рамка вокруг поля и кнопок. */
  className?: string
  inputClassName?: string
  /** `underline` — без рамки, только линия снизу (components/ui/field-variant.ts). */
  variant?: FieldVariant
  "aria-label"?: string
}) {
  const [draft, setDraft] = useState(format(value, decimals))
  const focused = useRef(false)

  // Снаружи значение поменялось (другая вкладка, отмена правок) — показать его,
  // но не посреди набора: там хозяин — ввод.
  useEffect(() => {
    if (!focused.current) setDraft(format(value, decimals))
  }, [value, decimals])

  const negative = min !== null && min < 0
  const clamp = (n: number) => {
    let next = n
    if (min !== null && next < min) next = min
    if (max !== undefined && next > max) next = max
    const k = 10 ** decimals
    return Math.round(next * k) / k
  }

  const clean = (raw: string) => {
    let out = ""
    let dot = false
    for (const [i, ch] of [...raw.replace(",", ".")].entries()) {
      if (ch >= "0" && ch <= "9") out += ch
      else if (ch === "." && decimals > 0 && !dot) {
        dot = true
        out += ch
      } else if (ch === "-" && negative && i === 0) out += ch
    }
    return out
  }

  const parse = (text: string): number | null => {
    if (text === "" || text === "-" || text === ".") return null
    const n = Number(text)
    return Number.isFinite(n) ? n : null
  }

  const commit = (text: string) => {
    const n = parse(text)
    if (n === null && !allowEmpty) {
      setDraft(format(value, decimals))
      return
    }
    const next = n === null ? null : clamp(n)
    setDraft(format(next, decimals))
    if (next !== n) onChange?.(next)
    onCommit?.(next)
  }

  const shift = (direction: 1 | -1) => {
    const base = parse(draft) ?? (min !== null && min > 0 ? min : 0)
    const next = clamp(base + direction * step)
    setDraft(format(next, decimals))
    onChange?.(next)
    onCommit?.(next)
  }

  const current = parse(draft)
  const atMin = current !== null && min !== null && current <= min
  const atMax = current !== null && max !== undefined && current >= max

  const button = (direction: 1 | -1) => (
    <button
      type="button"
      tabIndex={-1}
      disabled={disabled || (direction < 0 ? atMin : atMax)}
      aria-label={direction < 0 ? "−" : "+"}
      onClick={() => shift(direction)}
      className="nodrag flex h-full w-7 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40"
    >
      {direction < 0 ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
    </button>
  )

  return (
    <div
      className={cn(
        autoSize
          ? "inline-flex h-9 max-w-full items-center rounded-md border border-input bg-transparent text-sm shadow-sm focus-within:ring-1 focus-within:ring-ring"
          : "flex h-9 items-center rounded-md border border-input bg-transparent text-sm shadow-sm focus-within:ring-1 focus-within:ring-ring",
        disabled && "opacity-50",
        fieldVariantClass(variant),
        className,
      )}
    >
      {stepper ? button(-1) : null}
      <input
        id={id}
        type="text"
        inputMode={decimals > 0 ? "decimal" : "numeric"}
        autoComplete="off"
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        title={title}
        aria-label={ariaLabel}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={(event) => {
          focused.current = false
          commit(event.target.value)
        }}
        onChange={(event) => {
          const text = clean(event.target.value)
          setDraft(text)
          onChange?.(parse(text))
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit(draft)
          else if (event.key === "ArrowUp") {
            event.preventDefault()
            shift(1)
          } else if (event.key === "ArrowDown") {
            event.preventDefault()
            shift(-1)
          }
        }}
        style={autoSize ? { width: `${Math.max(4, [...draft].length)}ch` } : undefined}
        className={cn(
          "nodrag h-full min-w-0 bg-transparent px-2 tabular-nums outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed",
          autoSize ? "flex-none" : "flex-1",
          stepper && "px-0 text-center",
          inputClassName,
        )}
      />
      {stepper ? button(1) : null}
    </div>
  )
}

function format(value: number | null, decimals: number): string {
  if (value === null || !Number.isFinite(value)) return ""
  return decimals > 0 ? String(Number(value.toFixed(decimals))) : String(Math.round(value))
}
