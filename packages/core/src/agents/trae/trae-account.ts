import { readdir, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { linkShared, type SharedEntry } from '../../agent-account-home'
import type { AccountSupport } from '../agent-adapter'
// The user's own folder, as TRAE CLI finds it without Antumi (TRAE_HOME, or ~/.trae).
export function traeDefaultHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TRAE_HOME || path.join(os.homedir(), '.trae')
}
// Its sign-in lives in cli/auth.json under the home, and so does everything it keeps per
// installation; the account's own folder holds just that sign-in (and its lock), so a switch of
// account is a switch of who it is signed in as and nothing else.
const OWN_CLI = /^(auth\.json|auth\.json\.lock|installation_id)$/
// The user's own folder's top level that is not tied to the sign-in: its config, skills, plugins,
// model providers. Linked, so what the user set up applies on every account.
const SHARED_TOP: readonly string[] = ['traecli.toml', 'skills', 'model-provider', 'plugins', 'hooks', 'AGENTS.md', 'rules']
// Its history and databases, made in the user's folder first so a session opened on one account is
// found on every other, and a switch resumes it.
const HISTORY: readonly SharedEntry[] = [{ name: 'sessions', create: 'dir' }]
async function prepare(home: string): Promise<void> {
  const own = traeDefaultHome()
  await linkShared(home, own, [...HISTORY, ...SHARED_TOP.map((name) => ({ name }))])
  // cli/ keeps the sign-in beside what is shared: it is a folder of the account's own, each of its
  // entries but the sign-in a link to the one in the user's cli/.
  const names = await readdir(path.join(own, 'cli')).catch(() => [])
  const rest = names.filter((name) => !OWN_CLI.test(name) && !/-(wal|shm|journal)$/.test(name) && !/\.lock$/.test(name)).map((name) => ({ name }))
  await linkShared(path.join(home, 'cli'), path.join(own, 'cli'), rest)
}
const Auth = z.object({
  trae: z.object({ user_name: z.unknown().optional(), user_id: z.unknown().optional(), refresh_token: z.unknown().optional(), region: z.unknown().optional() }).nullish()
})
const authString = (value: unknown): string | null => typeof value === 'string' ? value.trim() || null : null
// The site a sign-in is at (accountSites ids), by the region its auth.json names: TRAE has two sites, and every region but
// China's is the international one's. Null where it names none.
export function traeSiteOf(region: unknown): string | null {
  const name = authString(region)
  return name === null ? null : name.toUpperCase() === 'CN' ? 'cn' : 'intl'
}
const unknownIdentity = { email: null, identity: null, signedIn: null }
const signedOut = { ...unknownIdentity, signedIn: false }

async function checkTraeIdentity(home: string | undefined) {
  try {
    const parsed = Auth.safeParse(JSON.parse(await readFile(path.join(home ?? traeDefaultHome(), 'cli', 'auth.json'), 'utf8')))
    if (!parsed.success) return unknownIdentity
    const user = parsed.data.trae
    const token = user?.refresh_token
    if (token == null || token === '') return signedOut
    if (typeof token !== 'string') return unknownIdentity
    return { email: authString(user?.user_name), identity: authString(user?.user_id), signedIn: true, site: traeSiteOf(user?.region) }
  } catch (error) {
    // The CLI removes the file on logout. A file we failed to read or parse says nothing.
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? signedOut : unknownIdentity
  }
}
// Signed in when its auth.json holds a sign-in with a refresh token: a signed-out one has none.
export async function hasTraeCredentials(home?: string): Promise<boolean> {
  return (await checkTraeIdentity(home)).signedIn === true
}
// Its sign-in is the enterprise one unless told otherwise: a bare `traecli login` opens the enterprise
// SSO page (console.enterprise.trae.cn), which a personal account cannot sign in at. The personal
// sign-in is behind a feature switch and a flag its --help does not list; the switch is given on the
// command line, so it is for this sign-in alone and nothing is written to the account's traecli.toml.
const PERSONAL_SIGN_IN: readonly string[] = ['--enable', 'personal_user_login', 'login', '--personal']
// Two settings decide where a sign-in goes, and both must name the same site: TRAECLI_LOGIN_URL is the
// page it opens, TRAECLI_ACCOUNT_API_HOST the API it then trades the page's authorization code at. With
// only the first, a trae.ai sign-in succeeds on the page and its code is taken to the China API, which
// refuses it ("token exchange failed with status 400"). The China site (trae.cn) is what both default to.
// The international API host is api-sg-central.trae.ai, the one the trae.ai sign-in itself returns to the
// client (host=...); api.trae.ai has no such endpoint and answers 404.
export const TRAE_SITES: Record<string, { TRAECLI_LOGIN_URL: string; TRAECLI_ACCOUNT_API_HOST: string } | null> = {
  cn: null,
  intl: { TRAECLI_LOGIN_URL: 'https://www.trae.ai', TRAECLI_ACCOUNT_API_HOST: 'https://api-sg-central.trae.ai' }
}
// The variables a site is set by. A slot saved with a site owns both: it clears whatever the
// process that started Antumi had (on Windows in any case), then the international site sets its
// own. The China site leaves them cleared, so the CLI's own default stands.
const TRAE_SITE_ENV = ['TRAECLI_LOGIN_URL', 'TRAECLI_ACCOUNT_API_HOST'] as const
export function traeSiteEnv(site: string | null): { env: Record<string, string>; unsetEnv: string[] } {
  // The user's own folder has no saved site: its environment is the user's, as any other process.
  if (site === null) return { env: {}, unsetEnv: [] }
  const config = TRAE_SITES[site]
  return { env: config ? { ...config } : {}, unsetEnv: [...TRAE_SITE_ENV] }
}
export const traeAccounts: AccountSupport = {
  env: (home) => ({ TRAE_HOME: home }),
  prepare,
  identity: async (home) => ({ email: (await checkTraeIdentity(home)).email }),
  checkIdentity: checkTraeIdentity,
  login: PERSONAL_SIGN_IN,
  logout: ['logout'],
  site: (site) => traeSiteEnv(site)
}
