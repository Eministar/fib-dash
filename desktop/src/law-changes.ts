export type LawChange = { notice: string; date: string; law: string; place: string; sign: string; note: string }

/** „§ 1a AnwG“ – ohne Absatz, so steht der Paragraf im Gesetzbuch. */
export const changedNorm = (change: LawChange) => `${change.place.replace(/ (Abs\.|S\.|Satz) .*$/, '')} ${change.law}`

export const changeText = (change: LawChange) =>
  `${change.place} ${change.law} ${change.sign === '+' ? 'ist neu' : 'wurde geändert'}: ${change.note}`

/** Änderungen nach dem zuletzt gesehenen Tag; beim ersten Start gilt alles als gesehen. */
export const newChanges = (changes: LawChange[], seen: string | null) => seen ? changes.filter((change) => change.date > seen) : []
