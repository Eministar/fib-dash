// Muss vor jedem Prisma-Import stehen: setzt DATABASE_URL auf die Testdatenbank.
import './db-env'

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { randomUUID } from 'node:crypto'

import { prisma } from '../src/lib/prisma'
import { activateChangeTracking, withoutChangeTracking } from '../src/lib/audit/change-history-context'
import { applyApiChange, ChangeHistoryConflictError, commitChangeSet } from '../src/lib/audit/change-history'

const suffix = randomUUID().slice(0, 8)
const tokenId = `token-${suffix}`

after(async () => {
  await prisma.changeSet.deleteMany({ where: { apiTokenId: tokenId } })
  await prisma.investigation.deleteMany({ where: { title: { contains: suffix } } })
  await prisma.agent.deleteMany({ where: { lastName: suffix } })
  await prisma.rank.deleteMany({ where: { name: suffix } })
  await prisma.user.deleteMany({ where: { username: suffix } })
  await prisma.$disconnect()
})

async function trackedChange(userId: string, change: () => Promise<unknown>) {
  const id = randomUUID()
  await prisma.changeSet.create({ data: { id, userId, apiTokenId: tokenId, apiTokenName: 'Test', label: 'Test', method: 'PATCH', path: '/api/test' } })
  activateChangeTracking({ changeSetId: id, userId, api: true })
  await change()
  await withoutChangeTracking(() => commitChangeSet(id, userId, true))
  return id
}

test('API-Löschung samt Löschkette und Verknüpfungen lässt sich zurücknehmen', async () => {
  const user = await prisma.user.create({ data: { username: suffix, displayName: suffix, passwordHash: 'x' } })
  const rank = await prisma.rank.create({ data: { name: suffix, sortOrder: 9_999 } })
  const agent = await prisma.agent.create({ data: { firstName: 'Test', lastName: suffix, badgeNumber: suffix, rankId: rank.id } })
  const spot = await prisma.mapSpot.create({ data: { title: suffix, category: 'other', x: 1, y: 1 } })
  const investigation = await prisma.investigation.create({
    data: {
      title: `Akte ${suffix}`,
      caseNumber: suffix,
      assignees: { create: { agentId: agent.id } },
      mapSpots: { connect: { id: spot.id } },
    },
  })
  const load = () => withoutChangeTracking(() => prisma.investigation.findUnique({ where: { id: investigation.id }, include: { assignees: true, mapSpots: true } }))
  const before = await load()

  const id = await trackedChange(user.id, () => prisma.investigation.delete({ where: { id: investigation.id } }))
  assert.equal(await load(), null)
  await withoutChangeTracking(() => applyApiChange(user.id, 'undo', id))
  assert.deepEqual(await load(), before)

  const rename = await trackedChange(user.id, () => prisma.agent.update({ where: { id: agent.id }, data: { firstName: 'Neu' } }))
  await withoutChangeTracking(() => prisma.agent.update({ where: { id: agent.id }, data: { firstName: 'Später' } }))
  await assert.rejects(withoutChangeTracking(() => applyApiChange(user.id, 'undo', rename)), ChangeHistoryConflictError)
  await withoutChangeTracking(() => prisma.mapSpot.delete({ where: { id: spot.id } }))
})
