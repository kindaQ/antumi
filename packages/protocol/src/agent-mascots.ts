import type { AgentProfileAvatar } from './agent-profile'

// Antumi's own agent faces: frameless soft-clay characters on a transparent ground, each a 64×64
// SVG whose palette colour is shaded by a radial gradient lit from the top left. Ids are stored in
// profiles (AgentProfileFields.avatar): never rename one, only append.
const INK = '#2b2433'
const CREAM = '#fff4e6'
const PINK = '#ff9fb8'
const BEAK = '#ffa23a'

export const PALETTE = [
  { id: 'coral', base: '#ff7f73' },
  { id: 'tangerine', base: '#ffa148' },
  { id: 'honey', base: '#ffc93c' },
  { id: 'mint', base: '#4fcf9c' },
  { id: 'aqua', base: '#3fbde3' },
  { id: 'sky', base: '#6a95ff' },
  { id: 'lilac', base: '#ac85ff' },
  { id: 'rose', base: '#ff7fb2' }
] as const

type Shades = { light: string; base: string; dark: string }
type Mascot = { id: string; name: string; draw: (c: Shades) => string }
type Colour = { id: string; base: string }

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const mix = (hex: string, to: string, t: number) => {
  const target = channels(to)
  return '#' + channels(hex).map((v, i) => Math.round(v + ((target[i] ?? v) - v) * t).toString(16).padStart(2, '0')).join('')
}
const shades = (base: string): Shades => ({ light: mix(base, '#ffffff', 0.45), base, dark: mix(base, '#000000', 0.22) })

const F = 'url(#b)'
const eye = (x: number, y: number, rx = 3.6, ry = 4.6) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${INK}"/><circle cx="${x - rx * 0.32}" cy="${y - ry * 0.4}" r="${rx * 0.42}" fill="#fff"/><circle cx="${x + rx * 0.35}" cy="${y + ry * 0.35}" r="${rx * 0.18}" fill="#fff" opacity=".8"/>`
const eyes = (x1: number, x2: number, y: number, rx?: number, ry?: number) => eye(x1, y, rx, ry) + eye(x2, y, rx, ry)
const blush = (x1: number, x2: number, y: number) => `<ellipse cx="${x1}" cy="${y}" rx="3.6" ry="2.2" fill="#ff5c86" opacity=".32"/><ellipse cx="${x2}" cy="${y}" rx="3.6" ry="2.2" fill="#ff5c86" opacity=".32"/>`
const smile = (x: number, y: number, w = 3.2, c = INK) => `<path d="M${x - w} ${y}Q${x} ${y + w} ${x + w} ${y}" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`
const cat = (x: number, y: number) => `<path d="M${x - 4} ${y}q2 2.4 4 0q2 2.4 4 0" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
const hl = (cx: number, cy: number, rx: number, ry: number) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#h)"/>`

