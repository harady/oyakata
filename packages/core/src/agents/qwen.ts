import type { AcpVendor } from './acpVendor.ts'

export const qwen: AcpVendor = {
  id: 'qwen',
  label: 'Qwen Code',
  command: 'qwen',
  extra: true,
  experimentalChat: true,
  signIn: 'qwen',
  setupUrl: 'https://github.com/QwenLM/qwen-code',
  install: { windows: 'irm https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1 | iex', others: 'curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash' },
  chat: {
    // Qwen Code: `qwen --acp` runs it as an ACP agent over stdio, as editors start it (`--experimental-acp` is its older name).
    args: () => ['--acp'],
    signInWords: 'Qwen Code is not signed in. Run qwen in a terminal and use /auth, then try again.',
    // It keeps its own approval mode; a request is answered in the chat.
    permissions: [],
  },
}
