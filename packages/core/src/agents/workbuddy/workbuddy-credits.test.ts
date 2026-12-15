import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pickAccount, quotaVerdict, rankAgents, type AgentAccount, type AgentUsage } from '@antumi/protocol'
import { afterEach, describe, expect, it } from 'vitest'
import { UsageFetchError } from '../../usage-source'
import { checkinDue } from '../../account-checkins'
import { checkinStatus, claimCheckin, creditsReading, parseSummary, workbuddyOrigin, workbuddyUsage } from './workbuddy-credits'

// The answers as WorkBuddy's own app parses them (billing/meter): Packages with Cycle{Total,Remain,Used}Capacity, and the
// check-in's code, credit and streak. Served here by a local stand-in: no account, no network to Tencent.
type Reply = { status: number; body: unknown }
let server: Server | null = null
const seen: Array<{ method: string | undefined; url: string | undefined; headers: IncomingMessage['headers']; body: string }> = []
async function serve(replies: Record<string, Reply>): Promise<string> {
  seen.length = 0
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body })
      const reply = replies[request.url ?? ''] ?? { status: 404, body: { error_msg: '404 Route Not Found' } }
      response.writeHead(reply.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
afterEach(async () => { await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())); server = null })

const SUMMARY = { code: 0, data: { SubscriptionPackageName: 'Pro', IsPaidUser: true, Packages: [
  { PackageCode: 'TCACA_code_002_AkiJS3ZHF5', CycleTotalCapacity: 1000, CycleRemainCapacity: 640, CycleUsedCapacity: 360 },
  { PackageCode: 'TCACA_code_006_DbXS0lrypC', CycleTotalCapacity: 200, CycleRemainCapacity: 200, CycleUsedCapacity: 0 }
] } }

