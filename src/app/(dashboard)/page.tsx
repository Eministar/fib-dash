import type { Metadata } from 'next'
import { PublicHomepage } from '@/components/portal/public-homepage'

const description = 'Das Federal Investigation Bureau in Nerowood: Auftrag, Geschichte, öffentliche Bekanntmachungen und Bewerbungen.'

export const metadata: Metadata = {
  title: { absolute: 'Nerowood | Federal Investigation Bureau' },
  description,
  openGraph: { title: 'Federal Investigation Bureau · Nerowood', description, siteName: 'FIB', url: '/' },
  twitter: { title: 'Federal Investigation Bureau', description },
}

export default function Home() {
  return <PublicHomepage />
}
