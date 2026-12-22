import type { AcpVendor } from './acpVendor.ts'

export const cline: AcpVendor = {
  id: 'cline',
  label: 'Cline',
  command: 'cline',
  extra: true,
  experimentalChat: true,
  signIn: 'cline auth',
  setupUrl: 'https://github.com/cline/cline',
  install: { windows: 'npm install -g cline', others: 'npm install -g cline' },
  chat: {
    // Cline: `cline --acp` runs it as an ACP agent over stdio, as editors start it.
    args: () => ['--acp'],
    signInWords: 'Cline is not signed in. Run cline auth in a terminal, then try again.',
    signIn: (command) => `${command} auth`,
    // It keeps its own approval setting; a request is answered in the chat.
    permissions: [],
  },
}
