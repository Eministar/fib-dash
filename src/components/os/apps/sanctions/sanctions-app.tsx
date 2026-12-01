'use client'

import { BookOpen, Check, CircleSlash, Gavel, Hourglass, Plus, RefreshCw, ShieldCheck, Stamp as StampIcon } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'
import { PENAL_GRADE_ORDER, PENAL_GRADE_RULES, SANCTION_LEVELS, SANCTION_VIOLATIONS, type PenalGrade } from '@/lib/sanctions/sanction-catalog'

import { useOs } from '../../core/os-context'
import {
  AppShell,
  DataTable,
  Dossier,
  EmptyState,
  ErrorState,
  GroupBox,
  InfoGrid,
  ListRow,
  Loading,
  SearchField,
  SidebarItem,
  SidebarSection,
  Stamp,
  Tag,
  ToolbarButton,
  ToolbarSpacer,
  ToolbarTitle,
  api,
  formatDate,
  type Column,
} from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'
import { SANCTION_STATUS, displayBadge } from '../personnel/types'

interface SanctionItem {
  id: string
  reason: string
  penalGrade: string
  level: string
  violationCode: string | null
  penalty: string | null
  status: string
  suspendedUntil: string | null
  executedAt: string | null
  confirmedAt: string | null
  createdAt: string
  issuedByUserId: string | null
  issuedBy: { displayName: string } | null
  confirmedBy?: { displayName: string } | null
  agent: { id: string; firstName: string; lastName: string; badgeNumber: string; status: string; rank: { name: string; color: string } | null } | null
  previousFirstName: string | null
  previousLastName: string | null
  previousBadgeNumber: string | null
}

type View = { kind: 'all' } | { kind: 'status'; status: string } | { kind: 'confirm' } | { kind: 'grade'; grade: string } | { kind: 'catalog' }

const STATUS_TONE: Record<string, 'warning' | 'muted' | 'info' | 'danger'> = { ISSUED: 'warning', EXECUTED: 'muted', IN_COURT: 'info', UPHELD: 'danger', REVOKED: 'muted' }
const GRADE_COLOR: Record<string, string> = { '1': '#8e8e93', '2': '#64d2ff', '3': '#ffd60a', '4': '#ff9f0a', '5': '#ff453a', '6': '#bf5af2' }

function agentLabel(item: SanctionItem) {
  if (item.agent) return `${item.agent.firstName} ${item.agent.lastName}`
  return [item.previousFirstName, item.previousLastName].filter(Boolean).join(' ') || 'Gelöschter Agent'
}

const needsConfirmation = (item: SanctionItem) => ['5', '6'].includes(item.penalGrade) && !item.confirmedAt && item.status === 'ISSUED'

export function SanctionsApp() {
  const chrome = useWindowChrome()
  const url = new URL(chrome.path ?? '/sanktionen', 'https://fib.invalid')
  const catalog = url.pathname.endsWith('/katalog') || url.pathname === '/hr/sanktionskatalog' || url.searchParams.get('view') === 'katalog'
  return <SanctionsRegister key={String(catalog)} catalog={catalog} />
}