export const MASCOTS: readonly Mascot[] = [
  { id: 'mochi', name: '团子', draw: () =>
    `<path d="M32 10C48 10 58 22 58 38C58 52 47 58 32 58C17 58 6 52 6 38C6 22 16 10 32 10Z" fill="${F}"/>` + hl(22, 20, 10, 6) +
    eyes(24, 40, 36) + blush(16, 48, 44) + cat(32, 43) },
  { id: 'drop', name: '水滴', draw: () =>
    `<path d="M32 4C41 17 55 28 55 42C55 54 45 60 32 60C19 60 9 54 9 42C9 28 23 17 32 4Z" fill="${F}"/>` + hl(24, 28, 6, 8) +
    eyes(25, 39, 41) + blush(18, 46, 49) + smile(32, 48) },
  { id: 'kitten', name: '小猫', draw: () =>
    `<path d="M9 31L12 8L28 18ZM55 31L52 8L36 18Z" fill="${F}" stroke="${F}" stroke-width="4" stroke-linejoin="round"/>` +
    `<path d="M14 24L15.5 15L22 19.5ZM50 24L48.5 15L42 19.5Z" fill="${PINK}" stroke="${PINK}" stroke-width="2" stroke-linejoin="round"/>` +
    `<ellipse cx="32" cy="39" rx="25" ry="20" fill="${F}"/>` + hl(22, 27, 9, 5) +
    eyes(23, 41, 38) + blush(14, 50, 46) + `<path d="M30.4 43.4h3.2l-1.6 1.8z" fill="${PINK}" stroke="${PINK}" stroke-linejoin="round"/>` + cat(32, 46) },
  { id: 'bunny', name: '兔兔', draw: () =>
    `<ellipse cx="22" cy="17" rx="6.5" ry="14" fill="${F}"/><ellipse cx="42" cy="17" rx="6.5" ry="14" fill="${F}"/>` +
    `<ellipse cx="22" cy="18" rx="3" ry="9" fill="${PINK}"/><ellipse cx="42" cy="18" rx="3" ry="9" fill="${PINK}"/>` +
    `<circle cx="32" cy="42" r="19" fill="${F}"/>` + hl(24, 32, 7, 4.5) +
    eyes(25, 39, 41, 3.3, 4.2) + blush(18, 46, 48) + cat(32, 47) },
  { id: 'bear', name: '小熊', draw: (c) =>
    `<circle cx="14" cy="20" r="8.5" fill="${F}"/><circle cx="50" cy="20" r="8.5" fill="${F}"/><circle cx="14" cy="20" r="4.2" fill="${c.dark}"/><circle cx="50" cy="20" r="4.2" fill="${c.dark}"/>` +
    `<ellipse cx="32" cy="38" rx="24" ry="21" fill="${F}"/>` + hl(22, 25, 8, 5) +
    `<ellipse cx="32" cy="46" rx="9.5" ry="7" fill="${CREAM}"/>` + eyes(22.5, 41.5, 35, 3.2, 4) + `<ellipse cx="32" cy="43" rx="3" ry="2.1" fill="${INK}"/>` + cat(32, 47.5) },
  { id: 'penguin', name: '企鹅', draw: () =>
    `<path d="M32 5C47 5 57 19 57 37C57 52 46 60 32 60C18 60 7 52 7 37C7 19 17 5 32 5Z" fill="${F}"/>` + hl(20, 16, 7, 4.5) +
    `<path d="M32 21C38 15 49 19 49 30C49 43 41 53 32 53C23 53 15 43 15 30C15 19 26 15 32 21Z" fill="${CREAM}"/>` +
    eyes(25, 39, 32, 3.2, 4) + `<path d="M28.5 38h7L32 42.5z" fill="${BEAK}" stroke="${BEAK}" stroke-width="1.5" stroke-linejoin="round"/>` + blush(20, 44, 41) },
  { id: 'chick', name: '小鸡', draw: (c) =>
    `<path d="M32 15Q28 6 24 9Q29 10 30 15ZM32 15Q36 5 41 8Q35 10 33 15Z" fill="${c.dark}"/>` +
    `<ellipse cx="9" cy="40" rx="5" ry="8" fill="${c.dark}" transform="rotate(20 9 40)"/><ellipse cx="55" cy="40" rx="5" ry="8" fill="${c.dark}" transform="rotate(-20 55 40)"/>` +
    `<circle cx="32" cy="37" r="23" fill="${F}"/>` + hl(22, 25, 8, 5) +
    eyes(24, 40, 34) + `<path d="M28 40h8l-4 4.5z" fill="${BEAK}" stroke="${BEAK}" stroke-width="2" stroke-linejoin="round"/>` + blush(16, 48, 43) },
  { id: 'octopus', name: '章鱼', draw: () =>
    `<path d="M9 36C9 19 19 7 32 7C45 7 55 19 55 36V45C55 51 51 53 48 50C47 57 40 58 38 52C36 59 28 59 26 52C24 58 17 57 16 50C13 53 9 51 9 45Z" fill="${F}"/>` + hl(21, 18, 8, 5) +
    eyes(24, 40, 31) + blush(16, 48, 39) + `<ellipse cx="32" cy="40" rx="2.2" ry="2.6" fill="${INK}"/>` },
  { id: 'mushroom', name: '蘑菇', draw: () =>
    `<rect x="18" y="31" width="28" height="28" rx="12" fill="${CREAM}"/>` +
    `<path d="M5 34C5 18 17 7 32 7C47 7 59 18 59 34C59 37 57 39 54 39H10C7 39 5 37 5 34Z" fill="${F}"/>` + hl(20, 15, 7, 4) +
    `<circle cx="18" cy="26" r="4" fill="#fff" opacity=".9"/><circle cx="39" cy="17" r="3.4" fill="#fff" opacity=".9"/><circle cx="47" cy="29" r="3.6" fill="#fff" opacity=".9"/><circle cx="29" cy="28" r="2.4" fill="#fff" opacity=".9"/>` +
    eyes(26, 38, 47, 2.8, 3.6) + blush(21, 43, 53) },
  { id: 'star', name: '星星', draw: () => {
    const p = Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 13.5 : 27; return `${(32 + r * Math.cos(a)).toFixed(1)} ${(35 + r * Math.sin(a)).toFixed(1)}` })
    return `<path d="M${p.join('L')}Z" fill="${F}" stroke="${F}" stroke-width="7" stroke-linejoin="round"/>` + hl(26, 24, 5, 3.5) +
      eyes(26.5, 37.5, 35, 2.9, 3.7) + blush(21, 43, 41) + smile(32, 40.5, 2.6) } },
  { id: 'cloud', name: '云朵', draw: () =>
    `<circle cx="18" cy="38" r="12" fill="${F}"/><circle cx="32" cy="27" r="16" fill="${F}"/><circle cx="47" cy="37" r="12" fill="${F}"/><rect x="12" y="36" width="40" height="17" rx="8.5" fill="${F}"/>` + hl(25, 18, 7, 4) +
    eyes(25, 39, 37) + blush(17, 47, 45) + smile(32, 44) },
  { id: 'flame', name: '火苗', draw: () =>
    `<path d="M32 3C37 13 49 20 51 34C53 49 44 60 32 60C20 60 11 51 13 37C14 29 19 25 21 17C25 23 26 27 28 29C28 19 30 10 32 3Z" fill="${F}"/>` + hl(24, 34, 4.5, 7) +
    eyes(25.5, 38.5, 42, 3.3, 4.2) + blush(19, 45, 49) + smile(32, 48, 2.6) },
  { id: 'sprout', name: '嫩芽', draw: () =>
    `<path d="M32 25V15" stroke="#4fb86a" stroke-width="3" stroke-linecap="round"/><path d="M32 17Q23 6 14 12Q22 21 32 17Z" fill="#62c97b"/><path d="M32 15Q40 3 50 8Q44 18 32 15Z" fill="#4fb86a"/>` +
    `<path d="M32 22C47 22 57 31 57 43C57 54 46 60 32 60C18 60 7 54 7 43C7 31 17 22 32 22Z" fill="${F}"/>` + hl(22, 30, 8, 4.5) +
    eyes(24.5, 39.5, 41) + blush(16, 48, 49) + cat(32, 48) },
  { id: 'ghost', name: '幽灵', draw: () =>
    `<path d="M9 32C9 16 19 5 32 5C45 5 55 16 55 32V57C51 53 47 53 43 57C39 61 36 61 32 57C28 61 25 61 21 57C17 53 13 53 9 57Z" fill="${F}"/>` + hl(21, 17, 7, 5) +
    eyes(24, 40, 30) + blush(16, 48, 38) + `<ellipse cx="32" cy="40" rx="2.4" ry="3" fill="${INK}"/>` },
  { id: 'frog', name: '青蛙', draw: () =>
    `<circle cx="18" cy="22" r="11" fill="${F}"/><circle cx="46" cy="22" r="11" fill="${F}"/>` +
    `<ellipse cx="32" cy="42" rx="27" ry="18" fill="${F}"/>` + hl(20, 33, 8, 4) +
    `<circle cx="18" cy="22" r="6.5" fill="#fff"/><circle cx="46" cy="22" r="6.5" fill="#fff"/>` + eye(18, 23, 3.4, 4) + eye(46, 23, 3.4, 4) +
    `<path d="M22 45Q32 53 42 45" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>` + blush(14, 50, 46) },
  { id: 'pudding', name: '布丁', draw: () =>
    `<path d="M15 27C15 21 21 18 32 18C43 18 49 21 49 27L55 52C56 57 52 59 47 59H17C12 59 8 57 9 52Z" fill="${F}"/>` + hl(22, 35, 4, 7) +
    `<path d="M15 27C15 21 21 18 32 18C43 18 49 21 49 27C49 31 46 32 44 30C42 34 38 34 36 31C34 35 30 35 28 31C26 34 22 34 20 30C18 32 15 31 15 27Z" fill="#8b4a2b"/>` +
    `<path d="M32 18Q33 12 37 9" fill="none" stroke="#3f8f4a" stroke-width="1.8" stroke-linecap="round"/><circle cx="31" cy="12" r="5" fill="#ff4f6d"/><circle cx="29.5" cy="10.5" r="1.5" fill="#fff" opacity=".8"/>` +
    eyes(25, 39, 43, 3.2, 4) + blush(18, 46, 50) + smile(32, 49, 2.6) },
  { id: 'robot', name: '机器人', draw: (c) =>
    `<line x1="32" y1="18" x2="32" y2="9" stroke="${c.dark}" stroke-width="3" stroke-linecap="round"/><circle cx="32" cy="7.5" r="4.5" fill="${c.light}" stroke="${c.dark}" stroke-width="2"/>` +
    `<rect x="2.5" y="31" width="7" height="13" rx="3.5" fill="${c.dark}"/><rect x="54.5" y="31" width="7" height="13" rx="3.5" fill="${c.dark}"/>` +
    `<rect x="7" y="17" width="50" height="40" rx="15" fill="${F}"/>` + hl(19, 24, 7, 3.5) +
    `<rect x="14" y="26" width="36" height="23" rx="10" fill="${INK}"/>` +
    `<ellipse cx="25" cy="36" rx="3.2" ry="4" fill="#8ff0ff"/><ellipse cx="39" cy="36" rx="3.2" ry="4" fill="#8ff0ff"/>` + smile(32, 42, 3, '#8ff0ff') },
  { id: 'capsule', name: '胶囊', draw: (c) =>
    `<rect x="12" y="4" width="40" height="56" rx="20" fill="${F}"/>` + hl(23, 13, 6, 4) +
    `<rect x="7" y="22" width="50" height="16" rx="8" fill="${INK}"/><rect x="7" y="22" width="50" height="16" rx="8" fill="none" stroke="${c.dark}" stroke-width="2"/>` +
    `<ellipse cx="24" cy="30" rx="4" ry="3.2" fill="#ffe36e"/><ellipse cx="40" cy="30" rx="4" ry="3.2" fill="#ffe36e"/>` + smile(32, 46, 3.4) + blush(20, 44, 47) }
]

