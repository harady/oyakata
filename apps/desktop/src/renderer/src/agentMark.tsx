// A small icon that says which agent a tab or a list item runs. The icons are each vendor's own, from its official website (see
// THIRD-PARTY-NOTICES.md), shown as images so nothing in them can run. A plain
// shell gets a terminal glyph of our own.

import type { SessionStatus, VendorId } from '@oyakata/core'
import antigravity from './assets/agents/antigravity.svg'
import claude from './assets/agents/claude.svg'
import codex from './assets/agents/codex.svg'
import grok from './assets/agents/grok.svg'

const ICONS: Partial<Record<VendorId, string>> = { claude, codex, grok, antigravity }

/** A session's status as a shape: a grey dot when idle, a question mark when it needs you, a check when done. */
export const STATUS_ICON: Record<SessionStatus, string> = {
  'not-started': '○',
  running: '●',
  working: '◐',
  'needs-approval': '?',
  waiting: '✓',
  quiet: '✓',
  exited: '■',
}

export function AgentMark(props: { vendor: VendorId; size?: number }) {
  const size = props.size ?? 14
  const src = ICONS[props.vendor]
  if (src) {
    return <img className={`agent-icon ${props.vendor}`} src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} />
  }
  return (
    <svg className="agent-icon shell" width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1" y="2" width="14" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.5 6l2 2-2 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 10.5h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}
