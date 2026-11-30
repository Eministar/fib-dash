'use client'

import {
  Accessibility, AppWindow, Bell, Info, Keyboard, Lock, Monitor, Palette, PanelBottom, Settings, ShieldCheck, UserRound,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { hasPermission } from '@/lib/permissions'
import { NOTIFICATION_KINDS, NOTIFICATION_KIND_LABELS } from '@/lib/core/notifications'
import { ACCENTS, AUTO_LOCK_OPTIONS, DOCK_SIZE, MAX_WORKSPACES, defaultPreferences, type OsPreferences } from '@/lib/os/preferences'
import { SHORTCUTS, shortcutKeys } from '@/lib/os/shortcuts'

import { AppIcon } from '../app-icon'
import { AppShell, ToolbarTitle } from '../kit/ui'
import { useWindowChrome } from '../kit/window-chrome'
import { useOs, usePrefs, usePrefsSync } from '../core/os-context'
import { WALLPAPER_DEFS } from '../wallpapers'
import { SETTINGS_SECTIONS, type SettingsSectionId } from './settings-sections'

const ICONS: Record<SettingsSectionId, LucideIcon> = {
  general: Settings,
  appearance: Palette,
  desktop: Monitor,
  dock: PanelBottom,
  windows: AppWindow,
  notifications: Bell,
  keyboard: Keyboard,
  accessibility: Accessibility,
  account: UserRound,
  security: Lock,
  privacy: ShieldCheck,
  about: Info,
}

const ACCENT_SWATCH: Record<(typeof ACCENTS)[number], { color: string; label: string }> = {
  gold: { color: '#c9a24a', label: 'Bureau-Gold' },
  steel: { color: '#7d93ab', label: 'Stahl' },
  blue: { color: '#4f8cf7', label: 'Blau' },
  green: { color: '#48a079', label: 'Grün' },
  red: { color: '#c25e58', label: 'Rot' },
}

/* ───────── Bausteine ───────── */

function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="mb-5">
      {title && <h3 className="mb-1.5 px-1 text-[12px] font-semibold text-[color:var(--os-text-2)]">{title}</h3>}
      <div className="divide-y divide-[color:var(--os-hairline)] overflow-hidden rounded-[10px] border border-[color:var(--os-hairline)] bg-[color:var(--os-elevated)]">{children}</div>
      {footer && <p className="mt-1.5 px-1 text-[11.5px] leading-snug text-[color:var(--os-text-3)]">{footer}</p>}
    </section>
  )
}

function Row({ label, description, children, htmlFor }: { label: string; description?: string; children?: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex min-h-[44px] items-center gap-4 px-3.5 py-2">
      <div className="min-w-0 flex-1">
        <label htmlFor={htmlFor} className="block text-[13px]">{label}</label>
        {description && <p className="mt-0.5 text-[11.5px] leading-snug text-[color:var(--os-text-3)]">{description}</p>}
      </div>
      {children}
    </div>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="os-toggle" onClick={() => onChange(!checked)} />
}

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return (
    <div className="os-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={String(option.value)} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  )
}

/* ───────── App ───────── */

export function SettingsApp({ section: requested }: { section?: string }) {
  const [section, setSection] = useState<SettingsSectionId>(() => (SETTINGS_SECTIONS.some((item) => item.id === requested) ? requested as SettingsSectionId : 'general'))
  // Öffnet jemand die Einstellungen mit einem bestimmten Bereich, springt das offene Fenster dorthin.
  useEffect(() => {
    if (requested && SETTINGS_SECTIONS.some((item) => item.id === requested)) setSection(requested as SettingsSectionId)
  }, [requested])

  const current = SETTINGS_SECTIONS.find((item) => item.id === section)!
  const sidebar = (
    <ul className="space-y-px pt-1" aria-label="Bereiche">
      {SETTINGS_SECTIONS.map((item) => {
        const Icon = ICONS[item.id]
        const active = item.id === section
        return (
          <li key={item.id}>
            <button
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setSection(item.id)}
              className="flex h-[30px] w-full items-center gap-2.5 rounded-[6px] px-2 text-left text-[13px]"
              style={{ background: active ? 'var(--os-accent-strong)' : undefined, color: active ? 'var(--os-accent-ink)' : undefined }}
            >
              {/* Farbige Symbolkacheln wie in den macOS-Systemeinstellungen. */}
              <span className="flex h-[20px] w-[20px] flex-none items-center justify-center rounded-[5px] text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.3)]" style={{ background: SECTION_COLORS[item.id] }} aria-hidden>
                <Icon size={12} strokeWidth={2.2} />
              </span>
              {item.label}
            </button>
          </li>
        )
      })}
    </ul>
  )
  return (
    <AppShell sidebar={sidebar} sidebarWidth={230} toolbar={<ToolbarTitle title={current.label} />}>
      <div className="mx-auto max-w-[640px] px-6 py-5" style={{ userSelect: 'text' }}>
        {section === 'general' && <GeneralSection />}
        {section === 'appearance' && <AppearanceSection />}
        {section === 'desktop' && <DesktopSection />}
        {section === 'dock' && <DockSection />}
        {section === 'windows' && <WindowsSection />}
        {section === 'notifications' && <NotificationsSection />}
        {section === 'keyboard' && <KeyboardSection />}
        {section === 'accessibility' && <AccessibilitySection />}
        {section === 'account' && <AccountSection />}
        {section === 'security' && <SecuritySection />}
        {section === 'privacy' && <PrivacySection />}
        {section === 'about' && <AboutSection />}
      </div>
    </AppShell>
  )
}

