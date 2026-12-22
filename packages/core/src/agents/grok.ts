import type { AcpVendor } from './acpVendor.ts'

export const grok: AcpVendor = {
  id: 'grok',
  label: 'Grok Build',
  command: 'grok',
  setupUrl: 'https://docs.grok.com/build/overview',
  usageUrl: 'https://grok.com/?_s=usage',
  signIn: 'grok',
  // https://docs.grok.com/build/overview
  install: { windows: 'irm https://x.ai/cli/unified/install.ps1 | iex', others: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash' },
  chat: {
    // Grok Build 1.0.92: `grok agent stdio` ("Run the agent over stdio"), the way its makers say to
    // build it into other tools, with its own updates off (`--no-auto-update`, which they ask of a
    // tool that starts it). `grok agent` takes the model, the effort, and `--always-approve` for a
    // session that asks nothing; any other permission mode is its own default (it asks).
    args: (o) => [
      '--no-auto-update',
      'agent',
      ...(o?.model ? ['-m', o.model] : []),
      ...(o?.effort ? ['--reasoning-effort', o.effort] : []),
      ...(o?.permission === 'bypassPermissions' ? ['--always-approve'] : []),
      'stdio',
    ],
    signInWords: 'Grok Build is not signed in. Run grok in a terminal and sign in, then try again.',
    // Grok Build: it asks, plans (a mode), or never asks (its flag).
    permissions: ['default', 'plan', 'bypassPermissions'],
  },
}
