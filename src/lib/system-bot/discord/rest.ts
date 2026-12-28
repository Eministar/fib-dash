import { resolveDesignEmojis } from '../../discord/discord-design'
/**
 * Discord-REST-Client des System-Bots mit Rate-Limit-Behandlung pro Route und
 * globalem Limit. Ersetzt die RestActions von JDA.
 */

const API_BASE = 'https://discord.com/api/v10'
const MAX_ATTEMPTS = 5

export type FileAttachment = { name: string; data: Buffer | Uint8Array; contentType?: string; description?: string }

export type RequestOptions = {
  body?: unknown
  files?: FileAttachment[]
  reason?: string
  query?: Record<string, string | number | boolean | undefined>
  /** Ohne Authorization-Header (Interaction-Webhooks brauchen keinen Bot-Token). */
  auth?: boolean
}

/** Bekannte Discord-Fehlercodes (entspricht net.dv8tion.jda.api.requests.ErrorResponse). */
export const ErrorCode = {
  UNKNOWN_CHANNEL: 10003,
  UNKNOWN_GUILD: 10004,
  UNKNOWN_MEMBER: 10007,
  UNKNOWN_MESSAGE: 10008,
  UNKNOWN_ROLE: 10011,
  UNKNOWN_USER: 10013,
  UNKNOWN_EMOJI: 10014,
  UNKNOWN_WEBHOOK: 10015,
  UNKNOWN_BAN: 10026,
  UNKNOWN_INTERACTION: 10062,
  MISSING_ACCESS: 50001,
  CANNOT_SEND_TO_USER: 50007,
  MISSING_PERMISSIONS: 50013,
  INTERACTION_ALREADY_ACKNOWLEDGED: 40060,
  MAX_PINS: 30003,
} as const

export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
    readonly method: string,
    readonly path: string,
    readonly errors?: unknown,
  ) {
    super(`${method} ${path} → ${status}${code ? ` (${code})` : ''}: ${message}`)
    this.name = 'DiscordApiError'
    this.discordMessage = message
  }

  readonly discordMessage: string
}

/** Fehlertext wie JDA ErrorResponseException#getMessage (`50013: Missing Permissions`). */
export function errorText(error: unknown) {
  if (error instanceof DiscordApiError) return `${error.code || error.status}: ${error.discordMessage}`
  return error instanceof Error ? error.message : String(error)
}

export function isDiscordError(error: unknown, ...codes: number[]): error is DiscordApiError {
  return error instanceof DiscordApiError && (codes.length === 0 || codes.includes(error.code))
}

/** Netzwerk-/DNS-Probleme statt fachlicher Fehler (DiscordErrors.isConnectivity). */
export function isConnectivityError(error: unknown) {
  for (let current = error as { cause?: unknown; code?: unknown; name?: unknown } | undefined, depth = 0; current && depth < 8; current = current.cause as typeof current, depth++) {
    const code = typeof current.code === 'string' ? current.code : ''
    if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) return true
    if (current.name === 'TimeoutError' || current.name === 'AbortError') return true
  }
  return false
}

type Bucket = { remaining: number; resetAt: number; queue: Promise<unknown> }

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Routen-Schlüssel nach Discord-Regeln: Major-Parameter bleiben, andere IDs werden generalisiert. */
function routeKey(method: string, path: string) {
  const generalized = path
    .replace(/\/(channels|guilds|webhooks)\/(\d+)/, '/$1/:major$2')
    .replace(/\/\d{16,20}/g, '/:id')
    .replace(/:major(\d+)/, '$1')
    .replace(/\/reactions\/[^/]+.*/, '/reactions/:reaction')
    .replace(/\/interactions\/:id\/[^/]+/, '/interactions/:id/:token')
    .replace(/\/webhooks\/(\d+)\/[^/]+/, '/webhooks/$1/:token')
  // Nachrichten löschen hat ein eigenes Limit.
  return `${method === 'DELETE' && /\/messages\/:id$/.test(generalized) ? 'DELETE_MSG' : method} ${generalized}`
}

export class DiscordRest {
  private readonly buckets = new Map<string, Bucket>()
  private globalResetAt = 0

  constructor(private readonly token: () => string) {}

  get<T>(path: string, options?: RequestOptions) {
    return this.request<T>('GET', path, options)
  }

  post<T>(path: string, options?: RequestOptions) {
    return this.request<T>('POST', path, options)
  }

  patch<T>(path: string, options?: RequestOptions) {
    return this.request<T>('PATCH', path, options)
  }