/** Fenster-Einstieg: der gewünschte Bereich kommt aus den Startparametern des Fensters. */
export function SettingsWindow() {
  const chrome = useWindowChrome()
  return <SettingsApp section={chrome.props?.section} />
}

const SECTION_COLORS: Record<SettingsSectionId, string> = {
  general: '#8e8e93',
  appearance: '#1c1c1e',
  desktop: '#30b0c7',
  dock: '#1c1c1e',
  windows: '#5e5ce6',
  notifications: '#ff3b30',
  keyboard: '#8e8e93',
  accessibility: '#0a84ff',
  account: '#b8923a',
  security: '#34c759',
  privacy: '#0a84ff',
  about: '#8e8e93',
}

function usePatch() {
  const { updatePrefs } = useOs()
  return <K extends keyof OsPreferences>(key: K, patch: Partial<OsPreferences[K]>) =>
    updatePrefs((prefs) => ({ ...prefs, [key]: { ...(prefs[key] as object), ...patch } }))
}

function GeneralSection() {
  const windows = usePrefs((prefs) => prefs.windows)
  const sync = usePrefsSync()
  const { apps, wm, user } = useOs()
  const patch = usePatch()
  const canAdmin = hasPermission(user, 'settings:manage')
  return (
    <>
      <Group title="Sitzung" footer="Gespeichert werden nur Fensteranordnung und geöffnete Seiten – keine Inhalte. Beim Abmelden wird die Anordnung gelöscht.">
        <Row label="Fenster nach dem Anmelden wiederherstellen">
          <Toggle label="Fenster wiederherstellen" checked={windows.restoreSession} onChange={(restoreSession) => patch('windows', { restoreSession })} />
        </Row>
      </Group>
      <Group title="Synchronisierung">
        <Row label="Einstellungen" description={sync === 'server' ? 'Werden mit deinem Konto synchronisiert und gelten auf allen Geräten.' : sync === 'local' ? 'Derzeit nur in diesem Browser gespeichert (Server nicht erreichbar oder noch nicht eingerichtet).' : 'Wird abgeglichen …'}>
          <span className="text-[12px] text-[color:var(--os-text-3)]">{sync === 'server' ? 'Synchron' : sync === 'local' ? 'Lokal' : '…'}</span>
        </Row>
      </Group>
      <Group title="Verfügbare Anwendungen" footer="Welche Apps erscheinen, ergibt sich aus deinen Rechten. Der Server prüft jeden Zugriff zusätzlich.">
        <Row label={`${apps.filter((app) => !app.hidden).length} Anwendungen freigeschaltet`}>
          <button type="button" className="os-button" onClick={() => wm.setOverlay('launchpad')}>Programme zeigen</button>
        </Row>
      </Group>
      {canAdmin && (
        <Group title="Administration" footer="Organisationsweite Einstellungen (Discord, Automatisierung, Module) liegen getrennt in der Systemverwaltung und wirken für alle.">
          <Row label="Systemverwaltung">
            <button type="button" className="os-button" onClick={() => wm.openApp('admin-settings')}>Öffnen</button>
          </Row>
        </Group>
      )}
    </>
  )
}

