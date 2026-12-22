import type { AcpVendor } from './acpVendor.ts'

export const kilo: AcpVendor = {
  id: 'kilo',
  label: 'Kilo Code',
  command: 'kilo',
  extra: true,
  experimentalChat: true,
  signIn: 'kilo auth login',
  setupUrl: 'https://github.com/Kilo-Org/kilocode',
  install: { windows: 'npm install -g @kilocode/cli', others: 'curl -fsSL https://kilo.ai/cli/install | bash' },
  chat: {
    // Kilo Code: `kilo acp` runs it as an ACP agent over stdio (answers `initialize` and opens a session unsigned on a real runner).
    args: () => ['acp'],
    signInWords: 'Kilo Code is not signed in. Run kilo auth login in a terminal, then try again.',
    signIn: (command) => `${command} auth login`,
    // Its modes (code, ask, debug, orchestrator, plan) are advertised at runtime; a request is answered in the chat.
    permissions: [],
  },
}
