import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseCopilotQuota,
  takeFramedMessages,
  antigravityBarWindows,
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
  usageForTakingOver,
  parseAgyUsage,
  parseAgyUsageText,
  keepClaudeWindows,
  claudeReadingLost,
  CLAUDE_READING_FRESH_MS,
  parseClaudeResetTime,
  parseClaudeUsageText,
  parseClaudeStatusLineUsage,
  parseCodexRateLimits,
  codexResetCredits,
  codexAccountOf,
  offersReset,
  parseResetCreditOutcome,
  parseGrokBilling,
  parseVendorUsage,
  pickClaudeStatusLine,
  staleUsage,
  orderVendorsByUse,
  usageKey,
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

test('the resets a Codex account holds are read with its limits, and offered only once a window is used up', () => {
  const windows = (used: number) => ({ primary: { usedPercent: used, windowDurationMins: 300, resetsAt: 1_800_010_000 }, secondary: null })
  const credits = {
    availableCount: 2,
    credits: [
      { id: 'a', status: 'available', expiresAt: 1_801_000_000 },
      { id: 'b', status: 'available', expiresAt: null },
      { id: 'c', status: 'redeemed', expiresAt: 1_800_500_000 },
    ],
  }
  const full = parseCodexRateLimits({ rateLimits: windows(100), rateLimitResetCredits: credits }, null, NOW)
  assert.deepEqual(full.resetCredits, { available: 2, expiresAt: 1_801_000_000_000 })
  assert.equal(offersReset(full, NOW), true)
  // With room left, a stale reading, another agent, or none to use: not offered.
  assert.equal(offersReset(parseCodexRateLimits({ rateLimits: windows(99), rateLimitResetCredits: credits }, null, NOW), NOW), false)
  assert.equal(offersReset(staleUsage(full, NOW, 'Codex did not answer in time.'), NOW), false)
  assert.equal(offersReset({ ...full, vendor: 'claude' }, NOW), false)
  const none = parseCodexRateLimits({ rateLimits: windows(100), rateLimitResetCredits: { availableCount: 0, credits: [] } }, null, NOW)
  assert.equal(none.resetCredits, undefined)
  assert.equal(offersReset(none, NOW), false)
  // A window that has reset since the reading is not used up.
  assert.equal(offersReset(full, 1_800_010_001_000), false)
  // Only the count, or a count sent as a string: no end known.
  assert.deepEqual(codexResetCredits({ availableCount: '3', credits: null }), { available: 3, expiresAt: null })
  assert.equal(codexResetCredits(null), undefined)
  assert.equal(codexResetCredits({ availableCount: -1 }), undefined)
  // Kept on disk with the reading.
  assert.deepEqual(parseVendorUsage(JSON.parse(JSON.stringify(full)))?.resetCredits, full.resetCredits)
  assert.equal(parseVendorUsage({ ...full, resetCredits: { available: 0, expiresAt: null } })?.resetCredits, undefined)
})

test('who Codex says is signed in is told by all it names, and not at all when it names nobody', () => {
  const signIn = (userId: string | null, email: string | null) => ({ account: { type: 'chatgpt', email, planType: 'pro' }, userId })
  const a = codexAccountOf({ accountId: 'acct-1' }, signIn('user-1', 'a@example.com'))
  assert.ok(a)
  assert.equal(codexAccountOf({ accountId: 'acct-1' }, signIn('user-1', 'a@example.com')), a)
  assert.notEqual(codexAccountOf({ accountId: 'acct-1' }, signIn('user-1', 'b@example.com')), a)
  // With no account id, the email still tells two apart.
  assert.notEqual(codexAccountOf({ accountId: null }, signIn(null, 'a@example.com')), codexAccountOf({ accountId: null }, signIn(null, 'b@example.com')))
  assert.equal(codexAccountOf({ accountId: null }, signIn(null, null)), null)
  assert.equal(codexAccountOf(null, null), null)
})

