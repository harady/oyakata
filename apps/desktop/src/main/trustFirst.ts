// Whether the person trusts a folder, asked as they press Commit, Push, Pull or another branch in it. The
// question is put where they pressed (see folderTrustAsk.tsx), and what they asked for goes on once it is answered.

import type { NeedsTrust } from '../shared/api'
import { repositoryTrusted, TRUST_FIRST } from './folderTrust'
import { repositoryWithCheckout } from './worktrees'

/** The question for the checkout at `top`: a worktree on its repository's list is trusted as that is. */
export async function askTrust(top: string): Promise<NeedsTrust> {
  return { ok: false, error: TRUST_FIRST, trust: (await repositoryWithCheckout(top)) ?? top }
}

/** The same, unless it is trusted. */
export const trustFirst = async (top: string): Promise<NeedsTrust | null> => ((await repositoryTrusted(top)) ? null : askTrust(top))
