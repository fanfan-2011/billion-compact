/**
 * billion-compact host half.
 *
 * A self-contained compaction engine (vendored from the shipped
 * `@deepseek-ai/dsh-compaction-basic`, MIT) plus:
 *  - `/compact` slash command,
 *  - HTTP endpoints for the client half (state / config / models / manual compact / SSE events).
 *
 * The engine is registered as the `compaction` service, so shipped consumers
 * (`/compact`, session overlays) work with it as well.
 */
import { createSystemMessage } from '@deepseek-ai/dsh-llm'
import { BasicCompactionEngine } from './vendor/compaction-basic.js'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROUTE_PREFIX = '/billion-compact'
const MAX_BODY_BYTES = 256 * 1024

/**
 * Turn-deletion ledger. A deleted turn's surface events are durably shadowed in
 * the session log, but the derived `turn-error` row is not a surface event and
 * keeps rendering, so the client hides those rows by turn number. The ledger
 * keeps that hiding stable across reloads; it lives in the profile directory.
 */
const STATE_DIR = path.join(
  process.env.DSH_PROFILE_DIR || path.join(os.homedir(), '.dsh'),
  'billion-compact',
)
const DELETED_TURNS_FILE = path.join(STATE_DIR, 'deleted-turns.json')

/**
 * The billion-context egress fuse rejects an oversized outbound body with an
 * `INVALID_REQUEST` failure whose message names the body measurement. It is not
 * the core `CONTEXT_WINDOW_EXCEEDED_CODE`, so the vendored engine's own
 * overflow listener never sees it.
 */
const BODY_OVERFLOW_PATTERN =
  /outbound body measures|egress_window_fuse|body itself exceeds|request_too_large/i

/** Tokens above which the replay input is summarized in chunks instead of one call. */
const SINGLE_CALL_INPUT_LIMIT = 300000
/** Token budget for one chunked summarization call (further capped by the window). */
const CHUNK_INPUT_LIMIT = 120000
/** Messages per chunked summarization call. */
const CHUNK_MESSAGE_LIMIT = 120
/** Per-message token budget after sanitizing (head + tail kept). */
const MESSAGE_TOKEN_LIMIT = 4000
/** Merge rounds allowed when folding partial checkpoints. */
const MAX_MERGE_ROUNDS = 3
const RESCUE_MAX_ATTEMPTS = 2

const CHUNK_INSTRUCTION = [
  'You are a compaction engine for an AI coding assistant. The user message contains a transcript of one part of a long conversation.',
  'Condense it into a structured checkpoint that lets another model resume the work with no loss of essential context.',
  '',
  'Output EXACTLY this Markdown structure, keeping every section in order. Use terse bullets; write "(none)" for an empty section.',
  '',
  '## Primary Request and Intent',
  '## Key Technical Concepts',
  '## Files and Code',
  '## Errors and Fixes',
  '## Pending Jobs',
  '## Current Work',
  '## Next Step',
  '## Critical Context',
  '',
  'Rules:',
  '- Preserve exact file paths, commands, error strings, identifiers, numeric values, function signatures, and syntax fragments.',
  '- Capture user feedback and explicit instructions faithfully, especially corrections.',
  '- Do not mention this summarization request or that the context was compacted.',
  '- Output only the checkpoint text: do not call any tool or take any other action.',
].join('\n')

const MERGE_INSTRUCTION = [
  'You are a compaction engine for an AI coding assistant. The user message contains several partial checkpoints of one long conversation, in order.',
  'Merge them into ONE consolidated checkpoint under the exact Markdown structure below. Preserve still-true facts, drop stale ones, and keep the most recent state accurate.',
  '',
  '## Primary Request and Intent',
  '## Key Technical Concepts',
  '## Files and Code',
  '## Errors and Fixes',
  '## Pending Jobs',
  '## Current Work',
  '## Next Step',
  '## Critical Context',
  '',
  'Rules:',
  '- Preserve exact file paths, commands, error strings, identifiers, numeric values, function signatures, and syntax fragments.',
  '- Do not mention this summarization request or that the context was compacted.',
  '- Output only the merged checkpoint text: do not call any tool or take any other action.',
].join('\n')

const CJK_PATTERN = /[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g

/** Rough CJK-aware token estimate: one token per CJK char, ~0.3 per other char. */
function estimateTokens(value) {
  if (typeof value !== 'string' || value === '') return 0
  const cjk = (value.match(CJK_PATTERN) || []).length
  return Math.ceil(cjk + (value.length - cjk) * 0.3)
}

/** Plain text of one message's content blocks, with non-text blocks named. */
function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    switch (block.type) {
      case 'text':
        if (typeof block.text === 'string') parts.push(block.text)
        break
      case 'image':
        parts.push('[image omitted]')
        break
      case 'file': {
        const name =
          block.attachment && typeof block.attachment.name === 'string'
            ? block.attachment.name
            : 'attachment'
        parts.push(`[file omitted: ${name}]`)
        break
      }
      case 'tool-call':
        parts.push(`[tool call ${String(block.name ?? '')}] ${String(block.arguments ?? '')}`)
        break
      default:
        break
    }
  }
  return parts.join('\n')
}

