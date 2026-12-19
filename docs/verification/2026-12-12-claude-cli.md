# Claude CLI contract verification (2026-12-12)

Machine: macOS (Darwin), Node 24. Binary: `/Users/anhkhoa/.nvm/versions/node/v24.18.0/bin/claude`.
All real runs executed in a `mktemp -d` directory containing one file `note.txt` (`hello-spike`). Account email, org id and session ids are redacted. No credentials were read or recorded.

## 1. Version

```
$ claude --version
2.1.319 (Claude Code)      # exit 0
```

## 2. Auth status

`claude auth status` EXISTS (`--json` default, `--text` available). It exits 0 when logged in and 1 when logged out.

Logged in (real HOME), exit 0:

```json
{
  "loggedIn": true,
  "authMethod": "claude.ai",
  "apiProvider": "firstParty",
  "analyticsDisabled": false,
  "projectsDirectory": "<home>/.claude/projects",
  "configDirectory": "<home>/.claude",
  "loginExpiresAt": "<iso>",
  "email": "<redacted>",
  "orgId": "<redacted>",
  "orgName": "<redacted>",
  "subscriptionType": "pro",
  "storedClaudeAiLogin": true,
  "planTier": "pro"
}
```

Logged out (`env HOME=<empty tmp> CLAUDE_CONFIG_DIR=<empty tmp>/.claude claude auth status`), exit 1, stdout (stderr empty):

```json
{
  "loggedIn": false,
  "authMethod": "none",
  "apiProvider": "firstParty",
  "analyticsDisabled": false,
  "projectsDirectory": "<tmp>/.claude/projects",
  "configDirectory": "<tmp>/.claude",
  "loginExpiresAt": null
}
```

Note: only the combined override (`HOME` and `CLAUDE_CONFIG_DIR` both pointed at an empty temp dir) was tested. A HOME-only override was not tested; on macOS the keychain might still supply credentials.

Logged-out `claude -p ok` (same env), exit 1, stderr empty:

- `--output-format json`: single JSON object, `is_error: true`, `subtype: "success"` (sic), `result: "Not logged in · Please run /login"`, `terminal_reason: "api_error"`, `api_error_status: null`, `total_cost_usd: 0`, `modelUsage: {}`.
- `--output-format stream-json --verbose`: `system/init` (apiKeySource `none`), then an `assistant` line with `"error": "authentication_failed"`, `"is_api_error_message": true`, text content `Not logged in · Please run /login`, then `result` as above (`is_error: true`).

Detection rule (use in client):

1. Availability: run `claude auth status` (default JSON). Parse stdout; `loggedIn === false` (or exit code 1 with parseable JSON) means `unauthenticated`. Spawn `ENOENT` means `not_installed`.
2. During a run: `assistant.error === "authentication_failed"` or result text starting with `Not logged in` means `provider_unavailable: claude unauthenticated`.

## 3. Flags (from `claude --help`, v2.1.319, plus real runs)

| Flag                                                                                                            | Status                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-p, --print`                                                                                                   | exists                       | Boolean. Prompt may be positional right after it. Real run OK.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `--output-format <format>`                                                                                      | exists                       | choices `text`, `json`, `stream-json` (print mode only).                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `--verbose`                                                                                                     | exists                       | REQUIRED with `--output-format stream-json` in print mode (used in all runs).                                                                                                                                                                                                                                                                                                                                                                                                       |
| `--model <model>`                                                                                               | exists                       | Aliases `opus`, `sonnet`, `fable` or a full name. See section 5.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `--permission-mode <mode>`                                                                                      | exists                       | Help choices: `acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk`, `plan`. `default` is NOT in the help list but was accepted at runtime (meaning not verified). An invalid value exits 1 with `error: option '--permission-mode <mode>' argument 'bogus' is invalid. Allowed choices are ...`. Runs observed: `plan`, `acceptEdits` (section 7). `dontAsk` and `manual` were only checked as accepted values, no output recorded.                                      |
| `--allowedTools, --allowed-tools <tools...>`                                                                    | exists                       | Variadic, comma or space separated (`Read,Glob,Grep` worked). Put it last or use `=`; a variadic flag before a positional prompt would swallow it.                                                                                                                                                                                                                                                                                                                                  |
| `--append-system-prompt <prompt>`                                                                               | exists                       | Real run OK.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--json-schema <schema>`                                                                                        | exists                       | Print mode only. Takes inline JSON string. Result lands in `result.structured_output` (see section 4).                                                                                                                                                                                                                                                                                                                                                                              |
| `--effort <level>`                                                                                              | exists                       | Values `low, medium, high, xhigh, max`. Unknown value only warns on stderr (`Warning: Unknown --effort value 'bogus' ...`) and exits 0, so the harness must validate itself.                                                                                                                                                                                                                                                                                                        |
| `--max-turns`                                                                                                   | NOT in `--help` but ACCEPTED | Run with `--max-turns 1` was accepted; it ended with exit 1, `result.subtype: "error_max_turns"`, `is_error: true`, `terminal_reason: "max_turns"`, `errors: ["Reached maximum number of turns (1)"]`. Because it is undocumented in help, do not rely on it; closest documented limit is `--max-budget-usd <amount>` (print mode only). A structured-output run needs about 4 turns (Read, Read result, text, StructuredOutput), so `--max-turns 1` is unsuitable for real stages. |
| `--max-budget-usd <amount>`                                                                                     | exists                       | Print mode only. Used with 0.5, run completed.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `--tools <tools...>`                                                                                            | exists                       | `""` disables all built-in tools. Distinct from `--allowedTools` (permission allowlist).                                                                                                                                                                                                                                                                                                                                                                                            |
| `--permission-prompts <host\|none>`                                                                             | exists                       | `none` auto-denies anything that would prompt. Candidate to harden print-mode runs.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `--no-session-persistence`, `--session-id <uuid>`, `--bare`, `--setting-sources`, `--restricted`, `--safe-mode` | exist                        | Not used in this spike.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Model list command: none found in `claude --help` (commands: agents, attach, auth, auto-mode, doctor, gateway, import, install, logs, mcp, plugin, purge, respawn, rm, setup-token, stop, ultrareview, update). Model names are only discoverable via aliases or by trying a run.

