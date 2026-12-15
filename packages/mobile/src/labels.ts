import { agentDescriptor, agentModeText, type AgentKind, type ChatPermissionMode, type Conversation } from '@antumi/protocol'
import { locale, strings } from './i18n'

export function agentName(agent: AgentKind): string {
  return agentDescriptor(agent, locale === 'zh' ? 'zh-CN' : 'en').label
}

export function modeName(agent: AgentKind, mode: string): string {
  return agentModeText(agent, mode, locale === 'zh' ? 'zh-CN' : 'en')?.label ?? mode
}

export function modeDescription(agent: AgentKind, mode: string): string | null {
  return agentModeText(agent, mode, locale === 'zh' ? 'zh-CN' : 'en')?.description ?? null
}

export function globalPermissionModeName(mode: ChatPermissionMode): string {
  return Object.entries(strings.permissionModeNames).find(([id]) => id === mode)?.[1] ?? mode
}

// A path the agent named, shown from the conversation's project rather than from the root;
// macOS reports /tmp and /var under /private.
export function relativePath(text: string, roots: readonly string[]): string {
  let out = text
  for (const root of roots) {
    const trimmed = root.replace(/\/+$/, '')
    for (const prefix of [`/private${trimmed}/`, `${trimmed}/`]) out = out.split(prefix).join('')
  }
  return out
}

// Whether an approval is for running a command, whose title is then the command itself.
// A reasoning effort as the desktop names it; one it has no name for shows as the agent says it.
export function effortName(effort: string): string {
  const names: Record<string, string> = strings.efforts
  return names[effort] ?? effort
}

export function isCommandRequest(tool: string | null | undefined): boolean {
  return /bash|command|shell|terminal|exec/i.test(tool ?? '')
}

export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

export function where(conversation: Conversation): string {
  const project = conversation.projectPaths[0]
  return [agentName(conversation.agent), project ? folderName(project) : null].filter(Boolean).join(' · ')
}
