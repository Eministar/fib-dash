import type { ApiComponent } from './types'
import { ComponentType } from './types'

/**
 * Builder für Discord-Komponenten (Components V2, Buttons, Menüs, Modals).
 * Entspricht den Klassen unter net.dv8tion.jda.api.components.*.
 */

export type Emoji = { name?: string | null; id?: string | null; animated?: boolean }

export const ButtonStyle = { PRIMARY: 1, SECONDARY: 2, SUCCESS: 3, DANGER: 4, LINK: 5 } as const

export type Button = ApiComponent & {
  type: 2
  style: number
  label?: string
  custom_id?: string
  url?: string
  emoji?: Emoji
  disabled?: boolean
}

function withEmoji<T extends Record<string, unknown>>(component: T, emoji: Emoji | undefined | null) {
  return emoji && (emoji.name || emoji.id) ? { ...component, emoji } : component
}

function button(style: number, customIdOrUrl: string, label: string | null | undefined, emoji?: Emoji | null): Button {
  const base: Button = style === ButtonStyle.LINK
    ? { type: ComponentType.BUTTON, style, url: customIdOrUrl }
    : { type: ComponentType.BUTTON, style, custom_id: customIdOrUrl }
  if (label) base.label = label
  return withEmoji(base, emoji) as Button
}

export const Buttons = {
  primary: (customId: string, label?: string | null, emoji?: Emoji | null) => button(ButtonStyle.PRIMARY, customId, label, emoji),
  secondary: (customId: string, label?: string | null, emoji?: Emoji | null) => button(ButtonStyle.SECONDARY, customId, label, emoji),
  success: (customId: string, label?: string | null, emoji?: Emoji | null) => button(ButtonStyle.SUCCESS, customId, label, emoji),
  danger: (customId: string, label?: string | null, emoji?: Emoji | null) => button(ButtonStyle.DANGER, customId, label, emoji),
  link: (url: string, label?: string | null, emoji?: Emoji | null) => button(ButtonStyle.LINK, url, label, emoji),
}

export function disabled<T extends ApiComponent>(component: T, value = true): T {
  return { ...component, disabled: value }
}

export function withEmojiOf<T extends ApiComponent>(component: T, emoji: Emoji): T {
  return { ...component, emoji }
}

export function actionRow(...components: (ApiComponent | null | undefined | false)[]): ApiComponent {
  return { type: ComponentType.ACTION_ROW, components: components.filter(Boolean) as ApiComponent[] }
}

export function textDisplay(content: string): ApiComponent {
  return { type: ComponentType.TEXT_DISPLAY, content }
}

export const Spacing = { SMALL: 1, LARGE: 2 } as const

export function separator(divider = true, spacing: number = Spacing.SMALL): ApiComponent {
  return { type: ComponentType.SEPARATOR, divider, spacing }
}

/** Separator.createDivider(SMALL) */
export function divider(spacing: number = Spacing.SMALL) {
  return separator(true, spacing)
}

/** Separator.createInvisible(...) */
export function spacer(spacing: number = Spacing.SMALL) {
  return separator(false, spacing)
}

export function thumbnail(url: string, description?: string | null): ApiComponent {
  return description ? { type: ComponentType.THUMBNAIL, media: { url }, description } : { type: ComponentType.THUMBNAIL, media: { url } }
}

export function section(accessory: ApiComponent, ...texts: (string | ApiComponent)[]): ApiComponent {
  return {
    type: ComponentType.SECTION,
    components: texts.map((text) => typeof text === 'string' ? textDisplay(text) : text),
    accessory,
  }
}

export type MediaItem = { media: { url: string }; description?: string; spoiler?: boolean }

export function mediaItem(url: string, description?: string | null, spoiler = false): MediaItem {
  const item: MediaItem = { media: { url } }
  if (description) item.description = description
  if (spoiler) item.spoiler = true
  return item
}

export function mediaGallery(...items: MediaItem[]): ApiComponent {
  return { type: ComponentType.MEDIA_GALLERY, items }
}

export function fileDisplay(fileName: string): ApiComponent {
  return { type: ComponentType.FILE, file: { url: `attachment://${fileName}` } }
}

export function container(children: (ApiComponent | null | undefined | false)[], accentColor?: number | null): ApiComponent {
  const component: ApiComponent = { type: ComponentType.CONTAINER, components: children.filter(Boolean) as ApiComponent[] }
  if (accentColor !== undefined && accentColor !== null) component.accent_color = accentColor
  return component
}

export type SelectOption = { label: string; value: string; description?: string; emoji?: Emoji; default?: boolean }

export function selectOption(label: string, value: string, description?: string | null, emoji?: Emoji | null, isDefault = false): SelectOption {
  const option: SelectOption = { label: label.slice(0, 100), value: value.slice(0, 100) }
  if (description) option.description = description.slice(0, 100)
  if (emoji && (emoji.name || emoji.id)) option.emoji = emoji
  if (isDefault) option.default = true
  return option
}

