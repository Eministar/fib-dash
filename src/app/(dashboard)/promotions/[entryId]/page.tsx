import { RankChangeEntryView } from '@/components/rank-changes/rank-change-entry-view'

export default async function RankChangeEntryPage({ params }: { params: Promise<{ entryId: string }> }) {
  return <RankChangeEntryView entryId={(await params).entryId} />
}
