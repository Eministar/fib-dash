export function formatDiscordChannelName(icon: string, title: string) {
  return `ㅏ${icon.trim()}ㅓ${title.trim()}`
}

export function formatDiscordCategoryName(name: string) {
  const title = name.trim().toLocaleUpperCase('de-DE')
  const dividerLength = Math.max(3, Math.min(10, Math.floor((22 - [...title].length) / 2)))
  const divider = '⎯'.repeat(dividerLength)
  return `${divider} ${title} ${divider}`
}
