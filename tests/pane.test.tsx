import { expect, mock, test } from 'claude-code/testing'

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
) => {
  on('command.register', () => ({ value: { command: 'prompt-history' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', (_, e) => {
    opened?.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: sid.value }))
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

test('面板上的默认开关：只改默认值，store 跟着变', async ($, on) => {
  const saved: unknown[] = []
  on('store.set', { key: 'defaultVisible' }, (_, e, next) => {
    saved.push(e.value)

    return next(e)
  })
  mock.store(on, { entries: [entry] })

  const opened: string[] = []
  stub(on, opened)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'default' })

  expect(saved).toContain(true)
  expect(await ui.find({ type: 'Button', key: 'default' })).toBeDefined()
  await ui.unmount()
})

test('面板上的隐藏按钮：关掉当前面板', async ($, on) => {
  mock.store(on, { entries: [entry], defaultVisible: true })

  const closed: string[] = []
  on('ui.close', (_, e, next) => {
    closed.push(e.id)

    return next(e)
  })
  stub(on)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'hide' })

  expect(closed).toEqual(['prompt-history'])
  await ui.unmount()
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

test('记下本会话里本人提交的输入，注入的行不记', async ($, on) => {
  mock.store(on, {})
  mock.clock(on, { now: 1700000000000 })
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