// A face derived from an id picks only from these, so mascots and colours appended later are
// reached only by rerolling and never change the face an agent already shows.
export const DERIVED_MASCOTS = 18
export const DERIVED_COLOURS = 8

export function mascotSvg(mascot: Mascot, colour: Colour): string {
  const c = shades(colour.base)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>` +
    `<radialGradient id="b" gradientUnits="userSpaceOnUse" cx="24" cy="18" r="50"><stop offset="0" stop-color="${c.light}"/><stop offset=".55" stop-color="${c.base}"/><stop offset="1" stop-color="${c.dark}"/></radialGradient>` +
    `<radialGradient id="h"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `</defs>${mascot.draw(c)}</svg>`
}

// FNV-1a, with a second basis for a colour independent of the mascot. Both hashes always share
// their lowest bit, so the colour is read from higher bits: from the lowest, mascot and colour
// would agree on being odd or even and half the faces would never be derived.
function hash(s: string, basis = 2166136261): number {
  let h = basis
  for (const ch of s) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619)
  return h >>> 0
}

type Face = { mascot: Mascot; colour: Colour }
const mascotById = (id: string) => MASCOTS.find((each) => each.id === id)
const colourById = (id: string): Colour | undefined => PALETTE.find((each) => each.id === id)

function derivedFace(id: string): Face {
  return { mascot: MASCOTS[hash(id) % DERIVED_MASCOTS] ?? MASCOTS[0]!, colour: PALETTE[(hash(id, 0x9e3779b9) >>> 16) % DERIVED_COLOURS] ?? PALETTE[0] }
}

