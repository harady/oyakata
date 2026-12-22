import type { AcpVendor } from './acpVendor.ts'

export const goose: AcpVendor = {
  id: 'goose',
  label: 'Goose',
  command: 'goose',
  extra: true,
  experimentalChat: true,
  signIn: 'goose configure',
  setupUrl: 'https://github.com/aaif-goose/goose',
  install: { others: 'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash' },
  chat: {
    // Goose 1.64: `goose acp` runs it as an ACP agent over stdio. The model's provider is set up
    // beforehand with `goose configure`; a session started without one fails (see setupWords).
    args: () => ['acp'],
    signIn: (command) => `${command} configure`,
    // It asks (`approve`), or never asks (`auto`); both are session modes.
    permissions: ['default', 'bypassPermissions'],
    // Goose starts in `auto`, which approves every tool call: the chat asks (`approve`) unless
    // never asking was chosen.
    sessionMode: (permission) => (permission === 'bypassPermissions' ? 'auto' : 'approve'),
    // Goose answers a session started with no model provider with an internal error rather than a
    // request to sign in. Only what it says then (its data: "Failed to resolve provider and model:
    // ... GOOSE_PROVIDER"): an overloaded model or a rate limit mentions a provider or a model too,
    // and is shown as it is.
    setupWords: (error) =>
      /GOOSE_PROVIDER|Failed to resolve provider and model/i.test(error)
        ? 'Goose has no model provider set up. Run goose configure in a terminal, then try again.'
        : undefined,
  },
}