function AppearanceSection() {
  const appearance = usePrefs((prefs) => prefs.appearance)
  const patch = usePatch()
  return (
    <>
      <Group title="Darstellung">
        <Row label="Erscheinungsbild" description="„Automatisch“ folgt der Einstellung deines Betriebssystems.">
          <Segmented label="Erscheinungsbild" value={appearance.theme} onChange={(theme) => patch('appearance', { theme })} options={[{ value: 'light', label: 'Hell' }, { value: 'dark', label: 'Dunkel' }, { value: 'auto', label: 'Automatisch' }]} />
        </Row>
        <Row label="Akzentfarbe">
          <div className="flex gap-2" role="radiogroup" aria-label="Akzentfarbe">
            {ACCENTS.map((accent) => (
              <button
                key={accent}
                type="button"
                role="radio"
                aria-checked={appearance.accent === accent}
                aria-label={ACCENT_SWATCH[accent].label}
                title={ACCENT_SWATCH[accent].label}
                onClick={() => patch('appearance', { accent })}
                className="h-6 w-6 rounded-full"
                style={{ background: ACCENT_SWATCH[accent].color, boxShadow: appearance.accent === accent ? '0 0 0 2px var(--os-elevated), 0 0 0 4px var(--os-text-2)' : 'inset 0 0 0 1px rgba(0,0,0,0.25)' }}
              />
            ))}
          </div>
        </Row>
        <Row label="Hell-Modus auch für App-Inhalte" description="Die Fachanwendungen sind dunkel gestaltet. Im Hell-Modus werden sie farbgetreu umgekehrt; Fotos, Videos und Karten bleiben unverändert.">
          <Toggle label="App-Inhalte hell" checked={appearance.lightAppContent} onChange={(lightAppContent) => patch('appearance', { lightAppContent })} />
        </Row>
      </Group>
    </>
  )
}

