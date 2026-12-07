import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { keptAnswers } from './main/keptAnswers.ts'

const MINUTE = 60_000
const any = () => true

/** A command that answers when told to, counting how often it was run. */
function command() {
  let runs = 0
  let answer: (text: string) => void = () => {}
  let fail: (error: Error) => void = () => {}
  return {
    ask: () => {
      runs++
      return new Promise<string>((resolve, reject) => {
        answer = resolve
        fail = reject
      })
    },
    answers: async (text: string) => {
      answer(text)
      await new Promise((r) => setImmediate(r))
    },
    fails: async () => {
      fail(new Error('no'))
      await new Promise((r) => setImmediate(r))
    },
    runs: () => runs,
  }
}

test('a recent answer is not asked for again; an old one is, once, the old one standing meanwhile', async () => {
  mock.timers.enable({ apis: ['Date'] })
  try {
    const kept = keptAnswers<string>()
    const models = command()
    assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, any), false, 'nothing kept: nothing to renew')
    kept.set('agy', Promise.resolve('old'))

    mock.timers.tick(29 * MINUTE)
    assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, any), false)
    assert.equal(models.runs(), 0)

    mock.timers.tick(MINUTE)
    assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, any), true)
    assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, any), true, 'still being asked')
    assert.equal(models.runs(), 1)
    assert.equal(await kept.get('agy'), 'old')

    await models.answers('new')
    assert.equal(await kept.get('agy'), 'new')
    assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, any), false)
  } finally {
    mock.timers.reset()
  }
})

test('an answer that tells nothing, or none at all, leaves the old one and is not asked again at once', async () => {
  mock.timers.enable({ apis: ['Date'] })
  try {
    const kept = keptAnswers<string>()
    const models = command()
    kept.set('agy', Promise.resolve('old'))
    for (const answer of [() => models.answers(''), () => models.fails()]) {
      mock.timers.tick(30 * MINUTE)
      assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, (text) => text !== ''), true)
      await answer()
      assert.equal(await kept.get('agy'), 'old')
      assert.equal(kept.renew('agy', 30 * MINUTE, models.ask, any), false)
    }
    assert.equal(models.runs(), 2)
  } finally {
    mock.timers.reset()
  }
})

test('one asked for by hand meanwhile is not overwritten by the one behind the screen', async () => {
  mock.timers.enable({ apis: ['Date'] })
  try {
    const kept = keptAnswers<string>()
    const models = command()
    kept.set('agy', Promise.resolve('old'))
    mock.timers.tick(30 * MINUTE)
    kept.renew('agy', 30 * MINUTE, models.ask, any)
    kept.set('agy', Promise.resolve('by hand'))
    await models.answers('late')
    assert.equal(await kept.get('agy'), 'by hand')
  } finally {
    mock.timers.reset()
  }
})