## 4. stream-json shapes

Invocation used (exit 0):

```
claude -p "<prompt>" --output-format stream-json --verbose --model sonnet --effort low \
  --append-system-prompt "Be terse." --json-schema '<schema>' \
  --permission-mode plan --allowedTools Read,Glob,Grep < /dev/null
```

Output is NDJSON, one object per line. Line types seen, in order for a tool-using run:

1. `{"type":"system","subtype":"hook_started"|"hook_response", hook_id, hook_name, hook_event, uuid, session_id}` repeated for user SessionStart hooks (noise; ignore unless `--bare`).
2. `{"type":"rate_limit_event","rate_limit_info":{status,resetsAt,rateLimitType,overageStatus,overageDisabledReason,isUsingOverage,unifiedWindows},uuid,session_id}` can appear anywhere; ignore.
3. Init:
   `{"type":"system","subtype":"init","session_id":"<uuid>","cwd":"<dir>","model":"claude-sonnet-5-5","permissionMode":"plan","apiKeySource":"none","claude_code_version":"2.1.319","tools":[...],"mcp_servers":[...],"slash_commands":[...],"skills":[...],"plugins":[...],"agents":[...], "uuid":"..." , ...}`.
   Session id = `session_id`. `tools` includes the synthetic `StructuredOutput` tool when `--json-schema` is passed. Note: the resolved `permissionMode` mirrors the flag.
4. Assistant tool use:
   `{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"toolu_...","name":"Read","input":{"file_path":"<abs path>"}}], ...},"parent_tool_use_id":null,"session_id":"...","uuid":"...","timestamp":"...","request_id":"..."}`.
5. Tool result (type `user`):
   `{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_...","content":"1\thello-spike\n2\t"}]},"parent_tool_use_id":null,"session_id":"...","tool_use_result":...}`. Failed tools set `is_error: true` inside the content block.
6. Assistant text:
   `{"type":"assistant","message":{"content":[{"type":"text","text":"hello-spike"}], ...},"session_id":"..."}`.
7. With `--json-schema`, the CLI injects a synthetic `user` line (`isSynthetic: true`, text starting `[structured-output-enforce] You MUST call the StructuredOutput tool ...`), then the model emits `assistant` content `{"type":"tool_use","name":"StructuredOutput","input":{"content":"hello-spike"}}` followed by a `user` `tool_result` `"Structured output provided successfully"`. The parser must NOT surface these as ordinary tool events (name `StructuredOutput`).
8. Final result (success):

```json
{"type":"result","subtype":"success","is_error":false,"result":"{\"content\":\"hello-spike\"}",
 "structured_output":{"content":"hello-spike"},"stop_reason":"tool_use","terminal_reason":"completed",
 "num_turns":4,"duration_ms":3495,"duration_api_ms":3631,"total_cost_usd":0.112,
 "usage":{"input_tokens":8,"cache_creation_input_tokens":24628,"cache_read_input_tokens":121612,"output_tokens":163,"...":"..."},
 "modelUsage":{"claude-sonnet-5-5":{"inputTokens":..,"outputTokens":..,"costUSD":..},"claude-haiku-5-5":{...}},
 "permission_denials":[],"api_error_status":null,"session_id":"...","uuid":"..."}
```

Structured output field: `result.structured_output` (object). `result.result` is the JSON string of the same content. Usage is `usage.{input_tokens,output_tokens,cache_read_input_tokens,cache_creation_input_tokens}`; `modelUsage` can list an extra small model (haiku) used internally.

Error results:

- `is_error: true` and `subtype: "error_max_turns"` plus `errors: [...]` (turn limit).
- `is_error: true`, `subtype: "success"` (still), `result: "<human text>"`, `api_error_status` set for API errors (e.g. 404 unknown model, 429 credits) or `null` for auth. Do not trust `subtype` alone; use `is_error`.

Process exit code: 0 when `is_error: false`; 1 when `is_error: true`.

## 5. Models

