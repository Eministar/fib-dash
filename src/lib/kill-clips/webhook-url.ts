/**
 * Prüft eine eingegebene Webhook-Adresse und baut sie neu auf. So ruft der Server
 * nie eine fremde Adresse auf, egal was eingegeben wurde.
 */
export function parseDiscordWebhookUrl(raw: string) {
  const match = raw.trim().match(/^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d{17,22})\/([\w-]{30,120})\/?$/)
  return match ? `https://discord.com/api/v10/webhooks/${match[1]}/${match[2]}` : null
}
