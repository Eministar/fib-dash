import type { FileAttachment } from './rest'
import type { ApiComponent, MessagePayload } from './types'
import { MessageFlags } from './types'
import { bannerAttachments } from '../ui'

/**
 * Wandelt einen MessagePayload in den REST-Body plus Dateien um.
 * Banner-Anhänge werden automatisch ergänzt, sobald die Komponenten sie referenzieren.
 */
export function prepareMessage(payload: MessagePayload) {
  const { files: explicitFiles, componentsV2, ephemeral, ...rest } = payload
  const body: Record<string, unknown> = { ...rest }
  let flags = payload.flags ?? 0
  if (componentsV2) flags |= MessageFlags.IS_COMPONENTS_V2
  if (ephemeral) flags |= MessageFlags.EPHEMERAL
  if (flags) body.flags = flags
  delete body.componentsV2
  delete body.ephemeral

  const files: FileAttachment[] = [...(explicitFiles ?? [])]
  for (const banner of bannerAttachments(payload.components)) {
    if (!files.some((file) => file.name === banner.name)) files.push(banner)
  }

  // Beim Bearbeiten ersetzen die neuen Dateien die alten (JDA: MessageEditBuilder#setFiles).
  // Ohne neue Dateien bleiben bestehende Anhänge erhalten, außer der Aufrufer setzt attachments.
  if (files.length && !body.attachments) {
    body.attachments = files.map((file, index) => ({ id: index, filename: file.name, description: file.description }))
  }
  return { body, files }
}

/** Kurzform für Components-V2-Nachrichten. */
export function v2(...components: ApiComponent[]): MessagePayload {
  return { components, componentsV2: true }
}

/** Ephemere Components-V2-Antwort. */
export function v2Ephemeral(...components: ApiComponent[]): MessagePayload {
  return { components, componentsV2: true, ephemeral: true }
}
