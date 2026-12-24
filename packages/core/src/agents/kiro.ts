import type { AcpVendor } from './acpVendor.ts'

export const kiro: AcpVendor = {
  id: 'kiro',
  label: 'Kiro',
  command: 'kiro-cli chat --tui',
  extra: true,
  experimentalChat: true,
  signIn: 'kiro-cli login',
  setupUrl: 'https://kiro.dev/docs/getting-started/installation/',
  install: { others: 'curl -fsSL https://cli.kiro.dev/install | bash' },
  chat: {
    // Kiro CLI 3.13: `kiro-cli acp` runs it as an ACP agent over stdio (its terminal command is `kiro-cli chat --tui`, see start).
    args: () => ['acp'],
    start: { program: 'kiro-cli' },
    signInWords: 'Kiro is not signed in. Run kiro-cli login in a terminal, then try again.',
    // Its terminal command is `kiro-cli chat --tui`, which signing in does not take: those words come off,
    // and the program is the one the agent is set to run, as it is for the others.
    signIn: (command) => `${command.replace(/\s+chat\s+--tui\s*$/, '').trim() || 'kiro-cli'} login`,
    // It keeps its own agent and trust settings; a request is answered in the chat.
    permissions: [],
  },
}
