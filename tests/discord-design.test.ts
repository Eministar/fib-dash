import './fixtures/system-bot-env'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { componentMessage, markdownTitle, textDisplay } from '../src/lib/discord/discord-components'
import { DESIGN_IDS, DESIGNS, designBannerUrl, designEmojiIds, resolveDesignEmojis } from '../src/lib/discord/discord-design'
import { syncDesignEmojis } from '../src/lib/discord/discord-design-emojis'
import { container, error, success, systemContainer } from '../src/lib/system-bot/ui'

const publicDir = path.join(process.cwd(), 'public', 'discord')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? (entry.name === 'generated' ? [] : sources(file)) : /\.tsx?$/.test(entry.name) ? [file] : []
  })
}

test('jedes Motiv hat Banner und Emoji in erlaubter Größe', () => {
  assert.equal(DESIGN_IDS.length, 92)
  for (const id of DESIGN_IDS) {
    assert.ok(existsSync(path.join(publicDir, 'banners', `${id}.webp`)), id)
    // Discord nimmt für Emojis höchstens 256 KiB und 32 Zeichen im Namen.
    assert.ok(statSync(path.join(publicDir, 'emojis', `${id}.png`)).size < 256 * 1024, id)
    assert.ok(id.length <= 32)
  }
  assert.equal(readdirSync(path.join(publicDir, 'banners')).length, 92)
  assert.equal(readdirSync(path.join(publicDir, 'emojis')).length, 92)
})

test('jedes Motiv wird von einem Container benutzt', () => {
  const code = sources(path.join(process.cwd(), 'src'))
    .filter((file) => !/discord-(design|restyle)\.ts$/.test(file))
    .map((file) => readFileSync(file, 'utf8')).join('\n')
  assert.deepEqual(DESIGN_IDS.filter((id) => !code.includes(`'${id}'`)), [])
})

test('Container beider Bots tragen das Banner oben', () => {
  const top = (box: unknown) => (box as { components: Array<{ items?: Array<{ media: { url: string } }> }> }).components[0].items?.[0].media.url
  assert.equal(top(componentMessage('fib_hr_01', [textDisplay('x')]).components[0]), designBannerUrl('fib_hr_01'))
  assert.equal(top(componentMessage(null, [textDisplay('x')]).components[0]), undefined)
  assert.equal(top(container('fib_ticket_01', [])), designBannerUrl('fib_ticket_01'))
  const status = systemContainer('fib_falle_02', 'Bärenfalle', 'aktiv')
  assert.equal(top(status), designBannerUrl('fib_falle_02'))
  assert.match(JSON.stringify(status), /### :fib_falle_02: Bärenfalle/)
  assert.equal(top(success('ok')), designBannerUrl('fib_system_02'))
  assert.equal(top(error('nein')), designBannerUrl('fib_system_01'))
  assert.ok(DESIGNS.fib_hr_01)
})

test('Platzhalter werden je Bot aufgelöst und fallen sonst weg', () => {
  designEmojiIds('system').set('fib_hr_01', '123')
  const title = markdownTitle('fib_hr_01', 'Neueinstellung')
  assert.equal(resolveDesignEmojis(title, 'system'), '# <:fib_hr_01:123> Neueinstellung')
  assert.equal(resolveDesignEmojis(title, 'dashboard'), '# Neueinstellung')
  assert.equal(resolveDesignEmojis(title, null), '# Neueinstellung')
  // Schon aufgelöste Emojis bearbeiteter Nachrichten bleiben unangetastet.
  assert.equal(resolveDesignEmojis('<:fib_hr_01:9> x', null), '<:fib_hr_01:9> x')
  designEmojiIds('system').clear()
})

test('Abgleich lädt nur fehlende Emojis hoch und wartet Rate-Limits ab', async (t) => {
  const uploads: string[] = []
  let limited = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/applications/@me')) return Response.json({ id: '7' })
    assert.match(url, /\/applications\/7\/emojis$/)
    if (init.method === 'GET') return Response.json({ items: DESIGN_IDS.slice(2).map((name) => ({ id: `alt-${name}`, name })) })
    if (!limited) {
      limited = true
      return Response.json({ retry_after: 0.01 }, { status: 429 })
    }
    const body = JSON.parse(String(init.body)) as { name: string; image: string }
    assert.match(body.image, /^data:image\/png;base64,iVBOR/)
    uploads.push(body.name)
    return Response.json({ id: `neu-${body.name}` })
  })
  assert.equal(await syncDesignEmojis('dashboard', 'offline'), 2)
  assert.deepEqual(uploads, DESIGN_IDS.slice(0, 2))
  assert.equal(designEmojiIds('dashboard').size, 92)
  assert.equal(await syncDesignEmojis('dashboard', 'offline'), 0)
  designEmojiIds('dashboard').clear()
})
