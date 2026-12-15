import { z } from 'zod'
import { ModelProviderId } from './model-provider-id'
import { AgentProfile, DelegationMode } from './agent-profile'
import { AgentKind } from './agent'
import { agentMode, heldMode } from './agent-permissions'
import { agentDescriptor } from './agents'
import { ChatPermissionMode, COMMON_PERMISSION_MODES } from './chat'
import { defaultStartMode, restorePermissionMode, leastAskingMode } from './unattended-permission'

export const SQUAD_TOOL_NAMES = { roster: 'antumi_squad_roster', dispatch: 'antumi_squad_dispatch', finish: 'antumi_squad_finish' } as const

export const SquadMember = z.object({
  profileId: z.string().uuid().nullable().optional(),
  profile: AgentProfile.optional(),
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  agent: AgentKind,
  modelProvider: ModelProviderId.nullable().optional(),
  model: z.string().trim().min(1).max(200).nullable().default(null),
  effort: z.string().trim().min(1).max(200).nullable().default(null),
  role: z.string().trim().max(2000).default(''),
  capability: z.enum(['readOnly', 'develop']).default('readOnly'),
  // What a develop member works in, of the modes its agent offers before a start (feature
  // squad-member-modes); none lets core pick (squadMemberMode). The leader and read-only members
  // go by their instructions and the team's mode.
  permissionMode: ChatPermissionMode.nullable().catch(null).optional()
})
export type SquadMember = z.infer<typeof SquadMember>

// A team is its lead and at least one other; the most it holds, the lead included (#278 raised it
// from 5). A client older than the core it reads squads from refuses a team above its own limit.
export const MIN_SQUAD_MEMBERS = 2
export const MAX_SQUAD_MEMBERS = 8

export const SquadFields = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).default(''),
  instructions: z.string().trim().max(10000).default(''),
  members: z.array(SquadMember).min(MIN_SQUAD_MEMBERS).max(MAX_SQUAD_MEMBERS),
  leaderId: z.string().uuid()
}).superRefine((squad, ctx) => {
  const leader = squad.members.find((member) => member.id === squad.leaderId)
  if (!leader || leader.capability !== 'readOnly') ctx.addIssue({ code: 'custom', message: '队长必须是只读成员', params: { reason: 'squad-leader-read-only' }, path: ['leaderId'] })
  if (!squad.members.some((member) => member.capability === 'develop')) ctx.addIssue({ code: 'custom', message: '至少需要一名开发成员', params: { reason: 'squad-developer-required' }, path: ['members'] })
  if (new Set(squad.members.map((member) => member.id)).size !== squad.members.length || new Set(squad.members.map((member) => member.name.toLowerCase())).size !== squad.members.length) ctx.addIssue({ code: 'custom', message: '成员标识和名称不能重复', params: { reason: 'squad-member-duplicate' }, path: ['members'] })
})
export type SquadFields = z.input<typeof SquadFields>

