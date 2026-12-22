import type { AcpVendor } from './acpVendor.ts'

export const kimi: AcpVendor = {
  // Kimi Code CLI replaces the earlier kimi-cli; both start with `kimi`.
  id: 'kimi',
  label: 'Kimi Code',
  command: 'kimi',
  extra: true,
  experimentalChat: true,
  signIn: 'kimi login',
  setupUrl: 'https://moonshotai.github.io/kimi-code/en/guides/getting-started.html',
  install: { windows: 'irm https://code.kimi.com/kimi-code/install.ps1 | iex', others: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash' },
  chat: {
    // Kimi Code CLI: `kimi acp` runs it as an ACP agent over stdio, as editors start it.
    args: () => ['acp'],
    signInWords: 'Kimi Code is not signed in. Run kimi login in a terminal, then try again.',
    signIn: (command) => `${command} login`,
    // It keeps its own approval policy; a request is answered in the chat.
    permissions: [],
  },
}
