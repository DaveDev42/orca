import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const FILTER_FLAGS = [
  'state',
  'project',
  'title',
  'path',
  'worktree',
  'agent',
  'kind',
  'owner',
  'item',
  'except'
]

const FILTER_USAGE =
  '[--state <list>] [--project <list>] [--title <list>] [--path <list>] [--worktree <selector>] [--agent <list>] [--kind <list>] [--owner <list>] [--item <list>] [--except <list>]'

const FILTER_NOTE =
  'Filters take several values separated by commas, any of which may match; different filters must all match. `*` stands for any text and case is ignored; quote a value with `*` so your shell leaves it alone. They are checked for every change, so agents started later match too.'

const OWNER_NOTE =
  "--owner and --item ask this computer, where the bots live: a bot's own chats, the workers it started here or on a paired server, and the items those were started for or that are open in the bot's chat. A session a person opened has neither."

const HOSTS_NOTE =
  "--hosts takes `local` and saved servers by name or ID (`orca environment list` shows them). A person turns each server's session events on in Settings → Remote Orca Servers; `*` covers only those and this computer, and naming one that is off is an error. Nothing connects to a server that is off. Each host reports only the agents it runs itself, never those it reaches over SSH."

const LINES_NOTE =
  "--json prints one JSON object per line, each with its `host` and a `cursor`. `change` is one agent that `opened`, changed `status`, `closed` or was `named`, with its `previousState`; `late` means it happened while Orca was not running there. `events_lost` says the cursor is too old (events are kept 7 days, at most 20,000) or from another record; what is open now follows as a `snapshot`. No line holds an agent's reply; read it with `orca agent read <id>`."

