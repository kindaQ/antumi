import { z } from 'zod'
import type { UsageWindow } from '@antumi/protocol'
import { fetchUsageJson, UsageFetchError, type UsageReading } from '../../usage-source'
import type { CheckinClaim, CheckinReading, CreditsAuth } from '../agent-adapter'

// WorkBuddy's balance and check-in are on its billing service, the same calls its desktop app makes with the user's sign-in
// (billing/meter). Antumi makes them with a token the user gives it for an account (never one read out of the app's own
// store, which that app keeps encrypted), and says what it read, or why it could not, rather than a number it guessed.

// The billing service of each site, where the app's own client asks (the China one is its API host, copilot.tencent.com).
const ORIGINS: Record<string, string> = { china: 'https://copilot.tencent.com', international: 'https://www.workbuddy.ai' }

// The service an edition's account lives on; null for an edition that has none.
export function workbuddyOrigin(edition: string | null | undefined): string | null {
  return ORIGINS[edition ?? ''] ?? null
}

// `client`: the headers of the app's own client, sent with a browser sign-in's calls (workbuddy-signin.ts); none with a token the user gave.
export type { CreditsAuth }

const headers = (auth: CreditsAuth): Record<string, string> => ({
  ...auth.client, Authorization: `Bearer ${auth.token}`, 'X-User-Id': encodeURIComponent(auth.userId), 'Content-Type': 'application/json', Accept: 'application/json'
})

const Envelope = z.looseObject({ code: z.number().optional(), msg: z.string().optional(), data: z.unknown().optional() })

// Keep a reported zero distinct from an absent or invalid capacity.
function capacity(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}
const count = (value: unknown): number => capacity(value) ?? 0
const rows = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((each): each is Record<string, unknown> => typeof each === 'object' && each !== null) : [])

// Credit groups take precedence over package totals. Remainder-only packages add to the balance.
export function parseSummary(data: unknown): { plan: string | null; total: number; left: number; used: number; bags: number } | null {
  if (typeof data !== 'object' || data === null) return null
  const summary = data as Record<string, unknown>
  let total = 0
  let used = 0
  let bagged = 0
  let bags = 0
  let named = false
  const groups = rows(summary.CreditGroups).filter((group) => capacity(group.CycleTotalCapacity) !== null)
  for (const group of groups) {
    named = true
    total += count(group.CycleTotalCapacity)
    used += count(group.CycleUsedCapacity)
  }
  for (const each of rows(summary.Packages)) {
    if (capacity(each.CycleTotalCapacity) !== null) {
      named = true
      if (!groups.length) { total += count(each.CycleTotalCapacity); used += count(each.CycleUsedCapacity) }
    } else if (capacity(each.CycleRemainCapacity) !== null) {
      named = true
      bagged += count(each.CycleRemainCapacity)
      bags++
    }
  }
  // What is left of a share is its total less what was used, never more than the total: the package's own remainder is the same
  // number where it is sent, and the groups carry none.
  let left = Math.max(0, total - used) + bagged
  if (!groups.length && total > 0) {
    let remain = 0
    for (const each of rows(summary.Packages)) if (capacity(each.CycleTotalCapacity) !== null) remain += capacity(each.CycleRemainCapacity) !== null ? Math.min(count(each.CycleTotalCapacity), count(each.CycleRemainCapacity)) : Math.max(0, count(each.CycleTotalCapacity) - count(each.CycleUsedCapacity))
    left = remain + bagged
  }
  if (!named) return null
  const plan = typeof summary.SubscriptionPackageName === 'string' ? summary.SubscriptionPackageName.trim() : ''
  return { plan: plan || null, total, left, used, bags }
}

// What the service answered, as a shape only (the names of what is there, never its values): for the message of a reading that
// found no credits in it, so a difference from what this expects can be seen.
function shapeOf(data: unknown): string {
  if (typeof data !== 'object' || data === null) return typeof data
  const names = (value: Record<string, unknown>) => Object.keys(value).slice(0, 24).join(', ')
  const top = data as Record<string, unknown>
  const first = rows(top.Packages)[0]
  return `${names(top)}${first ? `；Packages 里每项有：${names(first)}` : ''}`
}

