/*
 * billion-compact — browser half.
 *
 * Registers:
 *   - conversation.session.header.utilities : manual compact icon button
 *   - settings.section                      : full settings page
 *   - plugins.bundle.config                 : same page on the bundle detail card
 *   - shell.overlay                         : bottom-right toast host
 * and keeps one SSE connection to /billion-compact/events for auto-compaction
 * notifications.
 *
 * Plain browser lazy module: React from the loader, no JSX, no imports.
 */

window.__ModuleLoader__.load({
  id: 'billion-compact',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    /** Host routes owned by index.js (same origin, no auth). */
    const API = '/billion-compact'
    /** Toast auto-dismiss window. */
    const TOAST_TTL = 10000

    // =====================================================================
    // Locale
    // =====================================================================

    const ZH = {
      'button.label': '压缩上下文',
      'button.title': '压缩当前会话的历史上下文',
      'button.busy': '正在压缩…',

      'settings.title': 'Billion Compact 上下文压缩',
      'settings.intro': '按上下文占用比例自动压缩历史消息，也可以随时手动压缩当前会话。',
      'settings.refresh': '刷新',
      'settings.loading': '加载中…',
      'settings.empty': '暂无可显示的配置',
      'settings.noModel': '适配器未上报任何模型，请直接填写提供方与模型 ID。',
      'settings.currentUsage': '当前上下文 {tokens} / {window} tokens（{ratio}%）',
      'settings.currentUsageNone': '当前上下文 —',
      'settings.sessionUnavailable': '未提供会话信息时无法显示占用。',

      'settings.autoTitle': '自动压缩',
      'settings.autoHint': '开启后，当上下文占用超过阈值时自动压缩历史。',
      'settings.on': '已开启',
      'settings.off': '已关闭',

      'settings.thresholdTitle': '触发阈值',
      'settings.thresholdHint': '当上下文占用超过所检测模型上下文窗口的该比例时触发自动压缩（默认 90%）。',
      'settings.thresholdValue': '阈值 {value}%',

      'settings.modelTitle': '压缩模型',
      'settings.modelHint': '自动压缩时用于生成摘要的模型。',
      'settings.modelCurrent': '使用当前主模型',
      'settings.modelCustom': '指定模型',
      'settings.providerLabel': '提供方',
      'settings.modelLabel': '模型',
      'settings.selectPlaceholder': '请选择…',
      'settings.pairRequired': '请同时选择提供方和模型，或改为使用主模型。',
      'settings.modelWindow': '上下文窗口 {window} tokens',
      'settings.modelNoWindow': '上下文窗口未知',
      'settings.modelSelectedNone': '未选择模型',

      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.saved': '已保存，插件正在重新加载…',
      'settings.failed': '保存失败',
      'settings.restore': '恢复默认',
      'settings.restored': '已恢复默认值（尚未保存）',
      'settings.retry': '重试',
      'settings.errorBanner': '无法读取插件状态：{message}',
      'settings.restartHint': '保存后插件会重启，约 1 秒后自动刷新状态。',

      'settings.technicalTitle': '生效值',
      'settings.technicalHint': '以下为插件当前实际生效的配置。',
      'settings.techAuto': '自动压缩',
      'settings.techThreshold': '阈值',
      'settings.techHeadroom': '预留 tokens',
      'settings.techMaxTokens': '摘要输出上限 tokens',
      'settings.techRetain': '保留比例',
      'settings.techModel': '摘要模型',

      'settings.summary': '{mode} · {threshold}% · {model}',
      'settings.summaryAuto': '自动压缩',
      'settings.summaryManual': '手动压缩',
      'settings.summaryPrimary': '主模型',

      'toast.titleManual': '上下文压缩完成',
      'toast.titleAuto': '自动压缩完成',
      'toast.body': '已压缩 {items} 条历史记录，节省约 {tokens} tokens',
      'toast.emptyTitle': '无需压缩',
      'toast.empty': '暂无可压缩的历史',
      'toast.errorTitle': '压缩失败',
      'toast.close': '关闭通知',
      'toast.meta': '会话 {session} · {time}',
      'toast.metaSessionOnly': '会话 {session}',
      'toast.rescueTitle': '历史过大，已自动瘦身',
      'toast.rescueStart': '请求体超出模型窗口，正在压缩历史后重试…',
      'toast.rescueBody': '已压缩 {items} 条历史记录（约 {tokens} tokens），正在重试本次请求',
      'toast.rescueFailed': '自动瘦身失败',
      'toast.deletedTitle': '已删除对话',
      'toast.deletedBody': '已删除第 {turn} 轮对话及其失败记录',

      'delete.label': '删除这一轮对话',
      'delete.busy': '正在删除…',
      'delete.failed': '删除失败',
      'delete.notFound': '该轮对话已不存在',

      'error.generic': '压缩失败，请稍后重试',
      'error.noSession': '未找到可用会话',
      'error.busy': '该会话正在处理中，请稍后重试',
      'error.cancelled': '压缩已取消',
      'error.changed': '会话内容已变化，请重试',
      'error.summary': '生成摘要失败',
      'error.commit': '写入压缩结果失败',
      'error.persistence': '保存压缩状态失败',
      'error.network': '网络请求失败，请检查连接',
    }

    const EN = {
      'button.label': 'Compact context',
      'button.title': 'Compact the history of this session',
      'button.busy': 'Compacting…',

      'settings.title': 'Billion Compact',
      'settings.intro': 'Compacts history automatically as context fills, and can compact the current session on demand.',
      'settings.refresh': 'Refresh',
      'settings.loading': 'Loading…',
      'settings.empty': 'Nothing to show yet',
      'settings.noModel': 'The adapter advertises no models; enter a provider and model id directly.',
      'settings.currentUsage': 'Current context {tokens} / {window} tokens ({ratio}%)',
      'settings.currentUsageNone': 'Current context —',
      'settings.sessionUnavailable': 'Usage cannot be shown without a session id.',

      'settings.autoTitle': 'Automatic compaction',
      'settings.autoHint': 'Compact history automatically once context usage passes the threshold.',
      'settings.on': 'On',
      'settings.off': 'Off',

      'settings.thresholdTitle': 'Trigger threshold',
      'settings.thresholdHint': 'Auto-compaction triggers when context usage exceeds this share of the detected model context window (default 90%).',
      'settings.thresholdValue': 'Threshold {value}%',

      'settings.modelTitle': 'Compaction model',
      'settings.modelHint': 'Model used to write summaries during automatic compaction.',
      'settings.modelCurrent': 'Use the current primary model',
      'settings.modelCustom': 'Specify a model',
      'settings.providerLabel': 'Provider',
      'settings.modelLabel': 'Model',
      'settings.selectPlaceholder': 'Select…',
      'settings.pairRequired': 'Choose both a provider and a model, or use the primary model.',
      'settings.modelWindow': 'Context window {window} tokens',
      'settings.modelNoWindow': 'Context window unknown',
      'settings.modelSelectedNone': 'No model selected',

      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.saved': 'Saved. The plugin is reloading…',
      'settings.failed': 'Save failed',
      'settings.restore': 'Restore defaults',
      'settings.restored': 'Defaults restored (not saved yet)',
      'settings.retry': 'Retry',
      'settings.errorBanner': 'Could not read plugin state: {message}',
      'settings.restartHint': 'Saving restarts the plugin; the state refreshes after about one second.',

      'settings.technicalTitle': 'Effective values',
      'settings.technicalHint': 'Values the plugin is currently running with.',
      'settings.techAuto': 'Automatic',
      'settings.techThreshold': 'Threshold',
      'settings.techHeadroom': 'Headroom tokens',
      'settings.techMaxTokens': 'Summary max tokens',
      'settings.techRetain': 'Retain ratio',
      'settings.techModel': 'Summary model',

      'settings.summary': '{mode} · {threshold}% · {model}',
      'settings.summaryAuto': 'Auto-compact',
      'settings.summaryManual': 'Manual compact',
      'settings.summaryPrimary': 'primary model',

      'toast.titleManual': 'Context compaction complete',
      'toast.titleAuto': 'Automatic compaction complete',
      'toast.body': 'Compacted {items} history entries, saving about {tokens} tokens',
      'toast.emptyTitle': 'Nothing to compact',
      'toast.empty': 'This session has no history worth compacting',
      'toast.errorTitle': 'Compaction failed',
      'toast.close': 'Dismiss notification',
      'toast.meta': 'Session {session} · {time}',
      'toast.metaSessionOnly': 'Session {session}',
      'toast.rescueTitle': 'History too large, compacting to retry',
      'toast.rescueStart': 'The request body exceeded the model window. Compacting history, then retrying…',
      'toast.rescueBody': 'Compacted {items} history entries (about {tokens} tokens). Retrying this request',
      'toast.rescueFailed': 'Automatic compaction rescue failed',
      'toast.deletedTitle': 'Conversation deleted',
      'toast.deletedBody': 'Deleted turn {turn} together with its failure record',

      'delete.label': 'Delete this turn',
      'delete.busy': 'Deleting…',
      'delete.failed': 'Delete failed',
      'delete.notFound': 'That turn no longer exists',

      'error.generic': 'Compaction failed. Try again later.',
      'error.noSession': 'No session available',
      'error.busy': 'The session is busy; try again shortly',
      'error.cancelled': 'Compaction was cancelled',
      'error.changed': 'The session changed; try again',
      'error.summary': 'Summary generation failed',
      'error.commit': 'Could not apply the compaction',
      'error.persistence': 'Could not persist the compaction state',
      'error.network': 'Network request failed. Check the connection.',
    }

    /** Translator installed by apply(); the loader renders only after that. */
    let t = (key) => key

    /** Translate with `{name}` interpolation, never throwing into render. */
    function tr(key, params) {
      let out = key
      try {
        out = params === undefined ? t(key) : t(key, params)
      } catch (e) {
        out = key
      }
      return typeof out === 'string' ? out : String(out)
    }

    // =====================================================================
    // Small helpers
    // =====================================================================

    function isFiniteNumber(value) {
      return typeof value === 'number' && isFinite(value)
    }

    function clampInt(value, min, max) {
      let n = isFiniteNumber(value) ? Math.round(value) : min
      if (n < min) n = min
      if (n > max) n = max
      return n
    }

    function formatInt(value) {
      const n = isFiniteNumber(value) ? value : Number(value)
      if (!isFinite(n)) return '—'
      return Math.round(n).toLocaleString()
    }

    /** Ratio 0.0961 -> "9.6" (percent number, no sign). */
    function ratioPercent(ratio) {
      if (!isFinite(ratio)) return '—'
      return String(Math.round(ratio * 1000) / 10)
    }

    /** Slot session id may arrive as a string, a branded object, or not at all. */
    function pickSessionId(props) {
      if (!props || typeof props !== 'object') return ''
      const candidates = [
        props.sessionId,
        props.session && props.session.id,
        props.activeSessionId,
        props.selectedSessionId,
      ]
      for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i]
        if (typeof candidate === 'string' && candidate !== '') return candidate
        if (typeof candidate === 'number' && isFinite(candidate)) return String(candidate)
        if (candidate && typeof candidate === 'object' && typeof candidate.id === 'string' && candidate.id !== '') {
          return candidate.id
        }
      }
      return ''
    }

    async function apiGet(path) {
      try {
        const res = await fetch(API + path, { credentials: 'same-origin', cache: 'no-store' })
        let data = null
        try {
          data = await res.json()
        } catch (e) {
          data = null
        }
        return { ok: res.ok, status: res.status, data: data, error: '' }
      } catch (e) {
        return { ok: false, status: 0, data: null, error: e && e.message ? String(e.message) : 'network error' }
      }
    }

    async function apiPost(path, body) {
      try {
        const res = await fetch(API + path, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body || {}),
        })
        let data = null
        try {
          data = await res.json()
        } catch (e) {
          data = null
        }
        return { ok: res.ok, status: res.status, data: data, error: '' }
      } catch (e) {
        return { ok: false, status: 0, data: null, error: e && e.message ? String(e.message) : 'network error' }
      }
    }

    const ERROR_CODE_KEYS = {
      'no-agent': 'error.noSession',
      'no-session': 'error.noSession',
      'no session': 'error.noSession',
      busy: 'error.busy',
      cancelled: 'error.cancelled',
      canceled: 'error.cancelled',
      changed: 'error.changed',
      summary: 'error.summary',
      commit: 'error.commit',
      persistence: 'error.persistence',
      network: 'error.network',
    }

    function describeError(code, fallback) {
      const key = code === undefined || code === null ? '' : ERROR_CODE_KEYS[String(code)]
      if (key) return tr(key)
      if (fallback !== undefined && fallback !== null && String(fallback).trim() !== '') return String(fallback)
      return tr('error.generic')
    }

    function metaFor(sessionId, at) {
      const sid = sessionId === undefined || sessionId === null ? '' : String(sessionId)
      if (sid === '') return ''
      const short = sid.length > 14 ? sid.slice(0, 8) + '…' + sid.slice(-4) : sid
      let time = ''
      try {
        const date = new Date(isFiniteNumber(at) ? at : Date.now())
        time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      } catch (e) {
        time = ''
      }
      return time === ''
        ? tr('toast.metaSessionOnly', { session: short })
        : tr('toast.meta', { session: short, time: time })
    }

    // =====================================================================
    // Toast store (module level; a short stack, each card owns its TTL)
    // =====================================================================

    const MAX_TOASTS = 3

    const toastStore = (function createToastStore() {
      let current = []
      let sequence = 0
      const listeners = new Set()

      function emit() {
        listeners.forEach((listener) => {
          try {
            listener()
          } catch (e) {
            /* a broken subscriber must not break the store */
          }
        })
      }

      function getSnapshot() {
        return current
      }

      function subscribe(listener) {
        if (typeof listener !== 'function') return function noop() {}
        listeners.add(listener)
        return function unsubscribe() {
          listeners.delete(listener)
        }
      }

      function show(payload) {
        const input = payload && typeof payload === 'object' ? payload : {}
        const kind = input.kind === 'error' ? 'error' : (input.kind === 'info' ? 'info' : 'success')
        sequence += 1
        const toast = {
          id: sequence,
          kind: kind,
          title: input.title === undefined || input.title === null ? '' : String(input.title),
          body: input.body === undefined || input.body === null ? '' : String(input.body),
          meta: input.meta === undefined || input.meta === null ? '' : String(input.meta),
        }
        current = current.concat([toast]).slice(-MAX_TOASTS)
        emit()
      }

      function dismiss(id) {
        if (id === undefined || id === null) {
          if (current.length === 0) return
          current = []
        } else {
          const next = current.filter(function (toast) {
            return toast.id !== id
          })
          if (next.length === current.length) return
          current = next
        }
        emit()
      }

      return { getSnapshot: getSnapshot, subscribe: subscribe, show: show, dismiss: dismiss }
    })()

    /** Manual compaction ids already toasted by the button (SSE dedupe). */
    const handledCompactionIds = new Set()
    /** True between a button click and its response settling. */
    let manualCompactionInFlight = false

    function rememberCompactionId(id) {
      if (!id) return
      handledCompactionIds.add(String(id))
      if (handledCompactionIds.size > 128) handledCompactionIds.clear()
    }

    function isHandledCompactionId(id) {
      return Boolean(id) && handledCompactionIds.has(String(id))
    }

    function showCompactionToast(payload) {
      const input = payload && typeof payload === 'object' ? payload : {}
      const automatic = input.trigger === 'pressure' || input.trigger === 'context-overflow'
      toastStore.show({
        kind: 'success',
        title: automatic ? tr('toast.titleAuto') : tr('toast.titleManual'),
        body: tr('toast.body', { items: formatInt(input.items), tokens: formatInt(input.tokens) }),
        meta: metaFor(input.sessionId, input.at),
      })
    }

    function showEmptyToast() {
      toastStore.show({ kind: 'info', title: tr('toast.emptyTitle'), body: tr('toast.empty') })
    }

    function showErrorToast(message) {
      toastStore.show({
        kind: 'error',
        title: tr('toast.errorTitle'),
        body: message !== undefined && message !== null && String(message).trim() !== ''
          ? String(message)
          : tr('error.generic'),
      })
    }

    /** One SSE payload -> one toast, with manual-click dedupe. */
    function handleHostEvent(event) {
      const raw = event && event.data
      if (typeof raw !== 'string' || raw === '') return
      let payload = null
      try {
        payload = JSON.parse(raw)
      } catch (e) {
        return
      }
      if (!payload || typeof payload !== 'object') return

      if (payload.type === 'compaction') {
        const id = payload.compactionId ? String(payload.compactionId) : ''
        const manual = payload.trigger === 'manual'
        if (id !== '' && isHandledCompactionId(id)) return
        if (manual && manualCompactionInFlight) {
          // The button will toast from its own response; never twice.
          rememberCompactionId(id)
          return
        }
        rememberCompactionId(id)
        showCompactionToast(payload)
        return
      }

      if (payload.type === 'rescue') {
        if (payload.phase === 'start') {
          toastStore.show({
            kind: 'info',
            title: tr('toast.rescueTitle'),
            body: tr('toast.rescueStart'),
            meta: metaFor(payload.sessionId, payload.at),
          })
        } else if (payload.phase === 'done') {
          toastStore.show({
            kind: 'success',
            title: tr('toast.rescueTitle'),
            body: tr('toast.rescueBody', {
              items: formatInt(payload.items),
              tokens: formatInt(payload.tokens),
            }),
            meta: metaFor(payload.sessionId, payload.at),
          })
        } else if (payload.phase === 'failed') {
          toastStore.show({
            kind: 'error',
            title: tr('toast.rescueFailed'),
            body:
              typeof payload.message === 'string' && payload.message.trim() !== ''
                ? payload.message
                : tr('error.generic'),
            meta: metaFor(payload.sessionId, payload.at),
          })
        }
        return
      }

      if (payload.type === 'turn-deleted') {
        const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
        const turn = Number.isSafeInteger(payload.turn) ? payload.turn : null
        if (sessionId !== '' && turn !== null) {
          const known = deletedTurnsBySession.get(sessionId)
          rememberDeletedTurn(sessionId, turn)
          // The clicking client already toasted from its own response.
          if (!known || !known.has(turn)) showDeletedToast(sessionId, turn, payload.at)
        }
        return
      }

      if (payload.type === 'error' && (payload.scope === 'auto' || payload.scope === 'config')) {
        showErrorToast(payload.message)
      }
    }

    // =====================================================================
    // Theme tokens (DSH alias tokens; every one carries a fallback)
    // =====================================================================

    const COLOR = {
      text: 'var(--dsw-alias-label-primary, inherit)',
      secondary: 'var(--dsw-alias-label-secondary, #999)',
      border: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.28))',
      surface: 'var(--dsw-alias-bg-layer-1, Canvas)',
      surfaceSoft: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))',
      surfaceHover: 'var(--dsw-alias-bg-overlay, rgba(127,127,127,0.14))',
      accent: 'var(--dsw-alias-brand-primary, #4d6bfe)',
      accentSoft:
        'color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 18%, transparent)',
      danger: 'var(--dsw-alias-state-error-primary, #e5484d)',
      warning: 'var(--dsw-alias-state-warn-primary, #d97706)',
      success: 'var(--dsw-alias-state-success-primary, #178a50)',
    }

    const CARD_STYLE = {
      border: '1px solid ' + COLOR.border,
      borderRadius: 10,
      background: COLOR.surfaceSoft,
      padding: '14px 16px',
      boxSizing: 'border-box',
    }

    const FOCUS_RING = '0 0 0 2px ' + COLOR.accent

    const FIELD_STYLE = {
      boxSizing: 'border-box',
      minWidth: 0,
      maxWidth: '100%',
      padding: '6px 8px',
      fontSize: 12.5,
      lineHeight: 1.4,
      color: COLOR.text,
      background: COLOR.surface,
      border: '1px solid ' + COLOR.border,
      borderRadius: 6,
      outline: 'none',
    }

    const PRIMARY_BUTTON_STYLE = {
      padding: '7px 14px',
      fontSize: 12.5,
      fontWeight: 500,
      border: 'none',
      borderRadius: 6,
      cursor: 'pointer',
      color: '#fff',
      background: COLOR.accent,
      opacity: 1,
    }

    const SECONDARY_BUTTON_STYLE = {
      padding: '7px 14px',
      fontSize: 12.5,
      border: '1px solid ' + COLOR.border,
      borderRadius: 6,
      cursor: 'pointer',
      color: COLOR.text,
      background: 'transparent',
    }

    const SMALL_BUTTON_STYLE = {
      padding: '3px 9px',
      fontSize: 12,
      border: '1px solid ' + COLOR.border,
      borderRadius: 6,
      cursor: 'pointer',
      color: COLOR.secondary,
      background: 'transparent',
      flex: '0 0 auto',
    }

    const SECTION_TITLE_STYLE = { margin: 0, fontSize: 13, fontWeight: 600, color: COLOR.text }
    const HINT_STYLE = { margin: 0, fontSize: 12, lineHeight: 1.55, color: COLOR.secondary }

    // =====================================================================
    // Compact icon glyph + header button
    // =====================================================================

    function compressGlyph(size, pending, pulse) {
      if (pending) {
        return h(
          'svg',
          {
            viewBox: '0 0 18 18',
            width: size,
            height: size,
            'aria-hidden': 'true',
            style: {
              display: 'block',
              opacity: pulse ? 1 : 0.45,
              transition: 'opacity 380ms ease',
            },
          },
          h(
            'circle',
            {
              cx: 9,
              cy: 9,
              r: 6,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeDasharray: '10 28',
            },
            h('animateTransform', {
              attributeName: 'transform',
              type: 'rotate',
              from: '0 9 9',
              to: '360 9 9',
              dur: '0.9s',
              repeatCount: 'indefinite',
            }),
          ),
        )
      }
      const shared = {
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }
      return h(
        'svg',
        {
          viewBox: '0 0 18 18',
          width: size,
          height: size,
          'aria-hidden': 'true',
          style: { display: 'block' },
        },
        h('path', Object.assign({ d: 'M3.6 9 H14.4' }, shared)),
        h('path', Object.assign({ d: 'M9 1.8 V4.4' }, shared)),
        h('path', Object.assign({ d: 'M6.5 3.5 L9 6 L11.5 3.5' }, shared)),
        h('path', Object.assign({ d: 'M9 16.2 V13.6' }, shared)),
        h('path', Object.assign({ d: 'M6.5 14.5 L9 12 L11.5 14.5' }, shared)),
      )
    }

    function CompactButton(props) {
      const sessionId = pickSessionId(props)
      const [pending, setPending] = React.useState(false)
      const [hovered, setHovered] = React.useState(false)
      const [focused, setFocused] = React.useState(false)
      const [pulse, setPulse] = React.useState(false)
      const pendingRef = React.useRef(false)

      // Visible "pulsing dot" feedback while the host compaction runs.
      React.useEffect(
        function () {
          if (!pending) {
            setPulse(false)
            return undefined
          }
          const timer = setInterval(function () {
            setPulse(function (value) {
              return !value
            })
          }, 520)
          return function () {
            clearInterval(timer)
          }
        },
        [pending],
      )

      const run = React.useCallback(
        function run() {
          if (pendingRef.current) return
          pendingRef.current = true
          manualCompactionInFlight = true
          setPending(true)

          const body = { sessionId: sessionId }
          const done = function () {
            manualCompactionInFlight = false
            pendingRef.current = false
            setPending(false)
          }

          apiPost('/compact', body)
            .then(function (result) {
              const data = result.data
              if (!data || typeof data !== 'object') {
                showErrorToast(result.error !== '' ? result.error : tr('error.network'))
                return
              }
              if (data.ok === true && data.empty === true) {
                showEmptyToast()
                return
              }
              if (data.ok !== true) {
                showErrorToast(describeError(data.code, data.error))
                return
              }
              if (data.compactionId) rememberCompactionId(data.compactionId)
              showCompactionToast({
                trigger: 'manual',
                items: data.items,
                tokens: data.tokens,
                sessionId: sessionId,
                at: Date.now(),
              })
            })
            .catch(function (error) {
              showErrorToast(error && error.message ? String(error.message) : tr('error.network'))
            })
            .then(done, done)
        },
        [sessionId],
      )

      const busy = pending
      const buttonStyle = {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 29,
        height: 29,
        padding: 0,
        border: 'none',
        borderRadius: 6,
        background: hovered && !busy ? COLOR.surfaceHover : 'transparent',
        color: busy ? COLOR.secondary : COLOR.text,
        cursor: busy ? 'default' : 'pointer',
        opacity: busy ? 0.65 : (hovered ? 1 : 0.92),
        boxShadow: focused ? '0 0 0 2px ' + COLOR.accentSoft : 'none',
        transition: 'background 120ms ease, opacity 120ms ease',
      }

      const label = busy ? tr('button.busy') : tr('button.label')
      const tooltip = busy ? tr('button.busy') : tr('button.title')

      return h(
        'button',
        {
          type: 'button',
          title: tooltip,
          'aria-label': label,
          'aria-busy': busy ? 'true' : undefined,
          disabled: busy,
          onClick: run,
          onMouseEnter: function () {
            setHovered(true)
          },
          onMouseLeave: function () {
            setHovered(false)
          },
          onFocus: function () {
            setFocused(true)
          },
          onBlur: function () {
            setFocused(false)
          },
          style: buttonStyle,
        },
        compressGlyph(17, busy, pulse),
      )
    }

    // =====================================================================
    // Toast overlay
    // =====================================================================

    function useToastSnapshot() {
      if (typeof React.useSyncExternalStore === 'function') {
        return React.useSyncExternalStore(toastStore.subscribe, toastStore.getSnapshot, toastStore.getSnapshot)
      }
      const [snapshot, setSnapshot] = React.useState(toastStore.getSnapshot)
      React.useEffect(function () {
        return toastStore.subscribe(function () {
          setSnapshot(toastStore.getSnapshot())
        })
      }, [])
      return snapshot
    }

    function reachableInViewport() {
      // Kept tiny on purpose: only used to decide the card's entry motion.
      return typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
    }

    function ToastCard(props) {
      const toast = props.toast
      const onDismiss = props.onDismiss
      const [visible, setVisible] = React.useState(false)
      const timerRef = React.useRef(null)
      const deadlineRef = React.useRef(0)

      function clearTimer() {
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
      }

      function armTimer(remaining) {
        clearTimer()
        const delay = typeof remaining === 'number' ? remaining : TOAST_TTL
        deadlineRef.current = Date.now() + delay
        timerRef.current = setTimeout(function () {
          timerRef.current = null
          onDismiss()
        }, delay)
      }

      function pauseTimer() {
        if (timerRef.current === null) return
        const remaining = Math.max(0, deadlineRef.current - Date.now())
        clearTimer()
        deadlineRef.current = remaining
      }

      function resumeTimer() {
        if (timerRef.current !== null) return
        armTimer(Math.max(0, deadlineRef.current))
      }

      React.useEffect(function () {
        let frame = null
        if (reachableInViewport()) {
          frame = window.requestAnimationFrame(function () {
            setVisible(true)
          })
        } else {
          setVisible(true)
        }
        armTimer()
        return function () {
          if (frame !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(frame)
          }
          clearTimer()
        }
        // Mount/unmount only: the card's key is its toast id.
      }, [])

      const isError = toast.kind === 'error'
      const cardStyle = {
        pointerEvents: 'auto',
        width: 336,
        maxWidth: 'calc(100vw - 40px)',
        boxSizing: 'border-box',
        padding: '12px 38px 12px 14px',
        position: 'relative',
        border: '1px solid ' + COLOR.border,
        borderLeft: '3px solid ' + (isError ? COLOR.danger : COLOR.accent),
        borderRadius: 10,
        background: COLOR.surface,
        color: COLOR.text,
        boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
        fontFamily: 'inherit',
        fontSize: 13,
        lineHeight: 1.5,
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(8px)',
        transition: 'opacity 160ms ease, transform 160ms ease',
      }

      const closeStyle = {
        position: 'absolute',
        top: 6,
        right: 6,
        width: 24,
        height: 24,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        border: 'none',
        borderRadius: 5,
        background: 'transparent',
        color: COLOR.secondary,
        fontSize: 15,
        lineHeight: 1,
        cursor: 'pointer',
      }

      return h(
        'div',
        {
          role: isError ? 'alert' : 'status',
          'aria-live': 'polite',
          'aria-atomic': 'true',
          style: cardStyle,
          onMouseEnter: pauseTimer,
          onMouseLeave: resumeTimer,
          onFocus: pauseTimer,
          onBlur: resumeTimer,
        },
        h(
          'div',
          {
            style: {
              fontSize: 12.5,
              fontWeight: 600,
              color: isError ? COLOR.danger : COLOR.text,
              marginBottom: 4,
            },
          },
          toast.title,
        ),
        toast.body
          ? h('div', { style: { fontSize: 12.5, color: COLOR.text, wordBreak: 'break-word' } }, toast.body)
          : null,
        toast.meta ? h('div', { style: { marginTop: 6, fontSize: 11.5, color: COLOR.secondary } }, toast.meta) : null,
        h(
          'button',
          {
            type: 'button',
            'aria-label': tr('toast.close'),
            title: tr('toast.close'),
            onClick: onDismiss,
            style: closeStyle,
          },
          '×',
        ),
      )
    }

    function ToastOverlay() {
      const toasts = useToastSnapshot()
      const wrapperStyle = {
        position: 'fixed',
        right: 20,
        bottom: 20,
        zIndex: 2147483000,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 8,
        pointerEvents: 'none',
      }
      return h(
        'div',
        { style: wrapperStyle },
        toasts.map(function (toast) {
          return h(ToastCard, {
            key: toast.id,
            toast: toast,
            onDismiss: function () {
              toastStore.dismiss(toast.id)
            },
          })
        }),
      )
    }

    // =====================================================================
    // Settings form model
    // =====================================================================

    function defaultForm() {
      return { auto: true, threshold: 90, mode: 'current', provider: '', model: '' }
    }

    function formFromConfig(config) {
      const cfg = config && typeof config === 'object' ? config : {}
      const ratio = isFiniteNumber(cfg.thresholdRatio) ? cfg.thresholdRatio : 0.9
      const provider = typeof cfg.summarizationProvider === 'string' ? cfg.summarizationProvider : ''
      const model = typeof cfg.summarizationModel === 'string' ? cfg.summarizationModel : ''
      return {
        auto: cfg.auto !== false,
        threshold: clampInt(ratio * 100, 50, 95),
        mode: provider !== '' || model !== '' ? 'custom' : 'current',
        provider: provider,
        model: model,
      }
    }

    function findProvider(providers, id) {
      if (!Array.isArray(providers) || typeof id !== 'string' || id === '') return null
      for (let i = 0; i < providers.length; i += 1) {
        const provider = providers[i]
        if (provider && provider.id === id) return provider
      }
      return null
    }

    function providerModels(provider) {
      if (!provider || !Array.isArray(provider.models)) return []
      return provider.models.filter(function (model) {
        return model && typeof model.id === 'string'
      })
    }

    // =====================================================================
    // Settings page (shared by settings.section and plugins.bundle.config)
    // =====================================================================

    function SettingsPage(props) {
      const ownerProps = props && typeof props === 'object' ? props : {}
      const view = ownerProps.view === 'summary' ? 'summary' : 'page'
      const sessionId = pickSessionId(ownerProps)

      const [host, setHost] = React.useState(null)
      const [providers, setProviders] = React.useState([])
      const [form, setForm] = React.useState(defaultForm)
      const [loading, setLoading] = React.useState(true)
      const [loadError, setLoadError] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [saveError, setSaveError] = React.useState('')
      const [saved, setSaved] = React.useState(false)
      const [restored, setRestored] = React.useState(false)
      const [reloadKey, setReloadKey] = React.useState(0)
      const [switchFocused, setSwitchFocused] = React.useState(false)

      const radioNameRef = React.useRef('')
      if (radioNameRef.current === '') {
        radioNameRef.current = 'billion-compact-mode-' + Math.random().toString(36).slice(2, 8)
      }

      const aliveRef = React.useRef(true)
      const requestSeqRef = React.useRef(0)
      const reloadTimerRef = React.useRef(null)
      const savedTimerRef = React.useRef(null)
      const restoredTimerRef = React.useRef(null)

      React.useEffect(function () {
        aliveRef.current = true
        return function () {
          aliveRef.current = false
          if (reloadTimerRef.current !== null) clearTimeout(reloadTimerRef.current)
          if (savedTimerRef.current !== null) clearTimeout(savedTimerRef.current)
          if (restoredTimerRef.current !== null) clearTimeout(restoredTimerRef.current)
        }
      }, [])

      function loadPage() {
        const token = requestSeqRef.current + 1
        requestSeqRef.current = token
        setLoading(true)
        setLoadError('')
        const statePath = sessionId === '' ? '/state' : '/state?sessionId=' + encodeURIComponent(sessionId)
        Promise.all([apiGet(statePath), apiGet('/models')])
          .then(function (results) {
            if (!aliveRef.current || token !== requestSeqRef.current) return
            const stateResult = results[0]
            const modelsResult = results[1]
            if (!stateResult.ok || !stateResult.data || stateResult.data.ok !== true) {
              setLoading(false)
              const detail = stateResult.error !== ''
                ? stateResult.error
                : (stateResult.data && stateResult.data.error ? String(stateResult.data.error) : 'HTTP ' + stateResult.status)
              setLoadError(detail)
              return
            }
            setHost(stateResult.data)
            setForm(formFromConfig(stateResult.data.config))
            const list = modelsResult && modelsResult.ok && modelsResult.data && Array.isArray(modelsResult.data.providers)
              ? modelsResult.data.providers
              : []
            setProviders(list.filter(function (provider) {
              return provider && typeof provider.id === 'string'
            }))
            setLoading(false)
          })
          .catch(function (error) {
            if (!aliveRef.current || token !== requestSeqRef.current) return
            setLoading(false)
            setLoadError(error && error.message ? String(error.message) : tr('error.network'))
          })
      }

      React.useEffect(function () {
        loadPage()
        // Reload on explicit refresh and when the host page's session changes.
      }, [reloadKey, sessionId])

      function requestReload() {
        setReloadKey(function (value) {
          return value + 1
        })
      }

      function saveConfig() {
        if (saving) return
        if (form.mode === 'custom' && (form.provider === '' || form.model === '')) {
          setSaveError(tr('settings.pairRequired'))
          return
        }
        setSaving(true)
        setSaveError('')
        setSaved(false)
        setRestored(false)
        const payload = {
          auto: form.auto === true,
          thresholdRatio: clampInt(form.threshold, 50, 95) / 100,
          summarizationProvider: form.mode === 'custom' ? form.provider : '',
          summarizationModel: form.mode === 'custom' ? form.model : '',
        }
        apiPost('/config', payload)
          .then(function (result) {
            if (!aliveRef.current) return
            if (!result.data || result.data.ok !== true) {
              setSaving(false)
              const detail = result.data && result.data.error ? String(result.data.error) : (result.error || tr('error.network'))
              setSaveError(detail)
              return
            }
            setSaving(false)
            setSaved(true)
            if (savedTimerRef.current !== null) clearTimeout(savedTimerRef.current)
            savedTimerRef.current = setTimeout(function () {
              if (aliveRef.current) setSaved(false)
            }, 8000)
            if (reloadTimerRef.current !== null) clearTimeout(reloadTimerRef.current)
            reloadTimerRef.current = setTimeout(function () {
              if (aliveRef.current) requestReload()
            }, 1500)
          })
          .catch(function (error) {
            if (!aliveRef.current) return
            setSaving(false)
            setSaveError(error && error.message ? String(error.message) : tr('error.network'))
          })
      }

      function restoreDefaults() {
        setForm({ auto: true, threshold: 90, mode: 'current', provider: '', model: '' })
        setSaveError('')
        setRestored(true)
        if (restoredTimerRef.current !== null) clearTimeout(restoredTimerRef.current)
        restoredTimerRef.current = setTimeout(function () {
          if (aliveRef.current) setRestored(false)
        }, 4000)
      }

      function updateForm(patch) {
        setForm(function (current) {
          return Object.assign({}, current, patch)
        })
      }

      // -- summary view (bundle config card one-liner) ---------------------
      if (view === 'summary') {
        const config = host && host.config ? host.config : null
        if (!config) {
          return h('span', { style: { fontSize: 12, color: COLOR.secondary } }, loading ? tr('settings.loading') : tr('settings.empty'))
        }
        const summaryForm = formFromConfig(config)
        const mode = summaryForm.auto ? tr('settings.summaryAuto') : tr('settings.summaryManual')
        const modelLabel = summaryForm.mode === 'custom'
          ? (summaryForm.provider || '—') + (summaryForm.model ? ' / ' + summaryForm.model : '')
          : tr('settings.summaryPrimary')
        return h(
          'span',
          { style: { fontSize: 12, color: COLOR.text } },
          tr('settings.summary', { mode: mode, threshold: String(summaryForm.threshold), model: modelLabel }),
        )
      }

      // -- page view -------------------------------------------------------
      const effectiveConfig = host && host.config ? host.config : null
      const session = host && host.session ? host.session : null

      let usageText = tr('settings.currentUsageNone')
      if (session && isFiniteNumber(session.tokens) && isFiniteNumber(session.contextWindow) && session.contextWindow > 0) {
        const ratio = isFiniteNumber(session.ratio) ? session.ratio : session.tokens / session.contextWindow
        usageText = tr('settings.currentUsage', {
          tokens: formatInt(session.tokens),
          window: formatInt(session.contextWindow),
          ratio: ratioPercent(ratio),
        })
      }

      const selectedProvider = form.mode === 'custom' ? findProvider(providers, form.provider) : null
      const models = providerModels(selectedProvider)
      const selectedModel = models.filter(function (model) {
        return model.id === form.model
      })[0] || null
      const fallbackToText = providers.length === 0

      const header = h(
        'div',
        { style: { display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' } },
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 260px', minWidth: 0 } },
          h('h2', { style: { margin: 0, fontSize: 15.5, fontWeight: 600, color: COLOR.text } }, tr('settings.title')),
          h('p', { style: HINT_STYLE }, tr('settings.intro')),
        ),
        h(
          'button',
          { type: 'button', onClick: requestReload, disabled: loading, style: SMALL_BUTTON_STYLE },
          loading ? tr('settings.loading') : tr('settings.refresh'),
        ),
      )

      const errorBanner = loadError !== ''
        ? h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                padding: '9px 12px',
                borderRadius: 8,
                border: '1px solid ' + COLOR.border,
                borderLeft: '3px solid ' + COLOR.danger,
                background: COLOR.surfaceSoft,
                fontSize: 12,
                color: COLOR.text,
              },
            },
            h('span', { style: { flex: '1 1 220px', minWidth: 0 } }, tr('settings.errorBanner', { message: loadError })),
            h(
              'button',
              { type: 'button', onClick: requestReload, style: SMALL_BUTTON_STYLE },
              tr('settings.retry'),
            ),
          )
        : null

      const statusCard = session
        ? h(
            'div',
            { style: Object.assign({}, CARD_STYLE, { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }) },
            h(
              'div',
              { style: { flex: '1 1 200px', minWidth: 0, fontSize: 12.5, color: COLOR.secondary, lineHeight: 1.5 } },
              usageText,
            ),
          )
        : null

      const autoSection = h(
        'section',
        { style: Object.assign({}, CARD_STYLE, { display: 'flex', flexDirection: 'column', gap: 9 }) },
        h('h3', { style: SECTION_TITLE_STYLE }, tr('settings.autoTitle')),
        h('p', { style: HINT_STYLE }, tr('settings.autoHint')),
        h(
          'label',
          { style: { display: 'inline-flex', alignItems: 'center', gap: 10, cursor: 'pointer', userSelect: 'none' } },
          h('input', {
            type: 'checkbox',
            checked: form.auto === true,
            onChange: function (event) {
              updateForm({ auto: event.target.checked === true })
            },
            onFocus: function () {
              setSwitchFocused(true)
            },
            onBlur: function () {
              setSwitchFocused(false)
            },
            style: {
              position: 'absolute',
              width: 1,
              height: 1,
              opacity: 0,
              pointerEvents: 'none',
            },
          }),
          h(
            'span',
            {
              'aria-hidden': 'true',
              style: {
                position: 'relative',
                display: 'inline-block',
                width: 38,
                height: 21,
                flex: '0 0 auto',
                borderRadius: 11,
                background: form.auto ? COLOR.accent : COLOR.border,
                transition: 'background 140ms ease',
                boxShadow: switchFocused ? '0 0 0 2px ' + COLOR.accentSoft : 'none',
              },
            },
            h('span', {
              style: {
                position: 'absolute',
                top: 2,
                left: form.auto ? 19 : 2,
                width: 17,
                height: 17,
                borderRadius: '50%',
                background: '#fff',
                boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
                transition: 'left 140ms ease',
              },
            }),
          ),
          h('span', { style: { fontSize: 12.5, color: COLOR.text } }, form.auto ? tr('settings.on') : tr('settings.off')),
        ),
      )

      const thresholdSection = h(
        'section',
        { style: Object.assign({}, CARD_STYLE, { display: 'flex', flexDirection: 'column', gap: 9 }) },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 } },
          h('h3', { style: SECTION_TITLE_STYLE }, tr('settings.thresholdTitle')),
          h(
            'span',
            { style: { fontSize: 12.5, fontWeight: 600, color: COLOR.accent, fontVariantNumeric: 'tabular-nums' } },
            tr('settings.thresholdValue', { value: form.threshold }),
          ),
        ),
        h('input', {
          type: 'range',
          min: 50,
          max: 95,
          step: 1,
          value: form.threshold,
          'aria-label': tr('settings.thresholdTitle'),
          onChange: function (event) {
            updateForm({ threshold: clampInt(Number(event.target.value), 50, 95) })
          },
          style: { width: '100%', maxWidth: 360, accentColor: COLOR.accent, cursor: 'pointer' },
        }),
        h('p', { style: HINT_STYLE }, tr('settings.thresholdHint')),
      )

      const radioRow = function radioRow(checked, labelText, onSelect) {
        return h(
          'label',
          { style: { display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: 12.5, color: COLOR.text } },
          h('input', {
            type: 'radio',
            name: radioNameRef.current,
            checked: checked,
            onChange: onSelect,
            style: { margin: '2px 0 0', accentColor: COLOR.accent, cursor: 'pointer' },
          }),
          h('span', null, labelText),
        )
      }

      const modelInputs = []

      if (form.mode === 'custom') {
        if (fallbackToText) {
          modelInputs.push(
            h('p', { key: 'nohint', style: HINT_STYLE }, tr('settings.noModel')),
            h(
              'div',
              { key: 'provider-text', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('span', { style: { fontSize: 11.5, color: COLOR.secondary } }, tr('settings.providerLabel')),
              h('input', {
                type: 'text',
                value: form.provider,
                placeholder: tr('settings.providerLabel'),
                onChange: function (event) {
                  updateForm({ provider: event.target.value })
                },
                style: Object.assign({}, FIELD_STYLE, { width: '100%', maxWidth: 320 }),
              }),
            ),
            h(
              'div',
              { key: 'model-text', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('span', { style: { fontSize: 11.5, color: COLOR.secondary } }, tr('settings.modelLabel')),
              h('input', {
                type: 'text',
                value: form.model,
                placeholder: tr('settings.modelLabel'),
                onChange: function (event) {
                  updateForm({ model: event.target.value })
                },
                style: Object.assign({}, FIELD_STYLE, { width: '100%', maxWidth: 320 }),
              }),
            ),
          )
        } else {
          modelInputs.push(
            h(
              'div',
              { key: 'provider-select', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('span', { style: { fontSize: 11.5, color: COLOR.secondary } }, tr('settings.providerLabel')),
              h(
                'select',
                {
                  value: form.provider,
                  'aria-label': tr('settings.providerLabel'),
                  onChange: function (event) {
                    const nextProvider = findProvider(providers, event.target.value)
                    const nextModels = providerModels(nextProvider)
                    updateForm({
                      provider: event.target.value,
                      model: nextModels.length > 0 ? nextModels[0].id : '',
                    })
                  },
                  style: Object.assign({}, FIELD_STYLE, { width: '100%', maxWidth: 320, cursor: 'pointer' }),
                },
                h('option', { value: '' }, tr('settings.selectPlaceholder')),
                providers.map(function (provider) {
                  return h(
                    'option',
                    { key: provider.id, value: provider.id },
                    typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id,
                  )
                }),
              ),
            ),
          )

          modelInputs.push(
            h(
              'div',
              { key: 'model-picker', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('span', { style: { fontSize: 11.5, color: COLOR.secondary } }, tr('settings.modelLabel')),
              models.length > 0
                ? h(
                    'select',
                    {
                      value: form.model,
                      'aria-label': tr('settings.modelLabel'),
                      onChange: function (event) {
                        updateForm({ model: event.target.value })
                      },
                      style: Object.assign({}, FIELD_STYLE, { width: '100%', maxWidth: 320, cursor: 'pointer' }),
                    },
                    h('option', { value: '' }, tr('settings.selectPlaceholder')),
                    models.map(function (model) {
                      return h(
                        'option',
                        { key: model.id, value: model.id },
                        typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
                      )
                    }),
                  )
                : h('input', {
                    type: 'text',
                    value: form.model,
                    placeholder: tr('settings.modelLabel'),
                    'aria-label': tr('settings.modelLabel'),
                    onChange: function (event) {
                      updateForm({ model: event.target.value })
                    },
                    style: Object.assign({}, FIELD_STYLE, { width: '100%', maxWidth: 320 }),
                  }),
              h(
                'span',
                { style: { fontSize: 11.5, color: COLOR.secondary } },
                selectedModel && isFiniteNumber(selectedModel.contextWindow)
                  ? tr('settings.modelWindow', { window: formatInt(selectedModel.contextWindow) })
                  : (selectedModel ? tr('settings.modelNoWindow') : tr('settings.modelSelectedNone')),
              ),
            ),
          )
        }
      }

      const modelSection = h(
        'section',
        { style: Object.assign({}, CARD_STYLE, { display: 'flex', flexDirection: 'column', gap: 9 }) },
        h('h3', { style: SECTION_TITLE_STYLE }, tr('settings.modelTitle')),
        h('p', { style: HINT_STYLE }, tr('settings.modelHint')),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 7 } },
          radioRow(form.mode !== 'custom', tr('settings.modelCurrent'), function () {
            updateForm({ mode: 'current', provider: '', model: '' })
          }),
          radioRow(form.mode === 'custom', tr('settings.modelCustom'), function () {
            if (providers.length > 0) {
              const firstProvider = providers[0]
              const firstModels = providerModels(firstProvider)
              updateForm({
                mode: 'custom',
                provider: firstProvider.id,
                model: firstModels.length > 0 ? firstModels[0].id : '',
              })
              return
            }
            updateForm({ mode: 'custom' })
          }),
        ),
        form.mode === 'custom'
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 9, marginTop: 2, paddingLeft: 2 } }, modelInputs)
          : null,
      )

      const saveBar = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
        h(
          'button',
          {
            type: 'button',
            onClick: saveConfig,
            disabled: saving,
            style: Object.assign({}, PRIMARY_BUTTON_STYLE, { opacity: saving ? 0.65 : 1, cursor: saving ? 'default' : 'pointer' }),
          },
          saving ? tr('settings.saving') : tr('settings.save'),
        ),
        h(
          'button',
          { type: 'button', onClick: restoreDefaults, disabled: saving, style: SECONDARY_BUTTON_STYLE },
          tr('settings.restore'),
        ),
        saved ? h('span', { style: { fontSize: 12, color: COLOR.accent } }, tr('settings.saved')) : null,
        restored ? h('span', { style: { fontSize: 12, color: COLOR.secondary } }, tr('settings.restored')) : null,
        saveError !== ''
          ? h('span', { style: { fontSize: 12, color: COLOR.danger, wordBreak: 'break-word' } }, tr('settings.failed') + ': ' + saveError)
          : null,
      )

      const technicalRows = []
      if (effectiveConfig) {
        const cfg = effectiveConfig
        const cfgForm = formFromConfig(cfg)
        technicalRows.push([tr('settings.techAuto'), cfgForm.auto ? tr('settings.on') : tr('settings.off')])
        technicalRows.push([tr('settings.techThreshold'), cfgForm.threshold + '%'])
        technicalRows.push([tr('settings.techHeadroom'), formatInt(isFiniteNumber(cfg.headroomTokens) ? cfg.headroomTokens : 0)])
        technicalRows.push([tr('settings.techMaxTokens'), formatInt(isFiniteNumber(cfg.maxTokens) ? cfg.maxTokens : 0)])
        technicalRows.push([tr('settings.techRetain'), isFiniteNumber(cfg.retainRatio) ? String(cfg.retainRatio) : '—'])
        technicalRows.push([
          tr('settings.techModel'),
          cfgForm.mode === 'custom'
            ? (cfgForm.provider || '—') + ' / ' + (cfgForm.model || '—')
            : tr('settings.summaryPrimary'),
        ])
      }

      const technicalCard = h(
        'section',
        { style: Object.assign({}, CARD_STYLE, { display: 'flex', flexDirection: 'column', gap: 8 }) },
        h('h3', { style: SECTION_TITLE_STYLE }, tr('settings.technicalTitle')),
        h('p', { style: HINT_STYLE }, tr('settings.technicalHint')),
        technicalRows.length === 0
          ? h('span', { style: { fontSize: 12, color: COLOR.secondary } }, tr('settings.empty'))
          : h(
              'dl',
              {
                style: {
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  gap: '6px 18px',
                  margin: 0,
                },
              },
              technicalRows.map(function (row, index) {
                return h(
                  'div',
                  { key: 'tech-' + index, style: { display: 'flex', gap: 8, alignItems: 'baseline', minWidth: 0 } },
                  h('dt', { style: { margin: 0, fontSize: 11.5, color: COLOR.secondary, flex: '0 0 auto' } }, row[0]),
                  h(
                    'dd',
                    { style: { margin: 0, fontSize: 12, color: COLOR.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } },
                    row[1],
                  ),
                )
              }),
            ),
        h('p', { style: Object.assign({}, HINT_STYLE, { fontSize: 11.5 }) }, tr('settings.restartHint')),
      )

      return h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            width: '100%',
            maxWidth: 720,
            boxSizing: 'border-box',
            padding: '2px 0 28px',
            color: COLOR.text,
            fontFamily: 'inherit',
            fontSize: 13,
          },
          // The fields use inline styles, so a :focus rule cannot reach them.
          // Delegated capture keeps a visible keyboard focus ring on every one.
          onFocusCapture: function (event) {
            const target = event && event.target
            if (target && target.style && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
              target.style.boxShadow = FOCUS_RING
            }
          },
          onBlurCapture: function (event) {
            const target = event && event.target
            if (target && target.style && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
              target.style.boxShadow = ''
            }
          },
        },
        header,
        errorBanner,
        statusCard,
        autoSection,
        thresholdSection,
        modelSection,
        saveBar,
        technicalCard,
      )
    }

    // =====================================================================
    // Turn deletion: tail button + hiding rows that no longer exist in context
    // =====================================================================

    /** session id -> Set of turns whose rows must stay hidden. */
    const deletedTurnsBySession = new Map()
    const fetchedDeletedTurns = new Set()
    const HIDDEN_STYLE_ID = 'billion-compact-hidden-turns'

    function cssEscape(value) {
      return String(value).replace(/["\\]/g, '\\$&')
    }

    function rebuildHiddenCss() {
      if (typeof document === 'undefined' || !document.head) return
      let style = document.getElementById(HIDDEN_STYLE_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = HIDDEN_STYLE_ID
        document.head.appendChild(style)
      }
      const rules = []
      for (const entry of deletedTurnsBySession) {
        const sessionId = entry[0]
        const turns = entry[1]
        if (!turns || turns.size === 0) continue
        const scope = '[data-billion-compact-session="' + cssEscape(sessionId) + '"]'
        for (const turn of turns) {
          rules.push(scope + ' [data-chat-turn="' + turn + '"]{display:none!important}')
        }
      }
      style.textContent = rules.join('\n')
    }

    function markConversationSession(el, sessionId) {
      if (!el || !sessionId) return
      const scroller =
        typeof el.closest === 'function' ? el.closest('[data-conversation-scroll]') : null
      if (scroller) scroller.setAttribute('data-billion-compact-session', sessionId)
    }

    function rememberDeletedTurn(sessionId, turn) {
      if (!sessionId || !Number.isSafeInteger(turn)) return
      const set = deletedTurnsBySession.get(sessionId) || new Set()
      set.add(turn)
      deletedTurnsBySession.set(sessionId, set)
      rebuildHiddenCss()
    }

    function showDeletedToast(sessionId, turn, at) {
      toastStore.show({
        kind: 'success',
        title: tr('toast.deletedTitle'),
        body: tr('toast.deletedBody', { turn: String(turn) }),
        meta: metaFor(sessionId, at),
      })
    }

    function fetchDeletedTurns(sessionId) {
      if (!sessionId || fetchedDeletedTurns.has(sessionId)) return
      fetchedDeletedTurns.add(sessionId)
      apiGet('/deleted-turns?sessionId=' + encodeURIComponent(sessionId)).then(function (result) {
        const data = result && result.data
        if (!data || data.ok !== true || !Array.isArray(data.turns)) return
        const set = deletedTurnsBySession.get(sessionId) || new Set()
        let changed = false
        for (const turn of data.turns) {
          if (!Number.isSafeInteger(turn) || set.has(turn)) continue
          set.add(turn)
          changed = true
        }
        if (!changed) return
        deletedTurnsBySession.set(sessionId, set)
        rebuildHiddenCss()
      })
    }

    function TrashIcon() {
      const shared = {
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        vectorEffect: 'non-scaling-stroke',
      }
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 18 18', 'aria-hidden': 'true', focusable: 'false' },
        h('path', Object.assign({ d: 'M3.5 5.5 H14.5' }, shared)),
        h('path', Object.assign({ d: 'M7.2 3.2 H10.8' }, shared)),
        h('path', Object.assign({ d: 'M5 5.5 L5.7 14.2 a1.4 1.4 0 0 0 1.4 1.3 H10.9 a1.4 1.4 0 0 0 1.4 -1.3 L13 5.5' }, shared)),
        h('path', Object.assign({ d: 'M7.6 8.2 V12.6' }, shared)),
        h('path', Object.assign({ d: 'M10.4 8.2 V12.6' }, shared)),
      )
    }

    /**
     * One delete control per turn, rendered in `conversation.chat.turnTail`
     * (left of the time/copy footer). The host shadows the turn's surface span,
     * so the messages disappear from the model context; the injected CSS keeps
     * the turn's rows out of the conversation view as well.
     */
    /**
     * The slot's owner prop is a `TurnLocation` object (`{ turn, end, data }`),
     * not a bare number — accept both shapes, and fall back to the rendered row
     * (`data-chat-turn`) if a newer DSH changes the shape again.
     */
    function resolveTurn(props, buttonEl) {
      const raw = props && typeof props === 'object' ? props.turn : undefined
      if (Number.isSafeInteger(raw)) return raw
      if (raw && typeof raw === 'object') {
        if (Number.isSafeInteger(raw.turn)) return raw.turn
        if (Number.isSafeInteger(raw.value)) return raw.value
      }
      const row =
        buttonEl && typeof buttonEl.closest === 'function'
          ? buttonEl.closest('[data-chat-turn]')
          : null
      const parsed = row ? Number(row.getAttribute('data-chat-turn')) : NaN
      return Number.isSafeInteger(parsed) ? parsed : null
    }

    function DeleteTurnButton(props) {
      const ownerProps = props && typeof props === 'object' ? props : {}
      const sessionId = pickSessionId(ownerProps)
      const buttonRef = React.useRef(null)
      const pendingRef = React.useRef(false)
      const [pending, setPending] = React.useState(false)
      const [hovered, setHovered] = React.useState(false)

      React.useEffect(
        function () {
          markConversationSession(buttonRef.current, sessionId)
          fetchDeletedTurns(sessionId)
        },
        [sessionId],
      )

      const run = React.useCallback(
        function run() {
          if (pendingRef.current) return
          const turn = resolveTurn(ownerProps, buttonRef.current)
          if (turn === null || sessionId === '') {
            showErrorToast(tr('delete.failed'))
            return
          }
          pendingRef.current = true
          setPending(true)
          const done = function () {
            pendingRef.current = false
            setPending(false)
          }
          apiPost('/turn/delete', { sessionId: sessionId, turn: turn })
            .then(function (result) {
              const data = result.data
              if (result.ok && data && data.ok === true) {
                rememberDeletedTurn(sessionId, turn)
                showDeletedToast(sessionId, turn, Date.now())
                return
              }
              const code = data && typeof data.code === 'string' ? data.code : ''
              if (code === 'turn-not-found' || code === 'no-agent') {
                showErrorToast(tr('delete.notFound'))
                return
              }
              if (code === 'busy') {
                showErrorToast(tr('error.busy'))
                return
              }
              showErrorToast(
                data && typeof data.error === 'string' && data.error.trim() !== ''
                  ? data.error
                  : result.error || tr('delete.failed'),
              )
            })
            .catch(function (error) {
              showErrorToast(error && error.message ? String(error.message) : tr('delete.failed'))
            })
            .then(done, done)
        },
        [sessionId],
      )

      const style = {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 22,
        height: 22,
        marginRight: 2,
        padding: 0,
        border: 'none',
        borderRadius: 5,
        background: hovered && !pending ? COLOR.surfaceHover : 'transparent',
        color: hovered ? COLOR.danger : COLOR.secondary,
        cursor: pending ? 'default' : 'pointer',
        opacity: pending ? 0.6 : (hovered ? 1 : 0.72),
        transition: 'background 120ms ease, color 120ms ease, opacity 120ms ease',
      }

      return h(
        'button',
        {
          ref: buttonRef,
          type: 'button',
          title: pending ? tr('delete.busy') : tr('delete.label'),
          'aria-label': pending ? tr('delete.busy') : tr('delete.label'),
          'aria-busy': pending ? 'true' : undefined,
          disabled: pending,
          onClick: run,
          onMouseEnter: function () {
            setHovered(true)
          },
          onMouseLeave: function () {
            setHovered(false)
          },
          style: style,
        },
        TrashIcon(),
      )
    }

    /**
     * A turn with no finalized assistant message (failed / interrupted) has no
     * action row, so `assistant-actions` never renders for it; its delete control
     * comes from `turnTail` instead. `TurnLocation.data` is the per-turn node map,
     * and `turn-tail.closing === null` marks exactly those unfinished turns.
     */
    function isUnfinishedTurn(turnLocation) {
      try {
        if (!turnLocation || typeof turnLocation !== 'object') return false
        const data = turnLocation.data
        if (!data || typeof data.get !== 'function') return false
        const tail = data.get('turn-tail')
        return tail !== undefined && tail !== null && tail.closing === null
      } catch (error) {
        return false
      }
    }

    function DeleteTailButton(props) {
      const turnLocation = props && typeof props === 'object' ? props.turn : undefined
      if (!isUnfinishedTurn(turnLocation)) return null
      return h(
        'div',
        { style: { display: 'flex', justifyContent: 'flex-end', paddingRight: 2 } },
        h(DeleteTurnButton, props),
      )
    }

    // =====================================================================
    // Plugin entry
    // =====================================================================

    return {
      inject: ['slots', 'locale'],

      apply(ctx) {
        const locale = ctx && ctx.locale ? ctx.locale : null

        if (locale && typeof locale.register === 'function') {
          ctx.effect(function () {
            try {
              return locale.register('billion-compact', { zh: ZH, en: EN })
            } catch (error) {
              // A hot re-apply may already own the dictionaries; keep them.
              return function noop() {}
            }
          }, 'billion-compact: dictionaries')
        }

        if (locale && typeof locale.bind === 'function') {
          try {
            t = locale.bind('billion-compact')
          } catch (error) {
            /* keep the key-echoing fallback */
          }
        }

        ctx.slots.inject('conversation.session.header.utilities', function () {
          return ctx.slots.register(
            {
              name: 'conversation.session.header.utilities',
              id: 'billion-compact',
              order: 28,
              label: function () {
                return tr('button.label')
              },
            },
            CompactButton,
          )
        })

        ctx.slots.inject('conversation.chat.assistant-actions', function () {
          return ctx.slots.register(
            {
              name: 'conversation.chat.assistant-actions',
              id: 'billion-compact.delete',
              order: 10,
              locale: 'billion-compact',
              inject: function (sessionId) {
                return { sessionId: sessionId }
              },
              label: function () {
                return tr('delete.label')
              },
            },
            DeleteTurnButton,
          )
        })

        ctx.slots.inject('conversation.chat.turnTail', function () {
          return ctx.slots.register(
            {
              name: 'conversation.chat.turnTail',
              id: 'billion-compact.delete-unfinished',
              order: 10,
              locale: 'billion-compact',
              inject: function (sessionId) {
                return { sessionId: sessionId }
              },
              label: function () {
                return tr('delete.label')
              },
            },
            DeleteTailButton,
          )
        })

        ctx.slots.inject('settings.section', function () {
          return ctx.slots.register(
            {
              name: 'settings.section',
              id: 'billion-compact',
              order: 60,
              label: function () {
                return tr('settings.title')
              },
            },
            SettingsPage,
          )
        })

        ctx.slots.inject('plugins.bundle.config', function () {
          return ctx.slots.register(
            {
              name: 'plugins.bundle.config',
              key: 'billion-compact',
              locale: 'billion-compact',
            },
            SettingsPage,
          )
        })

        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register(
            {
              name: 'shell.overlay',
              id: 'billion-compact.toast',
              locale: 'billion-compact',
            },
            ToastOverlay,
          )
        })

        ctx.effect(function () {
          let source = null
          const onMessage = function (event) {
            handleHostEvent(event)
          }
          try {
            if (typeof EventSource === 'function') {
              source = new EventSource(API + '/events')
            }
          } catch (error) {
            source = null
          }
          if (source) {
            // Native reconnection handles transient failures; no UI noise.
            try {
              source.addEventListener('billion-compact', onMessage)
              source.onerror = function () {}
            } catch (error) {
              /* an exotic EventSource without addEventListener: ignore */
            }
          }
          return function dispose() {
            if (!source) return
            try {
              source.removeEventListener('billion-compact', onMessage)
            } catch (error) {
              /* ignore */
            }
            try {
              source.close()
            } catch (error) {
              /* ignore */
            }
            source = null
          }
        }, 'billion-compact: events')
      },
    }
  },
})
