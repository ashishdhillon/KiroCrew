import { test, expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'

/**
 * With "Show Agent Name on Session Cards" off, a card's first line (the time,
 * the participant chips, the pin) moves up beside the title only when it fits:
 * the title keeps at least half the row (AGENT_LINE_TITLE_CLS), and when the
 * line needs more the title is placed under it, so the line keeps its own row
 * no wider than the row, and the time on it is never the part cut off
 * (cardLines.ts, AGENT_LINE_INLINE_CLS).
 *
 * The worst case for the line is a Shared Crew row: three participant chips and
 * the pin are `shrink-0`, and "Yesterday hh:mm AM" is the longest time a row
 * shows. A float capped at a share of the row clipped that time at the 180px
 * minimum sidebar.
 *
 * jsdom and happy-dom compute no layout, so only a real browser can see this.
 * The measured claims:
 *   1. at 180, 260 (the default) and 400px, the line lies inside the row, the
 *      time is wholly inside its line and inside the row, and the title does
 *      not overlap the line;
 *   2. a plain row (short title, today's time) at 260px has its line beside the
 *      title, and its card is one line shorter than with the switch on.
 *
 * The participants are not seeded through the API (they need a second verified
 * principal): the `slots` frames on /api/ws are rewritten to give the row three
 * participants and a yesterday-afternoon time, and the Shared Crew reads are
 * answered as a Crew someone else has joined, which is when chips are shown.
 *
 * SERIAL-RUN DEPENDENCY: the gate runs workers: 1; this spec seeds its own
 * sessions and deletes them in afterEach.
 */

test.use({ timezoneId: 'UTC', locale: 'en-US' })

const TOLERANCE = 1
const LONG_TITLE = 'A very long session title that keeps going well past the sidebar edge '.repeat(2).trim()
const SHORT_TITLE = 'Short title'
const WIDTHS = [180, 260, 400] as const

// The page's clock is pinned here (page.clock), noon UTC in the page's zone, so
// "yesterday afternoon" reads Yesterday and the morning time reads as today.
const NOW = new Date('2026-06-15T12:00:00Z')
const YESTERDAY_PM = new Date(NOW.getTime() - 24 * 3600_000 + 3 * 3600_000 + 42 * 60_000).toISOString()
const TODAY_AM = new Date(NOW.getTime() - 2 * 3600_000 - 45 * 60_000).toISOString()

const principal = (id: string, name: string) => ({ id, kind: 'human', display: { name, login: '', captured_at: null } })
const PARTICIPANTS = [principal('p_spec_ada', 'Ada Lovelace'), principal('p_spec_bo', 'Bo Chen'), principal('p_spec_cy', 'Cy Diaz')]

const seeded: string[] = []

test.afterEach(async ({ request }) => {
  for (const key of seeded.splice(0)) await request.delete(`/api/chat/slots/${key}`)
})

async function seedSlot(request: APIRequestContext, title: string, pinned: boolean): Promise<string> {
  const res = await request.post('/api/chat/slots', { data: { agent: 'default' } })
  expect(res.ok(), 'POST /api/chat/slots should succeed').toBe(true)
  const { key } = await res.json() as { key: string }
  seeded.push(key)
  const titled = await request.patch(`/api/chat/slots/${key}/title`, { data: { title } })
  expect(titled.ok(), `title for slot ${key} should succeed`).toBe(true)
  if (pinned) {
    const pin = await request.patch(`/api/chat/slots/${key}/pin`, { data: { pinned: true } })
    expect(pin.ok(), `pin for slot ${key} should succeed`).toBe(true)
  }
  return key
}

type Rewrite = Record<string, Record<string, unknown>>

/** Rewrite the rows named in `rows` wherever the session list reaches the page:
 *  the `GET /api/chat/slots` answer and the `slots` / `slots_diff` frames on /api/ws. */
async function rewriteSlots(page: Page, rows: Rewrite) {
  const patch = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(patch)
    if (!value || typeof value !== 'object') return value
    const obj = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) out[k] = patch(v)
    const extra = typeof obj.key === 'string' ? rows[obj.key] : undefined
    return extra ? { ...out, ...extra } : out
  }
  await page.route(url => url.pathname === '/api/chat/slots', async route => {
    if (route.request().method() !== 'GET') { await route.fallback(); return }
    const response = await route.fetch()
    await route.fulfill({ response, json: patch(await response.json()) })
  })
  await page.routeWebSocket(/\/api\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    server.onMessage(message => {
      if (typeof message !== 'string') { socket.send(message); return }
      let frame: { type?: string }
      try { frame = JSON.parse(message) } catch { socket.send(message); return }
      socket.send(frame.type === 'slots' || frame.type === 'slots_diff' ? JSON.stringify(patch(frame)) : message)
    })
  })
}

