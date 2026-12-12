import { describe, expect, it } from 'vitest'
import { checkFieldSites } from './check-mobile-dictation-field-ratchet.mjs'
import { checkMarks, collectDesktopFieldSites } from './check-desktop-dictation-field-ratchet.mjs'

const FILE = 'src/renderer/src/components/example/Example.tsx'

function scan(body) {
  return collectDesktopFieldSites(
    FILE,
    `export function Example() {\n  return (\n${body}\n  )\n}\n`
  )
}

describe('desktop dictation field ratchet', () => {
  it('reads each prose field and its mark', () => {
    const { sites, hasMic } = scan(`<>
      <textarea value={a} />
      <ImeTextarea data-dictation-mic value={a} />
      <Textarea data-dictation-mic={false} value={a} />
      <input value={a} />
      <FieldDictationMic inputRef={ref} />
    </>`)
    expect(sites.map((site) => [site.component, site.dictation])).toEqual([
      ['textarea', false],
      ['ImeTextarea', true],
      ['Textarea', false]
    ])
    expect(hasMic).toBe(true)
  })

  it('catches a new prose field that neither has the mic nor is listed', () => {
    const { sites } = scan('<ImeTextarea value={a} onChange={setA} />')
    expect(checkFieldSites(sites, [])).toEqual([`${FILE}:3: ImeTextarea without dictation`])
  })

  it('passes a listed field with its reason, and fails one more than counted', () => {
    const allowlist = [
      { file: FILE, component: 'textarea', count: 1, reason: 'A shell script, not prose.' }
    ]
    expect(checkFieldSites(scan('<textarea value={a} />').sites, allowlist)).toEqual([])
    const two = scan('<><textarea value={a} /><textarea value={b} /></>').sites
    expect(checkFieldSites(two, allowlist)).toHaveLength(1)
  })

  it('fails a field marked as having the mic when the file draws none', () => {
    const file = scan('<ImeTextarea data-dictation-mic value={a} />')
    expect(checkMarks([file])).toEqual([
      `${FILE}: a field is marked data-dictation-mic but the file renders no FieldDictationMic`
    ])
  })
})
