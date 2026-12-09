
import * as React from 'react'
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'

import { cn } from './cn'

/**
 * Область прокрутки со своими полосами (Radix ScrollArea): полосы рисует сайт,
 * а не система, поэтому на macOS они не прячутся сами и видны в обеих темах.
 *
 * - `bars` — какие полосы: вертикальная (по умолчанию), горизонтальная или обе.
 *   С `"both"` область — один контейнер прокрутки по двум осям: горизонтальная
 *   полоса стоит у нижнего края ВИДИМОЙ области, вертикальная — у правого, а
 *   не в конце длинного содержимого (окно настроек сценария и список роликов
 *   «Автопостинга» — 15.14).
 * - `type` (Radix): `"auto"` — полоса видна всегда, пока содержимое не влезает,
 *   и не прячется; влезает — полосы нет. `"always"` — дорожка видна и без
 *   прокрутки. По умолчанию Radix — `"hover"`.
 * - Колесо, трекпад и Shift+колесо — обычная прокрутка браузера; полосу можно
 *   тянуть мышью и щёлкать по дорожке.
 * - Содержимое внутри Radix обёрнуто в `display: table; min-width: 100%`:
 *   широкое содержимое растягивает область вбок, узкое — на всю ширину.
 *   Полосы лежат поверх края содержимого — оставьте внизу и справа отступ.
 * - `fill` — содержимое не ниже видимой области: обёртка становится
 *   flex-колонкой шириной по содержимому, и дети с `flex-1` тянутся до низа
 *   (таблица окна сценария с сеткой до самого низа, 15.13).
 */
const ScrollArea = React.forwardRef<
  React.ElementRef<typeof ScrollAreaPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root> & {
    bars?: 'vertical' | 'horizontal' | 'both'
    fill?: boolean
  }
>(({ className, children, bars = 'vertical', fill = false, ...props }, ref) => (
  <ScrollAreaPrimitive.Root
    ref={ref}
    className={cn('relative overflow-hidden', className)}
    {...props}
  >
    <ScrollAreaPrimitive.Viewport
      className={cn(
        'h-full w-full rounded-[inherit]',
        // Обёртка Radix — `display: table` во встроенном стиле: перебиваем его
        // `!important`; ширина по содержимому (`w-max`) — чтобы Radix видел
        // изменение ширины и пересчитывал горизонтальную полосу.
        fill && '[&>div]:!flex [&>div]:min-h-full [&>div]:w-max [&>div]:flex-col',
      )}
    >
      {children}
    </ScrollAreaPrimitive.Viewport>
    {bars !== 'horizontal' ? <ScrollBar /> : null}
    {bars !== 'vertical' ? <ScrollBar orientation="horizontal" /> : null}
    <ScrollAreaPrimitive.Corner />
  </ScrollAreaPrimitive.Root>
))
ScrollArea.displayName = ScrollAreaPrimitive.Root.displayName

const ScrollBar = React.forwardRef<
  React.ElementRef<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>
>(({ className, orientation = 'vertical', ...props }, ref) => (
  <ScrollAreaPrimitive.ScrollAreaScrollbar
    ref={ref}
    orientation={orientation}
    className={cn(
      // Дорожка чуть темнее фона, бегунок — приглушённый текст темы: видны и
      // в светлой, и в тёмной теме, без наведения.
      'z-10 flex touch-none select-none bg-foreground/[0.04] transition-colors',
      orientation === 'vertical' &&
        'h-full w-2.5 border-l border-l-transparent p-[1px]',
      orientation === 'horizontal' &&
        'h-2.5 flex-col border-t border-t-transparent p-[1px]',
      className,
    )}
    {...props}
  >
    <ScrollAreaPrimitive.ScrollAreaThumb className="relative flex-1 rounded-full bg-muted-foreground/45 transition-colors hover:bg-muted-foreground/70 active:bg-muted-foreground/70" />
  </ScrollAreaPrimitive.ScrollAreaScrollbar>
))
ScrollBar.displayName = ScrollAreaPrimitive.ScrollAreaScrollbar.displayName

export { ScrollArea, ScrollBar }
