/**
 * Вид поля ввода (просьба 2026-11-20): `box` — рамка (как было), `underline` —
 * только линия снизу, без рамки и фона; фокус — линия цвета фокуса. Начали с
 * настроек виджета остатка и агентов, дальше — по месту. Классы идут ПОСЛЕ
 * базовых: `cn` (tailwind-merge) снимает рамку, скругление и кольцо фокуса.
 */
export type FieldVariant = "box" | "underline"

export const UNDERLINE_FIELD =
  "rounded-none border-0 border-b border-input bg-transparent px-1 shadow-none ring-offset-0 focus:ring-0 focus:ring-offset-0 focus-visible:ring-0 focus-visible:ring-offset-0 focus-within:ring-0 focus:border-ring focus-visible:border-ring focus-within:border-ring"

/** С 2026-11-23 вид по умолчанию на всём сайте — `underline`; рамку возвращают явным `variant="box"`. */
export const fieldVariantClass = (variant: FieldVariant | undefined): string => (variant === "box" ? "" : UNDERLINE_FIELD)

/**
 * Многострочное поле в виде `underline` (просьба 2026-11-23): у текста в
 * несколько строк надо видеть, где поле начинается, — поэтому тонкая
 * полупрозрачная рамка остаётся, но не подсвечивается; при фокусе
 * выделяется только нижняя линия, как у однострочных полей.
 */
export const UNDERLINE_TEXTAREA =
  "rounded-none border border-input/40 border-b-input bg-transparent px-2 shadow-none ring-offset-0 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:border-input/40 focus-visible:border-b-ring"
