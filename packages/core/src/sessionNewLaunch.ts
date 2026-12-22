// The model and effort `oyakata session new` starts an agent with: checked against the list the
// New session page offers, so a name the agent does not have is refused before anything starts.

import { effortModel, findModel, type AgentDefaults } from './agentDefaults.ts'
import type { SessionNewRequest } from './cli.ts'
import { effortChoices, hasLaunchOptions, isValidOptionValue, speedChoices, type LaunchOptions, type ModelChoice } from './launch.ts'
import { vendorById } from './vendors.ts'

/** Claude Code's tag for a model's long context, as typed on the page ("opus[1m]"): the list names the model without it. */
const LONG_CONTEXT = /\[1m\]$/

/**
 * The options a session started by `oyakata session new` starts with, or why it does not start.
 * `defaults`: the options the app starts the agent with; `list`: the agent's models and own
 * defaults, as the New session page reads them (needed only when a model or an effort is asked
 * for). As on that page, another model keeps the effort and speed of the defaults only when it
 * takes them. The permission mode is not decided here (see sessionNewPermission).
 */
export function sessionNewLaunch(
  request: Pick<SessionNewRequest, 'agent' | 'model' | 'effort'>,
  defaults: LaunchOptions,
  list?: { models: readonly ModelChoice[]; defaults?: AgentDefaults },
): { launch: LaunchOptions } | { error: string } {
  const { agent, model, effort } = request
  if (model === undefined && effort === undefined) return { launch: defaults }
  const flag = model !== undefined ? '--model' : '--effort'
  if (!hasLaunchOptions(agent)) return { error: `oyakata: ${agent === 'shell' ? 'a shell' : agent} takes no ${flag}` }
  const label = vendorById(agent).label
  const models = list?.models ?? []
  const named = (id: string | undefined) => (agent === 'claude' ? id?.replace(LONG_CONTEXT, '') : id)
  if (model !== undefined && (!isValidOptionValue(model) || !findModel(models, named(model)))) {
    if (models.length === 0) return { error: `oyakata: the models of ${label} could not be read, so --model cannot be checked; start it without --model, or sign in to ${label} first` }
    return { error: `oyakata: ${label} has no model "${model}"; --model is one of: ${models.map((m) => m.id).join(', ')}` }
  }
  const runs = effortModel(agent, models, named(model ?? defaults.model), named(list?.defaults?.model))
  const efforts = effortChoices(agent, runs)
  if (effort !== undefined && !efforts.includes(effort)) {
    return { error: `oyakata: ${runs?.label ?? label} has no effort "${effort}"; --effort is one of: ${efforts.join(', ')}` }
  }
  const launch: LaunchOptions = { ...defaults }
  if (model !== undefined) {
    launch.model = model
    if (launch.effort && !efforts.includes(launch.effort)) delete launch.effort
    if (launch.speed && !speedChoices(models, model).some((s) => s.id === launch.speed)) delete launch.speed
  }
  if (effort !== undefined) launch.effort = effort
  return { launch }
}
