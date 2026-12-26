import { expect, mock, test } from 'claude-code/testing'

import { isClosedByPerson } from '../hooks/register.tsx'

const PANE = {
  plugin: 'prompt-history',
  component: 'Pane',
  requestId: 'prompt-history',
  props: {
    title: '输入历史',
    isFocused: false,
    bodyColumns: 34,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const entry = {
  text: '把登录模块拆成独立服务',
  at: 1700000000000,
  sessionId: 'session-now',
  uuid: 'row-old',
}

const stub = (
  on: Parameters<typeof mock.store>[0],
  opened?: string[],
  sid = { value: 'session-now' },
  now = entry.at,
  messages: { role: string; text: string; uuid?: string }[] = [],
) => {
  mock.clock(on, { now })
  on('command.register', () => ({ value: { command: 'prompt-history' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', (_, e) => {
    opened?.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: sid.value }))
  on('session.messages', () => ({ value: messages }))
  on('ui.toast', () => ({ value: undefined }))
}

test('默认显示时，会话一开始就打开停靠面板，并列出本会话的输入', async ($, on) => {
  mock.store(on, { entries: [entry], defaultVisible: true })

  const opened: string[] = []
  stub(on, opened)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  expect(opened).toEqual(['prompt-history'])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Button', key: String(entry.at) })).toBeDefined()
  await ui.unmount()
})

test('别的会话的输入不显示', async ($, on) => {
  mock.store(on, { entries: [{ ...entry, sessionId: 'session-old' }] })
  stub(on)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Button', key: String(entry.at) })).toBeUndefined()
  await ui.unmount()
})

test('没有记录时是空态', async ($, on) => {
  mock.store(on, {})
  stub(on)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect((await ui.find({ type: 'Text', text: /还没有记录/ }))?.text).toBe(
    '还没有记录',
  )
  await ui.unmount()
})

test('会话换了之后只列新会话的输入', async ($, on) => {
  const fresh = {
    text: '新会话里的输入',
    at: 1700000000001,
    sessionId: 'session-next',
    uuid: 'row-next',
  }
  mock.store(on, {
    entries: [
      { ...entry, sessionId: 'session-old' },
      fresh,
    ],
  })

  const sid = { value: 'session-now' }
  stub(on, undefined, sid)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const before = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await before.find({ type: 'Button', key: String(entry.at) })).toBeUndefined()
  expect(await before.find({ type: 'Button', key: String(fresh.at) })).toBeUndefined()
  await before.unmount()

  sid.value = 'session-next'
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Button', key: String(fresh.at) })).toBeDefined()
  expect(await after.find({ type: 'Button', key: String(entry.at) })).toBeUndefined()
  await after.unmount()
})

test('续接到新会话后，旧会话里同一对话的输入仍然显示', async ($, on) => {
  const carried = {
    text: '旧会话里的提问',
    at: 1700000000000,
    sessionId: 'session-old',
    uuid: 'row-carried',
  }
  const other = {
    text: '别的对话的提问',
    at: 1700000000001,
    sessionId: 'session-other',
    uuid: 'row-other',
  }
  mock.store(on, { entries: [carried, other] })
  stub(on, undefined, { value: 'session-new' }, carried.at, [
    { role: 'user', text: '旧会话里的提问', uuid: 'row-carried' },
    { role: 'assistant', text: '回答', uuid: 'row-answer' },
  ])

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Button', key: String(carried.at) })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: String(other.at) })).toBeUndefined()
  await ui.unmount()
})

test('点本会话的一条，定位不了就把输入填回输入框，不切换会话', async ($, on) => {
  mock.store(on, { entries: [entry] })
  stub(on)

  const loaded: string[] = []
  on('session.load', (_, e, next) => {
    loaded.push(e.id ?? '')

    return next(e)
  })

  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: String(entry.at) })

  expect(filled).toEqual(['把登录模块拆成独立服务'])
  expect(loaded).toEqual([])
  await ui.unmount()
})

test('默认隐藏时，会话开始不开面板', async ($, on) => {
  mock.store(on, { entries: [entry] })

  const opened: string[] = []
  stub(on, opened)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  expect(opened).toEqual([])
})