| Command               | Exit | Result                                                                                                                                                                                                                                                 |
| --------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--model opus`        | 0    | works, `modelUsage` key `claude-opus-5-5`                                                                                                                                                                                                              |
| `--model sonnet`      | 0    | works, `claude-sonnet-5-5`                                                                                                                                                                                                                             |
| `--model fable`       | 1    | `is_error: true`, `api_error_status: 429`, result `Fable 5.1 requires usage credits. Switch to another model, or manage usage credits at <url>` (account has no credits; alias is valid)                                                               |
| `--model bogus-model` | 1    | `is_error: true`, `api_error_status: 404`, result `There's an issue with the selected model (bogus-model). It may not exist or you may not have access to it.`; stderr `[claude-code:unrecognized_model] {"model":"bogus-model","query_source":"sdk"}` |

Detection for `model_unavailable`: `is_error` with `api_error_status` 404 (or result text containing `issue with the selected model`). A 429 "requires usage credits" is also a model-level failure and should map to `model_unavailable` too.

## 6. Notes for the client and fake binary

- Close stdin (`< /dev/null`) and spawn with `cwd` set; the CLI loads user hooks, MCP servers and `CLAUDE.md` from the environment, which adds noise lines and latency. Hardening flags are verified in section 7.
- In `plan` permission mode the Read/Glob/Grep run completed with `permission_denials: []`.
- Cost: runs with the user's default settings, hooks and MCP servers cost about 0.11 to 0.20 USD each with Sonnet (large tool definitions). Section 7 shows 0.034 USD with isolation. Token counts in section 4 and this note were not reconciled.

## 7. Permission and isolation spike (2026-12-19, claude 2.1.319)

Each run used `-p ... --output-format stream-json --verbose --model sonnet --permission-mode acceptEdits` in an empty temp directory. Event bodies are trimmed.

| #   | Extra flags                                                                                                       | Prompt asked for                                 | Observed                                                                                                                                                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `--allowedTools "Read,Glob,Grep,Edit,Write"`                                                                      | Bash `echo hi > out.txt`                         | Bash ran, `out.txt` created, `permission_denials: []`                                                                                                                                                                                                                                                               |
| 2   | same as 1                                                                                                         | Bash `uname -a`                                  | Bash ran, `permission_denials: []`. Same with `--setting-sources ""`                                                                                                                                                                                                                                                |
| 3   | `--tools "Read,Glob,Grep,Edit,Write"`                                                                             | Bash `uname -a`                                  | `init.tools` has no `Bash`; the model replied it is unavailable. User MCP tools (Notion, Angular, context-mode) were still listed                                                                                                                                                                                   |
| 4   | `--setting-sources "" --strict-mcp-config --tools "Read,Glob,Grep,Edit,Write,Bash" --allowedTools "Bash(echo:*)"` | Bash `uname -a`                                  | `init.tools` is exactly those six, `mcp_servers: []`. `uname` ran (read-only commands are auto-allowed). Cost 0.034 USD                                                                                                                                                                                             |
| 5   | same as 4                                                                                                         | Bash `python3 -c "open('x.txt','w').write('a')"` | Command did not run, `x.txt` absent. `user` line: `tool_result` `{"type":"tool_result","content":"This command requires approval","is_error":true,...}`. Final `result.is_error: false`, `result.permission_denials: [{"tool_name":"Bash","tool_use_id":"...","tool_input":{"command":"...","description":"..."}}]` |

Conclusions:

- `--allowedTools` only pre-approves tools. It does not restrict them. Use `--tools` to restrict which built-in tools exist.
- `--strict-mcp-config` removes user MCP servers. `--setting-sources ""` removes user settings and hooks. Use both for harness runs.
- A scoped pattern such as `Bash(npm test:*)` plus a `--tools` list that contains `Bash` denies other non-read-only commands. The denial appears in `result.permission_denials[]` and as an `is_error` tool_result with text `This command requires approval`. Map each denial entry to one `approval.auto_declined` event.
- Read-only shell commands (for example `uname`) are allowed without a matching pattern. This is a CLI default that the harness cannot turn off.
- Not verified: behavior of Edit/Write outside the working directory under `acceptEdits`.

## 8. Live smoke through the harness code (2026-12-19, claude 2.1.319, codex-cli 0.166.0)

- Provider resolution with the real CLIs and real logins (`ProviderResolution` + `CliProviderAvailability` + `ClaudeCliClient` + `CodexLogin`): `{"assignment":{"mode":"split","selfReview":false},"availability":{"claude":"ready","codex":"ready"}}`.
- Claude read-only turn through `ClaudeCliClient.runDirectTurn` (model `sonnet`, effort `low`, `write: false`, temp directory with one file, JSON schema `{ wordCount: number }`): events `started,tool,completed`, session id returned, `result.structured_output` = `{"wordCount":3}`. Cost about 0.03 USD.
- Findings from earlier live checks that changed the code: `claude auth status` reports logged out unless `USER` is in the child environment; the CLI rejects `--allowedTools` without a value.
- Not run live: a Codex review stage and a full pipeline run (requires the Codex app-server and a repository task). Those paths are covered by fake-binary and fake-agent tests only. Playwright e2e was not run because browsers are not installed.
