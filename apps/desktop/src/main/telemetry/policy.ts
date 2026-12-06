export function collectionBlock(packaged: boolean, token: string, env: NodeJS.ProcessEnv): 'environment' | 'build' | null {
  if (env.DO_NOT_TRACK === '1' || env.OYAKATA_TELEMETRY_DISABLED === '1') return 'environment'
  if (!packaged || !token || env.CI || env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT
    || env.OYAKATA_HIDDEN === '1' || env.OYAKATA_USER_DATA) return 'build'
  return null
}

/** An absent option in an existing, readable state is the original default. */
export function usagePreference(raw: unknown): boolean | undefined {
  const state = raw as { version?: unknown; shareUsageCounts?: unknown; workbenches?: unknown; sessions?: unknown } | null
  if ((state?.version !== 1 && state?.version !== 2) || !Array.isArray(state.workbenches)
    || !state.workbenches.length || !Array.isArray(state.sessions)) return undefined
  const value = state.shareUsageCounts
  return value === undefined ? true : typeof value === 'boolean' ? value : undefined
}