test('/prompt-history on 只把默认改成显示，不动当前会话', async ($, on) => {
  const saved: unknown[] = []
  on('store.set', { key: 'defaultVisible' }, (_, e, next) => {
    saved.push(e.value)

    return next(e)
  })
  mock.store(on, { entries: [entry] })

  const opened: string[] = []
  stub(on, opened)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const out = await $.command.run({
    command: 'prompt-history',
    args: 'on',
    origin: { kind: 'plugin', name: 'prompt-history' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  expect(opened).toEqual([])
  expect(out.text).toBe('输入历史面板默认显示，下个会话生效')
  expect(saved).toContain(true)
})

test('只有用户亲手关闭面板才算关闭', () => {
  const close = (kind: 'person' | 'plugin' | 'unload', id = 'prompt-history') => ({
    id,
    origin: { kind },
  })

  expect(isClosedByPerson(close('person'))).toBe(true)
  // 插件自己关的（例如命令切换）和卸载都不是用户的操作。
  expect(isClosedByPerson(close('plugin'))).toBe(false)
  expect(isClosedByPerson(close('unload'))).toBe(false)
  expect(isClosedByPerson(close('person', 'another-pane'))).toBe(false)
})

test('/prompt-history 不带参数：默认隐藏时手动打开面板', async ($, on) => {
  mock.store(on, { entries: [entry] })

  const opened: string[] = []
  stub(on, opened)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const out = await $.command.run({
    command: 'prompt-history',
    args: '',
    origin: { kind: 'plugin', name: 'prompt-history' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  expect(opened).toEqual(['prompt-history'])
  expect(out.text).toBe('输入历史面板已打开')
})

test('记录按日期分组，组头显示当天条数，行内时间只显示时分', async ($, on) => {
  const at = (month: number, date: number, hour: number, minute: number) =>
    new Date(2026, month - 1, date, hour, minute).getTime()
  const latest = { ...entry, at: at(12, 22, 11, 28), uuid: 'row-a' }
  const earlier = { ...entry, at: at(12, 22, 11, 27), uuid: 'row-b' }
  const yesterday = { ...entry, at: at(12, 21, 22, 10), uuid: 'row-c' }
  mock.store(on, { entries: [yesterday, earlier, latest] })
  stub(on, undefined, undefined, at(12, 22, 12, 0))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: '12/22 · 2 条' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '12/21 · 1 条' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '11:28' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '22:10' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /12\/22 11:28/ })).toBeUndefined()
  await ui.unmount()
})

test('默认只展开最近 3 天，更早的记录折叠，点开关展开/收起', async ($, on) => {
  const at = (month: number, date: number, hour: number, minute: number) =>
    new Date(2026, month - 1, date, hour, minute).getTime()
  const today = { ...entry, at: at(12, 25, 10, 0), uuid: 'row-today' }
  const twoDaysAgo = { ...entry, at: at(12, 23, 9, 0), uuid: 'row-2' }
  const threeDaysAgo = { ...entry, at: at(12, 22, 23, 59), uuid: 'row-3' }
  const longAgo = { ...entry, at: at(12, 20, 8, 0), uuid: 'row-old' }
  mock.store(on, { entries: [longAgo, threeDaysAgo, twoDaysAgo, today] })
  stub(on, undefined, undefined, at(12, 25, 12, 0))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: '12/25 · 1 条' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '12/23 · 1 条' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '12/22 · 1 条' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '12/20 · 1 条' })).toBeUndefined()
  expect(
    await ui.find({ type: 'Text', text: /更早 · 2 条（2 天）/ }),
  ).toBeDefined()

  await ui.press({ key: 'older-toggle' })

  expect(await ui.find({ type: 'Text', text: '12/22 · 1 条' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '12/20 · 1 条' })).toBeDefined()
  expect(
    await ui.find({ type: 'Text', text: /收起更早的 2 条/ }),
  ).toBeDefined()

  await ui.press({ key: 'older-toggle' })

  expect(await ui.find({ type: 'Text', text: '12/22 · 1 条' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '12/25 · 1 条' })).toBeDefined()
  await ui.unmount()
})

test('记录全都超过 3 天时只剩折叠开关，点开能看历史', async ($, on) => {
  const at = (month: number, date: number, hour: number) =>
    new Date(2026, month - 1, date, hour, 0).getTime()
  const old = { ...entry, at: at(12, 15, 9), uuid: 'row-old' }
  mock.store(on, { entries: [old] })
  stub(on, undefined, undefined, at(12, 25, 12))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: /还没有记录/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '12/15 · 1 条' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /更早 · 1 条（1 天）/ })).toBeDefined()

  await ui.press({ key: 'older-toggle' })

  expect(await ui.find({ type: 'Text', text: '12/15 · 1 条' })).toBeDefined()
  await ui.unmount()
})

test('记下本会话里本人提交的输入，注入的行不记', async ($, on) => {
  mock.store(on, {})
  stub(on)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  await $.session.append({
    message: { type: 'user', content: [{ type: 'text', text: '第一句' }] },
    door: 'prompt',
    origin: { kind: 'composer' },
    uuid: 'row-1',
  })
  await $.session.append({
    message: { type: 'user', content: [{ type: 'text', text: '插件注入的提醒' }] },
    door: 'attachment',
    origin: { kind: 'engine' },
    uuid: 'row-2',
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Button', key: '1700000000000' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1 条/ })).toBeDefined()
  await ui.unmount()
})
