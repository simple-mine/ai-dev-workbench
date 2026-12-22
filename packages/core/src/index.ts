export { CORE_VERSION, GENERATOR_ID, GENERATOR_TAG, AREAS } from './model/version.js'
export type { Area } from './model/version.js'

export {
  FactsBundleSchema,
  UnitOutputSchema,
  UNIT_OUTPUT_EXAMPLE,
  collectSources,
  emptyBundle,
  mergeUnitOutput,
} from './model/facts.js'
export type {
  ApiMember,
  CommonMethodFact,
  ComponentFact,
  EndpointFact,
  Evidence,
  FactsBundle,
  PageFact,
  StandardFact,
  UnitOutput,
  WiringFact,
} from './model/facts.js'

export { probeProject } from './probe/index.js'
export { areaOfDir, ProbeReportSchema } from './probe/report.js'
export type { AreaContext, ConfigHint, GitInfo, ManifestInfo, ProbeReport } from './probe/report.js'
export { detectGates } from './probe/gates.js'
export type { GateItem, GatesReport } from './probe/gates.js'
export { findManifests } from './probe/manifests.js'
export { walkFiles, fingerprintFile, toPosix } from './probe/walk.js'
export {
  gitAnchorCommit,
  gitChangedFiles,
  gitChangedSince,
  gitGrepFiles,
  gitHead,
  gitIsNewer,
  gitLastTouch,
  gitLsFiles,
  gitResolveRef,
  gitSummary,
  gitUncommittedCount,
} from './probe/vcs.js'
export type { ChangeStatus, ChangedFile, GitSummary, TouchGroup } from './probe/vcs.js'

export { planUnitsForFiles, planUnitsWithFiles } from './analyze/units.js'
export type { AnalysisUnit, UnitKind } from './analyze/units.js'
export { buildUnitPrompt, renderTaskbook, renderWorklist } from './analyze/taskbook.js'
export type { TaskbookContext, WorklistMeta } from './analyze/taskbook.js'
export {
  loadBundle,
  loadProbe,
  loadUnitOutputs,
  saveBundle,
  saveProbe,
  saveUnitOutput,
  unitOutputAbsPath,
  worklistPath,
} from './analyze/store.js'
export type { LoadedUnitOutput } from './analyze/store.js'
export { createDefaultCaller, extractJson, loadSdkConfig, runSdkUnit } from './analyze/sdk.js'
export type { ModelCaller, SdkConfig, SdkUnitResult } from './analyze/sdk.js'

export { generateKb } from './kbgen/generate.js'
export type { GenerateOptions, GenerateReport, ProtectedFile } from './kbgen/generate.js'
export { planKbEntries } from './kbgen/plan.js'
export type { PlannedKbEntry } from './kbgen/plan.js'
export {
  appendChangelog,
  KB_DIR,
  KbManifestEntry,
  KbManifestSchema,
  loadManifest,
  MANIFEST_REL,
  CHANGELOG_REL,
  saveManifest,
} from './kbgen/manifest.js'
export { parseFrontmatter, isAidpGenerated, buildFrontmatter } from './kbgen/frontmatter.js'
export {
  AGENTS_GENERATED_MARK,
  AGENTS_MANUAL_BEGIN,
  AGENTS_MANUAL_END,
  extractAgentsManualBlock,
  kebab,
  presentAreas,
  renderAgentsAppend,
  renderAgentsMd,
  renderAreaReadme,
  renderCommon,
  renderComponent,
  renderFlow,
  renderKbRoot,
  renderStandards,
  renderWiring,
  sanitizeFileName,
} from './kbgen/render.js'
export type { AgentsRenderOptions, KbKind } from './kbgen/render.js'

export { checkKbFreshness, isKbArtifact, KB_SIDE_PATHS } from './writeback/check.js'
export type { CheckResult, CheckStatus, RepoCheck } from './writeback/check.js'
export { deletedSourceFiles, planWriteback, REPOS_BASELINE, resolveAdvanceTargets } from './writeback/index.js'
export type { AdvanceResolution, WritebackPlan, PlanTiers } from './writeback/index.js'
export { detectRetroHits, EXEMPTIONS_REL, loadExemptions, recordExemptions } from './writeback/exemptions.js'
export type { ExemptionItem, Exemptions } from './writeback/exemptions.js'

export { scanArchive, renderArchiveWorklist, buildArchivePrompt, verifyArchive } from './archive/index.js'
export type {
  ArchiveCandidate,
  ArchiveIssue,
  ArchiveReport,
  ArchiveSummary,
  ArchiveVerdict,
  ArchiveVerifyResult,
  ArchiveWorklistMeta,
  ArchivedDoc,
  BugDoc,
  BugStatus,
  LessonRef,
} from './archive/index.js'
export { sanitizeDomainEvidence, sanitizeFlowEvidence, refHitsRange } from './analyze/evidence.js'
export type { EvidenceDrop } from './analyze/evidence.js'
export { collectSageWikiArticles, loadSageWikiConfig, sageWikiConcept, syncKbToSageWiki } from './sagewiki/index.js'
export type { SageWikiArticle, SageWikiConfig, SageWikiSyncItem, SageWikiSyncOptions, SageWikiSyncReport } from './sagewiki/index.js'
export type { DomainFact, DomainItem, FlowEndpoint, FlowFact, FlowStep } from './model/facts.js'

export { checkMemoryHygiene, ensureScaffold, ensureMemoryGuard, MEMORY_ENTRY_MAX_CHARS, MEMORY_MAX_LINES, projectMemorySeed, seedProjectMemory } from './scaffold/index.js'
export type { MemoryHygiene } from './scaffold/index.js'
export type { ScaffoldReport } from './scaffold/index.js'

export { harvestHostMemory, renderHarvestDraft, MEMORY_CATEGORY_LABEL } from './memory/index.js'
export type { HarvestReport, HarvestedMemory, MemoryCategory } from './memory/index.js'

export { findCandidates, scanFleet, isProjectDir } from './scan/index.js'
export type { CandidateProject, FleetProject } from './scan/index.js'

export {
  WORKSPACE_AGENTS_MARK,
  collectRepoHeads,
  detectWorkspace,
  describeWorkspace,
  ensureWorkspaceAgents,
  groupWorkspaces,
  isCentralWorkspaceRoot,
  renderWorkspaceAgents,
  sharedNamePrefix,
  workspaceRepos,
} from './workspace/index.js'
export type { WorkspaceAgentsReport, WorkspaceGroup, WorkspaceInfo, WorkspaceProject } from './workspace/index.js'
