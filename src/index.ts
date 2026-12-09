import { Plugin } from "@opencode/plugin"
import { appendFile, mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"

/** Plugin options, as passed in the `plugins` entry's `options` object. */
export interface Options {
  /**
   * Scope the plugin to a single provider's requests, e.g. `"litellm"`.
   * Without it, the header is added to model requests of every provider.
   */
  readonly providerID?: string
  /**
   * Log the deployment that served each request. LiteLLM reports the winning
   * deployment in the `x-litellm-model-id` response header; every served
   * request appends one line to the log file. Default: `false`.
   */
  readonly log?: boolean
  /**
   * Absolute path of the file `log` appends to. Default:
   * `~/.local/state/opencode/litellm-affinity.log`.
   */
  readonly logFile?: string
}

const parseOptions = (input: unknown): Options => {
  if (typeof input !== "object" || input === null) return {}
  const record = input as Record<string, unknown>
  const providerID = typeof record.providerID === "string" ? record.providerID.trim() : ""
  const logFile = typeof record.logFile === "string" ? record.logFile.trim() : ""
  return {
    providerID: providerID.length > 0 ? providerID : undefined,
    log: record.log === true,
    logFile: logFile.length > 0 ? logFile : undefined,
  }
}

const defaultLogFile = () =>
  join(process.env.HOME ?? process.env.USERPROFILE ?? ".", ".local", "state", "opencode", "litellm-affinity.log")

export default Plugin.define({
  id: "litellm-affinity",
  async setup(ctx) {
    const config = parseOptions(ctx.options)
    const scope = config.providerID === undefined ? undefined : { providerID: config.providerID }

    // LiteLLM's session-affinity pre-call check reads the session id from
    // request headers in a fixed priority order, with the explicit
    // `x-litellm-session-id` above every `x-<vendor>-session-id` header:
    //
    //   x-litellm-trace-id -> x-litellm-session-id -> any x-<vendor>-session-id -> x-session-id
    //
    // OpenCode marks every request of a session tree — subagents are child
    // sessions — with the *parent's* affinity key: a subagent request carries
    // the parent session id in `x-opencode-parent-session-id`,
    // `x-parent-session-id`, `X-Session-Id`, `x-session-affinity` and
    // `x-opencode-session`, so a proxy that pins on any of those headers sends
    // the whole tree, parent and all subagents, to a single deployment.
    //
    // Sending each session's own id as the explicit LiteLLM header makes the
    // pin per-session instead: subagents spread across deployments while each
    // conversation stays sticky to the replica that already holds its prompt
    // cache.
    await ctx.session.hook(
      "model.request",
      (event) => {
        event.headers["x-litellm-session-id"] = event.sessionID
      },
      scope,
    )

    if (config.log) {
      // The OpenCode service is a detached process, so console output from a
      // plugin goes nowhere a user can read. Diagnostics append to a file
      // instead: one line per served request.
      const logFile = config.logFile ?? defaultLogFile()
      await mkdir(dirname(logFile), { recursive: true }).catch(() => undefined)
      const append = (line: string) =>
        appendFile(logFile, `${new Date().toISOString()} ${line}\n`, "utf8").catch(() => undefined)
      await ctx.session.hook(
        "http.response",
        (event) => {
          const deployment = event.response.headers.get("x-litellm-model-id")
          if (deployment !== null) {
            void append(`kind=${event.kind} session=${event.sessionID} deployment=${deployment}`)
          }
        },
        scope,
      )
    }
  },
})
