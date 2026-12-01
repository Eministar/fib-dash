import { AgentAdministration } from '@/components/agents/agent-administration'

export default async function AgentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <AgentAdministration id={(await params).id} />
}