/** Answer the Shared Crew reads as a Crew someone besides the owner has joined,
 *  the state in which a row's participant chips are drawn. */
async function sharedCrewJoined(context: BrowserContext) {
  const patchJson = (path: string, edit: (body: Record<string, unknown>) => void) =>
    context.route(url => url.pathname === path, async route => {
      const response = await route.fetch()
      const body = await response.json() as Record<string, unknown>
      edit(body)
      await route.fulfill({ response, json: body })
    })
  await patchJson('/api/shared-crew/capabilities', b => { b.shared_crew_preview = true; b.attribution = 'available' })
  await patchJson('/api/shared-crew/mode', b => { b.mode = 'network' })
  await patchJson('/api/shared-crew/people', b => {
    const rows = Array.isArray(b.people) ? b.people as Record<string, unknown>[] : []
    b.people = [
      ...rows,
      ...PARTICIPANTS.map(p => ({ principal: p, sources: ['observed'], is_viewer: false, is_owner: false })),
    ]
  })
}

/** Seed localStorage once per tab (first load), so a later reload keeps what
 *  `setStored` wrote in between. */
async function seedStorage(context: BrowserContext, agentName: boolean, width: number) {
  await context.addInitScript(({ agentName, width }) => {
    if (sessionStorage.getItem('spec-agent-name-seeded')) return
    sessionStorage.setItem('spec-agent-name-seeded', '1')
    localStorage.setItem('mc-onboarded', '1')
    let cfg: Record<string, unknown> = {}
    try { cfg = JSON.parse(localStorage.getItem('mc-chat-config') || '{}') || {} } catch { cfg = {} }
    localStorage.setItem('mc-chat-config', JSON.stringify({ ...cfg, showAgentNameOnCards: agentName }))
    localStorage.setItem('mc-sidebar-width', String(width))
  }, { agentName, width })
}

async function setStored(page: Page, agentName: boolean, width: number) {
  await page.evaluate(({ agentName, width }) => {
    let cfg: Record<string, unknown> = {}
    try { cfg = JSON.parse(localStorage.getItem('mc-chat-config') || '{}') || {} } catch { cfg = {} }
    localStorage.setItem('mc-chat-config', JSON.stringify({ ...cfg, showAgentNameOnCards: agentName }))
    localStorage.setItem('mc-sidebar-width', String(width))
  }, { agentName, width })
  await page.reload()
}

type Box = { left: number; right: number; top: number; bottom: number }
type Measure = { lane: number; row: Box; line: Box; time: Box; title: Box; timeText: string }

async function measure(page: Page, key: string): Promise<Measure> {
  return page.evaluate((key) => {
    const box = (el: Element | null) => {
      const r = el!.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
    }
    const row = document.querySelector(`[data-slot-key="${window.CSS.escape(key)}"]`)!.querySelector('[data-session-row]')!
    const time = row.querySelector('[data-testid="session-row-time"]')!
    return {
      lane: document.querySelector<HTMLElement>('[data-testid="tree-view-lane"]')?.clientWidth ?? 0,
      row: box(row),
      line: box(row.querySelector('[data-session-agent-line]')),
      time: box(time),
      title: box(row.querySelector('[data-session-title]')),
      timeText: time.textContent ?? '',
    }
  }, key)
}

/** The line shares the title's row when their boxes overlap vertically. */
const placement = (m: Measure) => (m.line.top < m.title.bottom && m.line.bottom > m.title.top ? 'beside' : m.line.bottom <= m.title.top + TOLERANCE ? 'above' : 'below')

function inside(inner: Box, outer: Box) {
  return inner.left >= outer.left - TOLERANCE && inner.right <= outer.right + TOLERANCE
    && inner.top >= outer.top - TOLERANCE && inner.bottom <= outer.bottom + TOLERANCE
}

