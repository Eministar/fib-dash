/** Seiten, die auch ohne Anmeldung sichtbar sind. Alles andere im Rahmen braucht eine Sitzung. */
export function isPublicPath(pathname: string): boolean {
  return pathname === '/' || /^\/(aushang|besucherportal)(\/|$)/.test(pathname)
}
