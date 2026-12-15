import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, Conversation, createRpcClient, type RpcConnection } from '@antumi/protocol'
import { useCore } from '../core-store'
import { AgentsView, editAgentProfile, openAgentProfile } from './AgentProfiles'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('zustand', async (original) => {
  const zustand = await original<typeof import('zustand')>()
  // A store read outside a browser, in either way of making one, with a selector or whole.
  const make = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => (selector ? selector(store.getState()) : store.getState()), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => (initializer ? make(initializer) : make) }
})

const HOME = '22222222-2222-4222-8222-222222222222'
const profile = AgentProfile.parse({ id: '11111111-1111-4111-8111-111111111111', name: '值班', agent: 'claude', capability: 'develop', archivedAt: null, createdAt: 1, updatedAt: 1 })
const home = Conversation.parse({ id: HOME, title: '值班', titleLocked: false, agent: 'claude', workspacePath: '/work/shop', projectPaths: ['/work/shop'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
const features = ['agent-profiles', 'agent-memory', 'agent-permissions', 'agent-home', 'agent-work', 'routine-profiles', 'agent-patrol', 'channels']
const rpc: RpcConnection = { ...createRpcClient(() => {}), features, close() {}, closed: new Promise(() => {}) }
const page = () => renderToStaticMarkup(createElement(AgentsView))
const listed = (markup: string) => [...markup.matchAll(/<nav class="profile-editor-nav"[\s\S]*?<\/nav>/g)].flatMap(([nav]) => [...nav.matchAll(/<strong>([^<]+)<\/strong>/g)].map(([, title]) => title))
const current = (markup: string) => /<button type="button" aria-current="page">.*?<strong>([^<]+)<\/strong>/.exec(markup)?.[1]
const EVERY = ['配置', '常驻会话', '工作', '定时任务', '平台接入', '记忆']

beforeEach(() => {
  useCore.setState(useCore.getInitialState(), true)
  useCore.setState({ rpc, agentProfiles: { [profile.id]: profile } })
})

it('lists the same sections for an agent being made as for a saved one, each opening on its configuration', () => {
  editAgentProfile({ name: '新的', agent: 'claude' })
  const made = page()
  expect(listed(made)).toEqual(EVERY)
  expect(current(made)).toBe('配置')
  expect(made).toContain('保存后可用')
  openAgentProfile(profile.id)
  const saved = page()
  expect(listed(saved)).toEqual(EVERY)
  expect(current(saved)).toBe('配置')
  expect(saved).toContain('还没有')
})

it('keeps each permission with what it governs: the mode by the agent and model, delegating unattended by the agents it may call, saving to memory in memory', () => {
  openAgentProfile(profile.id)
  const markup = page()
  const at = (text: string) => markup.indexOf(text)
  expect(at('权限模式')).toBeGreaterThan(at('工作指令'))
  expect(at('没人看着时委派')).toBeGreaterThan(at('权限模式'))
  expect(markup).not.toContain('恢复默认')
  // Saving to memory sits among its memory's switches, shown once they are read; an agent being
  // made has it under the memory heading.
  editAgentProfile({ name: '新的', agent: 'claude' })
  const made = page()
  expect(made.indexOf('记下的直接生效')).toBeGreaterThan(made.indexOf('没人看着时委派'))
})

it('opens on the home conversation where it has one, and says how it stands', () => {
  useCore.setState({ agentProfiles: { [profile.id]: { ...profile, homeConversationId: HOME } }, conversations: { [HOME]: home } })
  openAgentProfile(profile.id)
  const markup = page()
  expect(listed(markup)).toEqual(EVERY)
  expect(current(markup)).toBe('常驻会话')
  expect(markup).toContain('重开常驻会话')
})

it('keeps every section for an agent that only answers on chat platforms, pointing at where it is used', () => {
  useCore.setState({ agentProfiles: { [profile.id]: { ...profile, audience: 'channels' } } })
  openAgentProfile(profile.id, 'home')
  const markup = page()
  expect(listed(markup)).toEqual(['配置', '常驻会话', '工作', '定时任务', '平台接入'])
  expect(current(markup)).toBe('常驻会话')
  expect(markup).toContain('只在聊天平台上回答的智能体没有常驻会话。')
  expect(markup).toContain('去「在哪里使用」')
})

it('says an agent cannot take library skills rather than offer a picker that does nothing, and marks a picked skill that is gone', () => {
  const repo = { id: 'tools', url: 'https://example.com/tools', commit: 'a'.repeat(40), previousCommit: null, installedAt: 1, updatedAt: 1, plugin: null, skills: [{ name: 'kept', description: '', dir: 'kept', problem: null }] }
  const gemini = AgentProfile.parse({ ...profile, agent: 'gemini', skills: [{ repo: 'tools', skill: 'kept' }] })
  useCore.setState({ agentProfiles: { [gemini.id]: gemini }, skillRepos: [repo] })
  openAgentProfile(gemini.id)
  const unsupported = page()
  expect(unsupported).toContain('Gemini CLI 暂不支持技能库里的技能')
  expect(unsupported).not.toContain('沿用所选外部智能体的设置</label><div class="grouped-checklist"')

  const claude = AgentProfile.parse({ ...profile, skills: [{ repo: 'tools', skill: 'kept' }, { repo: 'tools', skill: 'gone' }] })
  useCore.setState({ agentProfiles: { [claude.id]: claude } })
  openAgentProfile(claude.id)
  const markup = page()
  expect(markup).toContain('tools/gone（已不可用）')
  expect(markup).not.toContain('kept（已不可用）')
})
