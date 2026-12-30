// Auswertung des Lag-Finders: Was hat in den schlechten Momenten gebremst?

export type LagSample = {
  /** Sekunden seit Beginn der Sitzung. */
  t: number
  /** Das Spiel war im Vordergrund. */
  active: boolean
  fps: number
  /** Längste Zeit ohne neues Bild (ms). */
  hang: number
  gpu: number
  cpu: number
  ram: number
  /** Ping in ms; null = Ziel unbekannt, -1 = keine Antwort. */
  server: number | null
  internet: number | null
}
export type LagSession = { startedAt: number; running: boolean; samples: LagSample[] }
export type LagCause = 'internet' | 'server' | 'gpu' | 'ram' | 'cpu' | 'game'
export type LagMoment = { from: number; seconds: number; cause: LagCause; fps: number; hang: number; ping: number | null }
export type LagReport = {
  seconds: number
  fps: number
  gpu: number
  ping: number | null
  /** Häufigste Ursache; null = lief flüssig. */
  cause: LagCause | null
  /** Schlechte Sekunden je Ursache. */
  bad: Record<LagCause, number>
  /** Die längsten Aussetzer in zeitlicher Reihenfolge. */
  moments: LagMoment[]
}

/** Nach dem Verbinden lädt das Spiel noch, das ist kein Lag. */
const LOADING_SECONDS = 120
const MIN_SECONDS = 60
const HANG_MS = 250
const PING_RISE_MS = 60
const MIN_FPS = 30
/** Darunter waren es nur einzelne Ruckler, dafür bekommt nichts die Schuld. */
const MIN_BAD_SECONDS = 10

function quantile(values: number[], share: number) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0
}
const median = (values: number[]) => quantile(values, 0.5)

/** Sekunden mit schlechtem Ping. Ein einzelnes verlorenes Paket ist normal, darum zählen erst zwei nebeneinander. */
function pingTrouble(values: (number | null)[]) {
  const answered = values.filter((value): value is number => value !== null && value >= 0)
  // Manche Ziele beantworten gar keine Pings; daraus lässt sich nichts ablesen.
  if (answered.length < values.length * 0.2) return { usual: null, bad: values.map(() => false) }
  const usual = median(answered)
  const high = values.map((value) => value !== null && (value < 0 || value > usual + PING_RISE_MS))
  return { usual, bad: high.map((bad, i) => bad && (!!high[i - 1] || !!high[i + 1])) }
}

/** null, solange zu wenig gemessen wurde. */
export function analyseLag(samples: LagSample[]): LagReport | null {
  const joined = samples.find((sample) => sample.server !== null) ?? samples[0]
  const used = samples.filter((sample) => sample.active && sample.t >= joined.t + LOADING_SECONDS)
  if (used.length < MIN_SECONDS) return null

  const fps = median(used.map((sample) => sample.fps))
  const server = pingTrouble(used.map((sample) => sample.server))
  const internet = pingTrouble(used.map((sample) => sample.internet))
  const causeOf = (sample: LagSample, i: number): LagCause | null => {
    if (internet.bad[i]) return 'internet'
    if (server.bad[i]) return 'server'
    if (sample.hang < HANG_MS && sample.fps >= Math.max(fps * 0.6, MIN_FPS)) return null
    if (sample.gpu >= 95) return 'gpu'
    if (sample.ram >= 95) return 'ram'
    return sample.cpu >= 90 ? 'cpu' : 'game'
  }

  const bad: LagReport['bad'] = { internet: 0, server: 0, gpu: 0, ram: 0, cpu: 0, game: 0 }
  const moments: LagMoment[] = []
  used.forEach((sample, i) => {
    const cause = causeOf(sample, i)
    if (!cause) return
    bad[cause]++
    const ping = cause === 'internet' ? sample.internet : sample.server
    const last = moments.at(-1)
    if (last?.cause === cause && sample.t - (last.from + last.seconds) <= 5) {
      last.seconds = sample.t - last.from + 1
      last.fps = Math.min(last.fps, sample.fps)
      last.hang = Math.max(last.hang, sample.hang)
      last.ping = last.ping === -1 || ping === -1 ? -1 : Math.max(last.ping ?? 0, ping ?? 0)
    } else moments.push({ from: sample.t, seconds: 1, cause, fps: sample.fps, hang: sample.hang, ping })
  })

  const [cause, seconds] = (Object.entries(bad) as [LagCause, number][]).reduce((a, b) => (b[1] > a[1] ? b : a))
  return {
    seconds: used.length,
    fps,
    gpu: median(used.map((sample) => sample.gpu)),
    ping: server.usual,
    cause: seconds >= MIN_BAD_SECONDS ? cause : null,
    bad,
    moments: moments.sort((a, b) => b.seconds - a.seconds || b.hang - a.hang).slice(0, 5).sort((a, b) => a.from - b.from),
  }
}