export const AGENT_CONVERSATION_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'list'],
    summary: 'List agents, chats and terminals, with their Orca session IDs',
    rootHelp: {
      section: 'Agents',
      summary: 'List open agents, chats and terminals, with their Orca session IDs'
    },
    usage: `orca agent list ${FILTER_USAGE} [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, ...FILTER_FLAGS],
    notes: [
      "Lists agents in this Orca host's workspaces: chats and terminal agents alike, each with its `orca_session_id:` ID. A terminal agent shows no ID until it first reports to Orca.",
      'A chat keeps its ID across /clear; a terminal agent gets a new one when /clear starts a new conversation.',
      FILTER_NOTE,
      OWNER_NOTE,
      '--state takes working, blocked, waiting and done. blocked and waiting both mean the agent needs a person; which one appears depends on the agent, so check both.',
      'To see which agent CLIs are installed and can be launched, use `orca agent installed`.',
      'Agents on other hosts are not listed here; the output names those hosts and the `--environment` that lists them.',
      'A finished terminal agent stays listed as done while asleep, even after Orca restarts, unless it was reopened and slept again before doing anything new. An agent put to sleep mid-turn is not listed. After reopening, a terminal agent reappears only once it reports to Orca (for Codex, on its next turn). `orca agent read <id>` still reads it, except a sleeping WSL agent on Windows.'
    ],
    examples: [
      'orca agent list --json',
      'orca agent list --worktree active --state working',
      'orca agent list --state waiting,blocked --title "release*"'
    ]
  },
  {
    path: ['agent', 'watch'],
    summary: 'Print agent status changes as they happen, on one host or several',
    rootHelp: { section: 'Agents', summary: 'Print agent status changes as they happen' },
    usage: `orca agent watch [--hosts <list>] ${FILTER_USAGE} [--cursor <c>] [--timeout <seconds>] [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, ...FILTER_FLAGS, 'hosts', 'cursor', 'timeout'],
    notes: [
      'Runs until stopped or until --timeout, for chats and terminal agents alike. Every line is complete and printed at once, so a tool that turns each output line into a notification can read it.',
      HOSTS_NOTE,
      FILTER_NOTE,
      '--state prints an agent when it enters one of those states, not what happens inside it or when it closes.',
      OWNER_NOTE,
      LINES_NOTE,
      'Without --cursor it opens with a `snapshot` of the matching agents of each host. With the cursor of the last line you read, it continues right after that line, also after a restart: a change can print twice, but none is skipped. The cursor holds only places, so filters may differ; without --hosts it continues on its own hosts.',
      '`host` says a host was connected, disconnected (once per drop, retried until it answers) or unsupported. `resumable: false` marks an older Orca that keeps no record: what changes while it is away is compared when it is back.',
      'The last line is `end` with a reason and a cursor. Exits 0 when --timeout ran out or it was stopped (SIGINT, SIGTERM), 1 after an error. If it was killed there is no `end`; continue from the last line you read.',
      'It never starts an agent, wakes a stopped WSL host or keeps one running. Changes Orca only infers later, such as a status going stale, are not printed; read `orca agent list` when you need certainty.'
    ],
    examples: [
      "orca agent watch --hosts '*' --state waiting,blocked --except me --json",
      'orca agent watch --hosts "local,Build server" --project api --json'
    ]
  },
  {
    path: ['agent', 'events'],
    summary: 'Read past agent status changes, on one host or several',
    rootHelp: { section: 'Agents', summary: 'Read past agent status changes' },
    usage: `orca agent events [--hosts <list>] ${FILTER_USAGE} [--since <iso>] [--cursor <c>] [--limit <n>] [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, ...FILTER_FLAGS, 'hosts', 'since', 'cursor', 'limit'],
    notes: [
      'Prints recorded changes and ends, for chats and terminal agents alike: the newest ones, or with --since or --cursor the oldest ones after that.',
      HOSTS_NOTE,
      FILTER_NOTE,
      OWNER_NOTE,
      LINES_NOTE,
      'Pass the last cursor to `orca agent watch --cursor` to follow on without a gap, or back to `orca agent events --cursor` for the next page. Changes are in order within one host; between hosts, whose clocks differ, they are only sorted by time.',
      'The last line is `end`: `complete`, `limit` when more follow, or `error` when a host could not be read; the cursor keeps its place there. Exits 0 for complete and limit, 1 for error.'
    ],
    examples: [
      'orca agent events --since 2026-08-01T00:00:00Z --state done --json',
      "orca agent events --hosts '*' --limit 20"
    ]
  },
  {
    path: ['agent', 'show'],
    summary: 'Show where an agent is, by its Orca session ID',
    rootHelp: { section: 'Agents', summary: 'Show where an agent is open, by its Orca session ID' },
    usage: 'orca agent show <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    positionalArgs: ['id'],
    notes: [
      '<id> is the `orca_session_id:` ID from `orca agent list` or Copy Orca Session ID.',
      'An agent resumed in two panes shows both; one that is closed shows none. A listed sleeping terminal agent shows its last state and where it wakes when its workspace is reopened.'
    ],
    examples: ['orca agent show orca_session_id:3540ecf3-47c3-4876-b825-81bf5d6b3595 --json']
  },
  {
    path: ['agent', 'read'],
    summary: 'Read what an agent said, by its Orca session ID',
    rootHelp: { section: 'Agents' },
    usage: 'orca agent read <id> [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'limit'],
    positionalArgs: ['id'],
    notes: [
      "Reads the conversation, not a terminal screen: a chat's history, or a terminal agent's own transcript. The agent need not be running, and reading never starts it.",
      '--limit is the number of newest entries (default 20, at most 100).',
      'The output can start with a state for the latest turn this history records: `working` means it shows an unfinished turn, so its reply may not be there yet. A terminal agent that exited mid-turn may keep reading `working`; check `orca agent show`. No state means unknown, never done. `orca agent list` and `show` report the last state known to Orca, which may differ.',
      'A terminal agent can be read while Orca knows where its transcript is: while it is open, or asleep in a workspace. On Windows, a sleeping agent that ran in WSL can be read once its tab is reopened.'
    ],
    examples: [
      'orca agent read orca_session_id:3540ecf3-47c3-4876-b825-81bf5d6b3595 --limit 10',
      'orca agent read orca_session_id:3540ecf3-47c3-4876-b825-81bf5d6b3595 --json'
    ]
  },
  {
    path: ['agent', 'send'],
    summary: 'Send a message to a chat agent, by its Orca session ID',
    rootHelp: { section: 'Agents' },
    usage: 'orca agent send <id> <text> [--now] [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'text', 'now', 'retry-request'],
    booleanFlags: ['now'],
    positionalArgs: ['id', 'text'],
    notes: [
      'Sends <text> to the chat <id> names, on the host it runs on; add `--environment <host>` for a chat on a paired host. Terminal agents are refused; message one with `orca orchestration send` to its terminal handle, which `orca agent show` lists.',
      "A busy chat queues the message behind its current turn, as a person's message would; --now steers the running turn instead.",
      '"Accepted" means the chat took the message, not that the agent read or answered it. Follow it with `orca agent wait <request-id>`.',
      'If the reply is lost, rerun the exact command with `--retry-request <request-id>`: it only replays the earlier send, never sends twice, and refuses when the host no longer has its receipt. Replay is available while the host still retains the receipt (normally up to about 30 days), only on the same host and from the same caller.'
    ],
    examples: [
      'orca agent send orca_session_id:3540ecf3-47c3-4876-b825-81bf5d6b3595 "Run the tests again" --json'
    ]
  },
  {
    path: ['agent', 'wait'],
    summary: 'Wait for the turn that took an `agent send` message to end',
    rootHelp: { section: 'Agents', summary: 'Wait for the turn that took an agent send to end' },
    usage: 'orca agent wait <request-id> [--timeout <seconds>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'request-id', 'timeout'],
    positionalArgs: ['request-id'],
    notes: [
      '<request-id> is the one `orca agent send` printed. Run it against the same host as the send (the same `--environment`).',
      "done: the turn that took the message ended, with its outcome; only success means it answered. shared: the message joined a turn another message opened. timed_out: still queued or running when --timeout ran out (default 60, at most 600). unproven: Orca can't tell which turn handled it, or the host no longer keeps the send's receipt. fenced: the chat's conversation was replaced. refused: the agent refused it before any turn.",
      'Exits 0 only for done; 2 for timed_out; 1 otherwise. Read the reply with `orca agent read <id>`.'
    ],
    examples: ['orca agent wait 0d6f3f0e-6b0d-4b8e-9d4c-3f2a1b0c9d8e --timeout 300 --json']
  }
]
