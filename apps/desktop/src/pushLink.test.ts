// The page a server names as it takes a push (src/main/pushLink.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkFromPush } from './main/pushLink.ts'

const GITLAB = [
  'remote: ', 'remote: To create a merge request for feature/next, visit:        ',
  'remote:   https://gitlab.example.com/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Fnext        ', 'remote: ',
  'To gitlab.example.com:team/app.git', ' * [new branch]      feature/next -> feature/next',
].join('\n')
const link = 'https://gitlab.example.com/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Fnext'

test('the page to start a review on is found, however the remote is written', () => {
  for (const remote of ['git@gitlab.example.com:team/app.git', 'ssh://git@gitlab.example.com:2222/team/app.git', 'https://someone:word@GitLab.example.com/team/app.git']) assert.equal(linkFromPush(GITLAB, remote), link, remote)
  assert.equal(linkFromPush('remote: Create pull request for next:\nremote:   https://bitbucket.org/team/app/pull-requests/new?source=next&t=1', 'git@bitbucket.org:team/app.git'), 'https://bitbucket.org/team/app/pull-requests/new?source=next&t=1')
  assert.equal(linkFromPush("remote: Create a new pull request for 'next':\r\nremote:   https://git.example.com/team/app/compare/main...next\r\n", 'git@git.example.com:team/app.git'), 'https://git.example.com/team/app/compare/main...next')
  assert.equal(linkFromPush('remote: View merge request for next:\nremote:   https://gitlab.com/team/app/-/merge_requests/7', 'git@gitlab.com:team/app.git'), 'https://gitlab.com/team/app/-/merge_requests/7')
})

test('nothing else a server or a hook prints is taken for it', () => {
  const at = 'git@gitlab.example.com:team/app.git'
  for (const line of [
    'remote: https://elsewhere.example.com/team/app/-/merge_requests/new', 'remote: https://gitlab.example.com.example.org/team/app/-/merge_requests/new', 'remote: http://gitlab.example.com/team/app/-/merge_requests/new',
    'remote: https://gitlab.example.com@example.org/a/merge_requests/1', 'remote: https://someone:word@gitlab.example.com/a/merge_requests/1', 'remote: Maintenance tonight, see https://gitlab.example.com/help',
    'https://gitlab.example.com/team/app/-/merge_requests/new', 'remote: javascript:alert(1)//merge_requests/', '',
  ]) assert.equal(linkFromPush(line, at), undefined, line)
  // GitHub has a button of its own; a folder and a name from the settings of ssh have no host to compare.
  assert.equal(linkFromPush('remote:   https://github.com/example/app/pull/new/next\nremote: https://github.com/example/app/compare/next', 'git@github.com:example/app.git'), undefined)
  for (const remote of ['/srv/git/app.git', 'C:\\git\\app.git', 'work:team/app.git', '']) assert.equal(linkFromPush(GITLAB, remote), undefined, remote)
})
