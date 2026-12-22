import type { AcpVendor } from './acpVendor.ts'

export const muse: AcpVendor = {
  id: 'muse',
  label: 'Muse Code',
  command: 'muse',
  extra: true,
  experimentalChat: true,
  signIn: 'muse',
  setupUrl: 'https://dev.meta.ai/docs/muse-code',
  install: { windows: 'irm https://dev.meta.ai/install.ps1 | iex', others: 'curl -fsSL https://dev.meta.ai/install.sh | bash' },
  chat: {
    // Muse Code 1.5: `muse acp` runs it as an ACP agent over stdio; its makers still mark that experimental,
    // so it is turned on by a variable that is set for the chat only (see start).
    args: () => ['acp'],
    start: { env: { MUSE_EXPERIMENTAL_ACP: 'on' } },
    signInWords: 'Muse Code is not signed in. Run muse in a terminal and sign in, then try again.',
    // It keeps its own approval policy; a request is answered in the chat.
    permissions: [],
  },
}
