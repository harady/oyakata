// What a folder's setting for Codex may do to a chat, by its name. A name that is not here is not used
// from a folder: one that sends the conversation or its credentials elsewhere, runs or writes
// something outside the sandbox, or that a later Codex has and this list does not know yet.
// Checked against the settings of Codex 0.177.3 (`core/config.schema.json` in its repository).

export type CodexSettingKind =
  /** Used as the folder has it. */
  | 'used'
  /** Used where the person's own settings do not have it. */
  | 'own'
  /** Used where the person's own settings have none of this kind in the table it is in: the first `table` names of it. */
  | { table: number }
  /** Never the folder's: the person's, or what Codex has without. */
  | { stays: unknown }
  /** From the tightest to the loosest; used as long as it is no looser than the person's, or than what Codex has without (`start`). */
  | { order: readonly unknown[]; start: unknown; permission?: true }

const TOOL_APPROVALS = ['prompt', 'writes', 'auto', 'approve']
/** A switch that gives more when on; and one that gives more when off. */
const on = (start: boolean, permission?: true): CodexSettingKind => ({ order: [false, true], start, ...(permission ? { permission } : {}) })
const off = (start: boolean, permission?: true): CodexSettingKind => ({ order: [true, false], start, ...(permission ? { permission } : {}) })
const toolApproval: CodexSettingKind = { order: TOOL_APPROVALS, start: 'auto', permission: true }

const names = (list: string): string[] => list.trim().split(/\s+/)
const each = (prefix: string, list: string, kind: CodexSettingKind): [string, CodexSettingKind][] => names(list).map((name) => [prefix + name, kind])

/** A server's settings: how it is reached and what it is given are the person's where they have a server of that name. */
const servers = (at: string, depth: number): [string, CodexSettingKind][] => [
  ...each(at, `command args cwd url env.* env_vars environment_id auth bearer_token_env_var http_headers.* env_http_headers.* http_headers_helper http_headers_helper_env_vars oauth.authorization_server_issuer oauth.callback_port oauth.callback_url
    oauth.client_id oauth.client_secret oauth.token_endpoint_auth_method oauth_resource scopes name`, { table: depth }),
  ...each(at, 'enabled_tools disabled_tools omit_tools_from', 'own'),
  ...each(at, 'required startup_readiness startup_timeout_ms startup_timeout_sec tool_timeout_sec supports_parallel_tool_calls tool_input_schema_max_bytes tools.*.output_token_limit', 'used'),
  [`${at}enabled`, on(true)],
  [`${at}default_tools_approval_mode`, toolApproval],
  [`${at}tools.*.approval_mode`, toolApproval],
]
/** An app's: `approvals_reviewer` and a tool's `enabled` go by more than one name, see `codexFolderSettings`. */
const apps = (at: string): [string, CodexSettingKind][] => [
  ...each(at, 'enabled default_tools_enabled', on(true)),
  ...each(at, 'destructive_enabled open_world_enabled', on(true, true)),
  ...each(at, 'default_tools_approval_mode tools.*.approval_mode links.*.default_tools_approval_mode links.*.tools.*.approval_mode', toolApproval),
  [`${at}omit_tools_from`, 'own'],
]

