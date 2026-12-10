import { describe, expect, it } from 'vitest'
import {
  checkFieldSites,
  checkHostScopes,
  collectFieldSites
} from './check-mobile-dictation-field-ratchet.mjs'

const FILE = 'mobile/src/example/Example.tsx'

function sites(body) {
  return collectFieldSites(FILE, `export function Example() {\n  return (\n${body}\n  )\n}\n`)
}

describe('mobile dictation field ratchet', () => {
  it('reads each component as written', () => {
    const found = sites(`<>
      <TextField value={a} onChangeText={setA} />
      <TextField dictation value={a} onChangeText={setA} />
      <TextField dictation={isAgent} value={a} onChangeText={setA} />
      <MessageBox value={a} onChangeText={setA} />
      <MessageBox dictation={false} value={a} onChangeText={setA} />
      <TextInputSheetContent dictation title="t" value={a} />
      <TextInput value={a} />
    </>`)
    expect(found.map((site) => [site.component, site.dictation])).toEqual([
      ['TextField', false],
      ['TextField', true],
      ['TextField', true],
      ['MessageBox', true],
      ['MessageBox', false],
      ['TextInputSheetContent', true],
      ['TextInput', false]
    ])
  })

  it('fails a new field without dictation that the allowlist does not name', () => {
    const found = sites('<TextField value={a} onChangeText={setA} />')
    expect(checkFieldSites(found, [])).toEqual([`${FILE}:3: TextField without dictation`])
  })

  it('fails one more field than the allowlist counts for its file', () => {
    const found = sites(`<>
      <TextField value={a} />
      <TextField value={b} />
    </>`)
    const allow = [{ file: FILE, component: 'TextField', count: 1, reason: 'A workspace name.' }]
    expect(checkFieldSites(found, allow)).toEqual([
      `${FILE}: 1 more TextField without dictation (lines 4, 5; 1 allowed: A workspace name.)`
    ])
  })

  it('passes allowlisted fields and asks to lower a count that is now too high', () => {
    const found = sites('<TextField value={a} />')
    const exact = [{ file: FILE, component: 'TextField', count: 1, reason: 'A workspace name.' }]
    expect(checkFieldSites(found, exact)).toEqual([])
    const stale = [{ file: FILE, component: 'TextField', count: 2, reason: 'A workspace name.' }]
    expect(checkFieldSites(found, stale)).toEqual([
      `${FILE}: TextField allowlist says 2, found 1; lower the count in config/mobile-dictation-field-allowlist.json`
    ])
  })

  it('wants a reason for every allowlisted field', () => {
    const found = sites('<TextField value={a} />')
    const allow = [{ file: FILE, component: 'TextField', count: 1, reason: '' }]
    expect(checkFieldSites(found, allow)).toEqual([
      `${FILE}: TextField needs a reason it takes no dictation`
    ])
  })

  it('wants the field scope wherever a dictation host is mounted', () => {
    const host = '<MobileDictationHostProvider><Form /></MobileDictationHostProvider>'
    const scoped =
      '<MobileDictationHostProvider><MobileFieldDictationScope hostId={id}><Form /></MobileFieldDictationScope></MobileDictationHostProvider>'
    expect(checkHostScopes(new Map([[FILE, scoped]]))).toEqual([])
    expect(checkHostScopes(new Map([[FILE, host]]))).toEqual([
      `${FILE}: MobileDictationHostProvider without MobileFieldDictationScope`
    ])
  })
})
