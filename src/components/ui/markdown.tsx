import { renderMarkdown } from '@/lib/core/markdown'
import { cn } from '@/lib/utils'

/** Formatierter Text aus Akten. `renderMarkdown` maskiert HTML und lässt nur sichere Links zu. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={cn('md-prose', className)} dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
}
