import { prisma } from '../prisma'
import { getUserByDiscordId, type CurrentUser } from '../auth'
import { hasPermission } from '../permissions'
import { createAuditLog } from '../audit/audit'
import { isUniqueConstraintError } from '../core/prisma-errors'
import { designEmoji } from '../discord/discord-design'
import { actionRow, componentMessage, textDisplay } from '../discord/discord-components'
import { DiscordApiError, discordFetch, postChannelMessage, queueDiscordInvestigationEvent } from '../discord/discord-integration'
import { describeActions, hasChanges, NO_ACTIONS, readActions, type ProposalActions } from './ai-proposal-actions'
import { AiError, isAiEnabled, planFromMessage, suggestText } from './ai-server'

/**
 * KI im Discord-Beitrag einer Akte. Zwei Wege:
 * - Jede Nachricht eines Agents im Beitrag wird von der KI ausformuliert und
 *   sofort als Chronologie-Eintrag gespeichert (samt Anhängen). Erkennt die KI
 *   zusätzlich Änderungen an der Akte (Status, Priorität, Fallführung,
 *   Ermittler, Personen, Fahrzeuge, Titel, Straftatbestände), kommen nur diese
 *   als Vorschlag mit „Übernehmen“/„Verwerfen“.
 * - `/fib-ki stichworte:…` legt aus Stichwörtern direkt einen Eintrag an.
 * Ein Datensatz in `AiProposal` je Nachricht verhindert Doppeltes – auch ohne
 * offene Änderungen (Status ACCEPTED).
 */

export const AI_ACCEPT_PREFIX = 'fib_ai_accept:'
export const AI_REJECT_PREFIX = 'fib_ai_reject:'

const SUCCESS = 3
const DANGER = 4
const ALREADY_DECIDED = 'Dieser Vorschlag wurde schon übernommen oder verworfen.'

/** Nachricht mit dem Vorschlag. Reine Funktion, damit sie testbar ist. */
export function aiProposalMessage(input: {
  id: string
  requesterDiscordId: string
  title: string
  content: string
  missing: string[]
  note?: string | null
  actions?: ProposalActions
}) {
  const actions = input.actions ?? NO_ACTIONS
  const entry = input.content ? `**${input.title}**\n${input.content}` : ''
  const changes = describeActions(actions)
  const hints = [
    actions.unresolved.length ? `Nicht zugeordnet: ${actions.unresolved.join(' · ')}` : '',
    input.missing.length ? `Fehlt: ${input.missing.join(' · ')}` : '',
    input.note ?? '',
  ].filter(Boolean).map((hint) => `-# ${hint}`)
  const body = [
    `-# ${designEmoji('fib_ki_01')} Vorschlag für die Akte · <@${input.requesterDiscordId}>`,
    entry,
    changes.length ? `${entry ? '\n' : ''}**Änderungen**\n${changes.join('\n')}` : '',
    ...hints,
  ].filter(Boolean).join('\n')
  return {
    ...componentMessage('fib_ki_01', [
      textDisplay(body.slice(0, 3600)),
      actionRow([
        { type: 2, style: SUCCESS, label: 'Übernehmen', custom_id: `${AI_ACCEPT_PREFIX}${input.id}` },
        { type: 2, style: DANGER, label: 'Verwerfen', custom_id: `${AI_REJECT_PREFIX}${input.id}` },
      ]),
    ]),
    // Den Verfasser nur nennen, nicht pingen.
    allowed_mentions: { parse: [] },
  }
}

async function managerFor(discordId: string | null) {
  const user = discordId ? await getUserByDiscordId(discordId) : null
  if (!user || !hasPermission(user, 'investigations:manage')) return null
  return user
}

async function deleteMessage(channelId: string, messageId: string | null) {
  if (!messageId) return
  await discordFetch(`/channels/${channelId}/messages/${messageId}`, { method: 'DELETE' })
    .catch((error) => { if (!(error instanceof DiscordApiError && error.status === 404)) throw error })
}