function overlaps(a: Box, b: Box) {
  return a.left < b.right - TOLERANCE && b.left < a.right - TOLERANCE && a.top < b.bottom - TOLERANCE && b.top < a.bottom - TOLERANCE
}

async function rowReady(page: Page, key: string, title: string) {
  const row = page.locator(`[data-slot-key="${key}"] [data-session-row]`).first()
  await expect(row).toBeVisible({ timeout: 15000 })
  await expect(row.locator('[data-session-title]')).toHaveText(title)
  await expect(row.locator('[data-session-agent-line]')).toBeVisible()
  await expect(row.getByTestId('session-row-agent')).toHaveCount(0)
  return row
}

test.describe('Session cards with the agent name off', () => {
  test('a pinned Shared Crew row keeps its whole time inside its line at every sidebar width', async ({ page, context, request }) => {
    await page.setViewportSize({ width: 1400, height: 900 })
    await page.clock.setFixedTime(NOW)
    const key = await seedSlot(request, LONG_TITLE, true)
    await seedStorage(context, false, WIDTHS[0])
    await sharedCrewJoined(context)
    await rewriteSlots(page, { [key]: { participants: PARTICIPANTS, last_ts: YESTERDAY_PM, last_turn_ts: YESTERDAY_PM } })
    await page.goto('/chat')

    const seen: string[] = []
    for (const width of WIDTHS) {
      if (width !== WIDTHS[0]) await setStored(page, false, width)
      const row = await rowReady(page, key, LONG_TITLE)
      await expect(row.getByTestId('session-participants')).toBeVisible()
      await expect(row.getByTestId('session-row-time')).toHaveText(/^Yesterday /)
      const m = await measure(page, key)
      const where = `${width}px (${placement(m)}, line ${inside(m.line, m.row) ? 'inside' : 'wider than'} the row): ${JSON.stringify(m)}`
      seen.push(where)
      expect.soft(inside(m.time, m.line), `${where}: the time lies wholly inside its line`).toBe(true)
      expect.soft(inside(m.line, m.row), `${where}: the line lies wholly inside the row`).toBe(true)
      expect.soft(inside(m.time, m.row), `${where}: the time lies wholly inside the row`).toBe(true)
      expect.soft(overlaps(m.title, m.line), `${where}: the title does not overlap the line`).toBe(false)
    }
    test.info().annotations.push({ type: 'measurements', description: seen.join('\n') })
  })

  test('a plain row puts its line beside the title and loses a line', async ({ page, context, request }) => {
    await page.setViewportSize({ width: 1400, height: 900 })
    await page.clock.setFixedTime(NOW)
    const key = await seedSlot(request, SHORT_TITLE, false)
    await seedStorage(context, false, 260)
    await rewriteSlots(page, { [key]: { last_ts: TODAY_AM, last_turn_ts: TODAY_AM } })
    await page.goto('/chat')

    await rowReady(page, key, SHORT_TITLE)
    const off = await measure(page, key)
    const where = `off (${placement(off)}): ${JSON.stringify(off)}`
    expect(off.timeText, where).not.toMatch(/Yesterday/)
    expect.soft(placement(off), `${where}: the line sits beside the title`).toBe('beside')
    expect.soft(inside(off.time, off.row), `${where}: the time lies inside the row`).toBe(true)
    expect.soft(overlaps(off.title, off.line), `${where}: the title does not overlap the line`).toBe(false)

    await setStored(page, true, 260)
    const row = page.locator(`[data-slot-key="${key}"] [data-session-row]`).first()
    await expect(row.getByTestId('session-row-agent')).toBeVisible({ timeout: 15000 })
    const on = await measure(page, key)
    const lineHeight = on.line.bottom - on.line.top
    const saved = (on.row.bottom - on.row.top) - (off.row.bottom - off.row.top)
    test.info().annotations.push({ type: 'measurements', description: `${where}\non: ${JSON.stringify(on)}\nsaved ${saved}px, line ${lineHeight}px` })
    expect.soft(placement(on), 'with the switch on the line is its own row above the title').toBe('above')
    expect(Math.abs(saved - lineHeight), `the card is one line (${lineHeight}px) shorter with the switch off; saved ${saved}px`).toBeLessThanOrEqual(2)
  })
})
