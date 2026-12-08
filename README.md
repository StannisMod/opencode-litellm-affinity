# opencode-litellm-affinity

An [OpenCode](https://opencode.ai) V2 plugin that makes [LiteLLM](https://github.com/BerriAI/litellm)
session affinity pin **per session** instead of per session tree, so parallel subagents spread
across your inference-server replicas instead of piling onto one.

## The problem

OpenCode sends every model request of a session tree — subagents are child sessions of the
parent — with a set of affinity headers that all carry the **parent's** session id:

| Header | Value on a subagent request |
| --- | --- |
| `x-opencode-session-id` | the subagent's own session id |
| `x-opencode-parent-session-id`, `x-parent-session-id` | the parent's session id |
| `X-Session-Id`, `x-session-affinity`, `x-opencode-session` | the parent's session id |

That is deliberate: children share the parent's prompt-cache line. But LiteLLM's
[`session_affinity`](https://docs.litellm.ai/docs/routing) pre-call check reads a session id
from request headers — any `x-<vendor>-session-id` header and the bare `x-session-id` match —
so with those headers the whole tree resolves to one session id, and every request of the
parent *and all of its subagents* pins to the same deployment.

## What this plugin does

On every model request it sets the explicit LiteLLM header:

```
x-litellm-session-id: <the requesting session's own id>
```

LiteLLM gives `x-litellm-session-id` the highest priority, above every `x-<vendor>-session-id`
header, so the affinity pin becomes per session: each subagent is its own pinning group and is
routed independently, while each conversation still stays on one deployment (which keeps
per-replica prefix caches effective).

## Install

From GitHub, pinned to the installed commit:

```sh
opencode plugin add github:StannisMod/opencode-litellm-affinity
```

Or clone it into your project's auto-discovered plugins directory:

```sh
git clone https://github.com/StannisMod/opencode-litellm-affinity .opencode/plugins/opencode-litellm-affinity
```

Or reference a local copy explicitly, with options:

```jsonc title="opencode.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "./.opencode/plugins/opencode-litellm-affinity",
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
| `log` | `false` | Log the deployment that served each request to the OpenCode server log. LiteLLM reports it in the `x-litellm-model-id` response header. |

## Verifying it works

Enable `log: true` and run a session that spawns several subagents in parallel. You should
see different `deployment=` values for different sessions:

```
[litellm-affinity] kind=primary session=ses_8f2c… deployment=replica-3
[litellm-affinity] kind=primary session=ses_b71a… deployment=replica-1
```

If every line still shows the same deployment, your router is not pinning by session id —
see the next section.

## Limitations

The header only affects pinning **by session id** (`optional_pre_call_checks` containing
`session_affinity`). If your LiteLLM pins by something else, this plugin cannot change that:

- `deployment_affinity` pins by the caller's API key: one virtual key = one deployment,
  regardless of session ids.
- `prompt_caching` pins by the hash of the prompt prefix (system prompt + tools), which
  subagents share.

Both are proxy-side settings; ask your LiteLLM admins, or check `GET /router/settings` if you
can reach it.

## Compatibility

Server part only (no TUI/GUI parts). Built and type-checked against OpenCode 2.4.6 /
`@opencode/plugin` 2.4.6. Uses the `session.model.request` and `session.http.response`
hooks from the OpenCode V2 plugin API.

## License

[MIT](./LICENSE)
