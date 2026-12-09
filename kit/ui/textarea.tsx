import * as React from 'react'

import { cn } from './cn'
import { UNDERLINE_TEXTAREA, type FieldVariant } from './field-variant'

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<'textarea'> & { variant?: FieldVariant }
>(({ className, variant, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        'flex min-h-[5rem] w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        variant !== 'box' && UNDERLINE_TEXTAREA,
        className,
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = 'Textarea'

export { Textarea }
