import { redirect } from 'next/navigation'

/** Alte Adresse (Lesezeichen, Desktop-App): das Dashboard ist jetzt die Startseite. */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  redirect((await searchParams).view === 'statistics' ? '/statistics' : '/')
}