async function post(auth: CreditsAuth, path: string): Promise<z.infer<typeof Envelope>> {
  const answer = Envelope.safeParse(await fetchUsageJson(`${auth.origin}${path}`, headers(auth), '{}'))
  if (!answer.success) throw new UsageFetchError('request-failed', 'WorkBuddy 的回答无法识别')
  return answer.data
}

export type CreditsReading = Extract<UsageReading, { signedIn: true }> & { left: number; total: number }

export async function creditsReading(auth: CreditsAuth): Promise<CreditsReading> {
  const answer = await post(auth, '/billing/meter/get-user-resource-summary')
  if (answer.code !== undefined && answer.code !== 0) throw new UsageFetchError('request-failed', `WorkBuddy 回了错误码 ${answer.code}${answer.msg ? `：${answer.msg}` : ''}`)
  const summary = parseSummary(answer.data)
  if (!summary) throw new UsageFetchError('request-failed', `WorkBuddy 的余额回答里没有认得出的积分包，无法读出余额。它回答的内容有：${shapeOf(answer.data)}`)
  const { plan, left, total, bags } = summary
  // A zero total has no share to rank by, except remainder-only packages with nothing left: those are spent.
  const spent = total === 0 && bags > 0 && left === 0
  if (total === 0 && !spent) return { signedIn: true, plan, left, total, windows: [] }
  const window: UsageWindow = { kind: 'monthly', model: null, usedPercent: spent ? 100 : Math.min(100, Math.round((1 - left / total) * 1000) / 10), windowMinutes: 43200, resetsAt: null }
  return { signedIn: true, plan, left, total, windows: [window] }
}

const Status = z.looseObject({
  active: z.boolean().optional(),
  today_checked_in: z.boolean().optional(),
  todayCheckedIn: z.boolean().optional(),
  streak_days: z.number().optional()
})

// A missing field does not mean the account can check in.
export async function checkinStatus(auth: CreditsAuth): Promise<CheckinReading | null> {
  const answer = await post(auth, '/v2/billing/meter/checkin-activity-status')
  // 1001 is the day already claimed, said as the status's own code; the streak is not part of that answer.
  if (answer.code === 1001) return { active: null, checkedIn: true, streakDays: null }
  if (answer.code !== undefined && answer.code !== 0) throw checkinError(answer.code)
  const status = Status.safeParse(answer.data).data
  if (!status) return null
  const checkedIn = status.today_checked_in ?? status.todayCheckedIn
  if (checkedIn === undefined) return null
  return { active: status.active ?? null, checkedIn, streakDays: status.streak_days ?? null }
}

const Claimed = z.looseObject({ credit: z.number().optional(), streak_days: z.number().optional() })
const NOT_CLAIMED: Record<number, 'already-claimed' | 'not-eligible' | 'event-ended'> = { 1001: 'already-claimed', 1002: 'not-eligible', 1003: 'event-ended' }

function checkinError(code: number): UsageFetchError {
  // The server's free-form message can include credentials or account data.
  return new UsageFetchError('request-failed', `WorkBuddy 签到接口错误码 ${code}`, Number.isSafeInteger(code) ? { serviceCode: code } : undefined)
}

export async function claimCheckin(auth: CreditsAuth): Promise<CheckinClaim> {
  const answer = await post(auth, '/v2/billing/meter/daily-checkin')
  if (answer.code !== undefined && answer.code !== 0) {
    const reason = NOT_CLAIMED[answer.code]
    if (reason) return { claimed: false, reason }
    throw checkinError(answer.code)
  }
  const claimed = Claimed.safeParse(answer.data).data
  return { claimed: true, credit: claimed?.credit ?? null, streakDays: claimed?.streak_days ?? null }
}

function creditText(amount: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4, useGrouping: false }).format(amount)
}

export function workbuddyUsage(auth: (home: string | undefined) => CreditsAuth | 'own' | null): (home?: string) => Promise<UsageReading> {
  return async (home) => {
    const found = auth(home)
    if (found === 'own') return { signedIn: false }
    if (found === null) return { signedIn: true, windows: [], plan: null }
    const { left, total: _total, ...reading } = await creditsReading(found)
    return { ...reading, wallet: { balance: creditText(left), hasCredits: left > 0, unlimited: false } }
  }
}