function DesktopSection() {
  const desktop = usePrefs((prefs) => prefs.desktop)
  const patch = usePatch()
  const [url, setUrl] = useState(desktop.customWallpaperUrl)
  const validUrl = url === '' || /^https:\/\/[^\s"'()<>]+$/i.test(url)
  return (
    <>
      <Group title="Hintergrundbild">
        <div className="grid grid-cols-3 gap-3 p-3">
          {WALLPAPER_DEFS.filter((def) => def.id !== 'custom').map((def) => (
            <button
              key={def.id}
              type="button"
              aria-pressed={desktop.wallpaper === def.id}
              onClick={() => patch('desktop', { wallpaper: def.id })}
              className="flex flex-col gap-1.5 text-left"
            >
              <span
                className="block aspect-[16/10] w-full rounded-[8px] bg-cover bg-center"
                style={{ ...def.style(''), boxShadow: desktop.wallpaper === def.id ? '0 0 0 2px var(--os-accent)' : 'inset 0 0 0 1px var(--os-hairline-strong)' }}
                aria-hidden
              />
              <span className="text-[12px]">{def.name}</span>
            </button>
          ))}
        </div>
        <Row label="Eigenes Bild (https-Adresse)" description="Das Bild wird direkt von dieser Adresse geladen." htmlFor="fibos-wallpaper-url">
          <div className="flex items-center gap-2">
            <input id="fibos-wallpaper-url" className="os-input w-[220px]" value={url} placeholder="https://…" onChange={(event) => setUrl(event.target.value.trim())} aria-invalid={!validUrl} />
            <button type="button" className="os-button" disabled={!validUrl || !url} onClick={() => patch('desktop', { customWallpaperUrl: url, wallpaper: 'custom' })}>Übernehmen</button>
          </div>
        </Row>
        {!validUrl && <p className="px-3.5 pb-2 text-[11.5px] text-[color:var(--os-danger)]" role="alert">Nur https-Adressen ohne Leer- und Sonderzeichen.</p>}
      </Group>
      <Group title="Symbole">
        <Row label="Symbolgröße">
          <Segmented label="Symbolgröße" value={desktop.iconSize} onChange={(iconSize) => patch('desktop', { iconSize })} options={[{ value: 'small', label: 'Klein' }, { value: 'medium', label: 'Mittel' }, { value: 'large', label: 'Groß' }]} />
        </Row>
        <Row label="Verknüpfungen auf dem Schreibtisch" description="Hinzufügen über das Kontextmenü im Dock oder in „Programme“.">
          <span className="os-mono text-[12px] text-[color:var(--os-text-3)]">{desktop.icons.length}</span>
        </Row>
      </Group>
      <Group title="Widgets" footer="Widgets zeigen echte Daten: Uhrzeit, deinen Dienststatus (mit Stempeluhr) und ungelesene Mitteilungen.">
        <Row label="Widgets anzeigen">
          <Toggle label="Widgets anzeigen" checked={desktop.showWidgets} onChange={(showWidgets) => patch('desktop', { showWidgets })} />
        </Row>
        {([['clock', 'Uhr & Datum'], ['duty', 'Dienststatus'], ['notifications', 'Mitteilungen']] as const).map(([id, label]) => (
          <Row key={id} label={label}>
            <Toggle
              label={label}
              checked={desktop.widgets.includes(id)}
              onChange={(on) => patch('desktop', { widgets: on ? [...desktop.widgets, id] : desktop.widgets.filter((widget) => widget !== id) })}
            />
          </Row>
        ))}
      </Group>
    </>
  )
}

function DockSection() {
  const dock = usePrefs((prefs) => prefs.dock)
  const { appById, updatePrefs } = useOs()
  const patch = usePatch()
  return (
    <>
      <Group title="Verhalten">
        <Row label="Größe" htmlFor="fibos-dock-size">
          <input id="fibos-dock-size" type="range" min={DOCK_SIZE.min} max={DOCK_SIZE.max} step={2} value={dock.size} onChange={(event) => patch('dock', { size: Number(event.target.value) })} className="w-[180px] accent-[color:var(--os-accent)]" />
        </Row>
        <Row label="Vergrößerung beim Überfahren"><Toggle label="Vergrößerung" checked={dock.magnification} onChange={(magnification) => patch('dock', { magnification })} /></Row>
        <Row label="Automatisch ein- und ausblenden" description="Das Dock erscheint, wenn der Zeiger den unteren Rand berührt."><Toggle label="Automatisch ausblenden" checked={dock.autohide} onChange={(autohide) => patch('dock', { autohide })} /></Row>
        <Row label="Geöffnete Apps im Dock zeigen"><Toggle label="Geöffnete Apps zeigen" checked={dock.showRecents} onChange={(showRecents) => patch('dock', { showRecents })} /></Row>
      </Group>
      <Group title="Angeheftete Apps" footer="Reihenfolge per Ziehen im Dock ändern. Zum Entfernen ein Symbol aus dem Dock nach oben ziehen.">
        {dock.pinned.map((id) => {
          const app = appById(id)
          if (!app) return null
          return (
            <Row key={id} label={app.name}>
              <button type="button" className="os-button" onClick={() => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, pinned: prefs.dock.pinned.filter((pinned) => pinned !== id) } }))}>
                Lösen
              </button>
            </Row>
          )
        })}
        <Row label="Auf Standard zurücksetzen">
          <button type="button" className="os-button" onClick={() => patch('dock', { pinned: defaultPreferences().dock.pinned })}>Zurücksetzen</button>
        </Row>
      </Group>
    </>
  )
}

