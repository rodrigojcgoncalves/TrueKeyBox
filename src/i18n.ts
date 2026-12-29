export type Language = "en" | "pt";

export interface Strings {
  locale: string;
  sidebar: {
    ariaLabel: string;
    navAriaLabel: string;
    reloadTitle: string;
    localTracks: (count: string) => string;
    openingDb: string;
    noLibrary: string;
    rbOpenNotice: string;
    sectionCollection: string;
    recentlyAdded: string;
    allTracks: string;
    sectionPlaylists: string;
    togglePlaylistsLabel: (open: boolean) => string;
    loadingTree: string;
    noPlaylists: string;
    unnamedPlaylist: string;
    settings: string;
    switchToLight: string;
    switchToDark: string;
    updateAvailable: (version: string) => string;
    updateAvailableTooltip: (version: string) => string;
  };
  toolbar: {
    ariaLabel: string;
    searchPlaceholder: string;
    searchAriaLabel: string;
    filterGroupAriaLabel: string;
    filterAll: string;
    filterUnanalyzed: string;
    filterDivergent: string;
    filterHigh: string;
    filterLow: string;
    cancel: string;
    analyzeSelected: (n: number) => string;
    analyzeVisible: (n: number) => string;
  };
  progress: {
    analyzing: (completed: number, total: number, pct: number, cached: number) => string;
    error: (msg: string) => string;
    cancelled: string;
    finished: string;
    summary: (cached: number, analyzed: number, errors: number) => string;
  };
  welcome: {
    title: string;
    leadBeforeCode: string;
    leadAfterCode: string;
    step1Title: string;
    step1Body: string;
    step2Title: string;
    step2Body: string;
    step3Title: string;
    step3Body: string;
    openRecent: (n: number) => string;
    openSettings: string;
  };
  states: {
    loadingLibrary: string;
    libraryErrorTitle: string;
    retry: string;
    emptyFilterTitle: string;
    emptyFilterBody: string;
  };
  table: {
    selectAllTitle: string;
    selectAllAriaLabel: string;
    selectTrackAriaLabel: (name: string) => string;
    colTitle: string;
    colArtist: string;
    colFmt: string;
    colBpm: string;
    colCurrentKey: string;
    colNewKey: string;
    colConfidence: string;
    colTop3: string;
    colComment: string;
    colStatus: string;
    untitled: string;
    statusPending: string;
    statusUnsupported: string;
    statusError: string;
    statusCached: string;
    statusAnalyzed: string;
    analyzeSingleTitle: string;
    analyzeSingleAriaLabel: (name: string) => string;
    previewPlayTitle: string;
    previewPauseTitle: string;
    previewResumeTitle: string;
    previewPlayAriaLabel: (name: string) => string;
    previewPauseAriaLabel: (name: string) => string;
    previewResumeAriaLabel: (name: string) => string;
    manualOverrideLabel: string;
    manualOverrideTooltip: (primary: string) => string;
    revertManualTitle: (primary: string) => string;
    revertManualAriaLabel: (name: string, primary: string) => string;
    chooseAlternativeTitle: string;
    alternativesHeading: string;
    promoteCandidateTitle: (keyLabel: string, pct: number) => string;
    revealInExplorerTitle: string;
    revealInExplorerAriaLabel: (name: string) => string;
    errorFileNotFound: string;
    errorPermissionDenied: string;
    errorInvalidFormat: string;
    errorUnsupportedSampleRate: string;
    errorSilentAudio: string;
    errorGeneric: (detail: string) => string;
  };
  preview: {
    ariaLabel: string;
    statusPlaying: string;
    statusPaused: string;
    pause: string;
    resume: string;
    stop: string;
  };
  footer: {
    viewSummary: (visible: string, selected: string) => string;
    welcomeSummary: (total: string) => string;
    loadingLibrary: string;
    selectDivergentsTitle: (pct: number) => string;
    selectDivergents: (n: number) => string;
    clearSelection: string;
    viewBackupDetails: string;
    rbChecking: string;
    rbOpen: (procs: string) => string;
    rbClosed: string;
    rbOpenTooltip: (procs: string) => string;
    rbClosedTooltip: string;
    applyChanges: (n: number) => string;
    applyBlockedRbOpen: string;
    applyBlockedNone: string;
    applyTooltip: string;
  };
  notices: {
    rbCheckError: (err: string) => string;
    writeBlockedClose: (procs: string) => string;
    writeBlockedOpen: (procs: string) => string;
    appliedOk: (count: number) => string;
    listBackupsError: (err: string) => string;
    restoreBlocked: (procs: string) => string;
    restoredOk: (id: string, hashPrefix: string) => string;
    restoreError: (err: string) => string;
    openUrlError: (err: string) => string;
    revealError: (err: string) => string;
    previewError: (err: string) => string;
    closeBlockedWrite: string;
    closeBlockedRestore: string;
    closeCancelError: (err: string) => string;
    dismissNotice: string;
  };
  settings: {
    title: string;
    closeAriaLabel: string;
    tabsAriaLabel: string;
    tabGeneral: string;
    tabView: string;
    languageHeading: string;
    languageHint: string;
    languageGroupAriaLabel: string;
    notationHeading: string;
    notationSample: string;
    notationGroupAriaLabel: string;
    thresholdHeading: string;
    thresholdHint: string;
    thresholdAriaLabel: string;
    safetyHeading: string;
    safetyHintBeforeCode: string;
    safetyHintAfterCode: string;
    openBackups: string;
    aboutHeading: string;
    aboutHint: string;
    versionAriaLabel: (version: string) => string;
    updateAvailableTitle: (version: string) => string;
    updateAvailableHint: string;
    openRelease: string;
    reportBug: string;
    appearanceHeading: string;
    appearanceHint: string;
    themeGroupAriaLabel: string;
    themeLight: string;
    themeDark: string;
    columnsHeading: string;
    columnsHint: string;
    colArtist: string;
    colTop3: string;
    colComments: string;
  };
  modals: {
    largeBatchTitle: string;
    largeBatchDescBeforeCount: string;
    largeBatchDescAfterCount: string;
    largeBatchNotice: string;
    cancel: string;
    startAnalysis: (count: string) => string;
    applyTitle: string;
    applyDescBeforeCount: string;
    applyDescMid: string;
    applyDescAfterCode: string;
    applyNoticeBeforeCode: string;
    applyNoticeMid: string;
    applyNoticeAfterCode: string;
    applyPreviewAriaLabel: string;
    applyPreviewMore: (n: number) => string;
    applying: string;
    confirmAndApply: (n: number) => string;
    closeAnalysisTitle: string;
    closeAnalysisDesc: string;
    closeAnalysisNotice: string;
    closeAnalysisKeepRunning: string;
    closeAnalysisConfirm: string;
    closeAnalysisClosing: string;
  };
  backups: {
    title: string;
    closeAriaLabel: string;
    rbOpenWarning: (procs: string) => string;
    confirmRestoreLead: (id: string, date: string, count: number) => string;
    subsequentWarningTitle: string;
    subsequentWarningBodyBeforeCode: string;
    subsequentWarningBodyAfterCode: string;
    subsequentUnverifiedTitle: string;
    subsequentUnverifiedBodyBeforeCode: string;
    subsequentUnverifiedBodyAfterCode: string;
    quarantineNoteBeforeCode: string;
    quarantineNoteAfterCode: string;
    back: string;
    restoring: string;
    confirmRestore: string;
    loadingHistory: string;
    emptyHistory: string;
    tracksLabel: (n: number) => string;
    hideDetails: string;
    viewDetails: string;
    restore: string;
    loadingManifest: string;
    detailsError: (err: string) => string;
    subsequentInlineTitle: string;
    subsequentInlineBodyBeforeCode: string;
    subsequentInlineBodyAfterCode: string;
    noChangesInManifest: string;
    revertCaption: (n: number) => string;
    previousKeyFallback: string;
    trackFallback: (id: string) => string;
    close: string;
    statusApplied: string;
    statusRestored: string;
    statusRolledBackAuto: string;
    statusFailed: string;
  };
}