export function stringSelect(customId: string, options: SelectOption[], config: { placeholder?: string; min?: number; max?: number; disabled?: boolean; required?: boolean } = {}): ApiComponent {
  const component: ApiComponent = { type: ComponentType.STRING_SELECT, custom_id: customId, options }
  if (config.placeholder) component.placeholder = config.placeholder.slice(0, 150)
  if (config.min !== undefined) component.min_values = config.min
  if (config.max !== undefined) component.max_values = config.max
  if (config.disabled) component.disabled = true
  if (config.required !== undefined) component.required = config.required
  return component
}

export const EntitySelectTarget = { USER: 5, ROLE: 6, MENTIONABLE: 7, CHANNEL: 8 } as const

export function entitySelect(
  type: number,
  customId: string,
  config: { placeholder?: string; min?: number; max?: number; channelTypes?: number[]; defaultValues?: { id: string; type: 'user' | 'role' | 'channel' }[]; disabled?: boolean; required?: boolean } = {},
): ApiComponent {
  const component: ApiComponent = { type, custom_id: customId }
  if (config.placeholder) component.placeholder = config.placeholder.slice(0, 150)
  if (config.min !== undefined) component.min_values = config.min
  if (config.max !== undefined) component.max_values = config.max
  if (config.channelTypes?.length) component.channel_types = config.channelTypes
  if (config.defaultValues?.length) component.default_values = config.defaultValues
  if (config.disabled) component.disabled = true
  if (config.required !== undefined) component.required = config.required
  return component
}

export const TextInputStyle = { SHORT: 1, PARAGRAPH: 2 } as const

export function textInput(
  customId: string,
  style: number,
  config: { placeholder?: string; value?: string | null; required?: boolean; min?: number; max?: number; label?: string } = {},
): ApiComponent {
  const component: ApiComponent = { type: ComponentType.TEXT_INPUT, custom_id: customId, style }
  if (config.label) component.label = config.label
  if (config.placeholder) component.placeholder = config.placeholder.slice(0, 100)
  if (config.value) component.value = config.value
  if (config.required !== undefined) component.required = config.required
  if (config.min !== undefined) component.min_length = config.min
  if (config.max !== undefined) component.max_length = config.max
  return component
}

/** Label-Hülle für Modal-Felder (Typ 18). */
export function label(text: string, component: ApiComponent, description?: string | null): ApiComponent {
  const result: ApiComponent = { type: ComponentType.LABEL, label: text.slice(0, 45), component }
  if (description) result.description = description.slice(0, 100)
  return result
}

export type Modal = { custom_id: string; title: string; components: ApiComponent[] }

export function modal(customId: string, title: string, components: ApiComponent[]): Modal {
  return { custom_id: customId, title: title.slice(0, 45), components }
}

/** Sucht rekursiv alle Komponenten (für Modals, Nachrichten und das Deaktivieren von Buttons). */
export function walkComponents(components: ApiComponent[] | undefined, visit: (component: ApiComponent) => void) {
  for (const component of components ?? []) {
    visit(component)
    if (Array.isArray(component.components)) walkComponents(component.components as ApiComponent[], visit)
    if (component.accessory && typeof component.accessory === 'object') walkComponents([component.accessory as ApiComponent], visit)
    if (component.component && typeof component.component === 'object') walkComponents([component.component as ApiComponent], visit)
  }
}

/** Kopie mit allen Buttons/Menüs deaktiviert (JDA: ActionRow#asDisabled / Container#asDisabled). */
export function disableAll(components: ApiComponent[] | undefined): ApiComponent[] {
  const copy = JSON.parse(JSON.stringify(components ?? [])) as ApiComponent[]
  walkComponents(copy, (component) => {
    if (component.type === ComponentType.BUTTON && component.style !== ButtonStyle.LINK) component.disabled = true
    if (component.type === ComponentType.STRING_SELECT || (component.type >= 5 && component.type <= 8)) component.disabled = true
  })
  return copy
}

/** Entfernt Felder, die Discord beim Zurücksenden empfangener Komponenten ablehnt. */
export function sanitizeReceivedComponents(components: ApiComponent[] | undefined): ApiComponent[] {
  const copy = JSON.parse(JSON.stringify(components ?? [])) as ApiComponent[]
  walkComponents(copy, (component) => {
    const media = component.media as { url?: string; proxy_url?: string; [key: string]: unknown } | undefined
    if (media) for (const key of Object.keys(media)) if (key !== 'url') delete media[key]
    const file = component.file as { url?: string; [key: string]: unknown } | undefined
    if (file) for (const key of Object.keys(file)) if (key !== 'url') delete file[key]
    if (Array.isArray(component.items)) {
      for (const item of component.items as { media?: Record<string, unknown> }[]) {
        if (item.media) for (const key of Object.keys(item.media)) if (key !== 'url') delete item.media[key]
      }
    }
    delete component.name
    delete component.size
  })
  return copy
}