function WindowsSection() {
  const windows = usePrefs((prefs) => prefs.windows)
  const patch = usePatch()
  return (
    <>
      <Group title="Fenster">
        <Row label="Einrasten an Bildschirmrändern" description="Fenster an den Rand ziehen: links/rechts = halbe Breite, oben = maximieren, Ecken = Viertel."><Toggle label="Einrasten" checked={windows.snapping} onChange={(snapping) => patch('windows', { snapping })} /></Row>
        <Row label="Doppelklick auf die Titelleiste">
          <Segmented label="Doppelklick" value={windows.titleDoubleClick} onChange={(titleDoubleClick) => patch('windows', { titleDoubleClick })} options={[{ value: 'maximize', label: 'Maximieren' }, { value: 'minimize', label: 'Minimieren' }, { value: 'none', label: 'Nichts' }]} />
        </Row>
      </Group>
      <Group title="Arbeitsflächen" footer="Fenster lassen sich in der Fensterübersicht auf eine andere Fläche ziehen.">
        <Row label="Anzahl">
          <Segmented label="Anzahl Arbeitsflächen" value={windows.workspaces} onChange={(workspaces) => patch('windows', { workspaces })} options={Array.from({ length: MAX_WORKSPACES }, (_, index) => ({ value: index + 1, label: String(index + 1) }))} />
        </Row>
      </Group>
    </>
  )
}

function NotificationsSection() {
  const notifications = usePrefs((prefs) => prefs.notifications)
  const patch = usePatch()
  return (
    <>
      <Group title="Allgemein">
        <Row label="Banner für neue Mitteilungen"><Toggle label="Banner" checked={notifications.banners} onChange={(banners) => patch('notifications', { banners })} /></Row>
        <Row label="Nicht stören" description="Keine Banner. Mitteilungen landen weiterhin in der Mitteilungszentrale."><Toggle label="Nicht stören" checked={notifications.doNotDisturb} onChange={(doNotDisturb) => patch('notifications', { doNotDisturb })} /></Row>
      </Group>
      <Group title="Banner je Art" footer="Welche Mitteilungen du überhaupt bekommst, entscheiden deine Rechte und Zuständigkeiten.">
        {NOTIFICATION_KINDS.map((kind) => (
          <Row key={kind} label={NOTIFICATION_KIND_LABELS[kind]}>
            <Toggle
              label={NOTIFICATION_KIND_LABELS[kind]}
              checked={!notifications.mutedKinds.includes(kind)}
              onChange={(on) => patch('notifications', { mutedKinds: on ? notifications.mutedKinds.filter((item) => item !== kind) : [...notifications.mutedKinds, kind] })}
            />
          </Row>
        ))}
      </Group>
    </>
  )
}

function KeyboardSection() {
  const { mac } = useOs()
  const enabled = usePrefs((prefs) => prefs.keyboard.shortcuts)
  const patch = usePatch()
  const groups = ['Allgemein', 'Fenster', 'Arbeitsflächen'] as const
  return (
    <>
      <Group footer={mac ? 'Systemkürzel nutzen ⌃ (Control), damit ⌥-Sonderzeichen wie @ weiter funktionieren. Beim Tippen in Textfeldern greifen nur Kürzel ohne Buchstabentaste.' : 'Systemkürzel nutzen Alt (nicht AltGr), damit Browser-Kürzel wie Strg+W unverändert bleiben.'}>
        <Row label="Systemkürzel aktiv" description="Die Suche (⌘/Strg+K) funktioniert immer."><Toggle label="Systemkürzel" checked={enabled} onChange={(shortcuts) => patch('keyboard', { shortcuts })} /></Row>
      </Group>
      {groups.map((group) => (
        <Group key={group} title={group}>
          {SHORTCUTS.filter((shortcut) => shortcut.group === group && !/[56]$/.test(shortcut.id)).map((shortcut) => (
            <Row key={shortcut.id} label={shortcut.label}>
              <span className="flex gap-1">
                {shortcutKeys(shortcut, mac).map((key) => (
                  <kbd key={key} className="os-mono min-w-[22px] rounded-[5px] border border-[color:var(--os-hairline-strong)] bg-[color:var(--os-sunken)] px-1.5 text-center text-[11.5px] leading-5">{key}</kbd>
                ))}
              </span>
            </Row>
          ))}
        </Group>
      ))}
    </>
  )
}

