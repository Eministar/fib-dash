import { redirect } from 'next/navigation'

import { isSafeInternalPath } from '@/lib/os/registry'

/** Alte Adresse: Lesezeichen und verschickte Links führen auf die eigentliche Seite. */
export default async function Page({ searchParams }: { searchParams: Promise<{ open?: string | string[] }> }) {
  const { open } = await searchParams
  redirect(isSafeInternalPath(open) ? open : '/')
}
