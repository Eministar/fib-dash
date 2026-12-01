import { KummerkastenEntryView } from '@/components/kummerkasten/kummerkasten-entry-view'

export default async function KummerkastenEntryPage({ params }: { params: Promise<{ id: string }> }) {
  return <KummerkastenEntryView id={(await params).id} />
}
