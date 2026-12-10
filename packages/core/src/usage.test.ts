import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLAUDE_READING_FRESH_MS,
  claudePlanName,
  claudeReadingIsNew,
  parseClaudePlanText,
  claudeStatusLineRelay,
  currentWindows,
  formatAgo,
  formatResetIn,
  windowElapsedPercent,
  windowLengthMs,
  fullestWindow,
  parseAgyUsage,
  parseClaudeStatusLineUsage,
  parseCodexRateLimits,
  parseGrokBilling,
  parseVendorUsage,
  pickClaudeStatusLine,
  orderVendorsByUse,
  usageLevel,
  windowLabel,
} from './usage.ts'

const NOW = 1_800_000_000_000

test('a session idle since a reset repeats old numbers, which are not news', () => {
  const week = (usedPercent: number) => [{ label: 'Week', usedPercent, resetsAt: NOW + 1000 }]
  const reading = (usedPercent: number, readAt: number) => ({ vendor: 'claude' as const, state: 'ok' as const, windows: week(usedPercent), readAt })
  // The week was reset to 4%; a session that has not replied since says 95% again: the same as it said before.
  assert.equal(claudeReadingIsNew(reading(4, NOW), week(95), week(95), NOW, NOW), false)
  // A session whose numbers changed (it replied) is news, also when lower.
  assert.equal(claudeReadingIsNew(reading(95, NOW), week(95), week(4), NOW, NOW), true)
  // The first a session says since the app started: a recent reading from another session stays...
  assert.equal(claudeReadingIsNew(reading(4, NOW), undefined, week(95), NOW + 60_000, NOW), false)
  // ...a stale one, or none, does not.
  assert.equal(claudeReadingIsNew(reading(4, NOW), undefined, week(95), NOW + CLAUDE_READING_FRESH_MS + 1, NOW), true)
  // After a start no session has spoken yet (spokeAt 0): the reading kept from the last minutes stays; an old one does not.
  assert.equal(claudeReadingIsNew(reading(4, NOW), undefined, week(95), NOW + 60_000, 0), false)
  assert.equal(claudeReadingIsNew(reading(4, NOW), undefined, week(95), NOW + CLAUDE_READING_FRESH_MS + 1, 0), true)
  assert.equal(claudeReadingIsNew(undefined, undefined, week(95), NOW, 0), true)
  assert.equal(claudeReadingIsNew({ vendor: 'claude', state: 'waiting', windows: [], readAt: NOW }, undefined, week(95), NOW, NOW), true)
})

test('a Claude status line payload gives its windows; without rate_limits it gives nothing', () => {
  const u = parseClaudeStatusLineUsage(
    { session_id: 's', rate_limits: { five_hour: { used_percentage: 41.5, resets_at: 1_800_003_600 }, seven_day: { used_percentage: 12, resets_at: 1_800_500_000 } } },
    NOW,
  )
  assert.deepEqual(u, {
    vendor: 'claude',
    state: 'ok',
    readAt: NOW,
    windows: [
      { label: '5h', usedPercent: 41.5, resetsAt: 1_800_003_600_000 },
      { label: 'Week', usedPercent: 12, resetsAt: 1_800_500_000_000 },
    ],
  })
  // Only one window is sent at times; a renamed field still reads.
  assert.deepEqual(parseClaudeStatusLineUsage({ rate_limits: { seven_day: { utilization: 130 } } }, NOW)?.windows, [{ label: 'Week', usedPercent: 100, resetsAt: null }])
  assert.equal(parseClaudeStatusLineUsage({ model: {} }, NOW), null)
  assert.equal(parseClaudeStatusLineUsage({ rate_limits: { five_hour: {} } }, NOW), null)
  assert.equal(parseClaudeStatusLineUsage('x', NOW), null)
})

