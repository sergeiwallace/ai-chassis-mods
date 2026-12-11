import { expect, mock, test } from 'claude-code/testing'

const cmd = {
  command: 'gmail-inbox',
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 60 },
}

const slot = '3f3af1ecebbd1410ab417ec0d27bbfcb' + '5d340e177ae159b59fc8626c2dfd9175'
const path = `/synthetic/.claude/state/ai-harness/mods/mail/${slot}/pane.json`

test('only reads the session projection and refuses stale or malformed mail and the off command', async ($, on) => {
  const now = Date.UTC(2026, 10, 1)
  mock.clock(on, { now })
  let projection: string | undefined
  let closes = 0
  let reads = 0
  on('command.register', () => ({ value: { command: 'gmail-inbox' } }))
  on('session.start', (_, event) => ({ cwd: event.cwd }))
  on('session.id', () => ({ value: 'session' }))
  on('env.get', () => ({ value: '/synthetic' }))
  on('fs.read', (_, event) => {
    expect(event.path).toBe(path)
    reads += 1
    return projection === undefined ? { deny: 'missing' } : { value: projection }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => {
    closes += 1
    return { value: undefined }
  })
  await $.session.start({ cwd: '/synthetic', surface: 'terminal', isInteractive: true })

  const open = () => $.command.run({ ...cmd, args: '' })
  const view = {
    schema_version: 1,
    measured_at: new Date(now).toISOString(),
    expires_at: new Date(now + 1000).toISOString(),
    text: 'Synthetic released mail',
    draft_status: 'denied',
  }
  expect((await open()).text).toBe('Mail view not configured or unavailable. Refresh from the configured mail host.')
  projection = '{'
  expect((await open()).text).toBe('Mail view not configured or unavailable. Refresh from the configured mail host.')
  projection = JSON.stringify({ ...view, expires_at: new Date(now).toISOString() })
  expect((await open()).text).toBe('Mail view expired. Refresh from the configured mail host.')
  projection = JSON.stringify({ ...view, measured_at: new Date(now + 1).toISOString() })
  expect((await open()).text).toBe('Mail view expired. Refresh from the configured mail host.')
  projection = JSON.stringify(view)
  expect((await open()).text).toBe('Synthetic released mail\nDraft status: denied')
  expect((await $.command.run({ ...cmd, args: 'off' })).text).toBe('Gmail pane off.')
  expect((await open()).text).toBe('Gmail pane off.')
  expect(closes).toBe(1)
  expect(reads).toBe(5)
})
