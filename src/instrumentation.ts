export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    // Ein lokaler Dev-Server hängt oft an derselben Datenbank und demselben Bot wie
    // die Produktion – Bot und Hintergrund-Jobs würden dann alles doppelt erledigen
    // (doppelte Einträge, doppelte DMs). Nur auf ausdrücklichen Wunsch einschalten.
    if (process.env.NODE_ENV !== 'production' && process.env.FIB_DEV_BACKGROUND !== '1') {
      console.warn('[Dev] Discord-Bot und Hintergrund-Jobs sind im Entwicklungsmodus aus. FIB_DEV_BACKGROUND=1 schaltet sie ein.')
      return
    }
    const { ensureDesignEmojis } = await import('./lib/discord/discord-design-emojis')
    ensureDesignEmojis()
    const { ensureSystemBot } = await import('./lib/system-bot/runtime')
    await ensureSystemBot()
    const { ensureLeadershipGroupSync } = await import('./lib/units/leadership-groups-server')
    ensureLeadershipGroupSync()
    const { ensureClipCompressionWorker } = await import('./lib/media/clip-compression')
    ensureClipCompressionWorker()
    const { ensurePhotoCatalogSync } = await import('./lib/investigations/investigation-photos')
    ensurePhotoCatalogSync()
    const { ensureHirePingCleanup } = await import('./lib/discord/hire-ping')
    ensureHirePingCleanup()
    const { ensureUploadCleanupWorker } = await import('./lib/media/upload-sessions')
    ensureUploadCleanupWorker()
    const { ensureManualDutyWorker } = await import('./lib/duty/manual-duty')
    ensureManualDutyWorker()
    const { ensureDutyStatusPanelRefresher } = await import('./lib/discord/discord-integration')
    ensureDutyStatusPanelRefresher()
    const { migrateClipChannelEmployeeAccess } = await import('./lib/discord/discord-integration')
    void migrateClipChannelEmployeeAccess()
      .then((count) => { if (count > 0) console.log(`[DiscordClips] ${count} Clips-Channels für Mitarbeiter freigegeben`) })
      .catch((error) => console.error('[DiscordClips] Clips-Channels konnten nicht freigegeben werden:', error))
    const { ensureDiscordGateway } = await import('./lib/discord/discord-gateway')
    ensureDiscordGateway()
    const { ensureDiscordRestyle } = await import('./lib/discord/discord-restyle-server')
    ensureDiscordRestyle()
    const { ensureAgentStatusAutomationWorker } = await import('./lib/agents/absence-status')
    ensureAgentStatusAutomationWorker()
    const { ensureWeeklyReportWorker } = await import('./lib/duty/weekly-report-server')
    ensureWeeklyReportWorker()
    const { ensureCongratsWorker } = await import('./lib/agents/congrats-server')
    ensureCongratsWorker()
    const { ensureStorageLogWorker } = await import('./lib/storage-logs/storage-logs-server')
    ensureStorageLogWorker()
    const { ensureMdtCaseSync } = await import('./lib/mdt/mdt-sync')
    ensureMdtCaseSync()
    const [{ ensureDatabaseBackupScheduler }, { prisma }] = await Promise.all([import('./lib/core/database-backup'), import('./lib/prisma')])
    ensureDatabaseBackupScheduler(prisma)
    const { migrateContractSignatures } = await import('./lib/contracts/contract-signature-migration')
    void migrateContractSignatures()
      .then((count) => { if (count > 0) console.log(`[Contracts] ${count} fehlende Unterschriftszeilen angelegt`) })
      .catch((error) => console.error('[Contracts] Unterschriftszeilen konnten nicht angelegt werden:', error))
  }
}
