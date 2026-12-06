import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'session-board',
  component: 'Pane',
  requestId: 'session-board',
  props: {
    title: 'Sessions',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const NOW = 1_800_000_000_000

const other = {
  sessionId: 'bbbbbbbb-other',
  cwd: '/work/other-repo',
  branch: 'feature/x',
  status: 'waiting',
  waitingFor: 'permission prompt',
  contextPercent: 42,
  lastActiveAt: NOW - 5 * 60_000,
  heartbeatAt: NOW - 10_000,
  tasks: [
    { id: '1', subject: 'Write migration', status: 'in_progress', activeForm: 'Writing migration' },
    { id: '2', subject: 'Set up repo', status: 'completed' },
  ],
}

test('the board shows this session and another, with their tasks', async ($, on) => {
  const store = new Map<string, unknown>([['s:' + other.sessionId, other]])

  on('session.id', () => ({ value: 'aaaaaaaa-self' }))
  on('session.cwd', () => ({ value: '/work/my-project' }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { window: 200_000, percent: 10 }, rateLimits: [] } }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'main\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => (store.set(e.key, e.value), { value: undefined }))
  on('store.delete', (_, e) => (store.delete(e.key), { value: undefined }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: { task: { id: '7', subject: 'Add RLS tests' } } }))

  await $.session.start({ cwd: '/work/my-project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'TaskCreate', subject: 'Add RLS tests', description: 'cover tenants' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /my-project/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /other-repo/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /waiting · permission prompt/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /Writing migration/ }))?.text).toBeTruthy()
    // Completed tasks start collapsed.
    expect(await ui.find({ type: 'Text', text: /Set up repo/ })).toBeFalsy()
    await ui.unmount()
  }
})