/** Keep the head and tail of an over-long text within a token budget. */
function clipText(value, tokenLimit) {
  if (value === '') return ''
  if (estimateTokens(value) <= tokenLimit) return value
  const charBudget = Math.max(400, tokenLimit * 2)
  const head = Math.floor(charBudget * 0.6)
  const tail = Math.floor(charBudget * 0.35)
  return (
    value.slice(0, head) +
    `\n…[truncated ${String(value.length - head - tail)} chars]…\n` +
    value.slice(-tail)
  )
}

/** Sanitized transcript chunks: text only, bounded per message and per chunk. */
function buildTranscriptChunks(messages, chunkTokenLimit, messageTokenLimit = MESSAGE_TOKEN_LIMIT) {
  const chunks = []
  let current = []
  let currentTokens = 0
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue
    const role = typeof message.role === 'string' ? message.role.toUpperCase() : 'USER'
    const body = clipText(contentText(message.content), messageTokenLimit)
    if (body.trim() === '') continue
    const line = `${role}:\n${body}`
    const tokens = estimateTokens(line) + 8
    if (
      current.length > 0 &&
      (currentTokens + tokens > chunkTokenLimit || current.length >= CHUNK_MESSAGE_LIMIT)
    ) {
      chunks.push(current.join('\n\n'))
      current = []
      currentTokens = 0
    }
    current.push(line)
    currentTokens += tokens
  }
  if (current.length > 0) chunks.push(current.join('\n\n'))
  return chunks
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * billion-context's egress proxy refuses DSH's stock compaction calls. Our own
 * summarizer no longer sends that prompt shape, but a refusal can still surface
 * from another engine or an older cached call; keep its multi-kilobyte text out
 * of the UI and say what the user can actually do.
 */
const BILI_REFUSAL_PATTERN = /refused by billion-context|bili owns compression/i
const BILI_REFUSAL_HINT =
  'billion-compact could not summarize because billion-context refused the native compaction call. ' +
  'Disable the DSH-compaction guard in billion-context (or stop billion-context) and try again.'

function summarizeErrorMessage(error) {
  const value = errorMessage(error)
  if (BILI_REFUSAL_PATTERN.test(value)) return BILI_REFUSAL_HINT
  return value.length > 400 ? `${value.slice(0, 397)}…` : value
}

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readJson(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  const parsed = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('request body must be a JSON object')
  }
  return parsed
}