function SanctionsRegister({ catalog }: { catalog: boolean }) {
  const { wm, user } = useOs()
  const [view, setView] = useState<View>(catalog ? { kind: 'catalog' } : { kind: 'all' })
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const { data, loading, error, refetch } = useFetch<SanctionItem[]>(view.kind === 'catalog' ? null : '/api/sanctions', 60_000)
  const canManage = hasPermission(user, 'sanctions:manage')
  const canConfirm = hasPermission(user, 'sanctions:confirm')
  const items = useMemo(() => data ?? [], [data])

  const visible = useMemo(() => items.filter((item) => {
    if (view.kind === 'status' && item.status !== view.status) return false
    if (view.kind === 'confirm' && !needsConfirmation(item)) return false
    if (view.kind === 'grade' && item.penalGrade !== view.grade) return false
    if (search.trim() && !matchesSearch(search, [agentLabel(item), item.reason, item.agent?.badgeNumber, item.penalty, item.issuedBy?.displayName])) return false
    return true
  }), [items, search, view])

  const selected = visible.find((item) => item.id === selectedId) ?? null
  const is = (candidate: View) => JSON.stringify(candidate) === JSON.stringify(view)

  const act = async (id: string, action: 'EXECUTE' | 'CONFIRM' | 'REVOKE', label: string) => {
    setBusy(true)
    setMessage(null)
    try {
      await api(`/api/sanctions/${id}`, { method: 'PATCH', body: { action } })
      setMessage({ tone: 'ok', text: label })
      await refetch()
    } catch (cause) {
      setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen' })
    } finally {
      setBusy(false)
    }
  }

  const columns: Column<SanctionItem>[] = [
    { key: 'date', header: 'Datum', width: 96, render: (item) => <span className="os-mono text-[12px]">{formatDate(item.createdAt)}</span>, sortValue: (item) => new Date(item.createdAt).getTime() },
    { key: 'agent', header: 'Agent', width: 200, render: (item) => <span className="truncate font-medium">{agentLabel(item)}</span>, sortValue: (item) => agentLabel(item) },
    { key: 'grade', header: 'PG', width: 56, render: (item) => <span className="os-mono font-bold" style={{ color: GRADE_COLOR[item.penalGrade] }}>{item.penalGrade}</span>, sortValue: (item) => Number(item.penalGrade) },
    { key: 'measure', header: 'Maßnahme', width: 190, render: (item) => SANCTION_LEVELS[item.level as keyof typeof SANCTION_LEVELS]?.measure ?? `Stufe ${item.level}` },
    { key: 'reason', header: 'Grund', render: (item) => <span className="text-[color:var(--os-text-2)]">{item.reason}</span> },
    {
      key: 'status', header: 'Status', width: 140,
      render: (item) => needsConfirmation(item) ? <Tag tone="danger">Bestätigung offen</Tag> : <Tag tone={STATUS_TONE[item.status]}>{SANCTION_STATUS[item.status] ?? item.status}</Tag>,
      sortValue: (item) => item.status,
    },
  ]

  const counts = useMemo(() => {
    const result: Record<string, number> = {}
    for (const item of items) result[item.status] = (result[item.status] ?? 0) + 1
    return result
  }, [items])

  const sidebar = (
    <>
      <SidebarSection title="Register">
        <SidebarItem icon={<Gavel size={14} />} label="Alle Sanktionen" count={items.length} active={is({ kind: 'all' })} onClick={() => setView({ kind: 'all' })} />
        <SidebarItem icon={<ShieldCheck size={14} />} color="var(--os-danger)" label="Vier-Augen offen" count={items.filter(needsConfirmation).length} active={is({ kind: 'confirm' })} onClick={() => setView({ kind: 'confirm' })} />
        {Object.entries(SANCTION_STATUS).map(([status, label]) => (
          <SidebarItem key={status} icon={<StampIcon size={13} />} color="var(--os-text-2)" label={label} count={counts[status] ?? 0} active={is({ kind: 'status', status })} onClick={() => setView({ kind: 'status', status })} />
        ))}
      </SidebarSection>
      <SidebarSection title="Penal Grade">
        {PENAL_GRADE_ORDER.map((grade) => (
          <SidebarItem key={grade} icon={<span className="os-mono text-[11px] font-bold">{grade}</span>} color={GRADE_COLOR[grade]} label={PENAL_GRADE_RULES[grade].severity} count={items.filter((item) => item.penalGrade === grade).length} active={is({ kind: 'grade', grade })} onClick={() => setView({ kind: 'grade', grade })} />
        ))}
      </SidebarSection>
      <SidebarSection title="Nachschlagen">
        <SidebarItem icon={<BookOpen size={14} />} label="Sanktionskatalog" active={view.kind === 'catalog'} onClick={() => setView({ kind: 'catalog' })} />
      </SidebarSection>
    </>
  )

  const inspector = selected ? (
    <div className="p-4">
      <Dossier tab={`Vorgang · PG ${selected.penalGrade}`}>
        <div className="p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold">{agentLabel(selected)}</p>
              <p className="os-file-no">FIB-{displayBadge(selected.agent?.badgeNumber ?? selected.previousBadgeNumber)}</p>
            </div>
            <Stamp tone={selected.status === 'REVOKED' ? 'gray' : selected.status === 'EXECUTED' ? 'blue' : 'red'}>{SANCTION_STATUS[selected.status] ?? selected.status}</Stamp>
          </div>
          <p className="mt-3 text-[13px] leading-relaxed" data-selectable>{selected.reason}</p>
          <div className="mt-4">
            <InfoGrid items={[
              { label: 'Maßnahme', value: SANCTION_LEVELS[selected.level as keyof typeof SANCTION_LEVELS]?.measure ?? selected.level },
              { label: 'Strafmaß', value: selected.penalty || '—' },
              { label: 'Ausgestellt', value: `${formatDate(selected.createdAt)} · ${selected.issuedBy?.displayName ?? '—'}` },
              { label: 'Vollzogen', value: formatDate(selected.executedAt) },
              { label: 'Bestätigt', value: selected.confirmedAt ? `${formatDate(selected.confirmedAt)} · ${selected.confirmedBy?.displayName ?? ''}` : '—' },
              { label: 'Ausgesetzt bis', value: formatDate(selected.suspendedUntil) },
            ]} />
          </div>
        </div>
      </Dossier>
      {message && <p role="status" className="mt-3 text-[12px]" style={{ color: message.tone === 'ok' ? 'var(--os-success)' : 'var(--os-danger)' }}>{message.text}</p>}
      <div className="mt-4 flex flex-col gap-2">
        {canConfirm && needsConfirmation(selected) && selected.issuedByUserId !== user.id && (
          <button type="button" className="os-button" data-variant="primary" disabled={busy} onClick={() => void act(selected.id, 'CONFIRM', 'Sanktion bestätigt')}><ShieldCheck size={13} /> Vier-Augen bestätigen</button>
        )}
        {canManage && selected.status === 'ISSUED' && (
          <button type="button" className="os-button" disabled={busy} onClick={() => void act(selected.id, 'EXECUTE', 'Als vollzogen vermerkt')}><Check size={13} /> Als vollzogen vermerken</button>
        )}
        {canManage && selected.status !== 'REVOKED' && (
          <button type="button" className="os-button" data-variant="danger" disabled={busy} onClick={() => void act(selected.id, 'REVOKE', 'Sanktion aufgehoben')}><CircleSlash size={13} /> Aufheben</button>
        )}
        {selected.agent && <button type="button" className="os-button" data-variant="plain" onClick={() => wm.openPath(`/agents/${selected.agent!.id}`)}>Personalakte öffnen</button>}
      </div>
    </div>
  ) : view.kind === 'catalog' ? null : <EmptyState title="Kein Vorgang gewählt" />

  return (
    <AppShell
      sidebar={sidebar}
      inspector={inspector}
      toolbar={(
        <>
          <ToolbarTitle title={view.kind === 'catalog' ? 'Sanktionskatalog' : 'Sanktionen'} subtitle={view.kind === 'catalog' ? 'Interner FIB-Dienststandard' : `${visible.length} Vorgänge`} />
          <ToolbarSpacer />
          {view.kind !== 'catalog' && <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />}
          {canManage && <ToolbarButton icon={<Plus size={17} />} label="Agent für neue Sanktion auswählen" primary onClick={() => wm.openPath('/agents?action=sanction')} />}
          <SearchField value={search} onChange={setSearch} placeholder={view.kind === 'catalog' ? 'Verstoß suchen' : 'Agent, Grund, Strafmaß'} width={200} />
        </>
      )}
    >
      {view.kind === 'catalog' ? <Catalog search={search} />
        : error && !data ? <ErrorState message={error} onRetry={() => void refetch()} />
        : loading && !data ? <Loading />
        : (
          <DataTable
            label="Sanktionen"
            rows={visible}
            columns={columns}
            selectedId={selectedId}
            onSelect={(item) => setSelectedId(item.id)}
            initialSort={{ key: 'date', dir: 'desc' }}
            empty={<EmptyState icon={<Hourglass size={28} />} title="Keine Vorgänge" text="In dieser Ansicht gibt es keine Sanktionen." />}
          />
        )}
    </AppShell>
  )
}

