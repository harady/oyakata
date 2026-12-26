/**
 * How Codex's app-server is started for a chat, on this computer or another.
 *
 * `instant_interrupt` (on by default from Codex 0.162.0) lets a message sent while Codex works
 * drop the answer being written and take the message at once. Off, Codex reads it after its
 * current step, as the other chats that steer do. Said on the command line, it holds for this
 * app-server only, over what the person's own settings say, and those are not written to.
 */
export const CODEX_CHAT_ARGS = ['app-server', '-c', 'features.instant_interrupt=false']