  put<T>(path: string, options?: RequestOptions) {
    return this.request<T>('PUT', path, options)
  }

  delete<T>(path: string, options?: RequestOptions) {
    return this.request<T>('DELETE', path, options)
  }

  request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const key = routeKey(method, path)
    const bucket = this.buckets.get(key) ?? { remaining: 1, resetAt: 0, queue: Promise.resolve() }
    this.buckets.set(key, bucket)
    const run = bucket.queue.then(() => this.execute<T>(bucket, method, path, options))
    bucket.queue = run.catch(() => undefined)
    return run
  }

  private async execute<T>(bucket: Bucket, method: string, path: string, options: RequestOptions): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const now = Date.now()
      if (this.globalResetAt > now) await sleep(this.globalResetAt - now)
      if (bucket.remaining <= 0 && bucket.resetAt > Date.now()) await sleep(bucket.resetAt - Date.now())

      const url = new URL(API_BASE + path)
      for (const [name, value] of Object.entries(options.query ?? {})) {
        if (value !== undefined) url.searchParams.set(name, String(value))
      }

      const headers: Record<string, string> = { 'user-agent': 'DiscordBot (fib-dashboard, 1.0)' }
      if (options.auth !== false) headers.authorization = `Bot ${this.token()}`
      if (options.reason) headers['x-audit-log-reason'] = encodeURIComponent(options.reason.slice(0, 512))

      let body: BodyInit | undefined
      if (options.files?.length) {
        const form = new FormData()
        const payload = { ...(options.body as Record<string, unknown> | undefined) }
        // Interaction-Callbacks tragen die Anhänge in `data`, nicht auf oberster Ebene.
        if (!payload.attachments && !('data' in payload)) {
          payload.attachments = options.files.map((file, index) => ({ id: index, filename: file.name, description: file.description }))
        }
        form.append('payload_json', resolveDesignEmojis(JSON.stringify(payload), 'system'))
        options.files.forEach((file, index) => {
          const bytes = file.data instanceof Buffer ? new Uint8Array(file.data) : file.data
          form.append(`files[${index}]`, new Blob([bytes as BlobPart], { type: file.contentType ?? 'application/octet-stream' }), file.name)
        })
        body = form
      } else if (options.body !== undefined) {
        headers['content-type'] = 'application/json'
        body = resolveDesignEmojis(JSON.stringify(options.body), 'system')
      }

      let response: Response
      try {
        response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(60_000) })
      } catch (error) {
        if (attempt < 3 && isConnectivityError(error)) {
          await sleep(1_000 * attempt)
          continue
        }
        throw error
      }

      const remaining = response.headers.get('x-ratelimit-remaining')
      const resetAfter = response.headers.get('x-ratelimit-reset-after')
      if (remaining !== null) bucket.remaining = Number(remaining)
      if (resetAfter !== null) bucket.resetAt = Date.now() + Number(resetAfter) * 1000

      if (response.status === 429) {
        const data = await response.json().catch(() => ({})) as { retry_after?: number; global?: boolean }
        const waitMs = Math.ceil((data.retry_after ?? 1) * 1000) + 50
        if (data.global || response.headers.get('x-ratelimit-global')) this.globalResetAt = Date.now() + waitMs
        else bucket.resetAt = Date.now() + waitMs
        bucket.remaining = 0
        if (attempt >= MAX_ATTEMPTS) throw new DiscordApiError(429, 0, 'Rate-Limit überschritten', method, path)
        await sleep(waitMs)
        continue
      }

      if (response.status >= 500 && attempt < 3) {
        await sleep(500 * attempt)
        continue
      }

      if (!response.ok) {
        const text = await response.text().catch(() => '')
        let code = 0
        let message = text || response.statusText
        let errors: unknown
        try {
          const data = JSON.parse(text) as { code?: number; message?: string; errors?: unknown }
          code = data.code ?? 0
          message = data.message ?? message
          errors = data.errors
        } catch {
          // Kein JSON – Rohtext bleibt die Meldung.
        }
        throw new DiscordApiError(response.status, code, message, method, path, errors)
      }

      if (response.status === 204) return undefined as T
      const text = await response.text()
      return (text ? JSON.parse(text) : undefined) as T
    }
  }

  /** Lädt eine Datei (z. B. einen Anhang) als Buffer. */
  async download(url: string) {
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
    if (!response.ok) throw new Error(`Download fehlgeschlagen: ${response.status} ${url}`)
    return Buffer.from(await response.arrayBuffer())
  }
}
