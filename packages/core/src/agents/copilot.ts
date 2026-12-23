import type { AcpVendor } from './acpVendor.ts'

export const copilot: AcpVendor = {
  id: 'copilot',
  label: 'GitHub Copilot',
  command: 'copilot',
  extra: true,
  experimentalChat: true,
  signIn: 'copilot login',
  setupUrl: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli',
  install: { windows: 'winget install GitHub.Copilot', others: 'curl -fsSL https://gh.io/copilot-install | bash' },
  chat: {
    args: () => ['--acp'],
    // Its terminal asks about a new folder; its ACP server leaves that to the app.
    asksFolder: true,
    signInWords: 'GitHub Copilot is not signed in. Run copilot login in a terminal, then try again.',
    signIn: (command) => `${command} login`,
    // Keep the CLI’s own approval policy.
    permissions: [],
  },
}
