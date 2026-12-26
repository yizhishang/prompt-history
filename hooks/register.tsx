import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Entry } from '../types'

const STORE_KEY = 'entries'
const VISIBLE_KEY = 'defaultVisible'
const LEGACY_KEY = 'enabled'
const DEFAULT_VISIBLE = false
const PANE_ID = 'prompt-history'
const PANE_TITLE = '输入历史'
const PANE_COLUMNS = 34
const MAX_ENTRIES = 400
/** 默认展开最近几天的记录（含今天） */
const RECENT_DAYS = 3
const MAX_TEXT = 80

let probed = false
let lastOpenNote = ''
let seenPlacement = ''
let seenRows = -1
let seenColumns = -1
let lastRenderAt = 0
let sidSeen = ''

const entries = atom(
  { plugin: 'prompt-history', key: 'entries' } as const,
  [] as Entry[],
  { shape: 'entries-2' },
)
const currentId = atom({ plugin: 'prompt-history', key: 'currentId' } as const, '')
/** 跨会话：新开一个会话时，面板默认显不显示 */
const defaultVisible = atom(
  { plugin: 'prompt-history', key: 'defaultVisible' } as const,
  DEFAULT_VISIBLE,
)
/** 本会话该不该显示：关掉后 turn.start 不再重开 */
const wanted = atom(
  { plugin: 'prompt-history', key: 'wanted' } as const,
  DEFAULT_VISIBLE,
)
/** 本会话是否展开了超过最近 3 天的更早记录 */
const showOlder = atom(
  { plugin: 'prompt-history', key: 'showOlder' } as const,
  false,
)
/** 当前对话（含续接前的旧会话）里出现过的消息 uuid */
const conversationUuids = atom(
  { plugin: 'prompt-history', key: 'conversationUuids' } as const,
  [] as string[],
)

/** 读回一条记录；上一版存的 messageId 补成这一版的 uuid。 */
const toEntry = (value: unknown): Entry | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const one = value as Record<string, unknown>

  if (
    typeof one.text !== 'string' ||
    typeof one.at !== 'number' ||
    typeof one.sessionId !== 'string'
  ) {
    return undefined
  }

  const uuid =
    typeof one.uuid === 'string'
      ? one.uuid
      : typeof one.messageId === 'string'
        ? one.messageId
        : ''

  return { text: one.text, at: one.at, sessionId: one.sessionId, uuid }
}

const fromStore = (value: unknown): Entry[] =>
  Array.isArray(value)
    ? value
        .map(toEntry)
        .filter((one): one is Entry => one !== undefined)
        .slice(-MAX_ENTRIES)
    : []

const textOf = (message: unknown) => {
  if (typeof message !== 'object' || message === null) return ''
  const content = (message as { content?: unknown }).content
  if (!Array.isArray(content)) return ''

  const parts: string[] = []

  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const one = block as { type?: unknown; text?: unknown }

    if (one.type === 'text' && typeof one.text === 'string') parts.push(one.text)
  }

  return parts.join('\n').trim()
}

const pad = (n: number) => String(n).padStart(2, '0')

const dayLabel = (at: number) => {
  const date = new Date(at)

  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
}

const clockLabel = (at: number) => {
  const date = new Date(at)

  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 本地零点时间戳，用来按自然日比较。 */
const dayStart = (at: number) => {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)

  return date.getTime()
}

/** 最近 RECENT_DAYS 天（含今天）的起点，更早的算历史。 */
const recentCutoff = (now: number) => {
  const date = new Date(dayStart(now))
  date.setDate(date.getDate() - (RECENT_DAYS - 1))

  return date.getTime()
}

const toggleOlder = ($: EngineInterface) =>
  update($, showOlder, open => !open)

/** 用户亲手关掉面板（右上角 ✕ 或 ctrl+x x），不是插件自己关的。 */
export const isClosedByPerson = (e: {
  id: string
  origin?: { kind?: string }
}) => e.id === PANE_ID && e.origin?.kind === 'person'

/** 会话 id：未就绪时给空串，state 不接受 undefined。 */
const sessionIdOf = async ($: EngineInterface) => {
  try {
    const id = await $.session.id()

    return typeof id === 'string' ? id : ''
  } catch {
    return ''
  }
}

