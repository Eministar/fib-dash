import { PublicationDetail } from '@/components/publications/publication-detail'

export default async function PublicationPage({ params }: { params: Promise<{ id: string }> }) {
  return <PublicationDetail id={(await params).id} />
}
