// Liest alle API-Routen aus src/app/api und leitet Rechte, Eingaben, Antworten und
// Fehler aus dem Code ab. Das Ergebnis speist OpenAPI, Markdown-Doku und llms.txt.
//
//   npm run api:routes
//
// tests/api-routes.test.ts schlägt fehl, sobald der Katalog veraltet ist.
import { readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const apiDir = path.join(root, 'src/app/api')
export const CATALOG_FILE = path.join(root, 'src/lib/core/api-routes.generated.json')

// Browser-Anmeldung, Ersteinrichtung und die Beschreibung selbst sind keine Schnittstelle für Partner.
const INTERNAL = new Set(['auth', 'setup', 'runtime-events', 'v1', '[...path]'])
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
const PERMISSION = /^[a-z][a-z-]*:[a-z-]+$/
const MAX_DEPTH = 7

const slash = (file) => file.replaceAll('\\', '/')

function routeFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return routeFiles(full)
    return entry.name === 'route.ts' ? [full] : []
  })
}

function createProgram(files) {
  const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile)
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
  return ts.createProgram(files, { ...options, noEmit: true, incremental: false })
}

export function collectApiRoutes() {
  const files = routeFiles(apiDir).filter((file) => !INTERNAL.has(path.relative(apiDir, file).split(path.sep)[0]))
  const program = createProgram(files)
  const checker = program.getTypeChecker()

  const walk = (node, visit) => {
    visit(node)
    ts.forEachChild(node, (child) => walk(child, visit))
  }

  // ---- Typ → JSON Schema ------------------------------------------------

  function typeSchema(type, node, depth = 0, seen = []) {
    const F = ts.TypeFlags
    if (type.flags & (F.Any | F.Unknown | F.Never | F.TypeParameter)) return {}
    if (type.flags & F.Null) return { type: 'null' }
    if (type.flags & (F.Undefined | F.Void)) return {}
    if (type.isStringLiteral() || type.isNumberLiteral()) {
      return { type: type.isStringLiteral() ? 'string' : 'number', enum: [type.value] }
    }
    if (type.flags & F.BooleanLiteral) return { type: 'boolean', enum: [checker.typeToString(type) === 'true'] }
    if (type.flags & F.StringLike) return { type: 'string' }
    if (type.flags & F.NumberLike) return { type: 'number' }
    if (type.flags & F.BigIntLike) return { type: 'string' }
    if (type.isUnion()) return unionSchema(type, node, depth, seen)

    const name = type.symbol?.name
    // Freie JSON-Spalten haben keinen festen Aufbau.
    if (/^(Input)?Json(Value|Object|Array)$/.test(type.aliasSymbol?.name ?? name ?? '')) return {}
    if (name === 'Date') return { type: 'string', format: 'date-time' }
    if (name === 'Decimal') return { type: 'string' }
    if (name === 'File' || name === 'Blob') return { type: 'string', format: 'binary' }
    if (type.isIntersection()) {
      const arrays = type.types.filter((part) => checker.isArrayType(part))
      if (arrays.length) return typeSchema(arrays.at(-1), node, depth, seen)
    }
    if (checker.isTupleType(type) || checker.isArrayType(type)) {
      const [item] = checker.getTypeArguments(type)
      return { type: 'array', ...(item ? { items: typeSchema(item, node, depth + 1, seen) } : {}) }
    }
    if (type.getCallSignatures().length > 0) return {}
    if (depth >= MAX_DEPTH || seen.includes(type)) return { type: 'object' }

    const properties = {}
    const required = []
    const entries = checker.getPropertiesOfType(type).filter((prop) => !prop.name.startsWith('__'))
    for (const prop of entries) {
      const propType = checker.getTypeOfSymbolAtLocation(prop, node)
      if (propType.getCallSignatures().length > 0) continue
      const optional = Boolean(prop.flags & ts.SymbolFlags.Optional)
      properties[prop.name] = typeSchema(propType, node, depth + 1, [...seen, type])
      if (!optional && !(propType.flags & F.Undefined)) required.push(prop.name)
    }
    if (entries.every((prop) => prop.name === 'length' || !(prop.name in properties)) && 'length' in properties) {
      const item = checker.getIndexTypeOfType(type, ts.IndexKind.Number)
      return { type: 'array', ...(item ? { items: typeSchema(item, node, depth + 1, [...seen, type]) } : {}) }
    }
    const index = checker.getIndexTypeOfType(type, ts.IndexKind.String)
    return {
      type: 'object',
      ...(entries.length ? { properties } : {}),
      ...(required.length ? { required } : {}),
      ...(index && !(index.flags & (F.Any | F.Unknown)) ? { additionalProperties: typeSchema(index, node, depth + 1, [...seen, type]) } : {}),
    }
  }

  function unionSchema(type, node, depth, seen) {
    const parts = type.types.filter((t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)))
    return mergeSchemas(parts.map((t) => typeSchema(t, node, depth, seen)))
  }

  function mergeSchemas(input) {
    const unique = [...new Map(input.map((s) => [JSON.stringify(s), s])).values()]
    if (unique.some((s) => Object.keys(s).length === 0)) return {}
    const nullable = unique.some((s) => s.type === 'null')
    let rest = unique.filter((s) => s.type !== 'null')
    // Literale desselben Typs zu einem enum zusammenfassen, true|false ist einfach boolean.
    for (const kind of ['string', 'number', 'boolean']) {
      const literals = rest.filter((s) => s.type === kind && s.enum)
      if (literals.length < 2) continue
      const values = [...new Set(literals.flatMap((s) => s.enum))].sort()
      rest = [...rest.filter((s) => !literals.includes(s)), kind === 'boolean' ? { type: kind } : { type: kind, enum: values }]
    }
    if (rest.length === 0) return nullable ? { type: 'null' } : {}
    if (rest.length === 1) {
      const [only] = rest
      if (!nullable) return only
      if (typeof only.type !== 'string') return { anyOf: [only, { type: 'null' }] }
      return { ...only, type: [only.type, 'null'], ...(only.enum ? { enum: [...only.enum, null] } : {}) }
    }
    return { anyOf: nullable ? [...rest, { type: 'null' }] : rest }
  }

  // ---- Auswertung eines Handlers ----------------------------------------

  const calleeName = (call) =>
    ts.isIdentifier(call.expression) ? call.expression.text
      : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : ''

  function declarationOf(call) {
    let symbol = checker.getSymbolAtLocation(call.expression)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    const declaration = symbol?.declarations?.[0]
    if (!declaration || !slash(declaration.getSourceFile().fileName).includes('/src/')) return null
    if (ts.isFunctionDeclaration(declaration) && declaration.body) return declaration
    const init = ts.isVariableDeclaration(declaration) ? declaration.initializer : null
    return init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init : null
  }

  function permissionsIn(node) {
    const found = new Set()
    walk(node, (child) => {
      if (ts.isStringLiteral(child) && PERMISSION.test(child.text)) found.add(child.text)
      if (ts.isIdentifier(child) && /^[A-Z_]+$/.test(child.text)) {
        walkTypeLiterals(checker.getTypeAtLocation(child), (value) => { if (PERMISSION.test(value)) found.add(value) })
      }
    })
    return [...found]
  }

  function walkTypeLiterals(type, visit) {
    if (type.isStringLiteral()) visit(type.value)
    else if (type.isUnion()) type.types.forEach((t) => walkTypeLiterals(t, visit))
    else if (checker.isArrayType(type) || checker.isTupleType(type)) checker.getTypeArguments(type).forEach((t) => walkTypeLiterals(t, visit))
  }

  /** Folgt Hilfsfunktionen, falls der Handler den Zugriff nicht selbst prüft. */
  function access(handler, depth = 0) {
    const calls = []
    walk(handler, (node) => { if (ts.isCallExpression(node)) calls.push(node) })
    const guard = calls.find((call) => /^(require[A-Z]|getCurrent(User|Auth)$|getConfidentialUser$)/.test(calleeName(call)))
    if (!guard) {
      for (const helper of depth < 2 ? calls.map(declarationOf).filter(Boolean) : []) {
        const nested = access(helper, depth + 1)
        if (nested.auth === 'token') return nested
      }
      return { auth: 'none', permissions: [] }
    }
    let permissions = guard.arguments.flatMap(permissionsIn)
    if (!permissions.length) {
      const helper = declarationOf(guard)
      if (helper && !slash(helper.getSourceFile().fileName).endsWith('/lib/auth.ts')) permissions = permissionsIn(helper.body)
    }
    if (!permissions.length) {
      // if (!hasPermission(user, 'x')) return forbidden()
      const check = calls.find((call) => /^has(Any)?Permission$/.test(calleeName(call)) && ts.isPrefixUnaryExpression(call.parent))
      if (check) permissions = permissionsIn(check)
    }
    return { auth: 'token', permissions: [...new Set(permissions)] }
  }

  const unwrap = (node) => {
    while (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression
    return node
  }

  const isJsonRead = (node) => {
    let found = false
    walk(node, (child) => {
      if (ts.isCallExpression(child) && calleeName(child) === 'json' && /^req(uest)?$/.test(child.expression.expression?.getText() ?? '')) found = true
    })
    return found
  }

  function zodInput(node) {
    const type = checker.getTypeAtLocation(node)
    const input = type.getProperty('_input')
    return input && type.getProperty('safeParse') ? typeSchema(checker.getTypeOfSymbolAtLocation(input, node), node) : null
  }

  /** Eingabe aus Zod, Cast oder (ohne beides) aus den benutzten Feldern. `names` sind Variablen mit dem Body. */
  function bodySchema(fn, names = new Set(), depth = 0) {
    const schemas = []
    const fields = new Map()
    const locals = new Map()
    let readsBody = names.size > 0
    const holdsBody = (node) => {
      const inner = unwrap(node)
      return (ts.isIdentifier(inner) && names.has(inner.text)) || isJsonRead(inner)
    }
    const addField = (name, schema = {}) => {
      if (!fields.has(name) || !Object.keys(fields.get(name)).length) fields.set(name, schema)
    }

    walk(fn, (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer && holdsBody(node.initializer) && !isSafeParse(node.initializer)) {
        readsBody = true
        if (ts.isIdentifier(node.name)) {
          names.add(node.name.text)
          const declared = checker.getTypeAtLocation(node.name)
          if (checker.getPropertiesOfType(declared).length && !(declared.flags & ts.TypeFlags.Any)) schemas.push(typeSchema(declared, node))
        } else if (ts.isObjectBindingPattern(node.name)) {
          for (const element of node.name.elements) {
            const field = (element.propertyName ?? element.name).getText()
            addField(field)
            locals.set(element.name.getText(), field)
          }
        }
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && isJsonRead(node.right)) {
        readsBody = true
        names.add(node.left.text)
      }
    })

    walk(fn, (node) => {
      if (ts.isCallExpression(node)) {
        if (isSafeParse(node) && node.arguments[0] && holdsBody(node.arguments[0])) {
          const schema = zodInput(node.expression.expression)
          if (schema) schemas.unshift(schema)
        } else if (depth < 2) {
          node.arguments.forEach((argument, index) => {
            if (!holdsBody(argument)) return
            const helper = declarationOf(node)
            const parameter = helper?.parameters[index]
            if (parameter && ts.isIdentifier(parameter.name)) {
              const nested = bodySchema(helper, new Set([parameter.name.text]), depth + 1)
              for (const [name, schema] of Object.entries(nested?.properties ?? {})) addField(name, schema)
            }
          })
        }
      }
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(unwrap(node.expression)) && names.has(unwrap(node.expression).text)) {
        if (!(ts.isCallExpression(node.parent) && node.parent.expression === node)) addField(node.name.text, usedAs(node))
      }
      if (ts.isIdentifier(node) && locals.has(node.text)) addField(locals.get(node.text), usedAs(node))
    })

    const named = schemas.filter((schema) => schema.properties || schema.anyOf || schema.items)
    if (named.length) return named[0]
    if (fields.size) return { type: 'object', properties: Object.fromEntries(fields) }
    return readsBody && depth === 0 ? { type: 'object' } : null
  }

  function isSafeParse(node) {
    const inner = unwrap(node)
    return ts.isCallExpression(inner) && /^(safeParse|parse)(Async)?$/.test(calleeName(inner)) && ts.isPropertyAccessExpression(inner.expression)
  }

  /** Typ eines ungeprüften Felds aus `typeof body.x === 'string'`, `String(body.x)` usw. */
  function usedAs(node) {
    const parent = node.parent
    if (ts.isTypeOfExpression(parent) && ts.isBinaryExpression(parent.parent) && ts.isStringLiteral(parent.parent.right)) {
      const { text } = parent.parent.right
      if (['string', 'number', 'boolean'].includes(text)) return { type: text }
    }
    if (ts.isCallExpression(parent)) {
      const callee = parent.expression.getText()
      if (callee === 'String') return { type: 'string' }
      if (callee === 'Number') return { type: 'number' }
      if (callee === 'Boolean') return { type: 'boolean' }
      if (callee === 'Array.isArray') return { type: 'array' }
      if (callee === 'Date') return { type: 'string', format: 'date-time' }
      // isStatus(body.x) nennt den Typ selbst, cleanText(body.x) liefert ihn zurück.
      const signature = checker.getResolvedSignature(parent)
      const predicate = signature && checker.getTypePredicateOfSignature(signature)
      const schema = typeSchema(predicate?.type ?? signature?.getReturnType() ?? checker.getAnyType(), node)
      if ([schema.type].flat().includes('string') && !schema.format) return schema
    }
    if (ts.isNewExpression(parent) && parent.expression.getText() === 'Date') return { type: 'string', format: 'date-time' }
    return {}
  }

  /** Ungeprüfte Felder heißen fast immer wie das Feld der Antwort; Ids sind immer Strings. */
  function completeFields(body, response) {
    if (!body?.properties) return body
    const sources = [response, ...Object.values(response?.properties ?? {})].map((schema) => schema?.properties ?? {})
    const properties = Object.fromEntries(Object.entries(body.properties).map(([name, schema]) => {
      if (Object.keys(schema).length) return [name, schema]
      if (/Ids$/.test(name)) return [name, { type: 'array', items: { type: 'string' } }]
      if (/Id$/.test(name)) return [name, { type: 'string' }]
      const match = sources.map((source) => source[name]).find((candidate) => candidate?.type && !candidate.properties && !candidate.items)
      return [name, match ?? schema]
    }))
    return { ...body, properties }
  }

  function queryParams(handler) {
    const names = new Set()
    walk(handler, (node) => {
      if (!ts.isCallExpression(node) || !['get', 'getAll', 'has'].includes(calleeName(node))) return
      const [argument] = node.arguments
      const target = node.expression.expression
      if (argument && ts.isStringLiteral(argument) && checker.getTypeAtLocation(target).symbol?.name === 'URLSearchParams') names.add(argument.text)
    })
    return [...names]
  }

  function formFields(handler) {
    const names = new Set()
    walk(handler, (node) => {
      if (!ts.isCallExpression(node) || !['get', 'getAll'].includes(calleeName(node)) || !node.arguments[0]) return
      const target = checker.getTypeAtLocation(node.expression.expression).symbol?.name
      if (target === 'FormData' && ts.isStringLiteral(node.arguments[0])) names.add(node.arguments[0].text)
    })
    return [...names]
  }

  function responses(handler) {
    const schemas = []
    const errors = {}
    let status = 200
    walk(handler, (node) => {
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return
      const name = node.expression.text
      const [first, second] = node.arguments
      if (name === 'success' && first) {
        schemas.push(typeSchema(checker.getTypeAtLocation(first), first))
        if (second && ts.isNumericLiteral(second)) status = Number(second.text)
      }
      if (name === 'error' && first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        const code = second && ts.isNumericLiteral(second) ? second.text : '400'
        if (!second || ts.isNumericLiteral(second)) (errors[code] ??= new Set()).add(first.text)
      }
      if (name === 'notFound') (errors['404'] ??= new Set()).add(`${first && ts.isStringLiteral(first) ? first.text : 'Ressource'} nicht gefunden`)
    })
    return {
      status,
      response: schemas.length ? mergeSchemas(schemas) : null,
      errors: Object.fromEntries(Object.entries(errors).map(([code, messages]) => [code, [...messages]])),
    }
  }

  function comment(handler) {
    const source = handler.getSourceFile().text
    const range = ts.getLeadingCommentRanges(source, handler.getFullStart())?.at(-1)
    if (!range || !source.slice(range.pos, range.end).startsWith('/**')) return null
    return source.slice(range.pos + 3, range.end - 2).split(/\r?\n/).map((line) => line.replace(/^\s*\* ?/, '').trim()).join(' ').trim() || null
  }

  const routes = []
  for (const file of files) {
    const source = program.getSourceFile(slash(file))
    const segments = path.relative(apiDir, path.dirname(file)).split(path.sep)
    const routePath = '/' + segments.map((s) => s.replace(/^\[+(?:\.\.\.)?([^\]]+)\]+$/, '{$1}')).join('/')
    for (const handler of source.statements) {
      if (!ts.isFunctionDeclaration(handler) || !METHODS.has(handler.name?.text)) continue
      const method = handler.name.text
      const body = method === 'GET' ? null : bodySchema(handler)
      const form = method === 'GET' ? [] : formFields(handler)
      const description = comment(handler)
      const result = responses(handler)
      routes.push({
        method,
        path: routePath,
        ...access(handler),
        ...(description ? { description } : {}),
        query: queryParams(handler),
        ...(form.length ? { form } : body ? { body: completeFields(body, result.response) } : {}),
        ...result,
      })
    }
  }
  return routes.sort((a, b) => (a.path + a.method < b.path + b.method ? -1 : 1))
}

/** Eine Zeile je Route, damit Änderungen im Diff lesbar bleiben. */
export function renderCatalog(routes) {
  return `[\n${routes.map((route) => JSON.stringify(route)).join(',\n')}\n]\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const routes = collectApiRoutes()
  writeFileSync(CATALOG_FILE, renderCatalog(routes))
  console.log(`${routes.length} API-Routen geschrieben.`)
}