/** 把当前会话 id 读进 state。 */
const syncCurrentId = async ($: EngineInterface) => {
  const id = await sessionIdOf($)

  await update($, currentId, () => id)
}

/**
 * 续接到新会话时 Claude Code 会换 session id，但旧对话的消息连同 uuid 一起
 * 带进新会话。把当前对话里的消息 uuid 读进 state，用来认回旧会话的记录。
 */
const syncConversation = async ($: EngineInterface) => {
  const rows = await ($.session.messages as unknown as (
    args?: Record<string, unknown>,
  ) => Promise<unknown>)({ last: MAX_ENTRIES * 5 })
    .catch(() => $.session.messages())
    .catch(() => undefined)

  if (!Array.isArray(rows)) return

  const uuids: string[] = []

  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const uuid = (row as { uuid?: unknown }).uuid
    if (typeof uuid === 'string' && uuid !== '') uuids.push(uuid)
  }

  await update($, conversationUuids, () => uuids.slice(-MAX_ENTRIES * 5))
}

const cellWidth = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0
  const wide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)

  return wide ? 2 : 1
}

const clip = (text: string, room: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  let width = 0
  let out = ''

  for (const ch of flat) {
    const w = cellWidth(ch)
    if (width + w > room - 1) return `${out}…`
    out += ch
    width += w
  }

  return out
}

const pushToStore = async ($: EngineInterface, entry: Entry) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const held = await $.store.get(STORE_KEY, { isVersioned: true })
      const list = [...fromStore(held.value), entry].slice(-MAX_ENTRIES)
      const written = await $.store.set(STORE_KEY, list, {
        ifVersion: held.version,
      })

      if (written.isSet) return
    } catch {
      return
    }
  }
}

const record = async ($: EngineInterface, entry: Entry) => {
  await update($, entries, list => [...list, entry].slice(-MAX_ENTRIES))
  await pushToStore($, entry)
}

/** 点一行：把对话滚回那条输入的位置，定位不了就把输入填回输入框。 */
const jump = async ($: EngineInterface, entry: Entry) => {
  if (entry.uuid !== '') {
    const moved = await $.ui
      .scroll({ to: { requestId: entry.uuid }, block: 'center' })
      .catch(() => ({ deny: '滚动失败' }))

    if (!('deny' in moved)) {
      void $.ui.toast('已定位到这轮输入')

      return
    }
  }

  const filled = await $.prompt
    .fill({ text: entry.text })
    .then(() => true)
    .catch(() => false)

  void $.ui.toast(
    !filled
      ? '这条记录定位不了，输入框也没能填'
      : '这条记录定位不了，输入已填回输入框',
  )
}

const openPane = async ($: EngineInterface, why: string) => {
  const panes = await $.ui.panes()
  const mine = panes.find(pane => pane.id === PANE_ID)

  // 同一个 id 再 open 只是换标题，对已开的面板无害，对没开的能重新放上去。
  const opened = await $.ui.open({
    id: PANE_ID,
    title: PANE_TITLE,
    columns: PANE_COLUMNS,
  })

  const reason = opened.isPlaced ? null : opened.reason
  const note = `${opened.isPlaced}:${reason}:${mine?.isPlaced}/${mine?.isShown}`

  if (note !== lastOpenNote) {
    lastOpenNote = note
    void $.store
      .set('probe', {
        what: 'open',
        why,
        isPlaced: opened.isPlaced,
        reason,
        mine: mine === undefined
          ? null
          : { isPlaced: mine.isPlaced, isShown: mine.isShown, isFocused: mine.isFocused },
        known: panes.map(pane => `${pane.id}:${pane.isPlaced}`),
        at: Date.now(),
      })
      .catch(() => {})

    if (!opened.isPlaced) void $.ui.toast(`历史面板没打开：${reason}`)
  }

  return opened
}

const loadDefaultVisible = async ($: EngineInterface) => {
  const stored = await $.store.get(VISIBLE_KEY).catch(() => null)

  return typeof stored === 'boolean' ? stored : DEFAULT_VISIBLE
}