describe('WorkBuddy credits, read with a token the user gave', () => {
  it('names each site’s origin', () => {
    expect(workbuddyOrigin('china')).toBe('https://copilot.tencent.com')
    expect(workbuddyOrigin('international')).toBe('https://www.workbuddy.ai')
    expect(workbuddyOrigin('ioa')).toBeNull()
  })

  it('adds up the packages’ cycle capacity into one balance, and a spent account as a full window', () => {
    expect(parseSummary(SUMMARY.data)).toEqual({ plan: 'Pro', total: 1200, left: 840, used: 360, bags: 0 })
    // Negative or missing counts are no capacity; nothing there is no reading rather than a zero balance.
    expect(parseSummary({ Packages: [{ PackageCode: 'x', CycleTotalCapacity: -1, CycleRemainCapacity: -5 }] })).toBeNull()
    expect(parseSummary({})).toBeNull()
    expect(parseSummary(null)).toBeNull()
    // A capacity the service did send as zero is a balance of zero, not a field it left out.
    expect(parseSummary({ Packages: [{ PackageCode: 'x', CycleTotalCapacity: 0, CycleUsedCapacity: 0, CycleRemainCapacity: 0 }] })).toEqual({ plan: null, total: 0, left: 0, used: 0, bags: 0 })
  })

  it('reads capacities the service sends as strings, as it does ("438.88"), and refuses one that is not a number', () => {
    const strings = { SubscriptionPackageName: 'Free', Packages: [
      { PackageCode: 'a', CycleTotalCapacity: '500', CycleRemainCapacity: '438.88', CycleUsedCapacity: '61.12' },
      { PackageCode: 'b', CycleTotalCapacity: '', CycleRemainCapacity: '10.5' }
    ] }
    const read = parseSummary(strings)!
    expect(read.total).toBe(500)
    expect(read.used).toBeCloseTo(61.12)
    expect(read.left).toBeCloseTo(449.38)
    // A word where a number should be is no capacity, not a NaN that turns the balance into nothing.
    expect(parseSummary({ Packages: [{ PackageCode: 'a', CycleTotalCapacity: 'lots', CycleRemainCapacity: 'some' }] })).toBeNull()
  })

  it('never counts more left than a package’s total, whatever its remainder says', () => {
    expect(parseSummary({ Packages: [{ PackageCode: 'a', CycleTotalCapacity: '100', CycleRemainCapacity: '250', CycleUsedCapacity: '0' }] })).toMatchObject({ total: 100, left: 100 })
  })

  it('reads the credit groups when the summary has them, and does not add its packages to them again', () => {
    const grouped = { Packages: [{ PackageCode: 'a', CycleTotalCapacity: 1000, CycleUsedCapacity: 400 }], CreditGroups: [
      { Kind: 'plan_base', CycleTotalCapacity: '300', CycleUsedCapacity: '100' },
      { Kind: 'addon', CycleTotalCapacity: '50', CycleUsedCapacity: '0' }
    ] }
    expect(parseSummary(grouped)).toMatchObject({ total: 350, used: 100, left: 250 })
  })

  it('takes a remainder-only package as a balance without a usage window, and one with nothing left as spent', async () => {
    const only = { code: 0, data: { Packages: [{ PackageCode: 'wallet', CycleRemainCapacity: '120' }] } }
    expect(parseSummary(only.data)).toMatchObject({ total: 0, left: 120, bags: 1 })
    const origin = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: only } })
    expect(await creditsReading({ origin, token: 't', userId: 'u' })).toMatchObject({ signedIn: true, left: 120, windows: [] })
    await server!.close()
    const none = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: { code: 0, data: { Packages: [{ PackageCode: 'wallet', CycleRemainCapacity: '0' }] } } } })
    expect(await creditsReading({ origin: none, token: 't', userId: 'u' })).toMatchObject({ left: 0, windows: [{ usedPercent: 100 }] })
  })

  it('says what shape the service answered when it holds no credits to read, so a mismatch can be seen rather than guessed', async () => {
    const odd = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: { code: 0, data: { TotalCredits: 5, Packages: [{ PackageCode: 'x', Weird: 1 }] } } } })
    const error = (await creditsReading({ origin: odd, token: 'secret-token-123', userId: 'u' }).then(() => null, (caught: unknown) => caught)) as Error
    expect(error).toBeInstanceOf(UsageFetchError)
    expect(error.message).toContain('Packages')
    expect(error.message).toContain('Weird')
    expect(error.message).not.toContain('secret-token-123')
  })

  it('takes a status that says today was claimed (1001) as done', async () => {
    const origin = await serve({ '/v2/billing/meter/checkin-activity-status': { status: 200, body: { code: 1001, msg: 'already' } } })
    // The code says the day is done; it says nothing of the streak, which stays unknown rather than 0.
    expect(await checkinStatus({ origin, token: 't', userId: 'u' })).toEqual({ active: null, checkedIn: true, streakDays: null })
  })

  it('reads the balance with the bearer token and the user id, as a monthly window of credits used', async () => {
    const origin = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: SUMMARY } })
    const reading = await creditsReading({ origin, token: 'tok-1', userId: 'u-9' })
    expect(reading).toEqual({ signedIn: true, plan: 'Pro', left: 840, total: 1200, windows: [{ kind: 'monthly', model: null, usedPercent: 30, windowMinutes: 43200, resetsAt: null }] })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/billing/meter/get-user-resource-summary', body: '{}' })
    expect(seen[0]!.headers.authorization).toBe('Bearer tok-1')
    expect(seen[0]!.headers['x-user-id']).toBe('u-9')
  })

  it('reads an account with nothing left as used up, so core can move off it', async () => {
    const spent = { code: 0, data: { Packages: [{ PackageCode: 'p', CycleTotalCapacity: 500, CycleRemainCapacity: 0, CycleUsedCapacity: 500 }] } }
    const origin = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: spent } })
    expect(await creditsReading({ origin, token: 't', userId: 'u' })).toMatchObject({ left: 0, windows: [{ usedPercent: 100 }] })
  })

  it('shows zero balance and ranks an account without a positive total as unknown quota', async () => {
    const empty = { code: 0, data: { Packages: [{ PackageCode: 'p', CycleTotalCapacity: 0, CycleRemainCapacity: 0, CycleUsedCapacity: 0 }] } }
    const origin = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: empty } })
    const source = workbuddyUsage(() => ({ origin, token: 't', userId: 'u' }))
    const reading = await source('/home')
    expect(reading).toMatchObject({ signedIn: true, wallet: { balance: '0', hasCredits: false, unlimited: false }, windows: [] })
    if (!reading.signedIn) throw new Error('Expected a signed-in reading')
    const now = Date.now()
    const zero: AgentUsage = { ...reading, agent: 'workbuddy', account: 'zero', status: 'ok', updatedAt: now, error: null, resetCredits: null }
    const account = (id: string): AgentAccount => ({ id, agent: 'workbuddy', label: null, email: null, plan: null, signedIn: true, createdAt: 0 })
    const known: AgentUsage = { ...zero, account: 'known', windows: [{ kind: 'monthly', model: null, usedPercent: 80, windowMinutes: 43200, resetsAt: null }] }
    const accounts = [account('zero'), account('known')]
    expect(quotaVerdict(zero, now)).toEqual({ state: 'unknown', window: null, stale: false })
    expect(pickAccount(accounts, [zero, known], 'workbuddy', null, now)?.id).toBe('known')
    expect(pickAccount(accounts, [zero, known], 'workbuddy', 'known', now)?.id).toBe('zero')
    const exhausted: AgentUsage = { ...known, agent: 'codex', windows: known.windows.map((window) => ({ ...window, usedPercent: 100 })) }
    expect(rankAgents([exhausted, zero], ['codex', 'workbuddy'], now)).toEqual(['workbuddy', 'codex'])
  })

  it('says the token expired on a 401, and that the service did not answer on anything else, rather than a balance', async () => {
    const expired = await serve({ '/billing/meter/get-user-resource-summary': { status: 401, body: { error: 'invalid_token', data: { msg: '登录态已失效，请重新登录' } } } })
    await expect(creditsReading({ origin: expired, token: 'old', userId: 'u' })).rejects.toMatchObject({ code: 'auth-expired' })
    await server!.close()
    const down = await serve({ '/billing/meter/get-user-resource-summary': { status: 500, body: {} } })
    await expect(creditsReading({ origin: down, token: 't', userId: 'u' })).rejects.toBeInstanceOf(UsageFetchError)
    await server!.close()
    // A body it cannot read is an error too, not a balance of zero.
    const odd = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: { code: 0, data: { unexpected: true } } } })
    await expect(creditsReading({ origin: odd, token: 't', userId: 'u' })).rejects.toMatchObject({ code: 'request-failed' })
  })

  it('reads whether today is checked in, and claims it once', async () => {
    const origin = await serve({
      '/v2/billing/meter/checkin-activity-status': { status: 200, body: { code: 0, data: { active: true, today_checked_in: false, streak_days: 3, daily_credit: 10 } } },
      '/v2/billing/meter/daily-checkin': { status: 200, body: { code: 0, data: { credit: 10, streak_days: 4, is_streak_day: false } } }
    })
    const auth = { origin, token: 'tok', userId: 'u' }
    expect(await checkinStatus(auth)).toEqual({ active: true, checkedIn: false, streakDays: 3 })
    expect(checkinDue({ active: true, checkedIn: false, streakDays: 3 })).toBe(true)
    expect(checkinDue({ active: true, checkedIn: true, streakDays: 3 })).toBe(false)
    expect(checkinDue({ active: false, checkedIn: false, streakDays: 0 })).toBe(false)
    expect(checkinDue(null)).toBe(false)
    expect(await claimCheckin(auth)).toEqual({ claimed: true, credit: 10, streakDays: 4 })
    expect(seen.map((each) => `${each.method} ${each.url}`)).toEqual(['POST /v2/billing/meter/checkin-activity-status', 'POST /v2/billing/meter/daily-checkin'])
  })

  it('does not read a status answer that leaves out today as “not checked in”', async () => {
    const origin = await serve({ '/v2/billing/meter/checkin-activity-status': { status: 200, body: { code: 0, data: { active: true, streak_days: 3 } } } })
    expect(await checkinStatus({ origin, token: 't', userId: 'u' })).toBeNull()
    await server!.close()
    const claims = await serve({ '/v2/billing/meter/daily-checkin': { status: 200, body: { code: 0, data: {} } } })
    expect(await claimCheckin({ origin: claims, token: 't', userId: 'u' })).toEqual({ claimed: true, credit: null, streakDays: null })
  })

  it('takes the codes for already claimed, not eligible and ended as no claim, and any other code as an error', async () => {
    for (const [code, reason] of [[1001, 'already-claimed'], [1002, 'not-eligible'], [1003, 'event-ended']] as const) {
      const origin = await serve({ '/v2/billing/meter/daily-checkin': { status: 200, body: { code, msg: 'x' } } })
      expect(await claimCheckin({ origin, token: 't', userId: 'u' }), String(code)).toEqual({ claimed: false, reason })
      await server!.close()
    }
    const odd = await serve({ '/v2/billing/meter/daily-checkin': { status: 200, body: { code: 5000, msg: 'secret-token', data: { userId: 'private-id' } } } })
    const error = await claimCheckin({ origin: odd, token: 'secret-token', userId: 'private-id' }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'request-failed', details: { serviceCode: 5000 } })
    expect(String(error)).not.toMatch(/secret-token|private-id/)
  })

  it('keeps a check-in HTTP status without reading the error body', async () => {
    const origin = await serve({ '/v2/billing/meter/checkin-activity-status': { status: 401, body: { msg: 'secret-token' } } })
    const error = await checkinStatus({ origin, token: 'secret-token', userId: 'u' }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'auth-expired', details: { httpStatus: 401 } })
    expect(String(error)).not.toContain('secret-token')
  })
  it('is the agent’s usage source: an account’s own balance, nothing for one with no token, and not the user’s own', async () => {
    const origin = await serve({ '/billing/meter/get-user-resource-summary': { status: 200, body: SUMMARY } })
    const auths: Record<string, { origin: string; token: string; userId: string } | null> = { '/homes/a': { origin, token: 't-a', userId: 'u-a' }, '/homes/b': null }
    const source = workbuddyUsage((home) => (home === undefined ? 'own' : auths[home] ?? null))
    // With a token: the balance as both a wallet and a window.
    expect(await source('/homes/a')).toMatchObject({ signedIn: true, plan: 'Pro', windows: [{ kind: 'monthly', usedPercent: 30 }], wallet: { balance: '840', hasCredits: true, unlimited: false } })
    expect(seen).toHaveLength(1)
    // A key account with no token has no reading to make: signed in, nothing to show, and no request.
    seen.length = 0
    expect(await source('/homes/b')).toEqual({ signedIn: true, windows: [], plan: null })
    expect(seen).toHaveLength(0)
    // The user's own account holds no key at all: not signed in.
    expect(await source(undefined)).toEqual({ signedIn: false })
  })
})