function AccessibilitySection() {
  const appearance = usePrefs((prefs) => prefs.appearance)
  const patch = usePatch()
  return (
    <>
      <Group title="Bewegung">
        <Row label="Bewegung reduzieren" description="„Systemvorgabe“ folgt der Einstellung „Bewegung reduzieren“ deines Geräts.">
          <Segmented label="Bewegung" value={appearance.motion} onChange={(motion) => patch('appearance', { motion })} options={[{ value: 'system', label: 'Systemvorgabe' }, { value: 'reduced', label: 'Reduziert' }, { value: 'full', label: 'Voll' }]} />
        </Row>
      </Group>
      <Group title="Darstellung" footer="Erhöhter Kontrast deines Betriebssystems wird automatisch übernommen.">
        <Row label="Transparenz reduzieren" description="Menüleiste, Dock und Menüs werden deckend."><Toggle label="Transparenz reduzieren" checked={appearance.reduceTransparency} onChange={(reduceTransparency) => patch('appearance', { reduceTransparency })} /></Row>
      </Group>
      <Group title="Tastatur und Screenreader" footer="Alle Systemfunktionen sind per Tastatur erreichbar: Tab bewegt den Fokus, Pfeiltasten bewegen in Menüs, Dock, Programmen und Schreibtisch, Enter öffnet, Esc schließt. Kontextmenüs öffnen mit ⇧F10 oder der Menütaste.">
        <Row label="Sichtbare Fokusrahmen"><span className="text-[12px] text-[color:var(--os-text-3)]">Immer aktiv</span></Row>
      </Group>
    </>
  )
}

