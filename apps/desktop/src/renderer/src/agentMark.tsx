// A small mark that says which agent a tab or a list item runs, as Orca's tab
// icons do. Letters in the agent's own color, not the vendors' logos.

import type { VendorId } from '@oyakata/core'

const MARKS: Record<VendorId, string> = {
  claude: 'CC',
  codex: 'CX',
  grok: 'GB',
  antigravity: 'AG',
  shell: '>_',
}

export function AgentMark(props: { vendor: VendorId }) {
  return (
    <span className="agent-badge" data-vendor={props.vendor} aria-hidden="true">
      {MARKS[props.vendor]}
    </span>
  )
}