test('what came of using a reset is one of the answers Codex gives', () => {
  for (const outcome of ['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed'] as const) assert.equal(parseResetCreditOutcome({ outcome }), outcome)
  assert.equal(parseResetCreditOutcome({ outcome: 'other' }), null)
  assert.equal(parseResetCreditOutcome(null), null)
})

test('a failed Codex request is distinct from an answer without limits', () => {
  const signedIn = { account: { type: 'chatgpt', planType: 'plus' } }
  assert.equal(parseCodexRateLimits(null, signedIn, NOW).state, 'unavailable')
  assert.equal(parseCodexRateLimits(null, null, NOW).state, 'unavailable')
  assert.equal(parseCodexRateLimits(null, { account: null }, NOW).state, 'signed-out')
  assert.equal(parseCodexRateLimits(null, { account: { type: 'apiKey' } }, NOW).state, 'no-limits')
  assert.equal(parseCodexRateLimits({ rateLimits: null }, signedIn, NOW).state, 'no-limits')
})

test('repeated failures keep the reading time and save the last attempt separately', () => {
  const good = parseCodexRateLimits({ rateLimits: { primary: { usedPercent: 61, windowDurationMins: 300 } } }, null, NOW)
  const first = staleUsage(good, NOW + 180_000, 'Offline')
  const saved = parseVendorUsage(JSON.parse(JSON.stringify(staleUsage(first, NOW + 240_000, 'Offline'))))
  assert.equal(saved?.readAt, NOW)
  assert.equal(saved?.failedAt, NOW + 240_000)
  assert.equal(saved?.state, 'unavailable')
  assert.deepEqual(saved?.windows, good.windows)
  assert.equal(parseVendorUsage({ ...good, failedAt: NOW })?.failedAt, undefined)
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
  const other = { ...u, account: '/home/me/.claude-work' }
  assert.deepEqual(parseVendorUsage(JSON.parse(JSON.stringify(other))), other, "another account's stays its own")
  assert.notEqual(usageKey('claude', other.account), usageKey('claude'))
  assert.equal(usageKey('claude', 'C:\\Work\\'), usageKey('claude', 'c:/work'), 'one folder, however it is written')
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

test("an Antigravity chat's /usage: each group's limits, in this computer's time", () => {
  const now = new Date(2026, 11, 16, 16, 4).getTime()
  const session = '### Session\n- Context: 10920 / 1048576 tokens (1%)\n- Total tokens: 10920 (input: 10282, output: 638, incl. 166 thinking)\n\n'
  const gemini = '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 99% (resets 2026-12-23 16:02 JST)'
  assert.deepEqual(parseAgyUsageText(session + gemini, now), {
    vendor: 'antigravity',
    state: 'ok',
    windows: [{ label: 'Gemini · Week', usedPercent: 1, resetsAt: new Date(2026, 11, 23, 16, 2).getTime() }],
    readAt: now,
  })
  const more = '\n  - Five Hour Limit Remaining: 37.5% (resets 2026-12-16 19:16 JST)\n- **Claude and GPT models**\n  - Weekly Limit Remaining: 100% (resets 1970-01-01 09:00 JST)\n  - Five Hour Limit Remaining: 0%\n'
  assert.deepEqual(
    parseAgyUsageText(session + gemini + more, now)?.windows.map((w) => [w.label, w.usedPercent, w.resetsAt === null ? null : new Date(w.resetsAt).getHours()]),
    [['Gemini · Week', 1, 16], ['Gemini · 5h', 62.5, 19], ['Claude/GPT · Week', 0, null], ['Claude/GPT · 5h', 100, null]],
    'the same names as the CLI report gives; a limit not used yet has no reset time',
  )
  // Not understood in full: the CLI's own report is asked for instead.
  assert.equal(parseAgyUsageText(session + gemini + '\n  - Monthly Limit Remaining: 40%', now), null)
  assert.equal(parseAgyUsageText(session + '### Quota\n  - Weekly Limit Remaining: 99%', now), null, 'a limit of no group')
  assert.equal(parseAgyUsageText(session + '### Quota\n', now), null)
  assert.equal(parseAgyUsageText(session, now), null)
  assert.equal(parseAgyUsageText('', now), null)
})

test('claude -p /usage: the usage lines become windows, and nothing else is read', () => {
  const now = Date.UTC(2026, 11, 11, 3, 0)
  const output = [
    'You are currently using your subscription to power your Claude Code usage',
    '',
    'Current week (all models): 16% used · day 7 of 7 · resets Dec 12, 11am (Asia/Tokyo)',
    'Current week (Fable): 0% used · resets Dec 12, 11am (Asia/Tokyo)',
    '',
    "What's contributing to your usage?",
    'Approximate · sessions on this machine only · shares overlap',
    'Current week (all models) is a made up line with no figure',
  ].join('\r\n')
  const u = parseClaudeUsageText(output, now)!
  assert.equal(u.state, 'ok')
  assert.deepEqual(u.windows, [
    { label: 'Week', usedPercent: 16, resetsAt: Date.UTC(2026, 11, 12, 2, 0) },
    { label: 'Fable · Week', usedPercent: 0, resetsAt: Date.UTC(2026, 11, 12, 2, 0) },
  ])
  // A session window gets the status line's name; a line with no reset time keeps none.
  const session = parseClaudeUsageText('Current session: 40% used', now)!
  assert.deepEqual(session.windows, [{ label: '5h', usedPercent: 40, resetsAt: null }])
  // Not on a subscription, or a changed wording: nothing to keep.
  assert.equal(parseClaudeUsageText('You are using an API key', now), null)
  assert.equal(parseClaudeUsageText('', now), null)
})

test('claude -p /usage at the end of a year: a week that resets in the next one has its reset time', () => {
  const now = Date.UTC(2026, 11, 26, 4, 19)
  const u = parseClaudeUsageText('Current session: 12% used · resets 5pm (Asia/Tokyo)\nCurrent week (all models): 41% used · day 1 of 7 · resets Jan 2, 2027, 11am (Asia/Tokyo)', now)!
  assert.deepEqual(u.windows, [
    { label: '5h', usedPercent: 12, resetsAt: Date.UTC(2026, 11, 26, 8, 0) },
    { label: 'Week', usedPercent: 41, resetsAt: Date.UTC(2027, 0, 2, 2, 0) },
  ])
})

test('a new Claude reading keeps the windows it does not name, until their reset', () => {
  const now = Date.UTC(2026, 11, 11, 3, 0)
  const old = { vendor: 'claude' as const, state: 'ok' as const, readAt: now - 1000, windows: [
    { label: '5h', usedPercent: 40, resetsAt: now + 3600_000 },
    { label: 'Fable \u00b7 Week', usedPercent: 7, resetsAt: now + 86_400_000 },
    { label: 'Old', usedPercent: 9, resetsAt: now - 1 },
  ] }
  const fresh = [{ label: 'Week', usedPercent: 16, resetsAt: now + 86_400_000 }]
  assert.deepEqual(keepClaudeWindows(fresh, old, now).map((w) => w.label), ['Week', '5h', 'Fable \u00b7 Week'])
  // A window the new reading names is the new one; nothing before it: as it is.
  assert.deepEqual(keepClaudeWindows([{ label: '5h', usedPercent: 1, resetsAt: null }], old, now).map((w) => w.usedPercent), [1, 7])
  assert.equal(keepClaudeWindows(fresh, undefined, now), fresh)
  // Said with no reset time, one has the time said before while that is to come, unless less of it is used: then it was reset.
  const resets = (label: string, usedPercent: number) => keepClaudeWindows([{ label, usedPercent, resetsAt: null }], old, now)[0]!.resetsAt
  assert.deepEqual([resets('5h', 40), resets('5h', 41), resets('5h', 39), resets('Old', 9), resets('Week', 1)], [now + 3600_000, now + 3600_000, null, null, null])
})

test('claude reset times: no year means the next one that comes, in the zone named', () => {
  const now = Date.UTC(2026, 11, 11, 3, 0)
  assert.equal(parseClaudeResetTime('Dec 12, 11am (Asia/Tokyo)', now), Date.UTC(2026, 11, 12, 2, 0))
  assert.equal(parseClaudeResetTime('Dec 12, 11:30pm (UTC)', now), Date.UTC(2026, 11, 12, 23, 30))
  // Past this year: next year's.
  assert.equal(parseClaudeResetTime('Dec 10, 12am (UTC)', now), Date.UTC(2027, 11, 10, 0, 0))
  // With its year, as for one that is not this year's; then it is that year's, past or not.
  assert.equal(parseClaudeResetTime('Jan 2, 2027, 11am (Asia/Tokyo)', now), Date.UTC(2027, 0, 2, 2, 0))
  assert.equal(parseClaudeResetTime('Jan 2, 2027 at 11:30am (America/New_York)', now), Date.UTC(2027, 0, 2, 16, 30))
  assert.equal(parseClaudeResetTime('Dec 10, 2026, 12am (UTC)', now), Date.UTC(2026, 11, 10, 0, 0))
  // Around the turn of the year, by the date it is where the reset is told: 1 January in Tokyo, 31 December in UTC.
  const turn = Date.UTC(2026, 11, 31, 16, 0)
  assert.equal(parseClaudeResetTime('Jan 1, 3am (Asia/Tokyo)', turn), Date.UTC(2026, 11, 31, 18, 0))
  assert.equal(parseClaudeResetTime('Jan 1, 2027, 3am (Asia/Tokyo)', turn), Date.UTC(2026, 11, 31, 18, 0))
  assert.equal(parseClaudeResetTime('Jan 1, 3am (UTC)', turn), Date.UTC(2027, 0, 1, 3, 0))
  assert.equal(parseClaudeResetTime('Dec 31, 11pm (UTC)', turn), Date.UTC(2026, 11, 31, 23, 0))
  assert.equal(parseClaudeResetTime('3am (UTC)', turn), Date.UTC(2027, 0, 1, 3, 0))
  assert.equal(parseClaudeResetTime('Jan 2, 11am (Asia/Tokyo)', turn), Date.UTC(2027, 0, 2, 2, 0))
  // No date: today, or tomorrow when it has passed (3 UTC now, 12:00 in Tokyo).
  assert.equal(parseClaudeResetTime('3pm (Asia/Tokyo)', now), Date.UTC(2026, 11, 11, 6, 0))
  assert.equal(parseClaudeResetTime('9am (Asia/Tokyo)', now), Date.UTC(2026, 11, 12, 0, 0))
  assert.equal(parseClaudeResetTime('soon', now), null)
  assert.equal(parseClaudeResetTime('Dec 12, 11am (Nowhere/Land)', now), null)
})

test('who takes over is chosen by the limit that holds for all an agent does', () => {
  const win = (label: string, usedPercent: number, resetsAt = NOW + 86_400_000) => ({ label, usedPercent, resetsAt })
  const usage = (vendor: 'claude' | 'antigravity', ...windows: ReturnType<typeof win>[]) => ({ vendor, state: 'ok' as const, windows, readAt: NOW })
  assert.equal(usageForTakingOver(usage('claude', win('5h', 34), win('Week', 60)), NOW)?.label, 'Week')
  // One model's own limit leaves the others.
  assert.equal(usageForTakingOver(usage('claude', win('5h', 34), win('Fable · Week', 100)), NOW)?.usedPercent, 34)
  assert.equal(usageForTakingOver(usage('antigravity', win('Gemini · 5h', 20), win('Claude/GPT · Week', 100)), NOW)?.usedPercent, 20)
  // One that has reset since says nothing, nor does usage that could not be read.
  assert.equal(usageForTakingOver(usage('claude', win('5h', 100, NOW - 1)), NOW), null)
  assert.equal(usageForTakingOver({ ...usage('claude', win('5h', 34)), state: 'unavailable' }, NOW), null)
  assert.equal(usageForTakingOver(undefined, NOW), null)
})

test('the bar shows the Gemini windows; the other group joins only when past normal', () => {
  const day = 86_400_000
  const win = (label: string, usedPercent: number) => ({ label, usedPercent, resetsAt: NOW + day })
  const agy = (...windows: ReturnType<typeof win>[]) => ({ vendor: 'antigravity' as const, state: 'ok' as const, windows, readAt: NOW })
  const labels = (u: ReturnType<typeof agy>) => antigravityBarWindows(u, NOW).map((w) => w.label)
  // Gemini 1% against Claude/GPT 2%: Gemini is what the bar shows.
  assert.deepEqual(labels(agy(win('Gemini · Week', 1), win('Gemini · 5h', 0), win('Claude/GPT · Week', 2), win('Claude/GPT · 5h', 2))), ['Gemini · Week'])
  // Claude/GPT at 85% is past normal: it is added beside Gemini.
  assert.deepEqual(labels(agy(win('Gemini · Week', 1), win('Claude/GPT · Week', 85), win('Claude/GPT · 5h', 40))), ['Gemini · Week', 'Claude/GPT · Week'])
  // The fuller of Gemini's own windows leads.
  assert.deepEqual(labels(agy(win('Gemini · Week', 10), win('Gemini · 5h', 62))), ['Gemini · 5h'])
  // No Gemini window readable: the fullest of the rest, as before.
  assert.deepEqual(labels(agy(win('Claude/GPT · Week', 5), win('Claude/GPT · 5h', 9))), ['Claude/GPT · 5h'])
  assert.deepEqual(labels(agy()), [])
  // A Gemini window that has reset no longer counts.
  assert.deepEqual(labels(agy({ label: 'Gemini · 5h', usedPercent: 90, resetsAt: NOW - 1 }, win('Claude/GPT · Week', 3))), ['Claude/GPT · Week'])
})

test('a reset time without a date that has passed is tomorrow at that time of day, across a clock change too', () => {
  // Los Angeles jumps from 02:00 to 03:00 on 8 March 2026, and goes back on 1 November.
  const spring = parseClaudeResetTime('3am (America/Los_Angeles)', Date.parse('2026-03-07T12:00Z'))
  assert.equal(spring, Date.parse('2026-03-08T10:00Z'))
  const autumn = parseClaudeResetTime('3am (America/Los_Angeles)', Date.parse('2026-10-31T12:00Z'))
  assert.equal(autumn, Date.parse('2026-11-01T11:00Z'))
})

test('a reset in the repeated hour uses the next occurrence before moving to another day or year', () => {
  const output = [
    'Current session: 100% used · resets 1:30am (America/Los_Angeles)',
    'Current week (all models): 92% used · resets Nov 1, 1:30am (America/Los_Angeles)',
  ].join('\n')
  const first = Date.parse('2026-11-01T08:30Z')
  const second = Date.parse('2026-11-01T09:30Z')
  const resets = (now: number) => parseClaudeUsageText(output, now)?.windows.map((w) => w.resetsAt)
  assert.deepEqual(resets(first - 60_000), [first, first])
  assert.deepEqual(resets(first + 60_000), [second, second])
  assert.deepEqual(resets(second - 60_000), [second, second])
  assert.equal(parseClaudeResetTime('1:30am (America/Los_Angeles)', second + 60_000), Date.parse('2026-11-02T09:30Z'))
  // In Berlin it is the later of the two that the UTC clock would suggest.
  assert.equal(parseClaudeResetTime('2:30am (Europe/Berlin)', Date.parse('2026-10-25T00:15Z')), Date.parse('2026-10-25T00:30Z'))
  assert.equal(parseClaudeResetTime('Mar 8, 2:30am (America/Los_Angeles)', Date.parse('2026-03-08T09:10Z')), null)
})

test('after a skipped hour a reset without a date can still mean tomorrow morning', () => {
  const time = '2:30am (America/Los_Angeles)'
  const tomorrow = Date.parse('2026-03-09T09:30Z')
  assert.equal(parseClaudeResetTime(time, Date.parse('2026-03-08T09:10Z')), null)
  assert.equal(parseClaudeResetTime(time, Date.parse('2026-03-08T19:00Z')), tomorrow)
  assert.equal(parseClaudeResetTime(time, Date.parse('2026-03-09T04:00Z')), tomorrow)
})

test('a claude window with no reset time is carried only so long', () => {
  const old = { vendor: 'claude' as const, state: 'ok' as const, readAt: NOW, windows: [
    { label: '5h', usedPercent: 100, resetsAt: null }, { label: 'Week', usedPercent: 40, resetsAt: null }] }
  const hours = (n: number) => NOW + n * 3600_000
  const later = keepClaudeWindows([], old, hours(4))
  assert.deepEqual(later.map((w) => [w.label, w.readAt]), [['5h', NOW], ['Week', NOW]])
  // Carried again, its time of reading stays: the newer reading around it does not make it newer.
  const carried = { ...old, readAt: hours(4), windows: later }
  assert.deepEqual(keepClaudeWindows([], carried, hours(6)).map((w) => w.label), ['Week'])
  assert.deepEqual(keepClaudeWindows([], carried, hours(25)), [])
  assert.equal(parseVendorUsage(JSON.parse(JSON.stringify(carried)))?.windows[0]?.readAt, NOW)
  // A reading marked as not current gives its windows to the next one too.
  assert.deepEqual(keepClaudeWindows([], { ...old, state: 'unavailable' }, hours(1)).map((w) => w.label), ['5h', 'Week'])
})

test('a claude reading is lost only when no session has said usage lately either', () => {
  const current = { vendor: 'claude' as const, state: 'ok' as const, readAt: NOW, windows: [{ label: 'Week', usedPercent: 4, resetsAt: null }] }
  const after = NOW + CLAUDE_READING_FRESH_MS + 1
  assert.equal(claudeReadingLost(current, after, 0), true)
  assert.equal(claudeReadingLost(current, after, after - 1000), false)
  assert.equal(claudeReadingLost(current, NOW + 1000, 0), false)
  assert.equal(claudeReadingLost({ ...current, state: 'waiting' }, after, 0), false)
})

const copilotSnapshot = (more: object = {}) => ({ isUnlimitedEntitlement: false, entitlementRequests: 300, usedRequests: 75, usageAllowedWithExhaustedQuota: false, overage: 0, overageAllowedWithExhaustedQuota: false, remainingPercentage: 75, hasQuota: true, ...more })

test('Copilot shows one window, the month of premium requests, else of chat', () => {
  const ends = '2026-02-01T00:00:00.000Z'
  const paid = parseCopilotQuota({ quotaSnapshots: { chat: copilotSnapshot({ isUnlimitedEntitlement: true, entitlementRequests: -1, remainingPercentage: 100 }), premium_interactions: copilotSnapshot({ resetDate: ends }) } }, NOW)
  assert.deepEqual(paid, { vendor: 'copilot', state: 'ok', windows: [{ label: 'Month', usedPercent: 25, resetsAt: Date.parse(ends) }], readAt: NOW })
  // A free plan: no premium requests to be had, and only chat says when the month ends.
  for (const premium of [{ entitlementRequests: 0, usedRequests: 0, remainingPercentage: 0, hasQuota: false }, { usedRequests: 0, remainingPercentage: 100, hasQuota: false }]) {
    const free = parseCopilotQuota({ quotaSnapshots: { premium_interactions: copilotSnapshot(premium), completions: copilotSnapshot(), chat: copilotSnapshot({ remainingPercentage: 40, resetDate: ends }) } }, NOW)
    assert.deepEqual(free.windows, [{ label: 'Month', usedPercent: 60, resetsAt: Date.parse(ends) }])
  }
  // The end of the month is the same for them all.
  assert.equal(parseCopilotQuota({ quotaSnapshots: { chat: copilotSnapshot({ resetDate: ends }), premium_interactions: copilotSnapshot() } }, NOW).windows[0]?.resetsAt, Date.parse(ends))
  // Used up, and past it.
  assert.equal(parseCopilotQuota({ quotaSnapshots: { premium_interactions: copilotSnapshot({ remainingPercentage: -8, usedRequests: 324, hasQuota: false }) } }, NOW).windows[0]?.usedPercent, 100)
})

test('Copilot’s newer answer is read by its meters, the month only', () => {
  const read = (meters: unknown, quotaSnapshots: object = {}) => parseCopilotQuota({ meters, quotaSnapshots }, NOW)
  const premium = { id: 'premium_interactions', percentRemaining: 90, unlimited: false, windowDuration: 'P1M', resetsAt: '2026-02-01T00:00:00Z' }
  assert.deepEqual(read([{ ...premium, windowDuration: 'P1W', percentRemaining: 5 }, premium]).windows, [{ label: 'Month', usedPercent: 10, resetsAt: Date.parse('2026-02-01T00:00:00Z') }])
  assert.equal(read([{ ...premium, percentRemaining: null }]).state, 'unavailable')
  assert.equal(read([{ ...premium, percentRemaining: 0 }, { ...premium, id: 'chat', percentRemaining: 50 }], { premium_interactions: copilotSnapshot({ entitlementRequests: 0 }) }).windows[0]?.usedPercent, 50)
})

test('Copilot without a limit, or with an answer not understood, shows no number', () => {
  const unlimited = copilotSnapshot({ isUnlimitedEntitlement: true, entitlementRequests: -1, remainingPercentage: 100 })
  assert.deepEqual(parseCopilotQuota({ quotaSnapshots: { chat: unlimited, premium_interactions: unlimited } }, NOW), { vendor: 'copilot', state: 'no-limits', windows: [], readAt: NOW })
  assert.equal(parseCopilotQuota({ meters: [{ id: 'chat', percentRemaining: null, unlimited: true }], quotaSnapshots: {} }, NOW).state, 'no-limits')
  for (const answer of [null, undefined, 'x', [], {}, { meters: [], quotaSnapshots: {} }, { meters: 'x', quotaSnapshots: 3 }, { quotaSnapshots: { other: copilotSnapshot() } }, { quotaSnapshots: { chat: {} } }, { quotaSnapshots: { chat: { remainingPercentage: '40' } } }]) {
    assert.deepEqual(parseCopilotQuota(answer, NOW), { vendor: 'copilot', state: 'unavailable', windows: [], readAt: NOW }, JSON.stringify(answer))
  }
})

test('messages under a length are taken whole, however the pieces come', () => {
  const frame = (m: unknown) => {
    const body = Buffer.from(JSON.stringify(m))
    return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body])
  }
  const all = Buffer.concat([frame({ id: 1, name: '枠' }), frame({ id: 2 })])
  for (const size of [1, 7, all.length]) {
    let rest: Uint8Array = new Uint8Array()
    const got: unknown[] = []
    for (let i = 0; i < all.length; i += size) {
      const taken = takeFramedMessages(Buffer.concat([rest, all.subarray(i, i + size)]))
      assert.ok(taken)
      got.push(...taken.messages)
      rest = taken.rest
    }
    assert.deepEqual(got, [{ id: 1, name: '枠' }, { id: 2 }])
    assert.equal(rest.length, 0)
  }
  assert.equal(takeFramedMessages(Buffer.from("error: unknown option '--headless'\r\n\r\n")), null)
  assert.equal(takeFramedMessages(Buffer.from('Content-Length: 3\r\n\r\n{x}')), null)
  assert.equal(takeFramedMessages(Buffer.alloc(2000, 'a')), null)
})
