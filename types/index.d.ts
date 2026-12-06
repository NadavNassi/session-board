export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export type Task = {
  id: string
  subject: string
  status: TaskStatus
  activeForm?: string
}

export type SessionStatus = 'busy' | 'waiting' | 'idle'

/** One session's entry, as it publishes itself to the shared store. */
export type SessionCard = {
  sessionId: string
  cwd: string
  branch: string | null
  status: SessionStatus
  waitingFor?: string
  contextPercent?: number
  /** Last real activity: a status change, a task change or a turn ending. */
  lastActiveAt: number
  /** Last heartbeat: proves the session is still running. */
  heartbeatAt: number
  tasks: Task[]
}

export type Board = {
  cards: SessionCard[]
  /** When the board was read, rounded, so relative times redraw. */
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'session-board': {
      board: Shaped<Board>
      selfId: string
      /** Session ids whose completed tasks are expanded. */
      expanded: string[]
      /** The session id a message is being written to, or '' for none. */
      composeFor: string
    }
  }
}
