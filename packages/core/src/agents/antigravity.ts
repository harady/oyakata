import type { AcpVendor } from './acpVendor.ts'

export const antigravity: AcpVendor = {
  id: 'antigravity',
  label: 'Antigravity',
  command: 'agy',
  setupUrl: 'https://antigravity.google/docs/getting-started?tab=cli',
  signIn: 'agy',
  // https://antigravity.google/docs/getting-started?tab=cli
  install: { windows: 'irm https://antigravity.google/cli/install.ps1 | iex', others: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' },
  chat: {
    // Antigravity CLI 1.5.25: `agy acp` ("Start the Agent Client Protocol (ACP) stdio server").
    // `--dangerously-skip-permissions` auto-approves every tool request. Plan, Accept edits and Auto
    // are not flags of this command: the session lists them and `session/set_mode` sets one.
    args: (o) => ['acp', ...(o?.permission === 'bypassPermissions' ? ['--dangerously-skip-permissions'] : [])],
    signInWords: 'Antigravity is not signed in. Run agy in a terminal and sign in, then try again.',
    // Never asking is its flag, the others a session mode (acpSessionMode); it also asks by default.
    permissions: ['acceptEdits', 'auto', 'plan', 'bypassPermissions'],
  },
}
