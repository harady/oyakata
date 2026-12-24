// What a phone may choose for a new session besides its agent, folder and first message: the model,
// effort and permission mode, as the New session page of the computer offers them. The computer says
// what there is and what applies when nothing is chosen; the phone sends back only what was chosen.

import { acpCarriesPermission, usesAcp } from './acpAgents.ts'
import { defaultEffort, effortModel, findModel, type AgentDefaults } from './agentDefaults.ts'
import type { VendorId } from './index.ts'
import { effortChoices, hasLaunchOptions, offeredPermissionChoices, permissionChoices, type LaunchOptions, type ModelChoice, type PermissionChoice } from './launch.ts'
import { allowsSkippingPermissions, newSessionViewFields, type AppSettings } from './settings.ts'

/** The efforts to offer, and the one it starts with when none is chosen (when known). */
interface PhoneEfforts {
  efforts: string[]
  effort?: string
}

export interface MobileModel extends PhoneEfforts {
  id: string
  label: string
  /** One the computer lists under "Other model". */
  more?: true
}

export interface MobileStartOptions {
  models: MobileModel[]
  permissions: { id: string; label: string; detail: string }[]
  /** What it starts with when nothing is chosen, by name; what is not known is not named. */
  standard: PhoneEfforts & { model?: string; permission?: string }
  /** The branches a new worktree of the folder's repository may start from, the newest first, and the one it does; absent outside a repository. */
  branches?: { standard: string | null; list: string[] }
  /** The agent is still being asked for its models: ask again shortly. */
  renewing?: true
}

/**
 * The same for a folder on another machine: only the permission mode. The agent there is not this
 * computer's, so which models it takes is not known here. `starts` has the mode it is told (see toldPermission).
 */
export function mobileStartOptionsElsewhere(settings: AppSettings | undefined, vendor: VendorId, starts: LaunchOptions | undefined): MobileStartOptions {
  const { permissions, standard } = mobileStartOptions(settings, vendor, { models: [], defaults: {} }, starts)
  return { models: [], permissions, standard: { efforts: [], ...(standard.permission ? { permission: standard.permission } : {}) } }
}

/** The permission modes a phone may start an agent in: those the computer offers, so none that never asks where its settings forbid that. */
export function phonePermissions(settings: AppSettings | undefined, vendor: VendorId): PermissionChoice[] {
  const session = { vendor, ...newSessionViewFields(settings, vendor) }
  return offeredPermissionChoices(vendor, allowsSkippingPermissions(settings)).filter((p) => !usesAcp(session) || acpCarriesPermission(vendor, p.id))
}

/** `starts`: what the app itself starts such a session with, when nothing is chosen (see launchToStart). */
export function mobileStartOptions(settings: AppSettings | undefined, vendor: VendorId, agent: { models: readonly ModelChoice[]; defaults: AgentDefaults }, starts: LaunchOptions | undefined): MobileStartOptions {
  if (!hasLaunchOptions(vendor)) return { models: [], permissions: [], standard: { efforts: [] } }
  const { models, defaults } = agent
  const effortsOf = (model: ModelChoice | undefined): PhoneEfforts => {
    const effort = starts?.effort ?? defaultEffort(model, defaults)?.effort
    return { efforts: effortChoices(vendor, model), ...(effort ? { effort } : {}) }
  }
  const model = starts?.model ?? defaults.model
  const permission = starts?.permission ?? defaults.permission
  return {
    models: models.map((m) => ({ id: m.id, label: m.label, ...effortsOf(m), ...(m.more ? { more: true as const } : {}) })),
    permissions: phonePermissions(settings, vendor).map(({ id, label, detail }) => ({ id, label, detail })),
    standard: {
      ...effortsOf(effortModel(vendor, models, starts?.model, defaults.model)),
      ...(model ? { model: findModel(models, model)?.label ?? model } : {}),
      ...(permission ? { permission: permissionChoices(vendor).find((p) => p.id === permission)?.label ?? permission } : {}),
    },
  }
}