test('a Codex rate limit answer gives its windows and plan, or says why there are none', () => {
  const result = {
    rateLimits: {
      primary: { usedPercent: 27, windowDurationMins: 10080, resetsAt: 1_800_100_000 },
      secondary: { usedPercent: 3, windowDurationMins: 300, resetsAt: 1_800_010_000 },
      planType: 'prolite',
    },
  }
  const u = parseCodexRateLimits(result, { account: { type: 'chatgpt', planType: 'prolite' } }, NOW)
  assert.equal(u.state, 'ok')
  assert.equal(u.plan, 'Pro Lite')
  assert.deepEqual(u.windows.map((w) => `${w.label} ${w.usedPercent}`), ['Week 27', '5h 3'])
  assert.equal(parseCodexRateLimits(null, { account: null }, NOW).state, 'signed-out')
  assert.equal(parseCodexRateLimits({ rateLimits: null }, { account: { type: 'apiKey' } }, NOW).state, 'no-limits')
  assert.equal(parseCodexRateLimits({ rateLimits: { primary: null, secondary: null } }, null, NOW).state, 'no-limits')
})

test('windows are named by their length', () => {
  assert.deepEqual([300, 1440, 10080, 4320, 90, null].map(windowLabel), ['5h', 'Day', 'Week', '3d', '90m', 'Limit'])
})

test('a window whose reset has passed no longer counts; the fullest one leads', () => {
  const u = parseClaudeStatusLineUsage(
    { rate_limits: { five_hour: { used_percentage: 90, resets_at: (NOW - 1000) / 1000 }, seven_day: { used_percentage: 30, resets_at: (NOW + 1e6) / 1000 } } },
    NOW - 5e6,
  )!
  assert.deepEqual(currentWindows(u, NOW).map((w) => w.label), ['Week'])
  assert.equal(fullestWindow(u, NOW)?.usedPercent, 30)
  assert.equal(fullestWindow(u, NOW - 5e6)?.usedPercent, 90)
  const codex = parseCodexRateLimits({ rateLimits: { primary: { usedPercent: 60, windowDurationMins: 300 } } }, null, NOW)
  const out = parseCodexRateLimits(null, { account: null }, NOW)
})

test('vendors are ordered by sessions started in the last 7 days, ties keeping the base order', () => {
  const day = 24 * 60 * 60 * 1000
  const base = ['claude', 'codex', 'grok', 'antigravity'] as const
  assert.deepEqual(orderVendorsByUse([], NOW, base), [...base])
  const sessions = [
    { vendor: 'codex' as const, createdAt: NOW - day },
    { vendor: 'codex' as const, createdAt: NOW - 2 * day },
    { vendor: 'grok' as const, createdAt: NOW - 3 * day },
    { vendor: 'claude' as const, createdAt: NOW - 8 * day },
    { vendor: 'claude' as const, createdAt: NOW - 30 * day, lastActiveAt: NOW - 2 * day },
    { vendor: 'claude' as const, createdAt: NOW - 30 * day, lastActiveAt: NOW - day },
  ]
  assert.deepEqual(orderVendorsByUse(sessions, NOW, base), ['claude', 'codex', 'grok', 'antigravity'])
})

test('levels, reset times and ages read as short words', () => {
  assert.deepEqual([10, 80, 94.9, 95, 100].map(usageLevel), ['normal', 'warn', 'warn', 'high', 'high'])
  const min = 60_000
  assert.equal(formatResetIn(NOW + 12 * min, NOW), '12m')
  assert.equal(formatResetIn(NOW + 190 * min, NOW), '3h 10m')
  assert.equal(formatResetIn(NOW + 180 * min, NOW), '3h')
  assert.equal(formatResetIn(NOW + (2 * 1440 + 4 * 60 + 5) * min, NOW), '2d 4h')
  assert.equal(formatResetIn(NOW - min, NOW), 'now')
  assert.equal(formatResetIn(null, NOW), '')
  assert.equal(formatAgo(NOW - 10_000, NOW), 'just now')
  assert.equal(formatAgo(NOW - 5 * min, NOW), '5 min ago')
  assert.equal(formatAgo(NOW - 125 * min, NOW), '2 h ago')
  assert.equal(formatAgo(NOW - 3 * 1440 * min, NOW), '3 d ago')
})

