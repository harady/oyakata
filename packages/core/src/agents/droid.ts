import type { AcpVendor } from './acpVendor.ts'

export const droid: AcpVendor = {
  id: 'droid',
  label: 'Droid',
  command: 'droid',
  extra: true,
  experimentalChat: true,
  signIn: 'droid',
  setupUrl: 'https://github.com/Factory-AI/factory',
  install: { windows: 'irm https://app.factory.ai/cli/windows | iex', others: 'curl -fsSL https://app.factory.ai/cli | sh' },
  chat: {
    // Factory's Droid CLI: `droid exec --output-format acp` runs it as an ACP agent over stdio, as editors start it.
    args: () => ['exec', '--output-format', 'acp'],
    start: { env: { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' } },
    signInWords: 'Droid is not signed in. Run droid in a terminal and sign in, then try again.',
    // It keeps its own approval policy; a request is answered in the chat.
    permissions: [],
  },
}