// The face an agent shows: the one the user rerolled, or, with none or one this client does not
// know, the one its id gives.
function faceOf(id: string, avatar: AgentProfileAvatar | undefined): Face {
  const mascot = avatar && mascotById(avatar.mascot)
  const colour = avatar && colourById(avatar.color)
  return mascot && colour ? { mascot, colour } : derivedFace(id)
}

export function agentAvatar(id: string, avatar?: AgentProfileAvatar): AgentProfileAvatar {
  const face = faceOf(id, avatar)
  return { mascot: face.mascot.id, color: face.colour.id }
}

// Another face, any of every mascot in every colour but the one it shows now.
export function rerolledAvatar(id: string, avatar: AgentProfileAvatar | undefined, random: () => number = Math.random): AgentProfileAvatar {
  const current = faceOf(id, avatar)
  const shown = MASCOTS.indexOf(current.mascot) * PALETTE.length + PALETTE.findIndex((each) => each.id === current.colour.id)
  const drawn = Math.min(Math.floor(random() * (MASCOTS.length * PALETTE.length - 1)), MASCOTS.length * PALETTE.length - 2)
  const pick = drawn >= shown ? drawn + 1 : drawn
  return { mascot: MASCOTS[Math.floor(pick / PALETTE.length)]!.id, color: PALETTE[pick % PALETTE.length]!.id }
}

const drawn = new Map<string, string>()
export function agentAvatarSvg(id: string, avatar?: AgentProfileAvatar): string {
  const face = faceOf(id, avatar)
  return mascotSvg(face.mascot, face.colour)
}

export function agentAvatarUri(id: string, avatar?: AgentProfileAvatar): string {
  const face = faceOf(id, avatar)
  const key = `${face.mascot.id}/${face.colour.id}`
  let uri = drawn.get(key)
  if (!uri) {
    uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(agentAvatarSvg(id, avatar))}`
    drawn.set(key, uri)
  }
  return uri
}
