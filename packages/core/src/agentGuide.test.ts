import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLI_HELP,
  SESSION_NEW_AGENTS,
  CODEX_GUIDE_POINTER,
  claudeGuidePluginFiles,
  claudeStreamArgs,
  codexGuideConfig,
  codexSetsDeveloperInstructions,
  GUIDE_SKILL_DESCRIPTION,
  OYAKATA_GUIDE,
  parseCliArgs,
} from './index.ts'

test('oyakata guide prints the guide, and help points to it', () => {
  const guide = parseCliArgs(['guide'])
  assert.ok('ok' in guide && guide.ok)
  assert.match(guide.message, /^# Working with other sessions in Oyakata\n/)
  for (const command of ['session list', 'session send --to', 'session read', 'session watch', 'session new --agent', 'oyakata ask --agent', 'session note', 'session rename "', 'session rename --session']) {
    assert.ok(guide.message.includes(command), command)
  }
  // Renaming one that may do more is refused only to a session that runs commands without asking.
  assert.match(guide.message, /## Rename a session\n[\s\S]*?If this session runs commands without\s+asking, it cannot rename a session that may do more/)
  // Moving one that may do more is refused only to a session that runs commands without asking, too.
  assert.match(guide.message, /## Set sessions out on a workbench\n[\s\S]*?If this session runs commands without\s+asking, it cannot move a session that may do more/)
  for (const line of ['commands without asking, not one that may do more than it may)', 'session runs commands without asking, not one that may do more than']) {
    assert.ok(CLI_HELP.includes(line), line)
  }
  // Running one task on several agents: each in a worktree of its own, reporting back.
  assert.match(guide.message, /## Run one task on several agents\n[\s\S]*--agent codex --worktree new [^\n]*--report\n/)
  const agents = `<${SESSION_NEW_AGENTS.join('|')}>`
  assert.ok(guide.message.includes(`session new --agent ${agents}`), 'guide lists the new-session agents')
  assert.ok(guide.message.includes('oyakata file list [--json]'))
  assert.ok(CLI_HELP.includes('file list [--json]'))
  assert.ok(CLI_HELP.includes(`session new --agent ${agents}`))
  assert.match(CLI_HELP, /\n {2}guide {21}How to work with the other sessions/)
})

test('the Claude Code plugin: a manifest named oyakata and one skill, its description short', () => {
  const files = new Map(claudeGuidePluginFiles().map((f) => [f.path, f.content]))
  assert.deepEqual([...files.keys()], ['.claude-plugin/plugin.json', 'skills/sessions/SKILL.md'])
  assert.equal(JSON.parse(files.get('.claude-plugin/plugin.json')!).name, 'oyakata')
  const skill = files.get('skills/sessions/SKILL.md')!
  const front = /^---\n([\s\S]*?)\n---\n\n/.exec(skill)
  assert.ok(front, 'frontmatter first')
  assert.match(front[1]!, /^name: sessions$/m)
  // The description is a JSON string, which YAML reads as a double-quoted one.
  const description = JSON.parse(/^description: (.*)$/m.exec(front[1]!)![1]!)
  assert.equal(description, GUIDE_SKILL_DESCRIPTION)
  assert.match(description, /oyakata file list/)
  assert.match(description, /rename this session or another/)
  // Claude Code cuts a skill's description in its listing at 1,536 characters.
  assert.ok(GUIDE_SKILL_DESCRIPTION.length < 1536, String(GUIDE_SKILL_DESCRIPTION.length))
  assert.ok(skill.endsWith(OYAKATA_GUIDE))
})

test('the Codex pointer goes through a TOML literal string and a shell as it is', () => {
  // One line, plain ASCII, nothing a literal string or a shell's quoting would take apart.
  assert.match(CODEX_GUIDE_POINTER, /^[\x20-\x7e]+$/)
  assert.doesNotMatch(CODEX_GUIDE_POINTER, /['"\\`$]/)
  assert.match(CODEX_GUIDE_POINTER, /Run oyakata guide before you use it\./)
  assert.match(CODEX_GUIDE_POINTER, /rename this session or another/)
  assert.equal(codexGuideConfig(), `developer_instructions='${CODEX_GUIDE_POINTER}'`)
  // Both pointers that are always in the conversation say where a decision for the person goes.
  for (const pointer of [GUIDE_SKILL_DESCRIPTION, CODEX_GUIDE_POINTER]) assert.match(pointer, /ask it with oyakata item ask/)
  // Kept short: it is in every turn of the conversation.
  assert.ok(CODEX_GUIDE_POINTER.length < 800, String(CODEX_GUIDE_POINTER.length))
})

test('Codex settings with developer instructions of their own are left to them', () => {
  assert.equal(codexSetsDeveloperInstructions('model = "gpt"\n'), false)
  assert.equal(codexSetsDeveloperInstructions('developer_instructions = "Be terse."\n'), true)
  assert.equal(codexSetsDeveloperInstructions('[profiles.work]\n  developer_instructions = """\nBe terse.\n"""\n'), true)
  assert.equal(codexSetsDeveloperInstructions('# developer_instructions = "off"\n'), false)
  assert.equal(codexSetsDeveloperInstructions(''), false)
  // Every way TOML names the key.
  for (const config of [
    '"developer_instructions" = "Be terse."\n',
    "'developer_instructions' = 'Be terse.'\n",
    '[profiles.work]\n"developer_instructions"="Be terse."\n',
    'profiles.work.developer_instructions = "Be terse."\n',
    'profiles."work" . "developer_instructions" = "Be terse."\n',
    '[profiles]\nwork = { model = "gpt", developer_instructions = "Be terse." }\n',
    '[profiles]\nwork = {developer_instructions="Be terse."}\n',
    '"developer\\u005finstructions" = "Be terse."\n',
    'model = "gpt"\r\n\t developer_instructions\t= "Be terse."\r\n',
  ]) {
    assert.equal(codexSetsDeveloperInstructions(config), true, config)
  }
  // Other keys that only share part of its name.
  assert.equal(codexSetsDeveloperInstructions('my_developer_instructions = "x"\ndeveloper_instructions_file = "y"\n'), false)
})

test('a Claude Code chat loads the plugin for its session alone', () => {
  const args = claudeStreamArgs({ settingsFile: '/s.json', pluginDir: '/data/agent-guide/claude-plugin' })
  const at = args.indexOf('--plugin-dir')
  assert.ok(at > 0)
  assert.equal(args[at + 1], '/data/agent-guide/claude-plugin')
  assert.ok(!claudeStreamArgs({}).includes('--plugin-dir'))
})
