# opencode-litellm-affinity

An [OpenCode](https://opencode.ai) V2 plugin that sends each session's own id as the explicit
`x-litellm-session-id` header, and logs which LiteLLM deployment served every request.

## How LiteLLM picks a session id

The LiteLLM proxy extracts one session id per request — the "chain id" — from headers, in this
priority order:

1. `x-litellm-trace-id` (explicit)
2. `x-litellm-session-id` (explicit)
3. any `x-<vendor>-session-id` header whose value looks like a session id (≥ 8 chars of
   `[a-zA-Z0-9_-]`) — first match in header order
4. Codex's unprefixed `session-id` / `thread-id` (Codex clients only)
5. a vendor-less `x-session-id`

When the router's session-id deployment affinity is enabled, that id is pinned to one
deployment: every request carrying the same id goes to the same replica.

## What OpenCode sends

On every model request OpenCode (≥ 2.4.x) sends:

| Header | Value |
| --- | --- |
| `x-opencode-session-id` | the session's own id — first in the header set |
| `x-opencode-parent-session-id`, `x-parent-session-id` | the parent's id (subagent requests) |
| `x-session-affinity`, `X-Session-Id`, `x-opencode-session` | the session tree's shared affinity key |

Because `x-opencode-session-id` (own id) is sent first, it wins the vendor scan at step 3:
subagent sessions are already pinned per session on current OpenCode, without this plugin.

## What this plugin does

It sets the explicit header on every model request:

```
x-litellm-session-id: <the requesting session's own id>
```

That is priority 2 — above the vendor scan — so the affinity key is the session's own id no
matter which other session headers are present or in what order. This keeps per-session pinning
explicit and order-independent if OpenCode's header set or ordering ever changes, and fixes
clients where a parent-valued session header would otherwise win the extraction.

## Install

From GitHub, pinned to the installed commit:

```sh
opencode plugin add github:StannisMod/opencode-litellm-affinity
```

Or reference a local copy explicitly, with options:

```jsonc title="opencode.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:StannisMod/opencode-litellm-affinity",
      "options": { "providerID": "litellm", "log": true }
    }
  ]
}
```

After changing plugin config, restart the service: `opencode service restart`.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `providerID` | all providers | Scope the plugin to one provider's requests, e.g. `"litellm"`. Recommended, so the header is not sent to unrelated providers. |
| `log` | `false` | Append one line per served request to the plugin's log file. LiteLLM reports the winning deployment in the `x-litellm-model-id` response header. |
| `logFile` | `~/.local/state/opencode/litellm-affinity.log` | Absolute path of the file `log` appends to. |

## Verifying what the router does

Enable `log: true` and run a session that spawns several subagents in parallel. Every served
request appends a line to the plugin's log file — `~/.local/state/opencode/litellm-affinity.log`
(`%USERPROFILE%\.local\state\opencode\litellm-affinity.log` on Windows) unless `logFile`
overrides it. The file exists because the OpenCode service is a detached process: console
output from a plugin is discarded there.

```
2026-12-09T05:46:41.539Z kind=primary session=ses_da6a… deployment=30dcd945-…
2026-12-09T05:46:41.924Z kind=primary session=ses_da6a… deployment=30dcd945-…
2026-12-09T05:46:43.575Z kind=primary session=ses_da8e… deployment=f552bf6d-…
```

Read it as: which deployment served which session. A session that keeps one `deployment=` value
is pinned; sessions that share a value are co-located.

## What no client-side header can fix

Parallel subagents can still land on the same replica — and stay there — for reasons the client
cannot influence:

- **Miss routing.** The first request of a new session has no pin yet and follows the router's
  base strategy; a strategy that does not spread a concurrent burst sends every subagent's first
  request to the same deployment, where each then pins.
- **Prompt-prefix pins.** With `prompt_caching_deployment_check` enabled, requests sharing a
  prompt prefix (same agent type = same system prompt) pin to one deployment by design.
- **API-key affinity.** `deployment_affinity` keyed on the virtual key pins one key to one
  deployment regardless of session ids.

These are router-side settings. The log file above is the evidence to bring to the LiteLLM
admins: same `deployment=` for same-type subagent sessions while the parent sits elsewhere, with
`x-litellm-model-id` naming the deployment each request used.

## Compatibility

Server part only (no TUI/GUI parts). Built and type-checked against OpenCode 2.4.6 /
`@opencode/plugin` 2.4.6; header facts verified against the OpenCode v2.4.6 source and LiteLLM's
proxy chain-id extraction and `DeploymentAffinityCheck`. Uses the `session.model.request` and
`session.http.response` hooks from the OpenCode V2 plugin API.

## License

[MIT](./LICENSE)