async function react(channelId: string, messageId: string, emoji: string) {
  await discordFetch(`/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`, { method: 'PUT' })
    .catch((error) => console.warn('[AI] Reaktion fehlgeschlagen:', error))
}

/** `/fib-ki` im Beitrag einer Akte. Gibt die (nur für den Aufrufer sichtbare) Antwort zurück. */
export async function createDiscordAiProposal(input: { channelId: string | null; discordId: string | null; keywords: string }) {
  const investigation = input.channelId
    ? await prisma.investigation.findFirst({ where: { discordThreadId: input.channelId }, select: { id: true } })
    : null
  if (!investigation || !input.channelId) return 'Den KI-Vorschlag gibt es nur im Forum-Beitrag einer Einsatzakte.'
  const user = await managerFor(input.discordId)
  if (!user) return 'Ihr Discord-Konto hat keine Berechtigung zur Aktenbearbeitung.'

  let suggestion
  try {
    suggestion = await suggestText({ kind: 'entry', keywords: input.keywords, investigationId: investigation.id }, user)
  } catch (error) {
    if (error instanceof AiError) return error.message
    throw error
  }

  // Direkt eintragen: der Eintrag erscheint wie jeder andere im Beitrag.
  const entry = await prisma.investigationEntry.create({
    data: {
      investigationId: investigation.id, kind: 'NOTE', title: suggestion.title, content: suggestion.content,
      occurredAt: new Date(), participants: [], createdById: user.id,
    },
    select: { id: true, investigation: { select: { caseNumber: true, title: true } } },
  })
  await prisma.investigation.update({ where: { id: investigation.id }, data: { updatedAt: new Date() }, select: { id: true } })
  await createAuditLog({
    action: 'INVESTIGATION_ENTRY_CREATED',
    userId: user.id,
    details: `Akte ${entry.investigation.caseNumber}: KI-Eintrag „${suggestion.title}“ per /fib-ki angelegt`,
  })
  queueDiscordInvestigationEvent({
    type: 'entry', investigationId: investigation.id, entryId: entry.id,
    caseNumber: entry.investigation.caseNumber, title: entry.investigation.title, actorName: user.displayName,
  })
  const missing = suggestion.missing.length ? `\n-# Fehlt: ${suggestion.missing.join(' · ')}` : ''
  return `In die Chronologie eingetragen: **${suggestion.title}**${missing}`
}

export type ThreadMessageForAi = {
  id: string
  channelId: string
  text: string
  authorDiscordId: string
  authorName: string
  timestamp: Date
  attachments: { images: number; videos: number }
}

/** Discord-Erwähnungen `<@123>` in Namen übersetzen, damit die KI sie zuordnen kann. */
async function resolveMentions(text: string) {
  const ids = [...new Set([...text.matchAll(/<@!?(\d{17,22})>/g)].map((match) => match[1]))]
  if (!ids.length) return text
  const agents = await prisma.agent.findMany({
    where: { status: { not: 'TERMINATED' }, OR: [{ discordId: { in: ids } }, { user: { discordId: { in: ids } } }] },
    select: { firstName: true, lastName: true, discordId: true, user: { select: { discordId: true } } },
  })
  const names = new Map<string, string>()
  for (const agent of agents) {
    for (const id of [agent.discordId, agent.user?.discordId]) if (id) names.set(id, `${agent.firstName} ${agent.lastName}`)
  }
  return text.replace(/<@!?(\d{17,22})>/g, (raw, id: string) => names.get(id) ?? raw)
}

type Formulated = { title: string; content: string; missing: string[]; note: string | null; actions: ProposalActions }

