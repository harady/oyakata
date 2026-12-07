import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gitFailureLines } from './gitFailure.ts'

test('a failed Git command is told by its own reason, without the advice around it', () => {
  assert.equal(
    gitFailureLines('git@example.com: Permission denied (publickey).\r\nfatal: Could not read from remote repository.\r\n\r\nPlease make sure you have the correct access rights\r\nand the repository exists.\r\n'),
    'git@example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
  )
  assert.equal(
    gitFailureLines("remote: \nremote: Changes to this branch are not allowed.        \nTo /srv/origin\n ! [remote rejected] abc -> main (pre-receive hook declined)\nerror: failed to push some refs to '/srv/origin'\nhint: try again\n"),
    'remote: Changes to this branch are not allowed.\n! [remote rejected] abc -> main (pre-receive hook declined)',
  )
})

test('a sign-in in an address is not shown, and only the last lines are kept', () => {
  assert.equal(
    gitFailureLines("fatal: unable to access 'https://someone:secret@example.com/app.git/': timed out"),
    "fatal: unable to access 'https://example.com/app.git/': timed out",
  )
  assert.equal(
    gitFailureLines("fatal: unable to access 'https://example.com/app.git?access_token=abc123/': refused\nsee https://example.com/help?token=xyz#top"),
    "fatal: unable to access 'https://example.com/app.git': refused\nsee https://example.com/help",
  )
  assert.equal(gitFailureLines('fatal: https://someone:pa?ss@example.com/app.git'), 'fatal: https://example.com/app.git')
  const many =Array.from({ length: 20 }, (_, i) => `check ${i + 1}`).join('\n')
  assert.equal(gitFailureLines(many), 'check 15\ncheck 16\ncheck 17\ncheck 18\ncheck 19\ncheck 20')
  assert.equal(gitFailureLines(''), '')
})