function Catalog({ search }: { search: string }) {
  return (
    <div className="mx-auto max-w-[860px] px-6 pb-10 pt-6">
      {PENAL_GRADE_ORDER.map((grade: PenalGrade) => {
        const rule = PENAL_GRADE_RULES[grade]
        const violations = SANCTION_VIOLATIONS.filter((violation) => violation.grade === grade && (!search.trim() || matchesSearch(search, [violation.label, violation.code])))
        if (search.trim() && violations.length === 0) return null
        return (
          <div key={grade} className="mb-6">
            <Dossier tab={`Penal Grade ${grade} · ${rule.severity}`}>
              <div className="p-4">
                <p className="text-[13px] text-[color:var(--os-text-2)]">{rule.description}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Tag color={GRADE_COLOR[grade]}>Folge: {rule.typicalConsequence}</Tag>
                  {rule.regularLevels.map((level) => <Tag key={level}>Stufe {level} · {SANCTION_LEVELS[level].measure}</Tag>)}
                </div>
              </div>
              <GroupBox>
                {violations.map((violation) => (
                  <ListRow key={violation.code}>
                    <span className="flex items-baseline justify-between gap-3">
                      <span>{violation.label}</span>
                      <span className="os-mono text-[11px] text-[color:var(--os-text-3)]">{violation.code}</span>
                    </span>
                  </ListRow>
                ))}
              </GroupBox>
            </Dossier>
          </div>
        )
      })}
    </div>
  )
}
