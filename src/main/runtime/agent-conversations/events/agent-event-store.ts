import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import type {
  AgentEvent,
  AgentEventPosition,
  AgentEventsResult
} from '#shared/agent-conversations/events/agent-event-contracts'
import { hardenSqliteDatabaseFiles } from '../../../sqlite/harden-database-files'
import { isSqliteCorruption } from '../../../sqlite/sqlite-read-failure'
import SyncDatabase from '../../../sqlite/sync-database'
import type { DeletedConversations } from './agent-event-deletions'

const KEEP_MS = 7 * 24 * 60 * 60_000
const KEEP_EVENTS = 20_000
const PRUNE_EVERY = 200

/** Every ID a deletion may name the session by. */
export type AgentEventSessionIds = { chat: string | null; provider: string | null }

export type NewAgentEvent = Omit<AgentEvent, 'seq'> & { ids: AgentEventSessionIds }

/** A pane's last recorded state, which the next start compares with what it finds. */
export type RecordedPane = {
  agent: AgentEvent['agent']
  stateStartedAt: number
  ids: AgentEventSessionIds
}

export type AgentEventsQuery = {
  after?: AgentEventPosition
  since?: number
  before?: number
  limit: number
}

/** This host's session events by sequence number, and the panes they left off at. */
export class AgentEventStore {
  /** Names this record: another one's sequence numbers never look current here. */
  private record = ''
  private writesSincePrune = 0
  private lostWrite = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): AgentEventStore {
    try {
      return AgentEventStore.openFile(path)
    } catch (error) {
      if (!isSqliteCorruption(error)) {
        throw error
      }
      // The new file is a new record, so readers hear that events were lost.
      for (const suffix of ['', '-wal', '-shm']) {
        rmSync(`${path}${suffix}`, { force: true })
      }
      return AgentEventStore.openFile(path)
    }
  }

  private static openFile(path: string): AgentEventStore {
    const db = new SyncDatabase(path, { timeout: 250 })
    try {
      db.pragma('journal_mode = WAL')
      // A cursor handed out must not outlive its event: reused numbers would skip the new ones.
      db.pragma('synchronous = FULL')
      db.pragma('secure_delete = ON')
      db.exec(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
          orca_session TEXT, chat_session TEXT, provider_session TEXT, event TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS panes (pane_key TEXT PRIMARY KEY, pane TEXT NOT NULL);
      `)
      hardenSqliteDatabaseFiles(path)
      const store = new AgentEventStore(db)
      store.record = store.meta('record') ?? ''
      if (store.record === '') {
        store.renameRecord()
      }
      return store
    } catch (error) {
      db.close()
      throw error
    }
  }

  /** Nothing was ever recorded here, so what is open now is not news. */
  isNew(): boolean {
    return this.meta('started') === null
  }

  panes(): Map<string, RecordedPane> {
    return new Map(
      this.db
        .prepare('SELECT pane_key, pane FROM panes')
        .all()
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only write() fills this table, from RecordedPane.
        .map((row) => [String(row.pane_key), JSON.parse(String(row.pane)) as RecordedPane])
    )
  }

  /** Events and the panes they leave behind, in one commit; a null pane is gone. */
  write(events: readonly NewAgentEvent[], panes: ReadonlyMap<string, RecordedPane | null>): void {
    try {
      this.inTransaction(() => {
        if (this.lostWrite) {
          this.renameRecord()
        }
        this.setMeta('started', '1')
        for (const { ids, ...event } of events) {
          this.db
            .prepare(
              'INSERT INTO events (at, orca_session, chat_session, provider_session, event) VALUES (?, ?, ?, ?, ?)'
            )
            .run(event.at, event.agent.orcaSessionId, ids.chat, ids.provider, JSON.stringify(event))
        }
        for (const [paneKey, pane] of panes) {
          if (pane) {
            this.db
              .prepare('INSERT OR REPLACE INTO panes (pane_key, pane) VALUES (?, ?)')
              .run(paneKey, JSON.stringify(pane))
          } else {
            this.db.prepare('DELETE FROM panes WHERE pane_key = ?').run(paneKey)
          }
        }
        this.writesSincePrune += events.length
        if (this.writesSincePrune >= PRUNE_EVERY) {
          this.prune()
        }
      })
      this.lostWrite = false
    } catch (error) {
      // The next write starts a new record, so readers learn that something is missing.
      this.lostWrite = true
      throw error
    }
  }

  prune(now = Date.now(), keepEvents = KEEP_EVENTS): void {
    this.writesSincePrune = 0
    const oldest = this.db
      .prepare(
        `SELECT MAX(
           COALESCE((SELECT MAX(seq) FROM events WHERE at < ?), 0),
           COALESCE((SELECT seq FROM events ORDER BY seq DESC LIMIT 1 OFFSET ?), 0)) AS seq`
      )
      .get(now - KEEP_MS, keepEvents)?.seq
    if (Number(oldest) > this.prunedThrough()) {
      this.db.prepare('DELETE FROM events WHERE seq <= ?').run(Number(oldest))
      this.setMeta('pruned_through', String(oldest))
    }
  }

  read({ after, since, before, limit }: AgentEventsQuery): AgentEventsResult {
    const head = this.head()
    if (after) {
      const lost =
        after.record !== this.record || after.seq > head
          ? 'replaced'
          : after.seq < this.prunedThrough()
            ? 'expired'
            : null
      if (lost) {
        return { position: this.at(head), events: [], more: false, lost }
      }
    }
    if (!after && since === undefined) {
      const events = this.select('seq < ? ORDER BY seq DESC LIMIT ?', before ?? head + 1, limit + 1)
      const more = events.length > limit
      return { position: this.at(head), events: events.slice(0, limit).toReversed(), more }
    }
    const events = this.select(
      'seq > ? AND at >= ? ORDER BY seq LIMIT ?',
      after?.seq ?? 0,
      since ?? 0,
      limit + 1
    )
    const more = events.length > limit
    const page = events.slice(0, limit)
    return { position: this.at(more ? (page.at(-1)?.seq ?? 0) : head), events: page, more }
  }

  /** Titles can quote a first question, so a deleted conversation keeps no event. */
  forget({ sessionIds, transcriptPaths }: DeletedConversations): void {
    const ids = new Set(sessionIds)
    const paths = transcriptPaths.filter((path) => path !== '')
    if (paths.length > 0) {
      for (const row of this.db
        .prepare('SELECT DISTINCT provider_session AS id FROM events WHERE provider_session <> ?')
        .all('')) {
        const id = String(row.id)
        if (paths.some((path) => path.includes(id))) {
          ids.add(id)
        }
      }
    }
    if (ids.size === 0) {
      return
    }
    const named = 'IN (SELECT value FROM json_each(?))'
    const list = JSON.stringify([...ids])
    const { changes } = this.db
      .prepare(
        `DELETE FROM events WHERE orca_session ${named} OR chat_session ${named} OR provider_session ${named}`
      )
      .run(list, list, list)
    if (changes > 0) {
      // The log would keep the deleted titles until its next checkpoint.
      this.db.pragma('wal_checkpoint(TRUNCATE)')
    }
  }

  close(): void {
    this.db.close()
  }

  private at(seq: number): AgentEventPosition {
    return { record: this.record, seq }
  }

  /** The last number given out, also when its event is deleted. */
  private head(): number {
    return Number(
      this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'events'").get()?.seq ?? 0
    )
  }

  private prunedThrough(): number {
    return Number(this.meta('pruned_through') ?? 0)
  }

  private select(where: string, ...values: number[]): AgentEvent[] {
    return this.db
      .prepare(`SELECT seq, event FROM events WHERE ${where}`)
      .all(...values)
      .map((row) => {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only write() fills this column, from NewAgentEvent.
        const event = JSON.parse(String(row.event)) as Omit<AgentEvent, 'seq'>
        return { seq: Number(row.seq), ...event }
      })
  }

  private renameRecord(): void {
    this.record = randomUUID()
    this.setMeta('record', this.record)
  }

  private meta(key: string): string | null {
    const value = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value
    return typeof value === 'string' ? value : null
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value)
  }

  private inTransaction(write: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      write()
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }
}
