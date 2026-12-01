import { AgentTimelineView } from '@/components/agents/agent-timeline-view'

export default async function AgentTimelinePage({ params }: { params: Promise<{ id: string }> }) {
  return <AgentTimelineView id={(await params).id} />
}
