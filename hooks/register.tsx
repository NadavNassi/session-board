import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, SessionCard, SessionStatus, Task } from '../types'

const PANE = 'session-board'
const PREFIX = 's:'
const POLL_MS = 3_000
const HEARTBEAT_MS = 30_000
/** No heartbeat for this long: the session is gone, so its card is removed. */
const DEAD_MS = 2 * 60_000
/** No activity for this long: the card is marked stale. */
const STALE_MS = 60 * 60_000
const COLLAPSED_DONE = 0

const board = atom({ plugin: 'session-board', key: 'board' } as const, { cards: [], at: 0 } as Board, {
  shape: 'board-1',
})
const selfId = atom({ plugin: 'session-board', key: 'selfId' } as const, '')
const expanded = atom({ plugin: 'session-board', key: 'expanded' } as const, [] as string[])
const composeFor = atom({ plugin: 'session-board', key: 'composeFor' } as const, '')

const ago = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

const base = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path

const isCard = (v: unknown): v is SessionCard =>
  typeof v === 'object' && v !== null && typeof (v as SessionCard).sessionId === 'string' &&
  Array.isArray((v as SessionCard).tasks)

// This session's own card; rebuilt from the store at every (re)load.
let me: SessionCard | null = null
let writing: Promise<unknown> = Promise.resolve()

function publish($: EngineInterface, change: (card: SessionCard) => SessionCard, isActivity = true) {
  writing = writing
    .then(async () => {
      if (me === null) return
      const now = await $.clock.now()
      me = { ...change(me), heartbeatAt: now, ...(isActivity ? { lastActiveAt: now } : {}) }
      await $.store.set(PREFIX + me.sessionId, me)
    })
    .catch(() => undefined)
  return writing
}

async function readBranch($: EngineInterface, cwd: string): Promise<string | null> {
  try {
    const run = await $.process.run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeoutMs: 3_000 })
    return run.exitCode === 0 ? run.stdout.trim() || null : null
  } catch {
    return null
  }
}

