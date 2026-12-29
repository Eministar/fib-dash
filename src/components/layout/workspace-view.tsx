'use client'

import dynamic from 'next/dynamic'
import { PageLoader } from '@/components/ui/loading'

const Sanctions = dynamic(() => import('@/components/sanctions/sanctions-overview'), { loading: () => <PageLoader /> })
const Catalog = dynamic(() => import('@/components/sanctions/sanction-catalog'), { loading: () => <PageLoader /> })

export function WorkspaceView({ detailed }: { detailed: boolean }) {
  return detailed ? <Catalog /> : <Sanctions />
}
