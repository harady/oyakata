import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  claudePlanName,
  claudeStatusLineRelay,
  currentWindows,
  formatAgo,
  formatResetIn,
  fullestWindow,
  parseAgyUsage,
  parseClaudeStatusLineUsage,
  parseCodexRateLimits,
  parseGrokBilling,
  parseVendorUsage,
  pickClaudeStatusLine,
  sortUsage,
  usageLevel,
  windowLabel,
} from './usage.ts'

const NOW = 1_800_000_000_000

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
  assert.deepEqual(sortUsage([out, u, codex], NOW).map((x) => x.vendor), ['codex', 'claude', 'codex'])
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
  const bare = claudeStatusLineRelay(endpoint, null, files)!
  assert.equal(bare.userScript, null)
  assert.ok(!bare.script.includes('bash'))
  assert.equal(claudeStatusLineRelay("http://example.com/'; rm", null, files), null)
})

test("Claude Code's plan comes from the two fields of its sign-in record that name it", () => {
  assert.equal(claudePlanName('max', 'default_claude_max_20x'), 'Max 20x')
  assert.equal(claudePlanName('max', 'default_claude_max_5x'), 'Max 5x')
  assert.equal(claudePlanName('max', undefined), 'Max')
  assert.equal(claudePlanName('pro', 'default_claude_ai'), 'Pro')
  assert.equal(claudePlanName(undefined, 'x'), undefined)
})

test("Antigravity's /usage gives each group's limits, the share left turned to the share used", () => {
  const out = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.746, reset_time: '2026-12-06T07:25:41Z' }] },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
              { id: '3p-5h', window: '5h', remaining_fraction: 0.5, reset_time: '2026-11-29T15:00:00Z' },
            ],
          },
        ],
      },
    },
  })
  const u = parseAgyUsage(out, NOW)
  assert.equal(u.state, 'ok')
  assert.deepEqual(
    u.windows.map((w) => [w.label, Math.round(w.usedPercent * 10) / 10, w.resetsAt]),
    [
      ['Gemini · Week', 25.4, Date.parse('2026-12-06T07:25:41Z')],
      // A group not used yet is refilled "in 1970": not known.
      ['Claude/GPT · Week', 0, null],
      ['Claude/GPT · 5h', 50, Date.parse('2026-11-29T15:00:00Z')],
    ],
  )
  assert.equal(parseAgyUsage('not json', NOW).state, 'unavailable')
  assert.equal(parseAgyUsage(JSON.stringify({ status: 'ERROR', error: 'not logged in' }), NOW).state, 'signed-out')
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