async function refreshBoard($: EngineInterface) {
  const now = await $.clock.now()
  const keys = (await $.store.keys()).filter((k: string) => k.startsWith(PREFIX))
  const cards: SessionCard[] = []
  for (const key of keys) {
    const value = await $.store.get(key)
    if (!isCard(value)) continue
    if (now - value.heartbeatAt > DEAD_MS && value.sessionId !== me?.sessionId) {
      await $.store.delete(key).catch(() => undefined)
      continue
    }
    cards.push(value)
  }
  const mine = me?.sessionId
  cards.sort((a, b) =>
    a.sessionId === mine ? -1 : b.sessionId === mine ? 1 : b.lastActiveAt - a.lastActiveAt,
  )
  const fresh: Board = { cards, at: Math.floor(now / HEARTBEAT_MS) * HEARTBEAT_MS }
  await update($, board, prev => (JSON.stringify(prev) === JSON.stringify(fresh) ? prev : fresh))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const sessionId = await $.session.id()
    const cwd = await $.session.cwd()
    const now = await $.clock.now()
    const stored = await $.store.get(PREFIX + sessionId)
    me = {
      sessionId,
      cwd,
      branch: await readBranch($, cwd),
      status: 'idle',
      lastActiveAt: now,
      heartbeatAt: now,
      tasks: isCard(stored) ? stored.tasks : [],
    }
    await update($, selfId, () => sessionId)
    await publish($, c => c)

    await $.command.register({
      name: 'sessions',
      description: 'Open the dashboard of running Claude Code sessions and their tasks',
    })

    $.clock.every(HEARTBEAT_MS, () => publish($, c => c, false))
    $.clock.every(POLL_MS, () => refreshBoard($).catch(() => undefined))
    await refreshBoard($).catch(() => undefined)

    void $.ui.open({ id: PANE, title: 'Sessions' })

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (me !== null) {
      await writing
      await $.store.delete(PREFIX + me.sessionId).catch(() => undefined)
      me = null
    }
    return next(e)
  })

  on('command.run', { command: 'sessions' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Sessions' })
    return { text: 'Sessions dashboard opened.' }
  })

  on('session.state', async ($, e, next) => {
    const status: SessionStatus = e.status
    void publish($, c => ({ ...c, status, waitingFor: e.waitingFor }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    if (me === null) return ran
    const { context } = await $.session.usage()
    const cwd = await $.session.cwd()
    const branch = await readBranch($, cwd)
    void publish($, c => ({ ...c, cwd, branch, contextPercent: context.percent }))
    return ran
  })

  // --- Claude's task list -------------------------------------------------

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    if (!('result' in ran) || ran.result === undefined || ran.isError) return ran
    const made = ran.result.task
    const task: Task = { id: made.id, subject: made.subject, status: 'pending', activeForm: e.activeForm }
    void publish($, c => ({ ...c, tasks: [...c.tasks.filter(t => t.id !== task.id), task] }))
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (!('result' in ran) || ran.result === undefined || ran.isError || !ran.result.success) return ran
    void publish($, c => ({
      ...c,
      tasks:
        e.status === 'deleted'
          ? c.tasks.filter(t => t.id !== e.taskId)
          : c.tasks.map(t =>
              t.id !== e.taskId
                ? t
                : {
                    ...t,
                    subject: e.subject ?? t.subject,
                    activeForm: e.activeForm ?? t.activeForm,
                    status: e.status === undefined || e.status === 'deleted' ? t.status : e.status,
                  },
            ),
    }))
    return ran
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (!('result' in ran) || ran.result === undefined || ran.isError) return ran
    const tasks: Task[] = e.todos.map((t, i) => ({
      id: `todo-${i}`,
      subject: t.content,
      status: t.status,
      activeForm: t.activeForm,
    }))
    void publish($, c => ({ ...c, tasks }))
    return ran
  })

  // --- The pane -----------------------------------------------------------

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const { cards, at } = await read($, board)
    const mine = await read($, selfId)
    const open = await read($, expanded)
    const writingTo = await read($, composeFor)

    if (cards.length === 0) {
      return <Text dimColor>No sessions reporting yet.</Text>
    }

    const statusText = (c: SessionCard): { label: string; color: string } => {
      if (at - c.lastActiveAt > STALE_MS) return { label: 'stale', color: 'gray' }
      if (c.status === 'waiting') return { label: `waiting${c.waitingFor ? ` · ${c.waitingFor}` : ''}`, color: 'yellow' }
      if (c.status === 'busy') return { label: 'busy', color: 'green' }
      return { label: 'idle', color: 'gray' }
    }

    const toggleDone = (id: string) =>
      update($, expanded, list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]))

    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>
          {cards.length} session{cards.length === 1 ? '' : 's'} ·{' '}
          {cards.reduce((n, c) => n + c.tasks.filter(t => t.status !== 'completed').length, 0)} open tasks
        </Text>
        {cards.map(c => {
          const st = statusText(c)
          const isMe = c.sessionId === mine
          const isStale = st.label === 'stale'
          const active = c.tasks.filter(t => t.status !== 'completed')
          const done = c.tasks.filter(t => t.status === 'completed')
          const showDone = open.includes(c.sessionId)
          return (
            <Box key={c.sessionId} flexDirection="column" borderStyle="round" paddingX={1}>
              <Box gap={1}>
                <Text bold dimColor={isStale}>
                  {base(c.cwd)}
                </Text>
                {c.branch !== null && <Text color="cyan">{c.branch}</Text>}
                {isMe && <Text color="magenta">(this session)</Text>}
              </Box>
              <Box gap={1}>
                <Text color={st.color as never}>● {st.label}</Text>
                <Text dimColor>
                  · {ago(at - c.lastActiveAt)}
                  {c.contextPercent !== undefined ? ` · ctx ${c.contextPercent}%` : ''} · {c.sessionId.slice(0, 8)}
                </Text>
              </Box>
              {c.tasks.length === 0 && <Text dimColor>No tasks.</Text>}
              {active.map(t => (
                <Text key={t.id} bold={t.status === 'in_progress'} color={t.status === 'in_progress' ? ('yellow' as never) : undefined}>
                  {t.status === 'in_progress' ? '▶ ' : '○ '}
                  {t.status === 'in_progress' && t.activeForm ? t.activeForm : t.subject}
                </Text>
              ))}
              {done.length > COLLAPSED_DONE && (
                <Button
                  key={`done-${c.sessionId}`}
                  plain
                  label={`${showDone ? '▾' : '▸'} ${done.length} done`}
                  onPress={() => toggleDone(c.sessionId)}
                />
              )}
              {showDone &&
                done.map(t => (
                  <Text key={t.id} dimColor strikethrough>
                    ✓ {t.subject}
                  </Text>
                ))}
              {!isMe && writingTo !== c.sessionId && (
                <Button
                  key={`msg-${c.sessionId}`}
                  label="Message"
                  onPress={() => update($, composeFor, () => c.sessionId)}
                />
              )}
              {!isMe && writingTo === c.sessionId && (
                <Box flexDirection="column">
                  <Input
                    key={`input-${c.sessionId}`}
                    placeholder={`Message to ${base(c.cwd)}…`}
                    submitLabel="Send"
                    autoFocus
                    onSubmit={async text => {
                      const body = text.trim()
                      if (body === '') return
                      const sent = await $.session.send({ to: { sessionId: c.sessionId }, text: body })
                      $.ui.toast(sent.isDelivered ? `Sent to ${base(c.cwd)}` : `Not sent: ${sent.reason}`)
                      await update($, composeFor, () => '')
                    }}
                  />
                  <Button key={`cancel-${c.sessionId}`} plain label="Cancel" onPress={() => update($, composeFor, () => '')} />
                </Box>
              )}
            </Box>
          )
        })}
      </Box>
    )
  })
}