/** Vorschlag formulieren; ohne KI (Fehler, Limit) bleibt der Originaltext ohne Änderungen. */
async function formulate(message: ThreadMessageForAi, investigationId: string, user: CurrentUser): Promise<Formulated> {
  const fallbackTitle = `Discord · ${message.authorName}`.slice(0, 200)
  const onlyFiles = { ...readActions(null), attachments: message.attachments, unresolved: [] }
  if (!message.text) return { title: fallbackTitle, content: '', missing: [], note: null, actions: onlyFiles }
  try {
    const text = await resolveMentions(message.text)
    const plan = await planFromMessage({ text, investigationId, authorName: message.authorName, attachments: message.attachments }, user)
    const { resolvePlan } = await import('./ai-actions')
    const actions = await resolvePlan(plan, { investigationId, authorDiscordId: message.authorDiscordId, attachments: message.attachments })
    // Weder Eintrag noch Änderung erkannt: lieber den Originaltext anbieten als nichts.
    if (!plan.content && !hasChanges(actions)) return { title: fallbackTitle, content: message.text.slice(0, 4000), missing: [], note: null, actions }
    return { title: plan.title || fallbackTitle, content: plan.content, missing: plan.missing, note: null, actions }
  } catch (error) {
    if (!(error instanceof AiError)) console.error('[AI] Vorschlag aus Discord-Nachricht fehlgeschlagen:', error)
    const reason = error instanceof AiError ? error.message : 'Die KI konnte keinen Vorschlag erstellen.'
    return { title: fallbackTitle, content: message.text.slice(0, 4000), missing: [], note: `Originaltext – ${reason}`, actions: onlyFiles }
  }
}

/** Eintrag aus der Nachricht anlegen oder – falls schon als Rohtext übernommen – ersetzen. */
async function saveThreadEntry(message: ThreadMessageForAi, investigationId: string, suggestion: Formulated, user: CurrentUser) {
  const participants = (suggestion.actions.participants ?? []).map((agent) => ({ agentId: agent.id, name: agent.name, badgeNumber: agent.badgeNumber, rank: agent.rank }))
  const data = { kind: suggestion.actions.entryKind, title: suggestion.title, content: suggestion.content, participants }
  try {
    const entry = await prisma.investigationEntry.create({
      data: { ...data, investigationId, occurredAt: message.timestamp, createdById: user.id, discordMessageId: message.id },
      select: { id: true },
    })
    return entry.id
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error
    const existing = await prisma.investigationEntry.findUnique({ where: { discordMessageId: message.id }, select: { id: true, investigationId: true } })
    if (existing?.investigationId !== investigationId) throw error
    await prisma.investigationEntry.update({ where: { id: existing.id }, data, select: { id: true } })
    return existing.id
  }
}

/**
 * Nachricht im Akten-Beitrag: die KI formuliert sie aus und trägt sie sofort
 * in die Chronologie ein. Nur erkannte Änderungen an der Akte kommen als
 * Vorschlag. `false` = KI aus, der Aufrufer übernimmt die Nachricht wie bisher roh.
 */
