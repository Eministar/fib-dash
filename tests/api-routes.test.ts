import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { buildCategoryDocs, buildGuide, schemaToType } from '../src/lib/core/api-docs'
import { API_ROUTES, buildOpenApiSpec, CATEGORIES, ENDPOINTS } from '../src/lib/core/openapi-spec'
import { PERMISSIONS } from '../src/lib/permissions'

test('Routenkatalog entspricht den Dateien unter src/app/api', () => {
  const script = "import('./scripts/generate-api-routes.mjs').then((m) => console.log(JSON.stringify(m.collectApiRoutes())))"
  const actual = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', maxBuffer: 50_000_000 }))
  assert.ok(isDeepStrictEqual(API_ROUTES, actual), 'Katalog veraltet: npm run api:routes ausführen')
})

test('OpenAPI enthält jede Route genau einmal unter der öffentlichen Adresse', () => {
  const spec = buildOpenApiSpec('https://example.test')
  assert.equal(spec.servers[0].url, 'https://example.test/api')
  const operations = Object.values(spec.paths).flatMap((path) => Object.values(path)) as { operationId: string }[]
  assert.equal(operations.length, API_ROUTES.length)
  assert.equal(new Set(operations.map((o) => o.operationId)).size, operations.length)
})

test('Genannte Rechte existieren', () => {
  const known = new Set<string>(PERMISSIONS)
  const unknown = ENDPOINTS.flatMap((e) => e.permissions).filter((scope) => !known.has(scope))
  assert.deepEqual([...new Set(unknown)], [])
})

test('Anleitung nennt jeden Endpunkt und enthält keine Lücken', () => {
  const guide = buildGuide('https://example.test')
  for (const route of API_ROUTES) assert.ok(guide.includes(`\`${route.method} ${route.path}\``), `${route.method} ${route.path}`)
  for (const category of CATEGORIES) {
    const docs = buildCategoryDocs('https://example.test', category, ENDPOINTS.filter((e) => e.category === category))
    assert.ok(!/undefined|\[object Object\]/.test(docs), category)
  }
})

test('Schema wird als TypeScript-Typ geschrieben', () => {
  const type = schemaToType({
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' }, tags: { type: 'array', items: { type: 'string', enum: ['A', 'B'] } }, at: { type: ['string', 'null'], format: 'date-time' } },
  })
  assert.equal(type, '{\n  id: string\n  tags?: ("A" | "B")[]\n  at?: string | null // ISO 8601\n}')
})
