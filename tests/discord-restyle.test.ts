import { test } from 'node:test'
import assert from 'node:assert/strict'
import { designBannerUrl } from '../src/lib/discord/discord-design'
import { designForMessage, restyleComponents, restyleDiscordText } from '../src/lib/discord/discord-restyle'

test('frühere Emojis verschwinden aus Titeln, Zeilen, Listen und Kleintext', () => {
  assert.equal(restyleDiscordText([
    '# `📝` Abmeldung · Agent Bearchen',
    '`👤` › <@123456789012345678> · `🪪` › `[101]` · `🎖️` › <@&223456789012345678>',
    '> `🏁` › Rückkehr morgen',
    '### `🟢` › Aktuell im Dienst',
    '-# 🗂️ Einsatzakte `ERM-1`',
    '`01`  `👤` › **Max**  ·  `⏱️` › `2 Std.`',
    '`☠️` › Aki · Max',
  ].join('\n')), [
    '# Abmeldung · Agent Bearchen',
    '<@123456789012345678> · `[101]` · <@&223456789012345678>',
    '> Rückkehr morgen',
    '### Aktuell im Dienst',
    '-# Einsatzakte `ERM-1`',
    '`01`  **Max**  ·  `2 Std.`',
    '**Ausgeschaltet:** Aki · Max',
  ].join('\n'))
})

test('Code-Blöcke, Fließtext und normale Werte bleiben unverändert', () => {
  for (const text of ['```\n📝 bleibt\n```', 'Guten Tag, bitte prüfen.', '### Ohne Emoji', '`01` › Text', '3 Akten', '#1 Punkt', '-# © Firma'.replace('© ', '')]) {
    assert.equal(restyleDiscordText(text), text)
  }
})

test('das Motiv wird am Titel erkannt, Unbekanntes bleibt ohne Banner', () => {
  assert.equal(designForMessage('# `✅` Neueinstellung · Max'), 'fib_hr_01')
  assert.equal(designForMessage('# `🔼` Beförderung · Max\n-# Erfasst von X'), 'fib_hr_02')
  assert.equal(designForMessage('# `📝` Rufname · Max\n-# Erfasst von X'), 'fib_hr_07')
  assert.equal(designForMessage('# `📝` Ihr Arbeitsvertrag'), 'fib_vertrag_01')
  assert.equal(designForMessage('# Fall Vagos\n-# 🗂️ Einsatzakte `ERM-1` · angelegt'), 'fib_akten_01')
  assert.equal(designForMessage('# `❌` Discord-Login fehlgeschlagen\n-# Fehler · Quelle: `auth`'), 'fib_system_01')
  assert.equal(designForMessage('<@1>\n## ⚠️ Auffällige Lagerentnahme'), 'fib_lager_01')
  assert.equal(designForMessage('`⏹️` › **Max** wurde nach `1 Std.` automatisch ausgestempelt'), 'fib_dienst_05')
  assert.equal(designForMessage('# Irgendetwas'), null)
  assert.equal(designForMessage('> Fortsetzung'), null)
})

test('Container bekommt Banner und Emoji genau einmal, Anhänge und Buttons bleiben', () => {
  const video = { type: 12, items: [{ media: { url: 'https://cdn.discordapp.com/a.mp4' } }] }
  const row = { type: 1, components: [{ type: 2, label: '## bleibt' }] }
  const tree = [{ type: 17, accent_color: 5, components: [{ type: 10, content: '# `🎯` Kill-Clip · 1 Kill\n`👤` › **A**' }, video, row] }]
  const result = restyleComponents(tree) as Array<{ accent_color: number; components: Array<Record<string, unknown>> }>
  const [banner, title, ...rest] = result[0].components
  assert.equal(result[0].accent_color, 5)
  assert.equal((banner.items as Array<{ media: { url: string } }>)[0].media.url, designBannerUrl('fib_clips_01'))
  assert.equal(title.content, '# :fib_clips_01: Kill-Clip · 1 Kill\n**A**')
  assert.deepEqual(rest, [video, row])
  assert.equal(restyleComponents(result), null)
  assert.equal(restyleComponents([{ type: 17, components: [{ type: 10, content: 'Text' }] }]), null)
})
