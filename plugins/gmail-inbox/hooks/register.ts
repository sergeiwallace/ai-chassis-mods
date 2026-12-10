const PANE_ID = 'gmail-inbox'
const OPEN_PANE = { id: PANE_ID, title: 'Gmail inbox', focus: true, closeOnEscape: true }
const EXPIRED = 'Mail view expired. Refresh from the configured mail host.'
const UNAVAILABLE = 'Mail view not configured or unavailable. Refresh from the configured mail host.'

async function readPane($) {
  try {
    const home = await $.env.get('HOME')
    if (!home) return { notice: UNAVAILABLE }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(await $.session.id()))
    const session = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const raw = await $.fs.read(`${home}/.claude/state/ai-harness/mods/mail/${session}/pane.json`)
    const pane = JSON.parse(raw)
    const now = await $.clock.now()
    const expiry = Date.parse(pane.expires_at)
    const measured = Date.parse(pane.measured_at)
    const statuses = [null, 'ok', 'denied', 'private-review-required', 'SERVICE_UNAVAILABLE']
    if (Object.keys(pane).sort().join(',') !== 'draft_status,expires_at,measured_at,schema_version,text'
      || pane.schema_version !== 1 || typeof pane.text !== 'string'
      || typeof pane.expires_at !== 'string' || typeof pane.measured_at !== 'string'
      || !statuses.includes(pane.draft_status)
      || !Number.isFinite(expiry) || !Number.isFinite(measured)
      || measured > now || expiry <= now) {
      return { notice: EXPIRED }
    }
    return { pane }
  } catch {
    return { notice: UNAVAILABLE }
  }
}

const draftLine = pane => pane.draft_status ? `Draft status: ${pane.draft_status}` : ''

async function paneText($) {
  const { pane, notice } = await readPane($)
  if (!pane) return notice
  const draft = draftLine(pane)
  return draft ? `${pane.text}\n${draft}` : pane.text
}

export function register(on) {
  let enabled = true
  let paneOpen = false
  let expanded = false

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'gmail-inbox', description: 'Show released mail, or turn this pane off', argumentHint: '[off]', immediate: true })
    return next(e)
  })

  on('command.run', async ($, e, next) => {
    if (e.command !== 'gmail-inbox') return next(e)
    if (e.args.trim() === 'off') {
      enabled = false
      await $.ui.close({ id: PANE_ID })
      $.ui.invalidate('ui.render')
      return { text: 'Gmail pane off.' }
    }
    if (!enabled) return { text: 'Gmail pane off.' }
    const text = await paneText($)
    await $.ui.open(OPEN_PANE)
    paneOpen = true
    $.ui.invalidate('ui.render')
    return { text }
  }).catch(() => ({ text: 'Mail view unavailable. Open the private mail status page.' }))

  on('ui.close', { id: 'gmail-inbox' }, async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined && paneOpen) {
      paneOpen = false
      $.ui.invalidate('ui.render')
    }
    return result
  }).catch((_$, e, next) => next(e))

  on('ui.render', async ($, e, next) => {
    if (!enabled) return next(e)
    if (e.component === 'Pane' && e.requestId === PANE_ID) {
      return { type: 'Text', children: [await paneText($)] }
    }
    if (e.component !== 'AbovePrompt' || e.props?.hasSurvey) return next(e)
    const maxRows = e.props?.maxRows ?? 10
    const columns = e.props?.bodyColumns ?? 120
    if (maxRows < 1 || columns < 1) return next(e)
    const { pane } = await readPane($)
    if (!pane) return next(e)
    const lines = pane.text.split(/\r?\n/).map(line => line.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()).filter(Boolean)
    const summary = [lines[0], draftLine(pane)].filter(Boolean).join(' | ')
    if (!summary) return next(e)

    const { Box, Text, Button } = await $.ui.resolve(e)
    const controls = [
      ...(lines.length <= 1 || maxRows < 2 ? [] : [{
        key: 'gmail-band:expand',
        label: expanded ? '[summary]' : '[more]',
        onPress: () => {
          expanded = !expanded
          $.ui.invalidate('ui.render')
        },
      }]),
      {
        key: 'gmail-band:pane',
        label: paneOpen ? '[close]' : '[pane]',
        onPress: async () => {
          if (paneOpen) {
            await $.ui.close({ id: PANE_ID })
          } else {
            await $.ui.open(OPEN_PANE)
            paneOpen = true
            $.ui.invalidate('ui.render')
          }
        },
      },
    ]
    let summaryWidth = columns
    const buttons = []
    for (const control of controls) {
      const cost = 1 + control.label.length
      if (cost >= summaryWidth) continue
      summaryWidth -= cost
      buttons.push(Button({ ...control, plain: true, hover: { inverse: true } }))
    }
    const trim = (text, max) => (text.length <= max ? text : max <= 1 ? text.slice(0, max) : `${text.slice(0, max - 1)}...`.slice(0, max))
    const children = [
      Box({
        key: 'gmail-band:summary',
        flexDirection: 'row',
        columnGap: 1,
        children: [Text({ wrap: 'truncate-end', children: trim(summary, summaryWidth) }), ...buttons],
      }),
      ...(expanded ? lines.slice(1, maxRows).map(line =>
        Box({ flexDirection: 'row', paddingLeft: 2, children: [Text({ wrap: 'truncate-end', children: trim(line, Math.max(1, columns - 2)) })] })
      ) : []),
    ]
    const band = Box({ key: 'gmail-band', flexDirection: 'column', width: columns, children })
    return Box({ flexDirection: 'column', children: [band, await next(e)] })
  })
}
