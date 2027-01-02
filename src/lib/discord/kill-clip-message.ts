/**
 * Kill-Clip-Nachricht in Discord: bauen (neue Clips) und lesen (Clips aus der Zeit
 * vor dem Katalog). Reine Funktionen, damit sie testbar bleiben. Zeiten als
 * Discord-Zeitstempel: Jeder sieht sie in seiner eigenen Zeitzone.
 */

import { componentMessage, markdownMeta, markdownTitle, mediaGallery, separator, textDisplay } from './discord-components'

export type KillClipMessageInput = {
  agentName: string
  badge: string
  startedAt: Date
  endedAt?: Date | null
  kills: number
  deaths?: number
  /** Namen aus dem Kill-Feed, so wie sie im Spiel stehen. */
  victims?: string[]
  killers?: string[]
  part?: number
  parts?: number
  /** Programm, Encoder und Codec der Originalaufnahme, wie die App sie meldet. */
  recording?: { program: string; encoder?: string; codec?: string }
}

const MAX_NAMES = 10

/** Discord-Markdown in Spielernamen entschärfen („Max_Muster“, „||“ …). */
export function escapeDiscord(text: string) {
  return text.replace(/[\\*_~`|>#[\]()-]/g, (c) => `\\${c}`).replace(/@/g, '@\u200b')
}

function unescapeDiscord(text: string) {
  return text.replace(/\\([\\*_~`|>#[\]()-])/g, '$1').replace(/\u200b/g, '')
}

function unix(date: Date) {
  return Math.floor(date.getTime() / 1000)
}

function count(value: number, one: string, many: string) {
  return `${value} ${value === 1 ? one : many}`
}

function nameList(names: string[] | undefined) {
  const unique = [...new Set((names ?? []).map((name) => name.trim()).filter(Boolean))]
  const more = unique.length > MAX_NAMES ? ` und ${unique.length - MAX_NAMES} weitere` : ''
  return unique.length ? `${unique.slice(0, MAX_NAMES).map(escapeDiscord).join(' · ')}${more}` : ''
}

export function recordingLabel(recording: KillClipMessageInput['recording']) {
  return recording ? [recording.program, recording.encoder, recording.codec].filter(Boolean).join(' · ') : ''
}

/** Fertige Nachricht; `filename` ist das im selben Request hochgeladene Video. */
export function killClipMessage(input: KillClipMessageInput, filename: string) {
  const start = unix(input.startedAt)
  const end = input.endedAt ? unix(input.endedAt) : start
  const deaths = input.deaths ?? 0
  const facts = [
    input.kills ? count(input.kills, 'Kill', 'Kills') : '',
    deaths ? count(deaths, 'Tod', 'Tode') : '',
    (input.parts ?? 1) > 1 ? `Teil ${input.part ?? 1}/${input.parts}` : '',
  ].filter(Boolean).join(' · ')
  const design = input.kills ? 'fib_clips_01' : 'fib_clips_02'
  const title = markdownTitle(design, `${input.kills ? 'Kill' : 'Tod'}-Clip · ${facts}`)
  const time = end - start >= 1 ? `<t:${start}:D> · <t:${start}:T> – <t:${end}:T>` : `<t:${start}:D> · <t:${start}:T>`
  const victims = nameList(input.victims)
  const killers = nameList(input.killers)
  const recording = recordingLabel(input.recording)

  // Bewusst ohne Banner: Clips kommen in schneller Folge, das Video steht im Vordergrund.
  return componentMessage(null, [
    textDisplay([
      title,
      `**${escapeDiscord(input.agentName)}** (${escapeDiscord(input.badge)})`,
      `${time} (<t:${start}:R>)`,
      victims && `**Ausgeschaltet:** ${victims}`,
      killers && `**Getötet von:** ${killers}`,
    ].filter(Boolean).join('\n')),
    mediaGallery([`attachment://${filename}`]),
    separator(),
    textDisplay([
      recording && `Aufgenommen mit ${escapeDiscord(recording)}`,
      markdownMeta(['Automatisch von FIB Desktop']),
    ].filter(Boolean).join('\n')),
  ])
}

export type ParsedKillClip = {
  startedAt: Date
  endedAt: Date
  kills: number
  victims: string[]
  part: number
  parts: number
  recording: string | null
}

/** Liest die frühere reine Textnachricht; `null`, wenn es kein Kill-Clip ist. */
export function parseKillClipText(content: string): ParsedKillClip | null {
  const title = content.match(/^# `🎯` Kill-Clip · (\d+) Kills?(?: · Teil (\d+)\/(\d+))?\s*$/m)
  const time = content.match(/^`🕒` › <t:(\d+):D> · <t:\d+:T>(?: – <t:(\d+):T>)?/m)
  if (!title || !time) return null
  const victims = content.match(/^`☠️` › (.+)$/m)?.[1].replace(/ und \d+ weitere$/, '') ?? ''
  const recording = content.match(/^`🎥` › Aufgenommen mit (.+)$/m)?.[1]
  return {
    startedAt: new Date(Number(time[1]) * 1000),
    endedAt: new Date(Number(time[2] ?? time[1]) * 1000),
    kills: Number(title[1]),
    victims: victims ? victims.split(' · ').map(unescapeDiscord) : [],
    part: Number(title[2] ?? 1),
    parts: Number(title[3] ?? 1),
    recording: recording ? unescapeDiscord(recording) : null,
  }
}

type MessageMedia = {
  attachments?: { url: string }[]
  components?: { items?: { media?: { url?: string } }[]; components?: MessageMedia['components'] }[]
}

/** Wer den Webhook besitzt, kann die Nachricht ändern: nur Discords eigene Dateien ausliefern. */
function isDiscordFile(url: string) {
  if (!URL.canParse(url)) return false
  const { protocol, hostname } = new URL(url)
  return protocol === 'https:' && ['cdn.discordapp.com', 'media.discordapp.net'].includes(hostname)
}

/** Adresse des Videos in einer Nachricht. Bei Embeds steckt sie in der Mediengalerie, nach dem Banner. */
export function messageVideoUrl(message: MessageMedia): string | null {
  const inComponents = (components: MessageMedia['components']): string | undefined => {
    for (const component of components ?? []) {
      const url = component.items?.[0]?.media?.url
      const found = url && isDiscordFile(url) ? url : inComponents(component.components)
      if (found) return found
    }
  }
  const url = message.attachments?.[0]?.url ?? inComponents(message.components)
  return url && isDiscordFile(url) ? url : null
}