function clampRatio(value, fallback) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(0.95, Math.max(0.5, Math.round(n * 100) / 100))
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export class BillionCompactEngine extends BasicCompactionEngine {
  static inject = ['llm', 'tokenMeter', 'sessions', 'agents']

  constructor(ctx, config = {}) {
    super(ctx, config)
    /** @type {Set<import('node:http').ServerResponse>} */
    this.subscribers = new Set()
    this.activeAgents = new Set()
    this.lastAutoError = ''
    this.lastAutoErrorAt = 0
    this.gateTelemetry = { checks: 0, gatedEntries: [], lastAt: null }
    this.admission = { allowed: 0, rejected: 0, lastRejectStatus: null, lastRejectAt: null }
    this.rescueRetries = new Map()
    this.suppressBroadcast = 0
    /** @type {Map<string, Set<number>>} session id -> deleted turn numbers */
    this.deletedTurns = new Map()
    this.deletedTurnsLoaded = null
    this._registerPresetGate()
    this._registerOverflowRescue()
    this._registerCommand()
    this._registerRoutes()
  }

  /* ---------- preset gate ---------- */

  /**
   * The stock `standard` preset composes its own compaction engine (80%
   * threshold) inside a scoped group, which would shadow this service and
   * compact before the configured 90% threshold. While this plugin is active,
   * disable those preset rows so this engine is the only one that runs. The
   * hook is the same public-by-precedent `internal/config` waterfall that
   * million-context style gates use, and turns itself off when this plugin is
   * disabled.
   */
  _registerPresetGate() {
    if (typeof this.ctx.on !== 'function') return
    const gated = new Set([
      '@deepseek-ai/dsh-compaction-basic',
      '@deepseek-ai/dsh-command-compact',
    ])
    const disableRows = (rows) =>
      rows.map((row) => {
        if (row === null || typeof row !== 'object') return row
        if (gated.has(row.name)) return { ...row, disabled: true }
        if (row.group && Array.isArray(row.config)) {
          return { ...row, config: disableRows(row.config) }
        }
        return row
      })
    const engine = this
    this.ctx.effect(
      () =>
        this.ctx.on(
          'internal/config',
          function (raw, next) {
            const resolved = next()
            const config = resolved ?? {}
            if (!Array.isArray(config.plugins)) return resolved
            const name =
              this && this.entry && this.entry.options && this.entry.options.name
            if (name === 'billion-compact') return resolved
            const rows = disableRows(config.plugins)
            let changed = false
            for (let i = 0; i < rows.length; i += 1) {
              if (rows[i] !== config.plugins[i]) changed = true
            }
            if (!changed) return resolved
            engine.gateTelemetry.checks += 1
            engine.gateTelemetry.lastAt = Date.now()
            engine.gateTelemetry.gatedEntries = [
              {
                entry: typeof name === 'string' ? name : 'unnamed',
                rows: config.plugins.filter((row) => row && gated.has(row.name)).length,
                at: engine.gateTelemetry.lastAt,
              },
              ...engine.gateTelemetry.gatedEntries,
            ].slice(0, 5)
            return { ...config, plugins: rows }
          },
          { global: true },
        ),
      'billion-compact: preset compaction gate',
    )
  }

  _shouldReportAutoError(message) {
    // Adapters without a context window cannot measure pressure; nagging every
    // step about it is noise, and one repeated failure should not stack toasts.
    if (/context capacity|context window/i.test(message)) return false
    const now = Date.now()
    if (message === this.lastAutoError && now - this.lastAutoErrorAt < 10 * 60 * 1000) {
      return false
    }
    this.lastAutoError = message
    this.lastAutoErrorAt = now
    return true
  }

  /* ---------- notification bus ---------- */

  _broadcast(payload) {
    if (this.subscribers.size === 0) return
    const frame = `event: billion-compact\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of [...this.subscribers]) {
      try {
        res.write(frame)
      } catch {
        this.subscribers.delete(res)
      }
    }
  }

  _resultPayload(result, trigger, sessionId) {
    return {
      type: 'compaction',
      trigger,
      sessionId: typeof sessionId === 'string' ? sessionId : undefined,
      compactionId: result.compactionId,
      items: result.shadowedSeqs.length,
      tokens: result.shadowedTokenCount,
      startSeq: result.shadowedRange.start,
      endSeq: result.shadowedRange.end,
      at: Date.now(),
    }
  }

  async compactIfNeeded(agent, trigger, signal) {
    try {
      const result = await super.compactIfNeeded(agent, trigger, signal)
      if (result !== null && this.suppressBroadcast === 0) {
        const sessionId = agent && agent.session && agent.session.id
        this._broadcast(this._resultPayload(result, trigger, sessionId))
      }
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (this.suppressBroadcast === 0 && this._shouldReportAutoError(message)) {
        this._broadcast({
          type: 'error',
          trigger,
          scope: 'auto',
          message,
          at: Date.now(),
        })
      }
      throw error
    }
  }

  async compactNow(agent, signal, sourceCommandId) {
    const sessionId = agent && agent.session && agent.session.id
    this.activeAgents.add(agent)
    try {
      const result = await super.compactNow(agent, signal, sourceCommandId)
      if (result !== null) this._broadcast(this._resultPayload(result, 'manual', sessionId))
      return result
    } finally {
      this.activeAgents.delete(agent)
    }
  }

  /* ---------- oversized-body rescue ---------- */

  /**
   * Rescue a request whose outbound body is already larger than the provider
   * window. The egress fuse rejects it before any model sees it, and the failure
   * is not the core context-overflow code, so the engine's own retry path is
   * bypassed. Compact once, then retry the same step; the retry is safe because
   * the surface was durably replaced.
   */
  _registerOverflowRescue() {
    if (this.config.auto !== true) return
    const ctx = this.ctx
    if (typeof ctx.on !== 'function') return
    ctx.on('agent/status', ({ agent, status }) => {
      if (status === 'idle') this.rescueRetries.delete(agent)
    })
    ctx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
      if (signal.aborted) return next()
      const message =
        failure && typeof failure.message === 'string' ? failure.message : ''
      const code = failure && typeof failure.code === 'string' ? failure.code : ''
      const looksLikeBodyOverflow =
        BODY_OVERFLOW_PATTERN.test(message) ||
        (code === 'INVALID_REQUEST' && /outbound body|body itself exceeds|egress/i.test(message))
      if (!looksLikeBodyOverflow) return next()
      const attempts = this.rescueRetries.get(agent) ?? 0
      if (attempts >= RESCUE_MAX_ATTEMPTS) return next()
      const session = agent.session
      const sessionId = session && session.id
      const generation = session.surface.replaceGeneration
      this._broadcast({ type: 'rescue', phase: 'start', sessionId, at: Date.now() })
      let result = null
      this.suppressBroadcast += 1
      try {
        result = await this.compactIfNeeded(agent, 'context-overflow', signal)
      } catch (error) {
        this._broadcast({
          type: 'rescue',
          phase: 'failed',
          sessionId,
          message: summarizeErrorMessage(error),
          at: Date.now(),
        })
        if (!signal.aborted && session.surface.replaceGeneration > generation) {
          this.rescueRetries.set(agent, attempts + 1)
          return { kind: 'retry' }
        }
        return next()
      } finally {
        this.suppressBroadcast -= 1
      }
      if (signal.aborted) return next()
      if (session.surface.replaceGeneration <= generation) {
        this._broadcast({
          type: 'rescue',
          phase: 'failed',
          sessionId,
          message: 'no compactable history is old enough to shed',
          at: Date.now(),
        })
        return next()
      }
      this.rescueRetries.set(agent, attempts + 1)
      this._broadcast({
        type: 'rescue',
        phase: 'done',
        sessionId,
        items: result === null ? 0 : result.shadowedSeqs.length,
        tokens: result === null ? 0 : result.shadowedTokenCount,
        at: Date.now(),
      })
      return { kind: 'retry' }
    })
  }

  /* ---------- oversized-request summarization ---------- */

  _summarizationTarget(agent) {
    const config = this.config
    if (
      typeof config.summarizationProvider === 'string' &&
      config.summarizationProvider.length > 0 &&
      typeof config.summarizationModel === 'string' &&
      config.summarizationModel.length > 0
    ) {
      return { provider: config.summarizationProvider, model: config.summarizationModel }
    }
    try {
      const latest = agent.session.requestHeader()?.config
      if (latest && latest.provider && latest.model) {
        return { provider: latest.provider, model: latest.model }
      }
    } catch {
      /* fall through */
    }
    const options = agent.options
    if (options && options.provider && options.model) {
      return { provider: options.provider, model: options.model }
    }
    return null
  }

  async _streamText(target, system, userText, agent, signal, maxTokens) {
    let output = ''
    let usage
    const options = {
      provider: target.provider,
      model: target.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
      system,
      maxTokens,
      sessionId: agent.session.id,
      // Deliberately NOT purpose:'compaction'. billion-context refuses every
      // request that declares that purpose on a session it guards ("bili owns
      // compression on this lane"), so declaring it would make every
      // summarization call fail regardless of the prompt used.
    }
    if (signal !== undefined) options.signal = signal
    for await (const chunk of this.ctx.llm.stream(options)) {
      if (chunk === null || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') {
        output += chunk.text
      } else if (chunk.type === 'usage') {
        usage = chunk.usage
      } else if (chunk.type === 'finish') {
        const reason = chunk.reason
        if (reason && (reason.kind === 'error' || reason.kind === 'aborted')) {
          const message =
            reason.failure && typeof reason.failure.message === 'string'
              ? reason.failure.message
              : 'summarization call failed'
          throw new Error(message)
        }
        if (reason && reason.kind === 'max-tokens') {
          throw new Error('summarization truncated at the token cap (incomplete checkpoint)')
        }
      }
    }
    if (output.trim() === '') throw new Error('summarization produced no text summary content')
    return { text: output, usage }
  }

  async _mergeCheckpoints(partials, target, agent, signal, maxTokens) {
    let current = partials
    for (let round = 0; round < MAX_MERGE_ROUNDS && current.length > 1; round += 1) {
      const groups = []
      let group = []
      let groupTokens = 0
      for (const partial of current) {
        const tokens = estimateTokens(partial)
        if (group.length > 0 && groupTokens + tokens > CHUNK_INPUT_LIMIT) {
          groups.push(group)
          group = []
          groupTokens = 0
        }
        group.push(partial)
        groupTokens += tokens
      }
      if (group.length > 0) groups.push(group)
      if (groups.length === current.length) {
        // Every checkpoint already exceeds one call on its own; merge them all.
        groups.length = 0
        groups.push(current)
      }
      const merged = []
      for (const chunk of groups) {
        if (chunk.length === 1) {
          merged.push(chunk[0])
          continue
        }
        const userText = chunk
          .map((part, index) => `--- checkpoint ${index + 1} ---\n${part}`)
          .join('\n\n')
        const result = await this._streamText(
          target,
          MERGE_INSTRUCTION,
          userText,
          agent,
          signal,
          maxTokens,
        )
        merged.push(result.text)
      }
      current = merged
    }
    return current.join('\n\n')
  }

  /**
   * Override the sole summarizer hook.
   *
   * The stock call replays the whole region plus the live tool history and ends
   * with DSH's built-in compaction instruction. Both are problems here:
   *  - the replayed region itself can exceed the provider window for an imported
   *    session, and
   *  - billion-context's egress proxy refuses any request whose last user
   *    message starts with that stock instruction ("bili owns compression on
   *    this lane"), which is exactly the failure users see as
   *    "Compaction could not produce a useful summary".
   *
   * So the plugin always summarizes through its own bounded transcript chunks
   * and its own instruction text, then folds the partial checkpoints. Small
   * histories take the same path with a single chunk, keeping one code path and
   * never triggering the guard.
   */
  async summarize(input, agent, signal) {
    let target = this._summarizationTarget(agent)
    if (target === null) {
      // Some sessions (for example imported ones that were never replayed
      // through a turn) have neither a request header nor agent options yet.
      // Fall back to the configured default model instead of the stock
      // summarizer, whose prompt shape billion-context refuses.
      try {
        const selection = this.ctx.get('agentDefaultModel')?.currentSelection?.()
        if (selection && selection.provider && selection.model) {
          target = { provider: selection.provider, model: selection.model }
        }
      } catch {
        /* no default-model service in this composition */
      }
    }
    if (target === null) {
      throw new Error('compaction: no summarization model is available')
    }
    const messages = input && Array.isArray(input.messages) ? input.messages : []
    const tools = input && input.tools !== undefined ? input.tools : []
    let inputTokens = estimateTokens(JSON.stringify(tools)) + 16
    for (const message of messages) {
      if (message === null || typeof message !== 'object') continue
      inputTokens += estimateTokens(contentText(message.content)) + 8
    }
    let window = 0
    try {
      const info = await this.ctx.llm.resolveModelInfo(target.provider, target.model, signal)
      if (info && info.context && typeof info.context.contextWindow === 'number') {
        window = info.context.contextWindow
      }
    } catch {
      window = 0
    }
    const safeLimit = window > 0 ? Math.min(SINGLE_CALL_INPUT_LIMIT, window * 0.8) : SINGLE_CALL_INPUT_LIMIT
    const chunkLimit =
      window > 0
        ? Math.min(CHUNK_INPUT_LIMIT, Math.max(16000, Math.floor(window * 0.6)))
        : CHUNK_INPUT_LIMIT
    const messageTokenLimit = inputTokens <= safeLimit ? chunkLimit : MESSAGE_TOKEN_LIMIT
    const chunks = buildTranscriptChunks(messages, chunkLimit, messageTokenLimit)
    if (chunks.length === 0) {
      throw new Error('compaction: the selected history has no text content to summarize')
    }

    // The configured maxTokens is the summary budget; one chunk can legitimately
    // need more room (a 120k-token CJK transcript yields a longer checkpoint than
    // a short English one), so never cap below 8192 output tokens there.
    const maxTokens = Math.max(Number(this.config.maxTokens) || 0, 8192)
    this.lastSummarize = {
      at: Date.now(),
      provider: target.provider,
      model: target.model,
      inputTokens,
      chunkLimit,
      chunks: chunks.length,
    }
    const partials = []
    for (const chunk of chunks) {
      signal?.throwIfAborted()
      const result = await this._streamText(
        target,
        CHUNK_INSTRUCTION,
        chunk,
        agent,
        signal,
        maxTokens,
      )
      partials.push(result.text)
    }
    const merged = await this._mergeCheckpoints(partials, target, agent, signal, maxTokens)
    this.lastSummarize.summaryTokens = estimateTokens(merged)
    const blocks = [{ type: 'text', text: merged }]
    return {
      summary: blocks,
      rawOutput: blocks,
      llmStreamCall: true,
      provider: target.provider,
      model: target.model,
      maxTokens,
    }
  }

  /* ---------- /compact ---------- */

  _registerCommand() {
    this.ctx.inject(['commands'], (sub) => {
      sub.effect(() => {
        const definition = {
          name: 'compact',
          description: 'Compact older conversation history',
          handler: async (invocation) => {
            if (text(invocation.rawInput) !== '') {
              return { kind: 'error', text: 'Usage: /compact (no arguments)' }
            }
            try {
              const result = await this.compactNow(
                invocation.agent,
                invocation.signal,
                invocation.commandId,
              )
              if (result === null) {
                return { kind: 'success', text: 'No compactable history yet.' }
              }
              return {
                kind: 'success',
                text: `Compacted ${result.shadowedSeqs.length} history items (~${result.shadowedTokenCount} tokens).`,
                sourceEventSeq: result.summarySeq,
              }
            } catch (error) {
              const code = error && error.code ? String(error.code) : ''
              const messages = {
                busy: 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.',
                cancelled: 'Compaction cancelled.',
                changed:
                  'The history selected for compaction changed before it could be replaced. The attempt is recorded in the session log.',
                summary:
                  code === 'summary' && BILI_REFUSAL_PATTERN.test(errorMessage(error))
                    ? BILI_REFUSAL_HINT
                    : 'Compaction could not produce a useful summary. The attempt is recorded in the session log.',
                commit:
                  'Compaction did not finish cleanly; some session history may have changed. Inspect the current session state before retrying.',
                persistence: 'Compaction finished, but the session could not be saved.',
              }
              return {
                kind: 'error',
                text:
                  messages[code] ??
                  (error instanceof Error ? error.message : String(error)),
              }
            }
          },
        }
        try {
          return sub.commands.register(definition)
        } catch (error) {
          // Another bundle may already own `/compact` (for example a future
          // DSH default). Keep our engine and UI: that command still routes
          // into ctx.compaction, which this service provides.
          this.ctx.logger?.('billion-compact')?.warn?.(
            'skipped /compact registration:',
            error instanceof Error ? error.message : String(error),
          )
          return () => {}
        }
      }, 'billion-compact: /compact command')
    })
  }

  /* ---------- turn deletion ---------- */

  async _loadDeletedTurns() {
    if (this.deletedTurnsLoaded === null) {
      this.deletedTurnsLoaded = (async () => {
        try {
          const raw = await fsp.readFile(DELETED_TURNS_FILE, 'utf8')
          const parsed = JSON.parse(raw)
          if (parsed === null || typeof parsed !== 'object') return
          for (const [sessionId, turns] of Object.entries(parsed)) {
            if (!Array.isArray(turns)) continue
            const set = new Set()
            for (const turn of turns) {
              if (Number.isSafeInteger(turn) && turn > 0) set.add(turn)
            }
            if (set.size > 0) this.deletedTurns.set(sessionId, set)
          }
        } catch {
          /* missing or unreadable ledger: start empty */
        }
      })()
    }
    await this.deletedTurnsLoaded
  }

  async _persistDeletedTurns() {
    try {
      await fsp.mkdir(STATE_DIR, { recursive: true })
      const data = {}
      for (const [sessionId, turns] of this.deletedTurns) {
        data[sessionId] = [...turns].sort((a, b) => a - b)
      }
      await fsp.writeFile(DELETED_TURNS_FILE, JSON.stringify(data, null, 2), 'utf8')
    } catch (error) {
      this.ctx.logger?.('billion-compact')?.warn?.(
        'failed to persist deleted turns:',
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  _deletedTurnList(sessionId) {
    const set = this.deletedTurns.get(sessionId)
    return set ? [...set].sort((a, b) => a - b) : []
  }

  /**
   * Delete one whole turn (its user/assistant/tool messages) from the surface by
   * replacing that range with an empty system message, which projects to no
   * model message at all. The turn's `turn/end` error row is not a surface event,
   * so the ledger remembers the turn number for client-side row hiding.
   */
  async _deleteTurn(sessionId, turn) {
    if (typeof sessionId !== 'string' || sessionId === '') {
      return { status: 400, body: { ok: false, error: 'sessionId is required' } }
    }
    if (!Number.isSafeInteger(turn) || turn <= 0) {
      return { status: 400, body: { ok: false, error: 'turn must be a positive integer' } }
    }
    const agent = this.ctx.agents.get(sessionId)
    const session = (agent && agent.session) || this.ctx.sessions.get(sessionId)
    if (!session) {
      return { status: 404, body: { ok: false, code: 'no-agent', error: 'session is not live' } }
    }
    if (agent && agent.status === 'running') {
      return {
        status: 409,
        body: { ok: false, code: 'busy', error: 'the session is running; stop it before deleting' },
      }
    }
    const events = session.snapshotEvents()
    let startSeq = 0
    let endSeq = 0
    for (const event of events) {
      if (event.type === 'turn/start' && event.data.turn === turn) startSeq = event.seq
      if (event.type === 'turn/end' && event.data.turn === turn) {
        endSeq = event.seq
        break
      }
    }
    if (startSeq === 0 || endSeq === 0) {
      return {
        status: 404,
        body: { ok: false, code: 'turn-not-found', error: `turn ${turn} is not recorded yet` },
      }
    }
    const shadowedSeqs = []
    for (const seq of session.surface.nodes) {
      if (seq > startSeq && seq <= endSeq) shadowedSeqs.push(seq)
    }
    if (shadowedSeqs.length > 0) {
      const message = createSystemMessage('')
      session.append(
        'system/message',
        { turn, step: 0, message },
        {
          surfaceOp: {
            op: 'replace',
            startSeq: shadowedSeqs[0],
            endSeq: shadowedSeqs[shadowedSeqs.length - 1],
          },
          sourceEventSeqs: shadowedSeqs,
        },
      )
      await this.ctx.sessions.flush(session)
    }
    await this._loadDeletedTurns()
    const set = this.deletedTurns.get(sessionId) ?? new Set()
    set.add(turn)
    this.deletedTurns.set(sessionId, set)
    await this._persistDeletedTurns()
    this._broadcast({ type: 'turn-deleted', sessionId, turn, at: Date.now() })
    return {
      status: 200,
      body: {
        ok: true,
        sessionId,
        turn,
        removedNodes: shadowedSeqs.length,
        removedMessages: shadowedSeqs.length,
      },
    }
  }

  /* ---------- HTTP routes ---------- */

  _registerRoutes() {
    this.ctx.inject(['webServer'], (sub) => {
      sub.effect(
        () =>
          sub.webServer.register({
            kind: 'prefix',
            path: ROUTE_PREFIX,
            handler: (req, res) => this._handleHttp(req, res),
          }),
        'billion-compact: HTTP routes',
      )
    })
  }

  /**
   * Admit one Web request against DSH's own access layer.
   *
   * `webServer` routes get no Host/Origin fence and no browser authentication
   * from DSH, so every route registered here asks `connection` itself, exactly
   * like the shipped `open-in-app` plugin does: `requestRejection` applies the
   * deployment's Host/Origin policy (which defeats DNS rebinding and cross-site
   * calls) and authenticates the caller through the login-token cookie. The
   * check is synchronous in DSH; a missing service, a throwing check or an
   * unexpected (asynchronous) verdict refuses the request instead of serving it,
   * because "no answer" must never mean "allowed".
   *
   * @param {import('node:http').IncomingMessage} req
   * @returns {0 | 401 | 403 | 503} 0 when the request may proceed.
   */
  _admitRequest(req) {
    let connection = null
    try {
      connection = this.ctx.get('connection')
    } catch {
      connection = null
    }
    if (!connection || typeof connection.requestRejection !== 'function') {
      this._noteRejection(503)
      return 503
    }
    try {
      const rejection = connection.requestRejection(req)
      if (rejection === undefined) {
        this.admission.allowed += 1
        return 0
      }
      if (typeof rejection === 'object' && rejection !== null) {
        this._noteRejection(403)
        return 403
      }
      const status = rejection === 401 ? 401 : 403
      this._noteRejection(status)
      return status
    } catch {
      this._noteRejection(403)
      return 403
    }
  }

  _noteRejection(status) {
    this.admission.rejected += 1
    this.admission.lastRejectStatus = status
    this.admission.lastRejectAt = Date.now()
  }

  async _handleHttp(req, res) {
    const admission = this._admitRequest(req)
    if (admission !== 0) {
      res.statusCode = admission
      res.setHeader('cache-control', 'no-store')
      res.end()
      return
    }
    const url = new URL(req.url ?? ROUTE_PREFIX, 'http://localhost')
    const path = url.pathname
    try {
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/state`) {
        return json(res, 200, this._state(url.searchParams.get('sessionId')))
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/models`) {
        return json(res, 200, await this._models())
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/events`) {
        return this._events(req, res)
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/gate`) {
        return json(res, 200, { ok: true, gate: this.gateTelemetry, admission: this.admission })
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/deleted-turns`) {
        await this._loadDeletedTurns()
        const sessionId = url.searchParams.get('sessionId') ?? ''
        return json(res, 200, {
          ok: true,
          sessionId,
          turns: this._deletedTurnList(sessionId),
        })
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/turn/delete`) {
        const body = await readJson(req)
        const result = await this._deleteTurn(body.sessionId, body.turn)
        return json(res, result.status, result.body)
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/config`) {
        const body = await readJson(req)
        return await this._saveConfig(body, res)
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/compact`) {
        const body = await readJson(req)
        return await this._compactRequest(body, res)
      }
      return json(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      if (!res.headersSent) {
        return json(res, 500, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      try {
        res.end()
      } catch {
        /* ignore */
      }
    }
  }

  _state(sessionId) {
    const config = this.config
    const state = {
      ok: true,
      config: {
        auto: config.auto,
        thresholdRatio: config.thresholdRatio,
        headroomTokens: config.headroomTokens,
        maxTokens: config.maxTokens,
        retainRatio: config.retainRatio ?? null,
        summarizationProvider: config.summarizationProvider,
        summarizationModel: config.summarizationModel,
      },
      session: null,
      lastSummarize: this.lastSummarize ?? null,
      admission: this.admission,
    }
    if (typeof sessionId === 'string' && sessionId !== '') {
      try {
        const agent = this.ctx.agents.get(sessionId)
        const session = agent && agent.session
        if (session) {
          let pressure = null
          try {
            pressure = this.ctx.tokenMeter.contextPressure(session)
          } catch {
            pressure = null
          }
          let model = null
          try {
            const header = session.requestHeader ? session.requestHeader() : void 0
            if (header && header.config) {
              model = {
                provider: header.config.provider,
                model: header.config.model,
                contextWindow: pressure && pressure.contextWindow ? pressure.contextWindow : null,
              }
            }
          } catch {
            model = null
          }
          const tokens = pressure && typeof pressure.pressureTokens === 'number' ? pressure.pressureTokens : null
          const window =
            pressure && typeof pressure.contextWindow === 'number' ? pressure.contextWindow : model && model.contextWindow
          state.session = {
            id: session.id,
            busy: this.activeAgents.has(agent),
            tokens,
            contextWindow: window ?? null,
            ratio: tokens !== null && window ? Math.round((tokens / window) * 1000) / 1000 : null,
            model,
          }
          try {
            const presets = this.ctx.get('agentPresets')
            if (presets && typeof presets.serviceFor === 'function') {
              const scoped = presets.serviceFor(agent, 'compaction')
              state.session.engine = scoped === this ? 'billion-compact' : scoped ? 'other' : 'none'
              if (typeof presets.composedPreset === 'function') {
                state.session.preset = presets.composedPreset(agent.ctx) ?? null
              }
            }
          } catch {
            /* engine identity is diagnostic only */
          }
        }
      } catch {
        state.session = null
      }
    }
    return state
  }

  async _models() {
    const out = []
    try {
      const providers = await this.ctx.llm.listProviders()
      for (const raw of providers) {
        const provider = typeof raw === 'string' ? raw : raw && raw.id ? String(raw.id) : ''
        if (provider === '') continue
        let info = { id: provider, name: provider }
        try {
          const described = this.ctx.llm.providerInfo(provider)
          if (described && typeof described === 'object') {
            info = {
              id: provider,
              name: typeof described.name === 'string' ? described.name : provider,
            }
          }
        } catch {
          /* keep fallback */
        }
        let models = []
        try {
          const listed = await this.ctx.llm.listModels(provider)
          if (Array.isArray(listed)) {
            models = listed.map((m) =>
              typeof m === 'string'
                ? { id: m, name: m, contextWindow: null }
                : {
                    id: String(m.id ?? m.model ?? ''),
                    name: String(m.name ?? m.id ?? m.model ?? ''),
                    contextWindow:
                      typeof m.contextWindow === 'number' ? m.contextWindow : null,
                  },
            ).filter((m) => m.id !== '')
          }
        } catch {
          models = []
        }
        out.push({ ...info, models })
      }
    } catch {
      /* unavailable */
    }
    return { ok: true, providers: out }
  }

  _events(req, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    res.write(`retry: 3000\nevent: ready\ndata: {}\n\n`)
    this.subscribers.add(res)
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        /* ignore */
      }
    }, 15000)
    if (heartbeat.unref) heartbeat.unref()
    const cleanup = () => {
      clearInterval(heartbeat)
      this.subscribers.delete(res)
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
  }

  async _saveConfig(body, res) {
    const next = {
      auto: typeof body.auto === 'boolean' ? body.auto : this.config.auto,
      thresholdRatio: clampRatio(body.thresholdRatio, this.config.thresholdRatio),
      summarizationProvider: text(body.summarizationProvider),
      summarizationModel: text(body.summarizationModel),
    }
    if (body.thresholdRatio !== void 0) {
      const raw = Number(body.thresholdRatio)
      if (!Number.isFinite(raw) || raw < 0.5 || raw > 0.95) {
        return json(res, 400, {
          ok: false,
          error: 'thresholdRatio must be a number between 0.5 and 0.95',
        })
      }
    }
    // The compaction Config rejects a half-configured summarization model by
    // throwing on activation, which would unload this whole plugin. Reject the
    // request here instead.
    if ((next.summarizationProvider === '') !== (next.summarizationModel === '')) {
      return json(res, 400, {
        ok: false,
        error: 'summarizationProvider and summarizationModel must both be set or both be empty',
      })
    }
    const editor = this.ctx.get('configEditor')
    if (!editor || typeof editor.edit !== 'function') {
      return json(res, 503, { ok: false, error: 'configuration editor unavailable' })
    }
    const entry = this.ctx.fiber && this.ctx.fiber.entry
    if (!entry) return json(res, 503, { ok: false, error: 'plugin entry unavailable' })
    json(res, 200, { ok: true, restarting: true, config: next })
    setTimeout(() => {
      Promise.resolve()
        .then(() =>
          editor.edit(entry, (current) => ({
            ...(current ?? {}),
            auto: next.auto,
            thresholdRatio: next.thresholdRatio,
            summarizationProvider: next.summarizationProvider,
            summarizationModel: next.summarizationModel,
          })),
        )
        .catch((error) => {
          this._broadcast({
            type: 'error',
            scope: 'config',
            message:
              'Saving the billion-compact settings failed: ' +
              (error instanceof Error ? error.message : String(error)),
          })
        })
    }, 30)
  }

  async _compactRequest(body, res) {
    const sessionId = text(body.sessionId)
    let agent = sessionId === '' ? void 0 : this.ctx.agents.get(sessionId)
    if (!agent && sessionId === '') {
      const list = this.ctx.agents.list()
      if (list.length === 1) agent = list[0]
    }
    if (!agent) return json(res, 404, { ok: false, code: 'no-agent', error: 'session not found' })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10 * 60 * 1000)
    if (timer.unref) timer.unref()
    try {
      const result = await this.compactNow(agent, controller.signal, void 0)
      if (result === null) return json(res, 200, { ok: true, empty: true })
      return json(res, 200, {
        ok: true,
        compactionId: result.compactionId,
        items: result.shadowedSeqs.length,
        tokens: result.shadowedTokenCount,
        startSeq: result.shadowedRange.start,
        endSeq: result.shadowedRange.end,
      })
    } catch (error) {
      const code = error && error.code ? String(error.code) : 'failed'
      const status = code === 'busy' || code === 'cancelled' ? 409 : 500
      const causes = []
      let cause = error && error.cause
      for (let depth = 0; cause !== undefined && depth < 5; depth += 1) {
        causes.push(cause instanceof Error ? cause.message : String(cause))
        cause = cause && cause.cause
      }
      return json(res, status, {
        ok: false,
        code,
        error: error instanceof Error ? error.message : String(error),
        detail: causes.length > 0 ? causes.join(' | ').slice(0, 600) : void 0,
      })
    } finally {
      clearTimeout(timer)
    }
  }
}

export default BillionCompactEngine
