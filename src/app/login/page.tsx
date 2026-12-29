import { redirect } from 'next/navigation'

/** Alte Adresse: angemeldet wird sich direkt auf der Startseite. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams()
  const params = await searchParams
  for (const key of ['error', 'redirect']) {
    const value = params[key]
    if (typeof value === 'string') query.set(key, value)
  }
  redirect(query.size ? `/?${query}` : '/')
}
