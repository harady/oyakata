import type { AcpVendor } from './acpVendor.ts'

export const opencode: AcpVendor = {
  id: 'opencode',
  label: 'OpenCode',
  command: 'opencode',
  extra: true,
  signIn: 'opencode auth login',
  setupUrl: 'https://opencode.ai/docs/cli/acp/',
  chat: {
    args: () => ['acp'],
    signInWords: 'OpenCode is not signed in. Run opencode auth login in a terminal, then try again.',
    signIn: (command) => `${command} auth login`,
    // Its primary agents are advertised at runtime, independently of permissions.
    permissions: [],
  },
}
