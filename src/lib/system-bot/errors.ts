/** Fachlicher Fehler, dessen Meldung direkt angezeigt wird (Java: IllegalArgumentException/IllegalStateException). */
export class UserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserError'
  }
}