export async function proposeThreadEntry(message: ThreadMessageForAi, investigationId: string, user: CurrentUser) {
  if (!await isAiEnabled()) return false
  if (await prisma.aiProposal.findUnique({ where: { sourceMessageId: message.id }, select: { id: true } })) return true

  const suggestion = await formulate(message, investigationId, user)
  const changes = hasChanges(suggestion.actions)
  // Anhänge werden gleich mit dem Eintrag übernommen, nicht erst beim Klick.
  const pendingActions: ProposalActions = { ...suggestion.actions, attachments: { images: 0, videos: 0 } }
  let proposalId: string
  try {
    // Erst den Merker anlegen: so kann dieselbe Nachricht nie doppelt eingetragen werden.
    const proposal = await prisma.aiProposal.create({
      data: {
        investigationId, channelId: message.channelId, requesterDiscordId: message.authorDiscordId, sourceMessageId: message.id,
        title: suggestion.title, content: '', occurredAt: message.timestamp, actions: pendingActions,
        status: changes ? 'PENDING' : 'ACCEPTED', decidedAt: changes ? null : new Date(),
      },
      select: { id: true },
    })
    proposalId = proposal.id
  } catch (error) {
    if (isUniqueConstraintError(error)) return true // gleichzeitig schon verarbeitet
    throw error
  }

  let entryId: string | null = null
  try {
    if (suggestion.content) entryId = await saveThreadEntry(message, investigationId, suggestion, user)
  } catch (error) {
    // Merker wieder entfernen, damit ein erneuter Versuch möglich ist.
    await prisma.aiProposal.delete({ where: { id: proposalId } }).catch(() => undefined)
    throw error
  }
  const files = await importSourceAttachments({ investigationId, channelId: message.channelId, sourceMessageId: message.id }, entryId, user.id)
  const investigation = await prisma.investigation.update({ where: { id: investigationId }, data: { updatedAt: new Date() }, select: { caseNumber: true } })
  if (entryId) {
    await createAuditLog({
      action: 'INVESTIGATION_ENTRY_CREATED',
      userId: user.id,
      details: `Akte ${investigation.caseNumber}: KI-Eintrag „${suggestion.title}“ aus Discord angelegt${files?.images ? ` · ${files.images} Bilder` : ''}${files?.videos ? ` · ${files.videos} Videos` : ''}`,
    })
  }
  await react(message.channelId, message.id, files?.failed.length ? '⚠️' : '✅')

  if (!changes) return true
  const posted = await postChannelMessage(message.channelId, {
    ...aiProposalMessage({
      id: proposalId, requesterDiscordId: message.authorDiscordId, title: suggestion.title, content: '', missing: suggestion.missing,
      note: [entryId ? `Eintrag „${suggestion.title}“ steht bereits in der Chronologie – hier geht es nur um die Änderungen an der Akte.` : '', suggestion.note ?? ''].filter(Boolean).join(' · ') || null,
      actions: pendingActions,
    }),
    message_reference: { message_id: message.id, fail_if_not_exists: false },
  })
  await prisma.aiProposal.update({ where: { id: proposalId }, data: { messageId: posted.id }, select: { id: true } })
  return true
}

/**
 * Die Ursprungsnachricht wurde bearbeitet: neu formulieren, den KI-Eintrag
 * nachziehen und einen offenen Änderungsvorschlag aktualisieren.
 * `true` = die Nachricht gehört zur KI und ist damit erledigt; ein KI-Eintrag
 * wird nie mit dem Rohtext überschrieben.
 */
export async function refreshThreadProposal(message: ThreadMessageForAi) {
  const proposal = await prisma.aiProposal.findUnique({
    where: { sourceMessageId: message.id },
    select: { id: true, status: true, investigationId: true, messageId: true, channelId: true, content: true },
  })
  if (!proposal) return false
  const user = await managerFor(message.authorDiscordId)
  if (!user) return true

  // Neuer Ablauf: der Eintrag steht schon (Vorschlag ohne eigenen Text) → Eintrag aktualisieren.
  if (!proposal.content) {
    if (!await isAiEnabled()) return false
    const suggestion = await formulate(message, proposal.investigationId, user)
    const entry = await prisma.investigationEntry.findUnique({ where: { discordMessageId: message.id }, select: { id: true, investigationId: true } })
    if (entry?.investigationId === proposal.investigationId && suggestion.content) {
      await prisma.investigationEntry.update({
        where: { id: entry.id },
        data: { title: suggestion.title, content: suggestion.content, kind: suggestion.actions.entryKind },
        select: { id: true },
      })
    }
    if (proposal.status !== 'PENDING' || !proposal.messageId) return true
    const pendingActions: ProposalActions = { ...suggestion.actions, attachments: { images: 0, videos: 0 } }
    const updated = await prisma.aiProposal.updateMany({ where: { id: proposal.id, status: 'PENDING' }, data: { title: suggestion.title, actions: pendingActions } })
    if (!updated.count) return true
    await discordFetch(`/channels/${proposal.channelId}/messages/${proposal.messageId}`, {
      method: 'PATCH',
      body: JSON.stringify(aiProposalMessage({ id: proposal.id, requesterDiscordId: message.authorDiscordId, title: suggestion.title, content: '', missing: suggestion.missing, actions: pendingActions })),
    }).catch((error) => console.warn('[AI] Vorschlag konnte nicht aktualisiert werden:', error))
    return true
  }

  // Alter Ablauf (Vorschlag mit Eintragstext, vor der Umstellung entstanden).
  if (proposal.status !== 'PENDING' || !proposal.messageId) return true
  const suggestion = await formulate(message, proposal.investigationId, user)
  const updated = await prisma.aiProposal.updateMany({
    where: { id: proposal.id, status: 'PENDING' },
    data: { title: suggestion.title, content: suggestion.content, actions: suggestion.actions },
  })
  if (!updated.count) return true
  await discordFetch(`/channels/${proposal.channelId}/messages/${proposal.messageId}`, {
    method: 'PATCH',
    body: JSON.stringify(aiProposalMessage({ id: proposal.id, requesterDiscordId: message.authorDiscordId, ...suggestion })),
  }).catch((error) => console.warn('[AI] Vorschlag konnte nicht aktualisiert werden:', error))
  return true
}

