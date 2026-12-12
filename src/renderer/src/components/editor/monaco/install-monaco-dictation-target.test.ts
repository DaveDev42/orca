// @vitest-environment happy-dom
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { stubCanvasMeasureText } from '@/test-support/monaco/canvas-measure-text-stub'
import { insertDictatedText, installMonacoDictationTarget } from './install-monaco-dictation-target'
import {
  captureInsertionTarget,
  insertText
} from '@/components/dictation/dictation-insertion-target'

beforeEach(() => {
  stubCanvasMeasureText()
})

afterEach(() => {
  monaco.editor.getEditors().forEach((editor) => editor.dispose())
  monaco.editor.getModels().forEach((model) => model.dispose())
  document.body.replaceChildren()
})

function editorWith(
  text: string,
  line: number,
  column: number
): monaco.editor.IStandaloneCodeEditor {
  const host = document.createElement('div')
  document.body.append(host)
  const editor = monaco.editor.create(host, { model: monaco.editor.createModel(text, 'markdown') })
  editor.setPosition({ lineNumber: line, column })
  return editor
}

it('types dictated words at the cursor, spaced from their neighbours, and leaves the cursor after them', () => {
  const editor = editorWith('# Notes\nShip it', 2, 8)
  expect(insertDictatedText(monaco, editor, 'today.')).toBe(true)
  expect(editor.getValue()).toBe('# Notes\nShip it today.')
  expect(editor.getPosition()).toMatchObject({ lineNumber: 2, column: 15 })
  editor.trigger('test', 'undo', null)
  expect(editor.getValue()).toBe('# Notes\nShip it')
})

it('refuses a read-only editor, so the words go to the clipboard instead', () => {
  const editor = editorWith('const a = 1', 1, 1)
  editor.updateOptions({ readOnly: true })
  expect(insertDictatedText(monaco, editor, 'hello')).toBe(false)
  expect(editor.getValue()).toBe('const a = 1')
})

it('makes a focused editor a dictation target that lands through its API', async () => {
  installMonacoDictationTarget(monaco)
  const editor = editorWith('Hello', 1, 6)
  const focused = editor.getDomNode()!.querySelector<HTMLElement>('textarea, .native-edit-context')
  const inside = focused ?? editor.getDomNode()!
  inside.tabIndex = 0
  inside.focus()
  const target = captureInsertionTarget()
  expect(target?.kind).toBe('editor')
  await expect(insertText('world', target!)).resolves.toBe(true)
  expect(editor.getValue()).toBe('Hello world')
})
