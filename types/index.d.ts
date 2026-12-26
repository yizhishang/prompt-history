export type Entry = {
  /** 输入的原文 */
  text: string
  /** 提交时刻，毫秒时间戳，同时作为这一条的标识 */
  at: number
  /** 输入所在的会话 id（transcript 文件名） */
  sessionId: string
  /** 这轮输入在 transcript 里的行 id */
  uuid: string
}

declare module 'claude-code' {
  interface PluginState {
    'prompt-history': {
      entries: Shaped<Entry[]>
      currentId: string
      /** 跨会话：新会话默认显不显示面板 */
      defaultVisible: boolean
      /** 本会话里面板该不该显示，turn.start 靠它重试开窗 */
      wanted: boolean
      /** 本会话是否展开了早于最近 3 天的记录 */
      showOlder: boolean
      /** 当前对话里的消息 uuid（含续接前的旧会话） */
      conversationUuids: string[]
    }
  }
}
