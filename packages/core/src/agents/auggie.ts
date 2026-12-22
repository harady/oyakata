import type { AcpVendor } from './acpVendor.ts'

export const auggie: AcpVendor = {
  id: 'auggie',
  label: 'Auggie',
  command: 'auggie',
  extra: true,
  experimentalChat: true,
  signIn: 'auggie auth login',
  setupUrl: 'https://docs.augmentcode.com/cli/setup-auggie/install-auggie-cli',
  chat: {
    // Augment's Auggie CLI: `auggie --acp` runs it as an ACP agent over stdio, as editors start it.
    args: () => ['--acp'],
    // Updates of its own off, as its ACP registry entry asks of an app that starts it.
    start: { env: { AUGMENT_DISABLE_AUTO_UPDATE: '1' } },
    signInWords: 'Auggie is not signed in. Run auggie auth login in a terminal, then try again.',
    signIn: (command) => `${command} auth login`,
    // It keeps its own approval policy; a request is answered in the chat.
    permissions: [],
  },
}