test('readings saved to disk load back; malformed ones are dropped', () => {
  const u = parseClaudeStatusLineUsage({ rate_limits: { five_hour: { used_percentage: 5, resets_at: 1 } } }, NOW)!
  assert.deepEqual(parseVendorUsage(JSON.parse(JSON.stringify(u))), u)
  assert.equal(parseVendorUsage({ vendor: 'claude', state: 'odd', windows: [], readAt: 1 }), null)
  assert.equal(parseVendorUsage({ vendor: 'claude', state: 'ok', windows: [] }), null)
  assert.deepEqual(parseVendorUsage({ vendor: 'claude', state: 'ok', windows: [{ label: 'x' }, 3], readAt: 1 })?.windows, [])
})

test("the user's status line is the one from the most important settings file", () => {
  const user = JSON.stringify({ statusLine: { type: 'command', command: 'echo user', padding: 1 } })
  const project = JSON.stringify({ statusLine: { type: 'command', command: 'echo project' } })
  assert.equal(pickClaudeStatusLine([user, null, 'not json'])?.command, 'echo user')
  assert.equal(pickClaudeStatusLine([user, project])?.command, 'echo project')
  assert.equal(pickClaudeStatusLine([user, JSON.stringify({ model: 'x' })])?.command, 'echo user')
  assert.equal(pickClaudeStatusLine([user, JSON.stringify({ statusLine: null })]), null)
  assert.equal(pickClaudeStatusLine([]), null)
})

