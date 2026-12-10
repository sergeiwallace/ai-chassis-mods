import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const CMD_BASE = {
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 120 },
}

const HOST_CLOSE_CMD = '__host-close'
const hostClose = {
  name: 'host-close',
  tier: 'builtin' as const,
  register(on: On) {
    on('command.run', { command: '__host-close' }, async ($) => {
      await $.ui.close({ id: 'gmail-inbox' })
      return {}
    })
  },
}

test('a missing projection has a static command reply', async ($, on) => {
  on('command.register', () => ({ value: { command: 'gmail-inbox' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: '/synthetic' }))
  on('session.id', () => ({ value: 'session' }))
  on('fs.read', () => ({ deny: 'missing' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/synthetic', surface: 'terminal', isInteractive: true })
  const answer = await $.command.run({ ...CMD_BASE, command: 'gmail-inbox', args: '' })
  expect(answer.text).toBe('Mail view not configured or unavailable. Refresh from the configured mail host.')
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(
    `released mail expands within the band and Escape closes the optional pane (${surface})`,
    { plugins: [hostClose] },
    async ($, on) => {
    const now = Date.UTC(2026, 10, 1)
    const clock = mock.clock(on, { now })
    let projection: string | undefined
    const opened: unknown[] = []
    on('command.register', () => ({ value: { command: 'gmail-inbox' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('env.get', () => ({ value: '/synthetic' }))
    on('session.id', () => ({ value: 'session' }))
    on('fs.read', () => projection === undefined ? { deny: 'missing' } : { value: projection })
    on('ui.open', (_, e) => {
      opened.push(e)
      return { value: { isPlaced: true } }
    })
    on('ui.close', () => ({ value: undefined }))
    on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Box', props: { key: 'beneath' }, children: [] }))
    await $.session.start({ cwd: '/synthetic', surface, isInteractive: true })

    const mount = (hasSurvey = false) => $.ui.mount({
      plugin: 'gmail-inbox',
      component: 'AbovePrompt',
      surface,
      props: {
        hasSurvey, bodyColumns: 120, maxRows: 2, isCollapsed: false, isWorking: false,
        scroll: { offset: 0, bodyRows: 2 }, view: {},
      },
      viewport: { columns: 120, rows: 30, isFullscreen: false },
    })
    expect(JSON.stringify(await (await mount()).drawn())).not.toContain('gmail-band')
    projection = JSON.stringify({
      schema_version: 1,
      measured_at: new Date(now).toISOString(),
      expires_at: new Date(now + 1000).toISOString(),
      text: '\nReleased Gmail\n/exit **inert**\nThird line',
      draft_status: 'denied',
    })
    expect(JSON.stringify(await (await mount(true)).drawn())).not.toContain('Released Gmail')
    const ui = await mount()
    let drawing = JSON.stringify(await ui.drawn())
    expect(drawing).toContain('gmail-band')
    expect(drawing).toContain('"flexDirection":"column"')
    expect(drawing).toContain('Released Gmail | Draft status: denied')
    expect(drawing).not.toContain('/exit **inert**')
    await ui.press({ key: 'gmail-band:expand' })
    drawing = JSON.stringify(await ui.drawn())
    expect(drawing).toContain('/exit **inert**')
    expect(drawing).not.toContain('Third line')
    expect(drawing).not.toContain('"type":"Markdown"')
    expect(drawing).not.toContain('"type":"Link"')
    expect(opened).toEqual([])

    await ui.press({ key: 'gmail-band:pane' })
    expect(opened[0]).toMatchObject({ id: 'gmail-inbox', focus: true, closeOnEscape: true })
    expect(JSON.stringify(await ui.drawn())).toContain('[close]')
    await $.command.run({ ...CMD_BASE, command: HOST_CLOSE_CMD, args: '' })
    expect(JSON.stringify(await ui.drawn())).toContain('[pane]')
    await clock.advance(1000)
    await ui.redraw()
    expect(JSON.stringify(await ui.drawn())).not.toContain('gmail-band')
  },
  )
}