export const STRINGS: Record<Language, Strings> = {
  en: {
    locale: "en-US",
    sidebar: {
      ariaLabel: "Rekordbox library",
      navAriaLabel: "Views and playlists",
      reloadTitle: "Reload library",
      localTracks: (count) => `${count} local tracks`,
      openingDb: "Opening master.db…",
      noLibrary: "No library loaded",
      rbOpenNotice: "Rekordbox is open — reading safely from a temporary copy; writing is locked.",
      sectionCollection: "Collection",
      recentlyAdded: "Recently Added",
      allTracks: "All Tracks",
      sectionPlaylists: "Playlists",
      togglePlaylistsLabel: (open) => (open ? "Collapse playlists" : "Expand playlists"),
      loadingTree: "Loading playlist tree…",
      noPlaylists: "No standard playlists found.",
      unnamedPlaylist: "(untitled)",
      settings: "Settings",
      switchToLight: "Switch to Light mode",
      switchToDark: "Switch to Dark mode",
      updateAvailable: (version) => `Update available · v${version}`,
      updateAvailableTooltip: (version) =>
        `TrueKeyBox v${version} is available. Open Settings to view the release.`,
    },
    toolbar: {
      ariaLabel: "Review and analysis controls",
      searchPlaceholder: "Search title or artist…",
      searchAriaLabel: "Search by title or artist",
      filterGroupAriaLabel: "Quick filter",
      filterAll: "All",
      filterUnanalyzed: "Unanalyzed",
      filterDivergent: "Mismatches",
      filterHigh: "High conf.",
      filterLow: "Low conf.",
      cancel: "Cancel",
      analyzeSelected: (n) => `Analyze selected (${n})`,
      analyzeVisible: (n) => `Analyze visible (${n})`,
    },
    progress: {
      analyzing: (completed, total, pct, cached) =>
        `Analyzing ${completed} of ${total} tracks (${pct}%) · cached: ${cached}`,
      error: (msg) => `Analysis error: ${msg}`,
      cancelled: "Analysis cancelled",
      finished: "Analysis complete",
      summary: (cached, analyzed, errors) =>
        `${cached} cached · ${analyzed} analyzed${errors > 0 ? ` · ${errors} error(s)` : ""}`,
    },
    welcome: {
      title: "Select a playlist to get started",
      leadBeforeCode: "Review and update musical keys in your Rekordbox ",
      leadAfterCode: " directly, without ever modifying your audio files.",
      step1Title: "Close Rekordbox before writing",
      step1Body:
        "You can browse and analyze while Rekordbox is open; writing and restore unlock automatically once it closes.",
      step2Title: 'Pick a playlist or "Recently Added"',
      step2Body:
        "Choose a focused batch from the sidebar instead of loading your entire collection at once.",
      step3Title: "Analyze, review confidence and apply",
      step3Body:
        "Every write creates an atomic SHA-256 verified backup with full rollback available in Settings.",
      openRecent: (n) => `Open "Recently Added" (${n})`,
      openSettings: "Settings & Backups",
    },
    states: {
      loadingLibrary: "Loading library",
      libraryErrorTitle: "Could not read Rekordbox library",
      retry: "Try again",
      emptyFilterTitle: "No tracks match the current filters",
      emptyFilterBody: "Adjust the search, quick filter, or select another playlist from the sidebar.",
    },
    table: {
      selectAllTitle: "Click to select/clear visible tracks · Double-click to clear all selection",
      selectAllAriaLabel: "Select or clear visible tracks",
      selectTrackAriaLabel: (name) => `Select ${name}`,
      colTitle: "Title",
      colArtist: "Artist",
      colFmt: "Fmt",
      colBpm: "BPM",
      colCurrentKey: "Current",
      colNewKey: "New Key",
      colConfidence: "Confidence",
      colTop3: "Top-3",
      colComment: "Comment",
      colStatus: "Status",
      untitled: "(untitled)",
      statusPending: "Pending",
      statusUnsupported: "Unsupported",
      statusError: "Error",
      statusCached: "Cached",
      statusAnalyzed: "Analyzed",
      analyzeSingleTitle: "Analyze this track",
      analyzeSingleAriaLabel: (name) => `Analyze ${name}`,
      previewPlayTitle: "Preview audio (starts at 40%)",
      previewPauseTitle: "Pause preview",
      previewResumeTitle: "Resume preview",
      previewPlayAriaLabel: (name) => `Preview ${name}`,
      previewPauseAriaLabel: (name) => `Pause preview of ${name}`,
      previewResumeAriaLabel: (name) => `Resume preview of ${name}`,
      manualOverrideLabel: "Manual",
      manualOverrideTooltip: (primary) => `Manually chosen (S-KEY #1: ${primary})`,
      revertManualTitle: (primary) => `Revert to S-KEY #1 (${primary})`,
      revertManualAriaLabel: (name, primary) => `Revert ${name} to S-KEY #1 (${primary})`,
      chooseAlternativeTitle: "Click to choose from Top-3 alternatives",
      alternativesHeading: "Top-3 suggestions",
      promoteCandidateTitle: (keyLabel, pct) => `Use ${keyLabel} (${pct}%) as New Key`,
      revealInExplorerTitle: "Open folder in Windows Explorer",
      revealInExplorerAriaLabel: (name) => `Open folder for ${name} in Windows Explorer`,
      errorFileNotFound: "Audio file not found on disk",
      errorPermissionDenied: "Permission denied while reading audio file",
      errorInvalidFormat: "Invalid or corrupted audio format",
      errorUnsupportedSampleRate: "Unsupported audio sample rate",
      errorSilentAudio: "Audio file is empty or silent",
      errorGeneric: (detail) => `Analysis error: ${detail}`,
    },
    preview: {
      ariaLabel: "Audio preview controls",
      statusPlaying: "Preview",
      statusPaused: "Paused",
      pause: "Pause",
      resume: "Resume",
      stop: "Stop",
    },
    footer: {
      viewSummary: (visible, selected) => `${visible} visible · ${selected} selected`,
      welcomeSummary: (total) => `${total} local tracks · choose a playlist`,
      loadingLibrary: "Loading library…",
      selectDivergentsTitle: (pct) => `Select mismatched tracks with confidence ≥ ${pct}%`,
      selectDivergents: (n) => `Select mismatches (${n})`,
      clearSelection: "Clear selection",
      viewBackupDetails: "View backup details",
      rbChecking: "Checking RB…",
      rbOpen: (procs) => `Rekordbox open (${procs})`,
      rbClosed: "Rekordbox closed",
      rbOpenTooltip: (procs) => `Active processes: ${procs} (automatic check)`,
      rbClosedTooltip: "No rekordbox.exe or rekordboxAgent.exe process detected (automatic check)",
      applyChanges: (n) => `Apply changes (${n})`,
      applyBlockedRbOpen: "Close Rekordbox and rekordboxAgent to enable writing",
      applyBlockedNone: "Select at least one analyzed track with a different key",
      applyTooltip: "Apply selected key changes to master.db",
    },
    notices: {
      rbCheckError: (err) => `Failed to check Rekordbox status: ${err}`,
      writeBlockedClose: (procs) => `Write locked: close ${procs} before applying.`,
      writeBlockedOpen: (procs) => `Write locked: ${procs} is currently running.`,
      appliedOk: (count) => `${count} track(s) updated in master.db.`,
      listBackupsError: (err) => `Failed to load backups: ${err}`,
      restoreBlocked: (procs) => `Restore locked: close ${procs} before restoring.`,
      restoredOk: (id, hashPrefix) => `Backup ${id} restored (SHA-256 ${hashPrefix}…).`,
      restoreError: (err) => `Restore failed: ${err}`,
      openUrlError: (err) => `Could not open browser link: ${err}`,
      revealError: (err) => `Could not open folder in Explorer: ${err}`,
      previewError: (err) => `Could not play audio preview: ${err}`,
      closeBlockedWrite:
        "A write to master.db is currently in progress. Please wait for it to finish before closing TrueKeyBox.",
      closeBlockedRestore:
        "A backup restore to master.db is currently in progress. Please wait for it to finish before closing TrueKeyBox.",
      closeCancelError: (err) => `Could not close window: ${err}`,
      dismissNotice: "Dismiss notice",
    },
    settings: {
      title: "Settings",
      closeAriaLabel: "Close settings",
      tabsAriaLabel: "Settings sections",
      tabGeneral: "General",
      tabView: "View",
      languageHeading: "Language",
      languageHint: "Switch the interface language immediately.",
      languageGroupAriaLabel: "Interface language",
      notationHeading: "Key notation",
      notationSample: "Preview (A minor):",
      notationGroupAriaLabel: "Key notation",
      thresholdHeading: "High confidence threshold",
      thresholdHint:
        'Used by the "High conf." filter and the "Select mismatches" batch shortcut.',
      thresholdAriaLabel: "High confidence threshold",
      safetyHeading: "Safety & Backups",
      safetyHintBeforeCode: "Browse write history for ",
      safetyHintAfterCode:
        ", inspect every modified track, and restore any SHA-256 verified backup.",
      openBackups: "Backups / Rollback",
      aboutHeading: "About & Support",
      aboutHint:
        "Check your installed version or open a pre-filled bug report on GitHub without sharing local files.",
      versionAriaLabel: (version) => `TrueKeyBox version ${version}`,
      updateAvailableTitle: (version) => `Update available (v${version})`,
      updateAvailableHint: "A newer release of TrueKeyBox is available on GitHub.",
      openRelease: "View release",
      reportBug: "Report a bug",
      appearanceHeading: "Appearance",
      appearanceHint: "Switch instantly between soft Light mode and Dark mode.",
      themeGroupAriaLabel: "Interface theme",
      themeLight: "Light",
      themeDark: "Dark",
      columnsHeading: "Table columns",
      columnsHint: "Show or hide secondary columns to keep the table clean without horizontal scrolling.",
      colArtist: "Artist",
      colTop3: "Alternatives (Top-3)",
      colComments: "Comments",
    },
    modals: {
      largeBatchTitle: "Confirm large batch analysis",
      largeBatchDescBeforeCount: "You are about to analyze ",
      largeBatchDescAfterCount:
        " tracks. Depending on what is already cached, this may take several minutes.",
      largeBatchNotice:
        "Previously analyzed tracks are reused instantly from local cache, and you can cancel at any time without affecting your library.",
      cancel: "Cancel",
      startAnalysis: (count) => `Start analysis (${count})`,
      applyTitle: "Confirm write to master.db",
      applyDescBeforeCount: "This will update ",
      applyDescMid: " local track(s) in ",
      applyDescAfterCode: " (incrementing TrackInfoUpdated and syncing USN; audio files are never modified).",
      applyNoticeBeforeCode:
        "Before writing, TrueKeyBox automatically creates a SHA-256 verified atomic backup and validates ",
      applyNoticeMid: " + ",
      applyNoticeAfterCode: ". Any failure triggers automatic bit-exact rollback.",
      applyPreviewAriaLabel: "Summary of first changes",
      applyPreviewMore: (n) => `… and ${n} more track(s).`,
      applying: "Applying & verifying…",
      confirmAndApply: (n) => `Confirm and apply (${n})`,
      closeAnalysisTitle: "Cancel analysis in progress and close?",
      closeAnalysisDesc:
        "An audio key analysis is still running. Do you want to cancel it and close TrueKeyBox?",
      closeAnalysisNotice:
        "Tracks already analyzed remain saved in local cache. Your Rekordbox library is not affected.",
      closeAnalysisKeepRunning: "Continue analyzing",
      closeAnalysisConfirm: "Cancel analysis and close",
      closeAnalysisClosing: "Closing…",
    },
    backups: {
      title: "Backups & Rollback",
      closeAriaLabel: "Close backups window",
      rbOpenWarning: (procs) => `Rekordbox is open (${procs}) — close it before restoring a backup.`,
      confirmRestoreLead: (id, date, count) =>
        `Confirm bit-exact restore of backup ${id} (${date}, ${count} track(s))?`,
      subsequentWarningTitle: "Subsequent changes detected in master.db:",
      subsequentWarningBodyBeforeCode: " restoring this backup replaces the entire ",
      subsequentWarningBodyAfterCode:
        " file and overwrites any edits made afterwards in Rekordbox (new cues, playlists, or imported tracks). The current version is moved to quarantine before restoring.",
      subsequentUnverifiedTitle: "Could not verify subsequent changes in master.db:",
      subsequentUnverifiedBodyBeforeCode: " assume later edits may exist — restoring replaces the entire ",
      subsequentUnverifiedBodyAfterCode:
        " file and overwrites any changes made afterwards in Rekordbox (your current version is kept in quarantine).",
      quarantineNoteBeforeCode: "Your current ",
      quarantineNoteAfterCode:
        " will be preserved in quarantine before restoring the backup and verifying SHA-256 and SQLCipher integrity.",
      back: "Back",
      restoring: "Restoring…",
      confirmRestore: "Confirm restore",
      loadingHistory: "Loading backup history…",
      emptyHistory: "No backups recorded yet.",
      tracksLabel: (n) => `${n} track(s)`,
      hideDetails: "Hide details",
      viewDetails: "View details",
      restore: "Restore",
      loadingManifest: "Loading backup manifest…",
      detailsError: (err) => `Failed to read details: ${err}`,
      subsequentInlineTitle: "Subsequent changes in master.db:",
      subsequentInlineBodyBeforeCode: " restoring replaces the entire ",
      subsequentInlineBodyAfterCode:
        " file and overwrites later Rekordbox edits (the current version is kept in quarantine).",
      noChangesInManifest: "No track changes recorded in this manifest.",
      revertCaption: (n) => `Planned key reversion on restore (${n} track(s)):`,
      previousKeyFallback: "(previous)",
      trackFallback: (id) => `Track #${id}`,
      close: "Close",
      statusApplied: "Applied",
      statusRestored: "Restored",
      statusRolledBackAuto: "Auto rollback",
      statusFailed: "Failed",
    },
  },
  pt: {
    locale: "pt-PT",
    sidebar: {
      ariaLabel: "Biblioteca Rekordbox",
      navAriaLabel: "Vistas e playlists",
      reloadTitle: "Recarregar biblioteca",
      localTracks: (count) => `${count} faixas locais`,
      openingDb: "A abrir master.db…",
      noLibrary: "Sem biblioteca",
      rbOpenNotice: "Rekordbox aberto — leitura segura sobre cópia temporária; escrita bloqueada.",
      sectionCollection: "Coleção",
      recentlyAdded: "Adicionadas recentemente",
      allTracks: "Todas as faixas",
      sectionPlaylists: "Playlists",
      togglePlaylistsLabel: (open) => (open ? "Recolher playlists" : "Expandir playlists"),
      loadingTree: "A carregar árvore…",
      noPlaylists: "Nenhuma playlist normal encontrada.",
      unnamedPlaylist: "(sem nome)",
      settings: "Definições",
      switchToLight: "Mudar para modo Claro",
      switchToDark: "Mudar para modo Escuro",
      updateAvailable: (version) => `Nova versão · v${version}`,
      updateAvailableTooltip: (version) =>
        `O TrueKeyBox v${version} está disponível. Abre as Definições para ver a release.`,
    },
    toolbar: {
      ariaLabel: "Controlos de revisão e análise",
      searchPlaceholder: "Pesquisar título ou artista…",
      searchAriaLabel: "Pesquisar por título ou artista",
      filterGroupAriaLabel: "Filtro rápido",
      filterAll: "Todas",
      filterUnanalyzed: "Por analisar",
      filterDivergent: "Divergentes",
      filterHigh: "Alta conf.",
      filterLow: "Baixa conf.",
      cancel: "Cancelar",
      analyzeSelected: (n) => `Analisar selecionadas (${n})`,
      analyzeVisible: (n) => `Analisar visíveis (${n})`,
    },
    progress: {
      analyzing: (completed, total, pct, cached) =>
        `A analisar ${completed} de ${total} faixas (${pct}%) · em cache: ${cached}`,
      error: (msg) => `Erro na análise: ${msg}`,
      cancelled: "Análise cancelada",
      finished: "Análise concluída",
      summary: (cached, analyzed, errors) =>
        `${cached} em cache · ${analyzed} analisadas${errors > 0 ? ` · ${errors} erro(s)` : ""}`,
    },
    welcome: {
      title: "Selecione uma playlist para começar",
      leadBeforeCode: "Revê e corrige as tonalidades da tua biblioteca Rekordbox diretamente na ",
      leadAfterCode: ", sem nunca modificar os ficheiros de áudio.",
      step1Title: "Fecha o Rekordbox antes de gravar",
      step1Body:
        "Podes navegar e analisar com ele aberto; a escrita e o restauro desbloqueiam automaticamente ao fechar.",
      step2Title: 'Escolhe uma playlist ou "Adicionadas recentemente"',
      step2Body:
        "Seleciona na barra lateral um lote focado sem carregar toda a biblioteca de uma vez.",
      step3Title: "Analisa, revê a confiança e aplica",
      step3Body:
        "Cada escrita cria um backup atómico verificado por SHA-256 com rollback completo nas Definições.",
      openRecent: (n) => `Abrir "Adicionadas recentemente" (${n})`,
      openSettings: "Definições e Backups",
    },
    states: {
      loadingLibrary: "A carregar biblioteca",
      libraryErrorTitle: "Não foi possível ler a biblioteca do Rekordbox",
      retry: "Tentar novamente",
      emptyFilterTitle: "Nenhuma faixa corresponde aos filtros",
      emptyFilterBody: "Ajusta a pesquisa, o filtro rápido ou seleciona outra playlist na barra lateral.",
    },
    table: {
      selectAllTitle: "Clique para selecionar/limpar visíveis · Duplo clique limpa toda a seleção",
      selectAllAriaLabel: "Selecionar ou limpar faixas visíveis",
      selectTrackAriaLabel: (name) => `Selecionar ${name}`,
      colTitle: "Título",
      colArtist: "Artista",
      colFmt: "Fmt",
      colBpm: "BPM",
      colCurrentKey: "Key atual",
      colNewKey: "Key nova",
      colConfidence: "Confiança",
      colTop3: "Top-3",
      colComment: "Coment.",
      colStatus: "Estado",
      untitled: "(sem título)",
      statusPending: "Pendente",
      statusUnsupported: "Não suportado",
      statusError: "Erro",
      statusCached: "Em cache",
      statusAnalyzed: "Analisada",
      analyzeSingleTitle: "Analisar esta faixa",
      analyzeSingleAriaLabel: (name) => `Analisar ${name}`,
      previewPlayTitle: "Pré-escutar áudio (inicia aos 40%)",
      previewPauseTitle: "Pausar pré-escuta",
      previewResumeTitle: "Retomar pré-escuta",
      previewPlayAriaLabel: (name) => `Pré-escutar ${name}`,
      previewPauseAriaLabel: (name) => `Pausar pré-escuta de ${name}`,
      previewResumeAriaLabel: (name) => `Retomar pré-escuta de ${name}`,
      manualOverrideLabel: "Manual",
      manualOverrideTooltip: (primary) => `Escolhida manualmente (S-KEY #1: ${primary})`,
      revertManualTitle: (primary) => `Reverter para 1.ª sugestão S-KEY (${primary})`,
      revertManualAriaLabel: (name, primary) => `Reverter ${name} para 1.ª sugestão S-KEY (${primary})`,
      chooseAlternativeTitle: "Clica para escolher entre as alternativas Top-3",
      alternativesHeading: "Sugestões Top-3",
      promoteCandidateTitle: (keyLabel, pct) => `Usar ${keyLabel} (${pct}%) como Key nova`,
      revealInExplorerTitle: "Abrir pasta no Explorador do Windows",
      revealInExplorerAriaLabel: (name) => `Abrir pasta de ${name} no Explorador do Windows`,
      errorFileNotFound: "Ficheiro de áudio não encontrado no disco",
      errorPermissionDenied: "Sem permissão para ler o ficheiro de áudio",
      errorInvalidFormat: "Formato de áudio inválido ou corrompido",
      errorUnsupportedSampleRate: "Taxa de amostragem de áudio não suportada",
      errorSilentAudio: "Ficheiro de áudio vazio ou silencioso",
      errorGeneric: (detail) => `Erro na análise: ${detail}`,
    },
    preview: {
      ariaLabel: "Controlos de pré-escuta de áudio",
      statusPlaying: "Pré-escuta",
      statusPaused: "Em pausa",
      pause: "Pausar",
      resume: "Retomar",
      stop: "Parar",
    },
    footer: {
      viewSummary: (visible, selected) => `${visible} visíveis · ${selected} selecionadas`,
      welcomeSummary: (total) => `${total} faixas locais · escolhe uma playlist`,
      loadingLibrary: "A carregar biblioteca…",
      selectDivergentsTitle: (pct) => `Selecionar faixas divergentes com confiança ≥ ${pct}%`,
      selectDivergents: (n) => `Selecionar divergentes (${n})`,
      clearSelection: "Limpar seleção",
      viewBackupDetails: "Ver detalhes do backup",
      rbChecking: "A verificar RB…",
      rbOpen: (procs) => `Rekordbox aberto (${procs})`,
      rbClosed: "Rekordbox fechado",
      rbOpenTooltip: (procs) => `Processos ativos: ${procs} (verificação automática)`,
      rbClosedTooltip: "Nenhum processo rekordbox.exe ou rekordboxAgent.exe detetado (verificação automática)",
      applyChanges: (n) => `Aplicar alterações (${n})`,
      applyBlockedRbOpen: "Fecha o Rekordbox e o rekordboxAgent para ativar a escrita",
      applyBlockedNone: "Marca pelo menos uma faixa analisada com key divergente",
      applyTooltip: "Aplicar alterações selecionadas em master.db",
    },
    notices: {
      rbCheckError: (err) => `Erro ao verificar Rekordbox: ${err}`,
      writeBlockedClose: (procs) => `Escrita bloqueada: fecha ${procs} antes de aplicar.`,
      writeBlockedOpen: (procs) => `Escrita bloqueada: ${procs} está aberto.`,
      appliedOk: (count) => `${count} faixa(s) atualizada(s) em master.db.`,
      listBackupsError: (err) => `Erro ao listar backups: ${err}`,
      restoreBlocked: (procs) => `Restauro bloqueado: fecha ${procs} antes de restaurar.`,
      restoredOk: (id, hashPrefix) => `Backup ${id} restaurado (SHA-256 ${hashPrefix}…).`,
      restoreError: (err) => `Erro ao restaurar: ${err}`,
      openUrlError: (err) => `Não foi possível abrir o link no browser: ${err}`,
      revealError: (err) => `Não foi possível abrir a pasta no Explorador: ${err}`,
      previewError: (err) => `Não foi possível reproduzir a pré-escuta: ${err}`,
      closeBlockedWrite:
        "Está a decorrer uma escrita na master.db. Aguarda a conclusão antes de fechar o TrueKeyBox.",
      closeBlockedRestore:
        "Está a decorrer um restauro da master.db. Aguarda a conclusão antes de fechar o TrueKeyBox.",
      closeCancelError: (err) => `Não foi possível fechar a janela: ${err}`,
      dismissNotice: "Dispensar aviso",
    },
    settings: {
      title: "Definições",
      closeAriaLabel: "Fechar definições",
      tabsAriaLabel: "Secções de definições",
      tabGeneral: "Geral",
      tabView: "Ver",
      languageHeading: "Idioma",
      languageHint: "Alterna instantaneamente o idioma da interface.",
      languageGroupAriaLabel: "Idioma da interface",
      notationHeading: "Notação de tonalidade",
      notationSample: "Exemplo (Lá menor):",
      notationGroupAriaLabel: "Notação de tonalidade",
      thresholdHeading: "Limiar de confiança alta",
      thresholdHint:
        'Define o mínimo usado no filtro "Alta conf." e no atalho "Selecionar divergentes".',
      thresholdAriaLabel: "Limiar de confiança alta",
      safetyHeading: "Segurança e Backups",
      safetyHintBeforeCode: "Consulta o histórico de lotes gravados na ",
      safetyHintAfterCode:
        ", inspeciona cada faixa alterada e restaura qualquer backup verificado por SHA-256.",
      openBackups: "Backups / Rollback",
      aboutHeading: "Sobre e Suporte",
      aboutHint:
        "Consulta a versão instalada ou abre um relatório de erro no GitHub sem partilhar ficheiros locais.",
      versionAriaLabel: (version) => `Versão do TrueKeyBox ${version}`,
      updateAvailableTitle: (version) => `Atualização disponível (v${version})`,
      updateAvailableHint: "Está disponível uma versão mais recente do TrueKeyBox no GitHub.",
      openRelease: "Ver release",
      reportBug: "Reportar erro",
      appearanceHeading: "Aparência",
      appearanceHint: "Alterna instantaneamente entre o modo Claro suave e o modo Escuro.",
      themeGroupAriaLabel: "Tema da interface",
      themeLight: "Claro",
      themeDark: "Escuro",
      columnsHeading: "Colunas da tabela",
      columnsHint: "Ativa ou oculta colunas secundárias para manter a tabela compacta sem scroll horizontal.",
      colArtist: "Artista",
      colTop3: "Alternativas (Top-3)",
      colComments: "Comentários",
    },
    modals: {
      largeBatchTitle: "Confirmar análise de lote grande",
      largeBatchDescBeforeCount: "Estás prestes a analisar ",
      largeBatchDescAfterCount:
        " faixas. Dependendo do que já estiver em cache, este processo pode demorar vários minutos.",
      largeBatchNotice:
        "Faixas já analisadas são reutilizadas instantaneamente a partir da cache local e podes cancelar a análise a qualquer momento sem afetar a biblioteca.",
      cancel: "Cancelar",
      startAnalysis: (count) => `Iniciar análise (${count})`,
      applyTitle: "Confirmar escrita em master.db",
      applyDescBeforeCount: "Vão ser atualizadas ",
      applyDescMid: " faixa(s) locais em ",
      applyDescAfterCode: " (com TrackInfoUpdated + 1 e USN sincronizado; nenhum ficheiro de áudio é alterado).",
      applyNoticeBeforeCode:
        "Antes de escrever, o TrueKeyBox cria automaticamente um backup atómico verificado por SHA-256 e valida ",
      applyNoticeMid: " + ",
      applyNoticeAfterCode: ". Qualquer falha dispara rollback automático bit-exact.",
      applyPreviewAriaLabel: "Resumo das primeiras alterações",
      applyPreviewMore: (n) => `… e mais ${n} faixa(s).`,
      applying: "A aplicar e verificar…",
      confirmAndApply: (n) => `Confirmar e aplicar (${n})`,
      closeAnalysisTitle: "Cancelar análise em curso e fechar?",
      closeAnalysisDesc:
        "Existe uma análise de tonalidades em curso. Queres cancelá-la e fechar o TrueKeyBox?",
      closeAnalysisNotice:
        "As faixas já analisadas permanecem guardadas na cache local. A biblioteca do Rekordbox não é afetada.",
      closeAnalysisKeepRunning: "Continuar análise",
      closeAnalysisConfirm: "Cancelar e fechar",
      closeAnalysisClosing: "A fechar…",
    },
    backups: {
      title: "Backups e Rollback",
      closeAriaLabel: "Fechar janela de backups",
      rbOpenWarning: (procs) => `Rekordbox aberto (${procs}) — fecha-o para poderes restaurar um backup.`,
      confirmRestoreLead: (id, date, count) =>
        `Confirmas o restauro bit-exact do backup ${id} (${date}, ${count} faixa(s))?`,
      subsequentWarningTitle: "Alterações posteriores detetadas na master.db:",
      subsequentWarningBodyBeforeCode: " restaurar este backup repõe o ficheiro ",
      subsequentWarningBodyAfterCode:
        " inteiro e substitui edições feitas depois no Rekordbox (novos cues, playlists ou faixas importadas). A versão atual é movida para quarentena antes do restauro.",
      subsequentUnverifiedTitle: "Não foi possível verificar alterações posteriores na master.db:",
      subsequentUnverifiedBodyBeforeCode:
        " assume que podem existir edições recentes — restaurar repõe o ficheiro ",
      subsequentUnverifiedBodyAfterCode:
        " inteiro e substitui alterações feitas depois no Rekordbox (a versão atual fica guardada em quarentena).",
      quarantineNoteBeforeCode: "A ",
      quarantineNoteAfterCode:
        " atual será preservada em quarentena antes de repor o backup e validar SHA-256 e integridade SQLCipher.",
      back: "Voltar",
      restoring: "A restaurar…",
      confirmRestore: "Confirmar restauro",
      loadingHistory: "A carregar histórico de backups…",
      emptyHistory: "Ainda não existem backups registados.",
      tracksLabel: (n) => `${n} faixa(s)`,
      hideDetails: "Ocultar detalhes",
      viewDetails: "Ver detalhes",
      restore: "Restaurar",
      loadingManifest: "A carregar detalhes do manifesto…",
      detailsError: (err) => `Erro ao ler detalhes: ${err}`,
      subsequentInlineTitle: "Alterações posteriores na master.db:",
      subsequentInlineBodyBeforeCode: " restaurar repõe o ficheiro ",
      subsequentInlineBodyAfterCode:
        " inteiro e substitui edições feitas depois no Rekordbox (a versão atual fica guardada em quarentena).",
      noChangesInManifest: "Sem alterações de faixas registadas neste manifesto.",
      revertCaption: (n) => `Reversão prevista ao restaurar (${n} faixa(s)):`,
      previousKeyFallback: "(anterior)",
      trackFallback: (id) => `Faixa #${id}`,
      close: "Fechar",
      statusApplied: "Aplicado",
      statusRestored: "Restaurado",
      statusRolledBackAuto: "Rollback automático",
      statusFailed: "Falhou",
    },
  },
};
