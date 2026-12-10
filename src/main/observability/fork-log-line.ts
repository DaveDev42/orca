// Fork: console output is not kept on a packaged build (notably macOS), so each line also goes to
// the local trace file (main.trace.ndjson in the logs folder, kept unless diagnostics are off).
import { startSpan } from './tracer'

/** `line` is persisted as is, so callers pass only enums, counts and HTTP statuses. */
export function writeForkLogLine(
  name: string,
  line: string,
  attributes: Record<string, string | number | boolean | null>
): void {
  console.info(line)
  try {
    startSpan(name, { attributes: { line, ...attributes } }).end()
  } catch {
    // Optional diagnostics must never fail the caller.
  }
}