/** 把 store 里的记录读回 state；读不到就保持现状。 */
const loadEntries = async ($: EngineInterface) => {
  const stored = await $.store.get(STORE_KEY).catch(() => null)

  if (stored !== null) await update($, entries, () => fromStore(stored))
}

/** 开关一：只改跨会话默认值，不动当前会话。 */
const setDefault = async ($: EngineInterface, next: boolean) => {
  await update($, defaultVisible, () => next)
  await $.store.set(VISIBLE_KEY, next).catch(() => {})
}

/** 开关二：只动当前会话，显示就开窗，隐藏就关窗。 */
const setWanted = async ($: EngineInterface, next: boolean) => {
  await update($, wanted, () => next)

  if (next) return openPane($, 'show').catch(() => undefined)

  await $.ui.close({ id: PANE_ID }).catch(() => {})

  return undefined
}

const WATCH_KEY = 'watch'

/** 记录面板与会话状态，用来查"面板被谁挤掉"。 */
const sample = async ($: EngineInterface) => {
  try {
    const panes = await $.ui.panes()
    const info = await $.session.info()
    const held = await $.store.get(WATCH_KEY).catch(() => null)
    const list = Array.isArray(held) ? held : []
    const mine = panes.find(pane => pane.id === PANE_ID)
    const state = info.state
    if (sidSeen === '') sidSeen = await sessionIdOf($)

    await $.store.set(
      WATCH_KEY,
      [
        ...list,
        {
          at: Date.now(),
          sid: (sidSeen || '?').slice(0, 6),
          s: state?.status ?? '?',
          w: state?.waitingFor ?? '',
          pane:
            mine === undefined
              ? 'gone'
              : `${mine.isPlaced ? 'P' : '-'}${mine.isShown ? 'S' : '-'}`,
          seat: seenPlacement || '?',
          age: lastRenderAt === 0 ? -1 : Date.now() - lastRenderAt,
          rows: seenRows,
          cols: seenColumns,
          n: panes.length,
        },
      ].slice(-80),
    )

    // 主动探：强制重绘一次。下一次采样若 age 仍然很大，说明停靠区没在画。
    $.ui.invalidate('ui.render')
  } catch {
    // 观测失败不影响面板
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-history',
      description: '打开或关闭右侧的输入历史面板（on/off 设默认状态）',
      argumentHint: 'on|off',
    })

    await update($, currentId, () => '')
    await update($, showOlder, () => false)
    await syncCurrentId($)
    await syncConversation($)

    await loadEntries($)

    // 0.4.0 的单开关存的 enabled 语义已变，清掉，让默认隐藏生效。
    await $.store.delete(LEGACY_KEY).catch(() => {})

    const isVisible = await loadDefaultVisible($)

    await update($, defaultVisible, () => isVisible)
    await update($, wanted, () => isVisible)

    if (isVisible) await openPane($, 'start').catch(() => {})

    // 观测：面板是被谁挤掉的（另一插件的 pane 会把它挤成后台页签）
    void $.clock.every(10_000, () => sample($))

    return next(e)
  })

  // /clear、/resume、/branch 等换对话不再触发 session.start：换完立刻跟上新会话。
  on('session.load', async ($, e, next) => {
    const out = await next(e)

    if (out.id !== undefined) {
      await update($, currentId, () => '')
      await update($, showOlder, () => false)
      await syncCurrentId($)
      await syncConversation($)
      await loadEntries($)
    }

    return out
  })

  on('turn.start', async ($, e, next) => {
    await syncConversation($)
    if (await read($, wanted)) await openPane($, 'turn').catch(() => {})
    await sample($)

    return next(e)
  })

  // 用户点面板右上角的关闭按钮（或 ctrl+x x）：本会话不再自动弹回。
  on('ui.close', async ($, e, next) => {
    if (isClosedByPerson(e)) await update($, wanted, () => false)

    return next(e)
  })

  on('command.run', { command: 'prompt-history' }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()

    if (arg === 'on' || arg === 'off') {
      const want = arg === 'on'

      await setDefault($, want)

      return { text: `输入历史面板默认${want ? '显示' : '隐藏'}，下个会话生效` }
    }

    const isUp = (await $.ui.panes()).some(
      pane => pane.id === PANE_ID && pane.isPlaced,
    )

    if (isUp) {
      await setWanted($, false)

      return { text: '输入历史面板已关闭' }
    }

    const opened = await setWanted($, true)

    return {
      text: opened?.isPlaced
        ? '输入历史面板已打开'
        : `没打开：${opened?.reason ?? '没有界面'}`,
    }
  })

  on('session.append', async ($, e, next) => {
    const isTyped =
      e.agentId === undefined &&
      (e.door === 'prompt' || e.door === 'delivery') &&
      (e.origin?.kind === 'composer' || e.origin?.kind === 'bridge')
    // 在 next 之前取会话 id：记到这一行到达时的会话名下。
    const sessionId = isTyped ? await sessionIdOf($) : ''
    const stored = await next(e)
    const row = stored.message ?? e.message

    if (isTyped && row?.type === 'user') {
      const text = textOf(row)

      if (text !== '' && sessionId !== '') {
        await record($, {
          text,
          at: await $.clock.now(),
          sessionId,
          uuid: stored.uuid ?? e.uuid,
        })
      }
    }

    return stored
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)

    const mine = await read($, currentId)
    const known = new Set(await read($, conversationUuids))
    // 只列当前对话的输入：本会话的记录，以及续接到新会话时带过来的旧会话记录。
    const rows = (await read($, entries))
      .filter(
        one =>
          (mine !== '' && one.sessionId === mine) ||
          (one.uuid !== '' && known.has(one.uuid)),
      )
      .reverse()
      .map(one => ({
        entry: one,
        start: dayStart(one.at),
        day: dayLabel(one.at),
        time: clockLabel(one.at),
        text: one.text.slice(0, MAX_TEXT),
      }))

    const groups: {
      start: number
      day: string
      rows: typeof rows
    }[] = []

    for (const row of rows) {
      const last = groups[groups.length - 1]

      if (last !== undefined && last.start === row.start) last.rows.push(row)
      else groups.push({ start: row.start, day: row.day, rows: [row] })
    }

    const cutoff = recentCutoff(await $.clock.now())
    const recent = groups.filter(group => group.start >= cutoff)
    const older = groups.filter(group => group.start < cutoff)
    const olderCount = older.reduce((sum, group) => sum + group.rows.length, 0)
    const olderOpen = await read($, showOlder)

    const room = Math.max(8, (e.props.bodyColumns ?? PANE_COLUMNS) - 8)

    const renderGroup = (group: {
      start: number
      day: string
      rows: typeof rows
    }) => (
      <Box key={`day-${group.start}`} flexDirection="column">
        <Text color="#61afef">{`${group.day} · ${group.rows.length} 条`}</Text>
        {group.rows.map(row => (
          <Button
            key={String(row.entry.at)}
            plain
            onPress={() => jump($, row.entry)}
          >
            <Text dimColor>{`${row.time} ${clip(row.text, room)}`}</Text>
          </Button>
        ))}
      </Box>
    )

    lastRenderAt = Date.now()
    seenPlacement = e.props.placement
    seenRows = e.props.scroll?.bodyRows ?? -1
    seenColumns = e.props.bodyColumns ?? -1

    if (!probed) {
      probed = true
      void $.store
        .set('probe', {
          what: 'render',
          rows: rows.length,
          placement: e.props.placement,
          bodyColumns: e.props.bodyColumns,
          at: Date.now(),
        })
        .catch(() => {})
    }

    return (
      <Box flexDirection="column">
        <Text dimColor>
          {rows.length === 0 ? '还没有记录' : `${rows.length} 条 · 点一条跳回去`}
        </Text>
        <Box flexDirection="column" overflowY="scroll">
          {recent.map(renderGroup)}
          {older.length > 0 && (
            <Box flexDirection="column">
              <Button key="older-toggle" plain onPress={() => toggleOlder($)}>
                <Text dimColor>
                  {olderOpen
                    ? `▾ 收起更早的 ${olderCount} 条`
                    : `▸ 更早 · ${olderCount} 条（${older.length} 天）`}
                </Text>
              </Button>
              {olderOpen && older.map(renderGroup)}
            </Box>
          )}
        </Box>
      </Box>
    )
  })
}