/** Nur der Verfasser entscheidet über den eigenen Vorschlag – alles geschieht ja in seinem Namen. */
async function decider(proposal: { requesterDiscordId: string }, discordId: string | null): Promise<{ user: CurrentUser } | { error: string }> {
  const user = await managerFor(discordId)
  if (!user) return { error: 'Ihr Discord-Konto hat keine Berechtigung zur Aktenbearbeitung.' }
  if (discordId !== proposal.requesterDiscordId) return { error: `Nur <@${proposal.requesterDiscordId}> kann diesen Vorschlag übernehmen oder verwerfen.` }
  return { user }
}

/** Anhänge der Ursprungsnachricht übernehmen. Die Nachricht wird frisch geladen, weil Discords Datei-Links ablaufen. */
async function importSourceAttachments(proposal: { investigationId: string; channelId: string; sourceMessageId: string | null }, entryId: string | null, userId: string) {
  if (!proposal.sourceMessageId) return null
  const { importMessageAttachments } = await import('../investigations/investigation-forum-inbound')
  const message = await discordFetch<Parameters<typeof importMessageAttachments>[1]>(`/channels/${proposal.channelId}/messages/${proposal.sourceMessageId}`)
    .catch((error) => {
      console.warn('[AI] Ursprungsnachricht für Anhänge nicht abrufbar:', error)
      return null
    })
  if (!message?.attachments?.length) return null
  return importMessageAttachments(proposal.investigationId, message, entryId, userId)
}