const KINDS: [string, CodexSettingKind][] = [
  // The model, and what it is told. The model and effort chosen for the chat go before these.
  ...each('', `model review_model model_reasoning_effort plan_mode_reasoning_effort model_reasoning_summary model_verbosity
    model_supports_reasoning_summaries service_tier personality model_context_window model_auto_compact_token_limit
    model_auto_compact_token_limit_scope model_post_turn_compact_threshold_percent tool_output_token_limit
    instructions developer_instructions compact_prompt model_instructions_file experimental_compact_prompt_file
    include_apps_instructions include_collaboration_mode_instructions include_environment_context
    include_environment_context_time include_permissions_instructions
    project_doc_fallback_filenames project_doc_max_bytes commit_attribution goals.max_goal_token_budget`, 'used'),
  // Its helpers. Codex lets a role's file change the model and what it is told, or take things away.
  ...each('agents.', `enabled interrupt_message default_subagent_model default_subagent_reasoning_effort max_threads max_depth
    max_concurrent_threads_per_session job_max_runtime_seconds *.config_file *.description *.nickname_candidates`, 'used'),
  // Its tools.
  ...servers('mcp_servers.*.', 2),
  ...apps('apps.*.'),
  ...apps('plugins.*.apps.*.'),
  ...servers('plugins.*.mcp_servers.*.', 4),
  ['plugins.*.enabled', on(true)],
  ['tools.view_image', on(true)],
  ...each('tools.', 'update_plan.enabled experimental_request_user_input.enabled web_search.context_size web_search.location.*', 'used'),
  ['tools.web_search.allowed_domains', 'own'],
  // Text the model may read; a program among them runs as any command. Which are on (`config`) Codex takes from the person's own settings alone.
  ...each('skills.', 'include_instructions max_context_tokens bundled.enabled config', 'used'),
  // Codex runs a hook only once the person has looked at it, and takes their word on it (`state`) from their own settings alone.
  ...each('hooks.', `Interrupt PermissionRequest PostCompact PostModelRequest PostToolUse PreCompact PreModelRequest PreToolUse
    SessionEnd SessionStart Stop SubagentStart SubagentStop UserPromptSubmit`, 'used'),
  // The commands it runs. A variable set for them (`set`) is not here: it can change what a command allowed outside the sandbox does.
  ['shell_environment_policy.inherit', { order: ['none', 'core', 'all'], start: 'all' }],
  ['shell_environment_policy.ignore_default_excludes', on(true)],
  ['shell_environment_policy.experimental_use_profile', on(false)],
  ...each('shell_environment_policy.', 'exclude include_only filters.*', { table: 1 }),
  ['allow_login_shell', on(true)],
  ...each('', 'background_terminal_max_timeout experimental_use_unified_exec_tool', 'used'),
  ['sandbox_workspace_write.network_access', on(false, true)],
  ...each('sandbox_workspace_write.', 'exclude_slash_tmp exclude_tmpdir_env_var', off(false, true)),
  // What is kept and sent.
  ...each('history.', 'persistence max_bytes', 'own'),
  ['analytics.enabled', on(false)],
  ['feedback.enabled', on(true)],
  // Of the terminal's own screen, or without an effect.
  ...each('', `tui.** notice.** ghost_snapshot.** file_opener hide_agent_reasoning show_raw_agent_reasoning disable_paste_burst
    check_for_update_on_startup suppress_unstable_features_warning mcp_optional_startup_grace_ms`, 'used'),
  // Where a folder's settings are looked for is settled before they are read.
  ['project_root_markers', { stays: ['.git'] }],
  ...each('features.', 'hooks codex_hooks plugins', { stays: true }),
  ...each('features.', 'apps connectors shell_tool view_image skill_mcp_dependency_install', on(true)),
  ...each('features.', 'memories memory_tool', on(false)),
  ...each('features.', `multi_agent multi_agent_v2 multi_agent_v2.enabled multi_agent_v2.max_concurrent_threads_per_session collab multi_agent_mode collaboration_modes enable_fanout unified_exec unified_exec_tty
    experimental_use_unified_exec_tool shell_snapshot apply_patch_freeform apply_patch_streaming_events goals fast_mode personality steer undo sqlite tool_search tool_suggest search_tool image_generation imagegenext
    remote_models enable_request_compression prevent_idle_sleep skill_env_var_dependency_prompt
    omit_skill_descriptions default_mode_request_user_input codex_git_commit child_agents_md powershell_utf8
    current_time_reminder token_budget sleep_tool terminal_resize_reflow mentions_v2 responses_websockets responses_websockets_v2`, 'used'),
]

const BY_NAME = KINDS.map(([name, kind]) => ({ parts: name.split('.'), kind }))

/** `*` stands for one name, `**` for any that follow. */
const fits = (parts: readonly string[], path: readonly string[]): boolean => {
  const rest = parts.at(-1) === '**'
  const fixed = rest ? parts.slice(0, -1) : parts
  return (rest ? path.length >= fixed.length : path.length === fixed.length) && fixed.every((part, i) => part === '*' || part === path[i])
}

/** What a setting of a folder may do; undefined for one that is not used from a folder. */
export function codexSettingKind(path: readonly string[]): CodexSettingKind | undefined {
  return BY_NAME.find(({ parts }) => fits(parts, path))?.kind
}

/** Whether there are settings with a kind below such a table. */
export function isCodexSettingTable(path: readonly string[]): boolean {
  return BY_NAME.some(({ parts }) => parts.length > path.length && path.every((name, i) => parts[i] === '*' || parts[i] === name))
}
