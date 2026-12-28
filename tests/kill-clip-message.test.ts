import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { escapeDiscord, killClipMessage, messageVideoUrl, parseKillClipText, type KillClipMessageInput } from '../src/lib/discord/kill-clip-message'
import { countVotes, recentWeeks, sumKillsPerWeek } from '../src/lib/kill-clips/kill-clip-stats'
import { parseDiscordWebhookUrl } from '../src/lib/kill-clips/webhook-url'

const startedAt = new Date('2026-10-25T00:59:46Z')
const s = Math.floor(startedAt.getTime() / 1000)

type Component = { type: number; content?: string; components?: Component[]; items?: { media: { url: string } }[] }
function build(input: Partial<KillClipMessageInput>) {
  const message = killClipMessage({ agentName: 'Agent Perez', badge: '01', startedAt, kills: 1, ...input }, 'clip.mp4')
  const parts = (message.components[0] as Component).components!
  return { message, parts, text: parts.map((part) => part.content ?? '').join('\n') }
}

test('Embed: Container mit Überschrift, Angaben und dem Video', () => {
  const { message, parts, text } = build({ endedAt: new Date('2026-10-25T01:00:30Z'), kills: 2, victims: ['NV | Aki | FIB [865]', 'Max_Muster'] })
  assert.equal(message.flags, 1 << 15)
  assert.deepEqual(message.allowed_mentions, { parse: [] })
  assert.deepEqual(parts.map((part) => part.type), [12, 10, 12, 14, 10])
  assert.equal(parts[2].items![0].media.url, 'attachment://clip.mp4')
  assert.match(text, /^# :fib_clips_01: Kill-Clip · 2 Kills$/m)
  assert.match(text, /^\*\*Agent Perez\*\* \(01\)$/m)
  assert.ok(text.includes(`<t:${s}:D> · <t:${s}:T> – <t:${s + 44}:T> (<t:${s}:R>)`), text)
  // Namen bleiben lesbar, Markdown wird entschärft.
  assert.match(text, /^\*\*Ausgeschaltet:\*\* NV \\\| Aki \\\| FIB \\\[865\\\] · Max\\_Muster/m)
})

test('Ein Kill ohne Namen, mehrere Teile, viele Namen werden gekürzt', () => {
  const single = build({}).text
  assert.match(single, /1 Kill$/m)
  assert.doesNotMatch(single, /Ausgeschaltet| – |Getötet von|Tod/)
  assert.match(build({ kills: 3, part: 2, parts: 3 }).text, /Teil 2\/3/)
  assert.match(build({ kills: 12, victims: Array.from({ length: 12 }, (_, i) => `Spieler${i}`) }).text, /und 2 weitere/)
})

test('Tod-Clips heißen auch so, gemischte Serien nennen beides', () => {
  const death = build({ kills: 0, deaths: 1, killers: ['Max_Muster'] }).text
  assert.match(death, /^# :fib_clips_02: Tod-Clip · 1 Tod$/m)
  assert.match(death, /\*\*Getötet von:\*\* Max\\_Muster/)
  assert.match(build({ kills: 2, deaths: 1 }).text, /^# :fib_clips_01: Kill-Clip · 2 Kills · 1 Tod$/m)
})

test('Aufnahme: Programm, Encoder und Codec, nur wenn die App sie meldet', () => {
  const nvenc = build({ recording: { program: 'FIB Self-Clip', encoder: 'NVIDIA (NVENC)', codec: 'H.264' } }).text
  assert.match(nvenc, /^Aufgenommen mit FIB Self\\-Clip · NVIDIA \\\(NVENC\\\) · H\.264$/m)
  assert.match(build({ recording: { program: 'Medal' } }).text, /Aufgenommen mit Medal$/m)
  assert.doesNotMatch(build({}).text, /Aufgenommen/)
})

test('Erwähnungen in Namen pingen niemanden', () => {
  assert.equal(escapeDiscord('@everyone'), '@\u200beveryone')
})

test('Frühere Textnachrichten werden für den Katalog gelesen', () => {
  const old = [
    '# `🎯` Kill-Clip · 2 Kills · Teil 2/3',
    '`👤` › **Agent Perez** (01)',
    `\`🕒\` › <t:${s}:D> · <t:${s}:T> – <t:${s + 44}:T> (<t:${s}:R>)`,
    '`☠️` › NV \\| Aki \\| FIB \\[865\\] · Max\\_Muster und 2 weitere',
    '`🎥` › Aufgenommen mit FIB Self\\-Clip · NVIDIA \\(NVENC\\) · H.264',
    '-# Je 3 Sekunden vor und nach jedem Kill · automatisch von FIB Desktop',
  ].join('\n')
  assert.deepEqual(parseKillClipText(old), {
    startedAt: new Date(s * 1000),
    endedAt: new Date((s + 44) * 1000),
    kills: 2,
    victims: ['NV | Aki | FIB [865]', 'Max_Muster'],
    part: 2,
    parts: 3,
    recording: 'FIB Self-Clip · NVIDIA (NVENC) · H.264',
  })
  const single = parseKillClipText(`# \`🎯\` Kill-Clip · 1 Kill\n\`👤\` › **A** (1)\n\`🕒\` › <t:${s}:D> · <t:${s}:T> (<t:${s}:R>)`)
  assert.deepEqual([single?.kills, single?.victims, single?.part, single?.recording], [1, [], 1, null])
  assert.equal(single?.endedAt.getTime(), s * 1000)
  assert.equal(parseKillClipText('Schaut euch meinen Kill-Clip an'), null)
})

test('Video-Adresse aus Anhang oder Embed, nur von Discord', () => {
  const url = 'https://cdn.discordapp.com/attachments/1/2/clip.mp4?ex=1'
  assert.equal(messageVideoUrl({ attachments: [{ url }] }), url)
  assert.equal(messageVideoUrl({ attachments: [], components: [{ components: [{}, { items: [{ media: { url } }] }] }] }), url)
  assert.equal(messageVideoUrl({ components: [{ items: [{ media: { url: 'https://boese.example/clip.mp4' } }] }] }), null)
  // Neue Meldungen tragen oben das Banner, das Video kommt danach.
  assert.equal(messageVideoUrl({ components: [{ components: [{ items: [{ media: { url: 'https://nerovfib.de/discord/banners/fib_clips_01.webp?v=1' } }] }, { items: [{ media: { url } }] }] }] }), url)
  assert.equal(messageVideoUrl({}), null)
})

test('Webhook-Adressen: nur Discord, immer neu aufgebaut', () => {
  const token = 'a'.repeat(68)
  const clean = `https://discord.com/api/v10/webhooks/123456789012345678/${token}`
  assert.equal(parseDiscordWebhookUrl(` https://discord.com/api/webhooks/123456789012345678/${token} `), clean)
  assert.equal(parseDiscordWebhookUrl(`https://ptb.discordapp.com/api/v9/webhooks/123456789012345678/${token}`), clean)
  for (const bad of [
    `http://discord.com/api/webhooks/123456789012345678/${token}`,
    `https://discord.com.boese.example/api/webhooks/123456789012345678/${token}`,
    `https://discord.com@boese.example/api/webhooks/123456789012345678/${token}`,
    `https://discord.com/api/webhooks/123456789012345678/${token}/../../users`,
    'https://discord.com/api/webhooks/123',
    '',
  ]) assert.equal(parseDiscordWebhookUrl(bad), null, bad)
})

test('Statistik: Kills je Agent und Woche, Tode zählen nicht als Kill', () => {
  const now = new Date(2026, 11, 27, 15) // Sonntag
  const weeks = recentWeeks(3, now)
  assert.deepEqual(weeks.map((week) => [week.getDate(), week.getDay(), week.getHours()]), [[7, 1, 0], [14, 1, 0], [21, 1, 0]])
  const clip = (agentId: string, day: number, kills: number, deaths = 0) => ({ agentId, startedAt: new Date(2026, 11, day, 12), kills, deaths })
  const sums = sumKillsPerWeek([clip('a', 7, 2), clip('a', 13, 1), clip('a', 21, 4, 1), clip('b', 20, 0, 1), clip('b', 6, 9)], weeks)
  assert.deepEqual(sums.get('a'), { kills: [3, 0, 4], total: 7, deaths: 1 })
  assert.deepEqual(sums.get('b'), { kills: [0, 0, 0], total: 0, deaths: 1 })
})

test('Likes: gezählt je Clip, eigene Stimme erkannt', () => {
  const votes = countVotes([
    { clipId: 'a', userId: 'ich', value: -1 },
    { clipId: 'a', userId: 'x', value: 1 },
    { clipId: 'a', userId: 'y', value: 1 },
    { clipId: 'b', userId: 'x', value: 1 },
  ], 'ich')
  assert.deepEqual(votes.get('a'), { likes: 2, dislikes: 1, myVote: -1 })
  assert.deepEqual(votes.get('b'), { likes: 1, dislikes: 0, myVote: 0 })
  assert.equal(votes.get('c'), undefined)
})

test('Wochen beginnen auch über die Zeitumstellung um Mitternacht', () => {
  const out = execFileSync('npx', ['tsx', '-e', "import('./src/lib/kill-clips/kill-clip-stats.ts').then((m) => console.log((m.recentWeeks ?? m.default.recentWeeks)(3, new Date(2026, 10, 3)).map((d) => d.getDate() + ':' + d.getHours()).join()))"], { env: { ...process.env, TZ: 'Europe/Berlin' }, encoding: 'utf8' })
  assert.equal(out.trim(), '19:0,26:0,2:0')
})
