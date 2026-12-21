export const ids = ['codex', 'claude', 'agy'] as const
export type Id = (typeof ids)[number]
export type Choice = { model: string; effort: string }
export type Config = {
  active: Id[]
  choices: Record<Id, Choice>
  mode: 'parallel' | 'summary' | 'debate'
  rounds: number
  judge: Id
}
export type Catalog = Record<Id, Record<string, string[]>>
export type Tool = { id: Id; version: string }
export type QuotaWindow = { remainingPct: number; resetAt?: string; description?: string }
export type AgentUsage = {
  available: boolean
  fiveHour?: QuotaWindow
  weekly?: QuotaWindow
  note?: string
  updatedAt: number
}
export type UsageMap = Partial<Record<Id, AgentUsage>>
export type Reply = {
  id: Id
  answer: string
  error?: string
  tokens?: number
  elapsed?: number
  start: number
  busy: boolean
}
export type Finding = {
  topic: string
  status: 'agree' | 'split' | 'partial' | 'unknown'
  refs: { ref: string; stance: string }[]
}
export type Report = { summary: string; recommendation: string; objection: string; findings: Finding[] }
export type ChatKind = 'council' | 'group'
export type GroupOrder = 'rotate' | 'fixed'
export type GroupMode = 'sequential' | 'parallel'
export type WorkspaceMode = 'readonly' | 'readwrite'
export type WorkspaceConfig = { key?: string; root: string; name: string; mode: WorkspaceMode }
export type GroupRoles = Partial<Record<Id, string>>
export type PinnedMessage = { key: string; turn: number; author: 'user' | Id; excerpt: string }
export type SessionState = {
  id: string
  seenTurn: number
  skillVersion?: number
  rolesVersion?: number
  attachmentDigest?: string
}
export type SkillInfo = { name: string; description: string; path: string }
export type GroupSkill = { name: string; content: string }
export type Quote = { turn: number; author: 'user' | Id; excerpt: string }
export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
export type StoredImage = { id: string; name: string; mime: ImageMime; bytes: number }
export type ImageAttachment = StoredImage & { preview: string }
export type SendGroupOptions = {
  kind?: ChatKind
  groupOrder?: GroupOrder
  groupMode?: GroupMode
  groupRoles?: GroupRoles
  workspace?: { key: string; mode: WorkspaceMode }
  clearWorkspace?: boolean
  skill?: GroupSkill
  clearSkill?: boolean
  quote?: Quote
  imageIds?: string[]
}
export type Turn = {
  attachment?: { name: string; paths: string[]; digest: string }
  images?: StoredImage[]
  question: string
  config: Config
  stages: Reply[][]
  mentions?: Id[]
  order?: Id[]
  quote?: Quote
  judge?: Reply
  report?: Report
  raw?: string
  notice?: string
}
export type Chat = {
  temporary?: boolean
  pinned?: boolean
  kind?: ChatKind
  groupOrder?: GroupOrder
  groupMode?: GroupMode
  groupRoles?: GroupRoles
  rolesVersion?: number
  pins?: PinnedMessage[]
  workspace?: WorkspaceConfig
  skill?: GroupSkill
  skillVersion?: number
  sessions?: Partial<Record<Id, SessionState>>
  id: string
  title: string
  turns: Turn[]
}
export type Entry = { id: string; title: string; updated: number; kind?: ChatKind; pinned?: boolean }
export type State = { chat: Chat; running: boolean }
export interface Bridge extends ProjectAPI, Extras {
  init(): Promise<{ tools: Tool[]; models: Catalog; config: Config; list: Entry[]; current?: State }>
  load(id: string): Promise<Chat>
  list(): Promise<Entry[]>
  configure(config: Config): Promise<void>
  send(
    id: string,
    question: string,
    config: Config,
    attachment?: { key: string; paths: string[]; digest: string },
    temporary?: boolean,
    group?: SendGroupOptions,
  ): Promise<void>
  action(
    op: 'summary' | 'debate' | 'retry',
    id: string,
    participant?: Id,
    files?: { key: string; paths: string[]; digest: string },
  ): Promise<void>
  stop(id?: Id): Promise<void>
  skip(id?: Id): Promise<void>
  pin(chatId: string, item: PinnedMessage): Promise<PinnedMessage[]>
  renameChat(id: string, title: string): Promise<void>
  togglePinChat(id: string): Promise<boolean>
  resetSessions(id: string): Promise<Chat>
  exportSpec(chatId: string): Promise<boolean>
  attachFiles(paths: string[]): Promise<Snapshot>
  pickLooseFiles(): Promise<Snapshot | null>
  stageImage(input: { name: string; mime: ImageMime; base64: string }): Promise<ImageAttachment>
  stageImageFiles(paths: string[]): Promise<ImageAttachment[]>
  pickImages(): Promise<ImageAttachment[]>
  getFilePath(file: File): string
  listSkills(): Promise<SkillInfo[]>
  loadSkill(path?: string): Promise<GroupSkill | null>
  usage(): Promise<UsageMap>
  /** Subscribes to council state updates; returns the unsubscribe function. */
  listen(cb: (s: State) => void): () => void
}
export type Project = { key: string; root: string; files: string[]; git: boolean; limited: boolean }
export type FileData = { path: string; text: string }
export type Snapshot = { key: string; root: string; digest: string; files: FileData[]; bytes: number }
export type Review = {
  checks?: Checks
  hashes: Record<string, string>
  retained?: boolean
  key: string
  root: string
  worktree: string
  branch: string
  base: string
  plan: string
  id: Id
  choice: Choice
  paths: string[]
  patch: string
  note: string
  when: number
  chat: string
  state: 'pending' | 'accepted' | 'rejected'
}
export interface ProjectAPI {
  pick(): Promise<Project | null>
  preview(key: string, paths: string[]): Promise<Snapshot>
  execute(input: {
    chat: string
    key: string
    digest: string
    paths: string[]
    plan: string
    id: Id
    choice: Choice
    newPaths: string[]
    test?: boolean
  }): Promise<Review>
  reviews(chat: string): Promise<Review[]>
  decide(key: string, accept: boolean): Promise<Review>
}
export type Preferences = {
  language: 'ar' | 'en'
  theme: 'dark' | 'light' | 'system'
  timeout: number
  autoTest: boolean
}
export type Location = { chat: string; turn: number; stage: number; id: Id }
export type Side = { question: string; answer: string; time: number }
export type Decision = {
  key: string
  chat: string
  turn: number
  title: string
  reason: string
  objection: string
  revisit: string
  project: string
  time: number
  links: boolean
  references?: string[]
}
export type Checks = {
  reason?: 'dependencies' | 'empty' | 'environment' | 'cancelled' | 'timeout'
  status: 'pass' | 'failed' | 'skipped'
  command: string
  log: string
}
export type Match = Entry & {
  turn: number
  stage: number
  source?: Id
  private?: boolean
  decision?: string
  snippet: string
}
export type Connection = {
  id: Id
  bin: string
  version: string
  custom: boolean
  auth: 'yes' | 'no' | 'unknown'
}
export type PrivacyRequest =
  | { op: 'clear' | 'backup' | 'restore' | 'logs' | 'forget' }
  | { op: 'chat'; id: string }
  | { op: 'side'; loc: Location }
export interface Extras {
  privacy(request: PrivacyRequest): Promise<boolean | number>
  addClaude(name: string): Promise<void>
  refreshModels(): Promise<void>
  preferences(p?: Preferences): Promise<Preferences>
  connection(id: Id, action?: 'pick' | 'reset' | 'login' | 'install'): Promise<Connection>
  search(query: string): Promise<Match[]>
  side(loc: Location, question?: string): Promise<Side[]>
  decisions(): Promise<Decision[]>
  record(d: Decision): Promise<Decision>
  exportFile(chat: string, decision?: string): Promise<boolean>
  testReview(key: string): Promise<Review>
}
