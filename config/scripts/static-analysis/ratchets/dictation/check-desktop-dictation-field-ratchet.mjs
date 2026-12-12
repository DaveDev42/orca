import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { readTrackedSources } from '../../ratchet-baseline/ratchet-baseline.mjs'
import { checkFieldSites } from './check-mobile-dictation-field-ratchet.mjs'

// Fork: the desktop twin of the phone's field ratchet. Every desktop field takes the dictation shortcut, but a
// prose field (a multi-line text box) also shows the mic, as the composer does: the field is marked
// `data-dictation-mic` and its file renders FieldDictationMic or NativeChatDictationButton. Each prose field
// without the mic is listed in the allowlist with the reason, so a new one fails until it gets the mic or says
// why not.

export const ALLOWLIST_PATH = 'config/desktop-dictation-field-allowlist.json'
const SCAN_ROOTS = ['src/renderer/src']
const FIELDS = new Set(['textarea', 'Textarea', 'ImeTextarea'])
const MICS = new Set(['FieldDictationMic', 'NativeChatDictationButton'])
const MARK = 'data-dictation-mic'

function isScannedPath(rel) {
  return (
    SCAN_ROOTS.some((root) => rel.startsWith(`${root}/`)) &&
    rel.endsWith('.tsx') &&
    !/\.(test|spec|fixture|stories)\.tsx$/.test(rel) &&
    !/[-.]fixtures?\.tsx$/.test(rel) &&
    !/(?:^|\/)(?:__fixtures__|__tests__|test-support)\//.test(rel)
  )
}

function marked(attributes) {
  for (const attribute of attributes.properties) {
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === MARK) {
      const value = attribute.initializer
      return !(
        value &&
        ts.isJsxExpression(value) &&
        value.expression?.kind === ts.SyntaxKind.FalseKeyword
      )
    }
  }
  return false
}

/** Every prose field element in one file, whether it is marked as having the mic, and whether the file draws a mic. */
export function collectDesktopFieldSites(rel, text) {
  const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const sites = []
  let hasMic = false
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(source)
      if (MICS.has(name)) {
        hasMic = true
      }
      if (FIELDS.has(name)) {
        sites.push({
          file: rel,
          component: name,
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          dictation: marked(node.attributes)
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { sites, hasMic }
}

/** Problems with the marks themselves: a field marked as having the mic in a file that draws none. */
export function checkMarks(files) {
  return files
    .filter(({ sites, hasMic }) => !hasMic && sites.some((site) => site.dictation))
    .map(
      ({ sites }) =>
        `${sites[0].file}: a field is marked ${MARK} but the file renders no FieldDictationMic`
    )
}

export function collectDesktopFiles(root = process.cwd()) {
  const sources = readTrackedSources(root, SCAN_ROOTS, isScannedPath)
  return [...sources]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([rel, text]) => collectDesktopFieldSites(rel, text))
}

export function readAllowlist(root = process.cwd()) {
  return JSON.parse(readFileSync(path.join(root, ALLOWLIST_PATH), 'utf8')).fields
}

function main() {
  const root = process.cwd()
  const files = collectDesktopFiles(root)
  const sites = files.flatMap((file) => file.sites)
  if (process.argv.includes('--list')) {
    for (const site of sites) {
      console.log(`${site.dictation ? 'yes' : 'no '}\t${site.component}\t${site.file}:${site.line}`)
    }
  }
  const problems = [...checkMarks(files), ...checkFieldSites(sites, readAllowlist(root))]
  const withMic = sites.filter((site) => site.dictation).length
  if (problems.length > 0) {
    console.error('Desktop prose fields without the dictation mic:')
    for (const problem of problems) {
      console.error(`  ${problem}`)
    }
    console.error(
      `Give the field the mic (FieldDictationMic beside it, and ${MARK} on the field) or list it in ` +
        `${ALLOWLIST_PATH} with why it takes none (code, a script, a path, a secret, a name).`
    )
    process.exitCode = 1
    return
  }
  console.log(
    `Desktop dictation fields OK: ${sites.length} prose fields, ${withMic} with the mic, ` +
      `${sites.length - withMic} allowlisted.`
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main()
}