function AccountSection() {
  const { user, profile, wm } = useOs()
  return (
    <>
      <Group>
        <div className="flex items-center gap-4 p-4">
          {user.avatarUrl
            ? <span className="h-14 w-14 rounded-full bg-cover bg-center" style={{ backgroundImage: `url(${user.avatarUrl})` }} aria-hidden />
            : <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[color:var(--os-press)] text-[20px] font-semibold" aria-hidden>{user.displayName.charAt(0).toUpperCase()}</span>}
          <div className="min-w-0">
            <p className="text-[16px] font-semibold">{user.displayName}</p>
            <p className="text-[12.5px] text-[color:var(--os-text-2)]">{user.groups.map((group) => group.name).join(', ') || 'Mitglied'}</p>
          </div>
        </div>
      </Group>
      <Group title="Dienst">
        <Row label="Dienstnummer"><span className="os-mono text-[13px]">{profile?.agent?.badgeNumber ?? '—'}</span></Row>
        <Row label="Dienstrang">
          <span className="flex items-center gap-2 text-[13px]">
            {profile?.agent?.rank && <span className="h-2.5 w-2.5 rounded-full" style={{ background: profile.agent.rank.color }} aria-hidden />}
            {profile?.agent?.rank?.name ?? '—'}
          </span>
        </Row>
        {!profile?.agent && <Row label="Keine Personalakte mit diesem Konto verknüpft." />}
      </Group>
      <Group title="Konto">
        <Row label="Mein Konto" description="Eigene Akte, Einträge und Kontodaten."><button type="button" className="os-button" onClick={() => wm.openApp('account')}>Öffnen</button></Row>
        {profile?.agent && <Row label="Meine Personalakte"><button type="button" className="os-button" onClick={() => wm.openPath(`/agents/${profile.agent!.id}`)}>Öffnen</button></Row>}
        <Row label="Berechtigungen" description="Kommen aus deinen Discord-Rollen und Benutzergruppen."><span className="os-mono text-[12px] text-[color:var(--os-text-3)]">{user.permissions.length}</span></Row>
      </Group>
    </>
  )
}

function SecuritySection() {
  const minutes = usePrefs((prefs) => prefs.security.autoLockMinutes)
  const patch = usePatch()
  const { lock, logout } = useOs()
  return (
    <>
      <Group title="Sperren" footer="Sperren beendet die Sitzung auf dem Server und entlädt alle Fenster. Ohne erneute Anmeldung liefert kein Endpunkt mehr Daten. Ungespeicherte Eingaben gehen dabei verloren.">
        <Row label="Automatisch sperren nach Inaktivität">
          <select className="os-input" value={minutes} onChange={(event) => patch('security', { autoLockMinutes: Number(event.target.value) })} aria-label="Automatisch sperren">
            {AUTO_LOCK_OPTIONS.map((option) => <option key={option} value={option}>{option === 0 ? 'Nie' : `${option} Minuten`}</option>)}
          </select>
        </Row>
        <Row label="Jetzt sperren"><button type="button" className="os-button" onClick={() => void lock('manual')}>Sperren</button></Row>
      </Group>
      <Group title="Sitzung">
        <Row label="Abmelden" description="Beendet die Sitzung und löscht die gespeicherte Fensteranordnung in diesem Browser.">
          <button type="button" className="os-button" data-variant="danger" onClick={() => void logout()}>Abmelden</button>
        </Row>
      </Group>
    </>
  )
}

function PrivacySection() {
  const { user, updatePrefs } = useOs()
  const [cleared, setCleared] = useState(false)
  return (
    <>
      <Group title="Was FIB OS speichert" footer="Fachdaten (Akten, Personal, Mitteilungen) werden nie lokal abgelegt – sie kommen bei jedem Abruf frisch und rechtegeprüft vom Server.">
        <Row label="Auf dem Server" description="Persönliche Einstellungen: Erscheinungsbild, Dock, Schreibtisch, Fensterverhalten." />
        <Row label="In diesem Browser" description="Eine Kopie der Einstellungen und die Fensteranordnung (geöffnete Apps und Seitenpfade)." />
      </Group>
      <Group>
        <Row label="Lokale FIB-OS-Daten löschen" description="Entfernt Fensteranordnung und lokale Einstellungs-Kopie. Die Einstellungen auf dem Server bleiben.">
          <button
            type="button"
            className="os-button"
            onClick={() => {
              try {
                window.localStorage.removeItem(`fibos:session:${user.id}`)
                window.localStorage.removeItem(`fibos:prefs:${user.id}`)
              } catch { /* ignorieren */ }
              setCleared(true)
            }}
          >
            {cleared ? 'Gelöscht' : 'Löschen'}
          </button>
        </Row>
        <Row label="Einstellungen zurücksetzen" description="Setzt alle persönlichen FIB-OS-Einstellungen auf den Standard (auch auf dem Server).">
          <button type="button" className="os-button" data-variant="danger" onClick={() => updatePrefs(() => ({ ...defaultPreferences(), desktop: { ...defaultPreferences().desktop, initialized: false } }))}>Zurücksetzen</button>
        </Row>
      </Group>
    </>
  )
}

function AboutSection() {
  const { apps } = useOs()
  const [version, setVersion] = useState<{ buildId: string; version: string } | null>(null)
  useEffect(() => {
    fetch('/api/version', { cache: 'no-store' }).then((response) => response.json()).then(setVersion).catch(() => setVersion(null))
  }, [])
  const settingsApp = apps.find((app) => app.id === 'system-settings')
  return (
    <>
      <div className="mb-5 flex items-center gap-4">
        {settingsApp && <AppIcon app={{ ...settingsApp, icon: 'overview', tint: 'navy' }} size={64} />}
        <div>
          <p className="text-[22px] font-semibold tracking-[-0.02em]">FIB OS</p>
          <p className="text-[12.5px] text-[color:var(--os-text-2)]">Digitaler Arbeitsplatz des Federal Investigation Bureau</p>
        </div>
      </div>
      <Group>
        <Row label="Version"><span className="os-mono text-[12.5px]">{version?.version ?? '—'}</span></Row>
        <Row label="Build"><span className="os-mono text-[12.5px]">{version?.buildId?.slice(0, 12) ?? '—'}</span></Row>
        <Row label="Anwendungen"><span className="os-mono text-[12.5px]">{apps.filter((app) => !app.hidden).length}</span></Row>
      </Group>
      <Group title="Architektur" footer="Jede Anwendung läuft in einem eigenen, gleich-originigen Fenster. Rechte werden ausschließlich serverseitig durchgesetzt; FIB OS blendet nur aus, was du nicht öffnen darfst.">
        <Row label="Window Manager, Dock, Suche, Mitteilungen, Arbeitsflächen" />
      </Group>
    </>
  )
}