export const Squad = SquadFields.safeExtend({
  id: z.string().uuid(),
  archivedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type Squad = z.infer<typeof Squad>

export function agentSupportsReadOnly(agent: AgentKind): boolean {
  return agentDescriptor(agent).capabilities.readOnly !== false
}

export function agentSupportsSquadPlanning(agent: AgentKind, backend?: string | null): boolean {
  const descriptor = agentDescriptor(agent)
  if (descriptor.capabilities.squadPlanning === false) return false
  const modes = backend && descriptor.backendModes?.[backend] ? descriptor.backendModes[backend] : Object.keys(descriptor.modes)
  return modes.includes('plan')
}

export type SquadReadOnlyIssue = { memberId: string; memberName: string; agent: AgentKind; leader: boolean }

export function squadReadOnlyIssues(squad: Pick<Squad, 'members' | 'leaderId'>): SquadReadOnlyIssue[] {
  const issues: SquadReadOnlyIssue[] = []
  for (const member of squad.members) {
    const leader = member.id === squad.leaderId
    if ((!leader && member.capability !== 'readOnly') || agentSupportsReadOnly(member.agent)) continue
    const issue = { memberId: member.id, memberName: member.name, agent: member.agent, leader }
    if (leader) issues.unshift(issue)
    else issues.push(issue)
  }
  return issues
}

export const SquadWork = z.object({
  id: z.string().uuid(),
  memberId: z.string().uuid(),
  conversationId: z.string().uuid().nullable(),
  instruction: z.string().trim().min(1).max(20000),
  capability: z.enum(['readOnly', 'develop']),
  state: z.enum(['queued', 'starting', 'running', 'awaiting', 'completed', 'failed', 'cancelled']),
  result: z.string().nullable(),
  error: z.string().nullable(),
  delivered: z.boolean(),
  retryOf: z.string().uuid().nullable().optional(),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type SquadWork = z.infer<typeof SquadWork>

export const SquadRun = z.object({
  id: z.string().uuid(),
  taskId: z.string(),
  squad: Squad,
  leaderConversationId: z.string().uuid().nullable(),
  state: z.enum(['running', 'paused', 'review', 'cancelled']),
  // The team's mode: the one it was started or switched to, else its widest developer's. Its leader
  // and read-only members work no wider (readerMode), and develop members without a mode of their
  // own in it.
  permissionMode: ChatPermissionMode,
  // What each develop member works in, by member id, settled when the run starts (feature
  // squad-member-modes), and any member's the user switched in its conversation since (feature
  // squad-member-mode-switch); absent from runs before, whose developers all work in permissionMode.
  memberModes: z.record(z.string(), ChatPermissionMode.catch('ask')).optional(),
  allowBypass: z.boolean(),
  summary: z.string().nullable(),
  openingPending: z.object({ setup: z.boolean(), worktrees: z.array(z.string()).optional(), handoffPath: z.string().nullable().optional() }).nullable().optional(),
  delivery: z.object({
    id: z.string(), workIds: z.array(z.string().uuid()), text: z.string(),
    wakeRetry: z.object({ failures: z.number().int().positive(), retryAt: z.number().nullable() }).optional()
  }).nullable().default(null),
  works: z.array(SquadWork),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type SquadRun = z.infer<typeof SquadRun>

export const SquadPlanRef = z.object({ stageId: z.string().uuid(), requestId: z.string().min(1).max(200) })
export type SquadPlanRef = z.infer<typeof SquadPlanRef>

// The modes all of a team's developers share: what a core from before squad-member-modes starts
// and switches a team in.
export function squadModes(squad: Pick<Squad, 'members'>, allowBypass = false): ChatPermissionMode[] {
  return COMMON_PERMISSION_MODES.filter((mode) => mode !== 'plan' && mode !== 'readOnly' && (mode !== 'bypass' || allowBypass)
    && squad.members.filter((member) => member.capability === 'develop').every((member) => agentDescriptor(member.agent).startModes.includes(mode) || (mode === 'bypass' && agentDescriptor(member.agent).capabilities.bypass)))
}

// What a team can be started or switched to as a whole: each developer without a mode of its own
// takes it as far as its agent goes (squadMemberMode), so its developers need not share one.
export function squadTeamModes(allowBypass = false): ChatPermissionMode[] {
  return COMMON_PERMISSION_MODES.filter((mode) => mode !== 'plan' && mode !== 'readOnly' && (mode !== 'bypass' || allowBypass))
}

// The team's mode where none was named: its widest developer's.
export function squadTeamMode(memberModes: readonly ChatPermissionMode[]): ChatPermissionMode {
  return (['bypass', 'auto', 'acceptEdits', 'ask'] as const).find((mode) => memberModes.includes(mode)) ?? 'ask'
}

// A develop member's own mode: the one the user set on the saved agent it is, else the one picked
// for it in the team; null for none (a team saved before members had modes).
export function squadMemberOwnMode(member: Pick<SquadMember, 'permissionMode' | 'profile'>): ChatPermissionMode | null {
  return (member.profile ? agentMode(member.profile) : null) ?? member.permissionMode ?? null
}

// What a develop member works in, the first of: its own mode; the team's (named by a client from
// before members had modes, or by the conversation that handed the team out); either one as far as
// its agent goes, never wider. Else the one its agent asks least in, else asking.
// offered: the modes its agent starts in where it runs, bypass only with leave.
export function squadMemberMode(member: Pick<SquadMember, 'agent' | 'permissionMode' | 'profile'>, offered: readonly ChatPermissionMode[], team?: ChatPermissionMode | null): ChatPermissionMode {
  for (const mode of [squadMemberOwnMode(member), team]) {
    const named = DelegationMode.safeParse(mode)
    if (named.success) {
      const native = restorePermissionMode(member.agent, named.data)
      if (offered.includes(native)) return native
      const held = heldMode({ delegationMode: named.data }, offered)
      if (held) return held
    }
  }
  return leastAskingMode(member.agent, offered) ?? (offered.includes('ask') ? 'ask' : defaultStartMode(member.agent, offered))
}

export function checkSquadStart(task: { status: string; repos: readonly unknown[]; sourceInvestigationOnly?: boolean }, dependencies: readonly { status: string }[], plan = false): string | null {
  if (task.status !== 'pending' && !(plan && task.status === 'running')) return 'not-pending'
  if (task.sourceInvestigationOnly || !task.repos.length) return 'missing-repo'
  return dependencies.some((dependency) => dependency.status !== 'done') ? 'dependencies-unfinished' : null
}

export function squadWorkOpen(work: Pick<SquadWork, 'state'>): boolean {
  return work.state === 'queued' || squadWorkActive(work)
}

export function squadWorkActive(work: Pick<SquadWork, 'state'>): boolean {
  return work.state === 'starting' || work.state === 'running' || work.state === 'awaiting'
}