test("the relay runs the user's status line, then forwards every payload to the app", () => {
  const endpoint = 'http://127.0.0.1:5000/usage/abc?session=s-1'
  const files = { script: 'C:\\data\\s 1\\statusline.sh', userScript: "C:\\data\\it's\\user.sh" }
  const r = claudeStatusLineRelay(endpoint, { type: 'command', command: 'echo hi', padding: 2 }, files)!
  assert.equal(r.statusLine.command, "sh 'C:/data/s 1/statusline.sh'")
  assert.equal(r.statusLine.padding, 2)
  assert.equal(r.userScript, 'echo hi\n')
  assert.match(r.script, /bash 'C:\/data\/it'\\''s\/user\.sh'/)
  // Every payload goes: the session's model, effort and context are in each one, usage or not.
  assert.ok(!r.script.includes('rate_limits'))
  assert.ok(r.script.indexOf('user.sh') < r.script.indexOf('curl'))
  assert.ok(r.script.includes(`'${endpoint}'`))
  // curl's input is a file that ends, never a pipe that may stay open.
  assert.ok(!/\| *curl/.test(r.script) && /curl .*< "\$body"/.test(r.script))
  const bare = claudeStatusLineRelay(endpoint, null, files)!
  assert.equal(bare.userScript, null)
  assert.ok(!bare.script.includes('bash'))
  assert.equal(claudeStatusLineRelay("http://example.com/'; rm", null, files), null)
})

test("Claude Code's plan comes from the two fields of its sign-in record that name it", () => {
  assert.equal(claudePlanName('max', 'default_claude_max_20x'), 'Ultra')
  assert.equal(claudePlanName('max', 'default_claude_max_5x'), 'Max')
  assert.equal(claudePlanName('max', undefined), 'Max')
  assert.equal(claudePlanName('pro', 'default_claude_ai'), 'Pro')
  assert.equal(claudePlanName(undefined, 'x'), undefined)
})

test("Claude Code's own name for the plan is read from its status text, and nothing else", () => {
  const text = (method: string) => `Login method: ${method}\r\nOrganization: Someone's Organization\r\nEmail: someone@example.com\r\n`
  assert.equal(parseClaudePlanText(text('Claude Ultra account')), 'Ultra')
  assert.equal(parseClaudePlanText(text('Claude Max account')), 'Max')
  // A name not known here is shown as it is.
  assert.equal(parseClaudePlanText(text('Claude Team Premium account')), 'Team Premium')
  // Another wording, or an older version that does not take --text: the caller falls back to the fields.
  assert.equal(parseClaudePlanText(text('API key')), undefined)
  assert.equal(parseClaudePlanText(text('Claude account')), undefined)
  assert.equal(parseClaudePlanText("error: unknown option '--text'"), undefined)
})

test("Grok's billing gives the week's credits and the month's spending, and the plan", () => {
  const end = '2026-12-01T00:00:00Z'
  const u = parseGrokBilling({ config: { creditUsagePercent: 37.5, currentPeriod: { type: 'weekly', end }, used: { val: '5' }, monthlyLimit: { val: 20 }, billingPeriodEnd: end, subscriptionTier: 'SuperGrok' } }, NOW)
  assert.deepEqual(u, {
    vendor: 'grok',
    state: 'ok',
    windows: [
      { label: 'Week', usedPercent: 37.5, resetsAt: Date.parse(end) },
      { label: 'Month', usedPercent: 25, resetsAt: Date.parse(end) },
    ],
    readAt: NOW,
    plan: 'SuperGrok',
  })
  // At its top too; nothing to tell is no limits.
  assert.equal(parseGrokBilling({ creditUsagePercent: 10 }, NOW).windows[0]!.usedPercent, 10)
  assert.equal(parseGrokBilling({}, NOW).state, 'no-limits')
  // Nothing used yet: the share is left out, the week running with nothing spent is none used.
  const fresh = parseGrokBilling({ config: { currentPeriod: { type: 'CREDIT_PERIOD_TYPE_WEEKLY', start: '2026-11-24T00:00:00Z', end }, onDemandUsed: { val: 0 }, billingPeriodEnd: end } }, NOW)
  assert.deepEqual(fresh.windows, [{ label: 'Week', usedPercent: 0, resetsAt: Date.parse(end) }])
  // Spent with no share given: not known, so nothing is said.
  assert.equal(parseGrokBilling({ config: { currentPeriod: { end }, onDemandUsed: { val: 3 } } }, NOW).windows.length, 0)
})

test('a window with a known length says how much of it has passed', () => {
  const day = 24 * 3600_000
  assert.equal(windowLengthMs('Week'), 7 * day)
  assert.equal(windowLengthMs('5h'), 5 * 3600_000)
  assert.equal(windowLengthMs('90m'), 90 * 60_000)
  assert.equal(windowLengthMs('Limit'), null)
  assert.equal(windowLengthMs('Month'), null)
  assert.equal(windowLengthMs('Gemini · Week'), 7 * day)
  assert.equal(windowLengthMs('Claude/GPT · 5h'), 5 * 3600_000)
  assert.equal(windowLengthMs('Gemini · Limit'), null)
  assert.equal(windowLengthMs('Gemini'), null)
  const now = 1_000_000_000_000
  // A week that resets in 6 days has run 1 of its 7 days.
  assert.equal(Math.round(windowElapsedPercent({ label: 'Week', resetsAt: now + 6 * day }, now)!), 14)
  assert.equal(Math.round(windowElapsedPercent({ label: 'Gemini · Week', resetsAt: now + 6 * day }, now)!), 14)
  assert.equal(Math.round(windowElapsedPercent({ label: 'Claude/GPT · 5h', resetsAt: now + 3 * 3600_000 }, now)!), 40)
  assert.equal(windowElapsedPercent({ label: 'Week', resetsAt: null }, now), null)
  assert.equal(windowElapsedPercent({ label: 'Limit', resetsAt: now + day }, now), null)
  assert.equal(windowElapsedPercent({ label: '5h', resetsAt: now - 1000 }, now), 100)
  assert.equal(windowElapsedPercent({ label: '5h', resetsAt: now + 6 * 3600_000 }, now), 0)

  const agy = parseAgyUsage(JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Gemini models', buckets: [{ window: 'weekly', remaining_fraction: 0.7, reset_time: new Date(now + 5 * day).toISOString() }] },
        ],
      },
    },
  }), now)
  assert.equal(agy.state, 'ok')
  assert.equal(agy.windows[0]?.label, 'Gemini · Week')
  assert.equal(Math.round(windowElapsedPercent(agy.windows[0]!, now)!), 29)
})