/** Knopf „Übernehmen“: Eintrag, Änderungen und Anhänge im Namen des Verfassers, Vorschlag löschen. */
export async function acceptDiscordAiProposal(proposalId: string, discordId: string | null) {
  const proposal = await prisma.aiProposal.findUnique({
    where: { id: proposalId },
    include: { investigation: { select: { id: true, caseNumber: true, title: true } } },
  })
  if (!proposal || proposal.status !== 'PENDING') return ALREADY_DECIDED
  const check = await decider(proposal, discordId)
  if ('error' in check) return check.error
  const user = check.user
  const actions = readActions(proposal.actions)

  // Erst den Status setzen: so kann ein Doppelklick nichts doppelt anlegen.
  const claimed = await prisma.aiProposal.updateMany({ where: { id: proposalId, status: 'PENDING' }, data: { status: 'ACCEPTED', decidedAt: new Date() } })
  if (!claimed.count) return ALREADY_DECIDED

  let entryId: string | null = null
  if (proposal.content) {
    const participants = (actions.participants ?? []).map((agent) => ({ agentId: agent.id, name: agent.name, badgeNumber: agent.badgeNumber, rank: agent.rank }))
    try {
      const entry = await prisma.investigationEntry.create({
        data: {
          investigationId: proposal.investigationId,
          kind: actions.entryKind,
          title: proposal.title,
          content: proposal.content,
          occurredAt: proposal.occurredAt ?? new Date(),
          participants,
          createdById: user.id,
          // Verknüpft mit der Ursprungsnachricht: kein Doppelimport, kein Rückspiegeln.
          discordMessageId: proposal.sourceMessageId,
        },
        select: { id: true },
      })
      entryId = entry.id
    } catch (error) {
      // Die Ursprungsnachricht wurde schon als Roh-Eintrag übernommen (z. B. als die KI
      // aus war): diesen Eintrag mit dem ausformulierten Vorschlag ersetzen.
      const existing = isUniqueConstraintError(error) && proposal.sourceMessageId
        ? await prisma.investigationEntry.findUnique({ where: { discordMessageId: proposal.sourceMessageId }, select: { id: true, investigationId: true } })
        : null
      if (existing?.investigationId === proposal.investigationId) {
        await prisma.investigationEntry.update({
          where: { id: existing.id },
          data: { kind: actions.entryKind, title: proposal.title, content: proposal.content, participants },
          select: { id: true },
        })
        entryId = existing.id
      } else {
        // Nichts angelegt – Vorschlag wieder freigeben, damit man es erneut versuchen kann.
        await prisma.aiProposal.updateMany({ where: { id: proposalId }, data: { status: 'PENDING', decidedAt: null } })
        throw error
      }
    }
    await createAuditLog({
      action: 'INVESTIGATION_ENTRY_CREATED',
      userId: user.id,
      details: `Akte ${proposal.investigation.caseNumber}: KI-Vorschlag „${proposal.title}“ aus Discord übernommen`,
    })
  }

  // Beim direkten Eintragen sind die Anhänge schon übernommen (Zähler 0).
  const files = actions.attachments.images || actions.attachments.videos ? await importSourceAttachments(proposal, entryId, user.id) : null
  const { applyActions } = await import('./ai-actions')
  const changed = await applyActions(proposal.investigationId, actions, user)
  if (!changed.length) await prisma.investigation.update({ where: { id: proposal.investigationId }, data: { updatedAt: new Date() }, select: { id: true } })

  await deleteMessage(proposal.channelId, proposal.messageId)
  if (proposal.sourceMessageId) {
    // Die Ursprungsnachricht steht schon im Beitrag; ein Haken genügt.
    await react(proposal.channelId, proposal.sourceMessageId, files?.failed.length ? '⚠️' : '✅')
  } else if (entryId) {
    queueDiscordInvestigationEvent({
      type: 'entry',
      investigationId: proposal.investigationId,
      entryId,
      caseNumber: proposal.investigation.caseNumber,
      title: proposal.investigation.title,
      actorName: user.displayName,
    })
  }

  const summary = [
    entryId ? 'Eintrag in der Chronologie' : '',
    files?.images ? `${files.images} Bilder` : '',
    files?.videos ? `${files.videos} Videos` : '',
    ...changed,
  ].filter(Boolean)
  const failed = files?.failed.length ? `\nNicht übernommen: ${files.failed.join(', ')}` : ''
  return `Übernommen: ${summary.join(' · ') || 'nichts zu ändern'}${failed}`
}

/** Knopf „Verwerfen“: Vorschlag löschen, nichts anlegen. */
export async function rejectDiscordAiProposal(proposalId: string, discordId: string | null) {
  const proposal = await prisma.aiProposal.findUnique({ where: { id: proposalId }, select: { status: true, channelId: true, messageId: true, requesterDiscordId: true } })
  if (!proposal || proposal.status !== 'PENDING') return ALREADY_DECIDED
  const check = await decider(proposal, discordId)
  if ('error' in check) return check.error
  const claimed = await prisma.aiProposal.updateMany({ where: { id: proposalId, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } })
  if (!claimed.count) return ALREADY_DECIDED
  await deleteMessage(proposal.channelId, proposal.messageId)
  return 'Vorschlag verworfen – an der Akte wurde nichts geändert.'
}
