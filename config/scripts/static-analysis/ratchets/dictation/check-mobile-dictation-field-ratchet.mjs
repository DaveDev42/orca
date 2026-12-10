import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { readTrackedSources } from '../../ratchet-baseline/ratchet-baseline.mjs'

// Fork: every text field on the phone takes dictation unless it holds no prose. A field drawn with
// TextField, FieldTextInput or TextInputSheetContent/TextInputModal opts in with `dictation`;
// MessageBox has it unless `dictation={false}`; a bare TextInput wires its own mic. Each field
// without dictation is listed in the allowlist with the reason, so a new one fails until someone
// gives it dictation or says why not. A field's mic is drawn only under a MobileFieldDictationScope,
// so a file that mounts a dictation host must mount the scope too.

export const ALLOWLIST_PATH = 'config/mobile-dictation-field-allowlist.json'
const SCAN_ROOTS = ['mobile/src', 'mobile/app']
// The component, and whether it has dictation when `dictation` is not written.
const FIELDS = new Map([
  ['TextInput', null],
  ['TextField', false],
  ['FieldTextInput', false],
  ['MessageBox', true],
  ['TextInputSheetContent', false],
  ['TextInputModal', false]
])
const MIN_REASON_LENGTH = 12

function isScannedPath(rel) {
  return (
    SCAN_ROOTS.some((root) => rel.startsWith(`${root}/`)) &&
    rel.endsWith('.tsx') &&
    !/\.(test|spec|fixture|stories)\.tsx$/.test(rel) &&
    !/(?:^|\/)(?:__fixtures__|__tests__|test-support)\//.test(rel)
  )
}

function dictationAttribute(attributes) {
  for (const attribute of attributes.properties) {
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === 'dictation') {
      return attribute
    }
  }
  return null
}

/** 'on', 'off', or 'unset' as the element writes it. */
function writtenDictation(attribute) {
  if (!attribute) {
    return 'unset'
  }
  const value = attribute.initializer
  if (!value) {
    return 'on'
  }
  if (ts.isJsxExpression(value) && value.expression) {
    if (value.expression.kind === ts.SyntaxKind.FalseKeyword) {
      return 'off'
    }
    return 'on'
  }
  return 'on'
}

/** Every field element in one file: its component, line, and whether it has dictation. */
export function collectFieldSites(rel, text) {
  const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const sites = []
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(source)
      if (FIELDS.has(name)) {
        const fallback = FIELDS.get(name)
        const written = writtenDictation(dictationAttribute(node.attributes))
        const dictation =
          name === 'TextInput' ? false : written === 'unset' ? fallback : written === 'on'
        sites.push({
          file: rel,
          component: name,
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          dictation
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return sites
}

/** Files that mount a dictation host without the scope that gives their plain fields a mic. */
export function checkHostScopes(sources) {
  const problems = []
  for (const [rel, text] of sources) {
    if (/<MobileDictationHostProvider\b/.test(text) && !/<MobileFieldDictationScope\b/.test(text)) {
      problems.push(`${rel}: MobileDictationHostProvider without MobileFieldDictationScope`)
    }
  }
  return problems
}

function readMobileSources(root) {
  return readTrackedSources(root, SCAN_ROOTS, isScannedPath)
}

export function collectMobileFieldSites(root = process.cwd(), sources = readMobileSources(root)) {
  const sites = []
  for (const [rel, text] of [...sources].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    sites.push(...collectFieldSites(rel, text))
  }
  return sites
}

export function readAllowlist(root = process.cwd()) {
  const parsed = JSON.parse(readFileSync(path.join(root, ALLOWLIST_PATH), 'utf8'))
  return parsed.fields
}

/** Problems as lines to print; empty when every field without dictation is listed with a reason. */
export function checkFieldSites(sites, allowlist) {
  const counts = new Map()
  for (const site of sites) {
    if (!site.dictation) {
      const key = `${site.file}\t${site.component}`
      const entry = counts.get(key) ?? []
      entry.push(site.line)
      counts.set(key, entry)
    }
  }
  const problems = []
  const listed = new Set()
  for (const entry of allowlist) {
    const key = `${entry.file}\t${entry.component}`
    if (listed.has(key)) {
      problems.push(`${entry.file}: ${entry.component} is listed twice`)
    }
    listed.add(key)
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < MIN_REASON_LENGTH) {
      problems.push(`${entry.file}: ${entry.component} needs a reason it takes no dictation`)
    }
    const lines = counts.get(key) ?? []
    if (lines.length > entry.count) {
      problems.push(
        `${entry.file}: ${lines.length - entry.count} more ${entry.component} without dictation ` +
          `(lines ${lines.join(', ')}; ${entry.count} allowed: ${entry.reason})`
      )
    } else if (lines.length < entry.count) {
      problems.push(
        `${entry.file}: ${entry.component} allowlist says ${entry.count}, found ${lines.length}; ` +
          `lower the count in ${ALLOWLIST_PATH}`
      )
    }
  }
  for (const [key, lines] of counts) {
    if (!listed.has(key)) {
      const [file, component] = key.split('\t')
      problems.push(`${file}:${lines.join(',')}: ${component} without dictation`)
    }
  }
  return problems
}

function main() {
  const root = process.cwd()
  const sources = readMobileSources(root)
  const sites = collectMobileFieldSites(root, sources)
  if (process.argv.includes('--list')) {
    for (const site of sites) {
      console.log(`${site.dictation ? 'yes' : 'no '}\t${site.component}\t${site.file}:${site.line}`)
    }
  }
  const problems = [...checkFieldSites(sites, readAllowlist(root)), ...checkHostScopes(sources)]
  const withDictation = sites.filter((site) => site.dictation).length
  if (problems.length > 0) {
    console.error('Mobile text fields without dictation:')
    for (const problem of problems) {
      console.error(`  ${problem}`)
    }
    console.error(
      'Give the field dictation (TextField/FieldTextInput/TextInputSheetContent `dictation`, ' +
        'MessageBox by default, a bare TextInput through useMobileTextFieldMic) or list it in ' +
        `${ALLOWLIST_PATH} with why it takes none (a name, code, address, secret, search, path).`
    )
    process.exitCode = 1
    return
  }
  console.log(
    `Mobile dictation fields OK: ${sites.length} fields, ${withDictation} with dictation, ` +
      `${sites.length - withDictation} allowlisted.`
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main()
}
