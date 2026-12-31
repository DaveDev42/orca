const HOSTS =
  "--hosts <list>         Hosts, separated by commas: local, saved servers by name or ID, or '*' for this computer and every server with session events on"

const CURSOR =
  '--cursor <c>           Continue after a line `agent events` or `agent watch` printed'

const ENTERED_STATE =
  '--state <list>         Only agents entering these states: working, blocked, waiting, done'

const FILTERS = {
  project: "--project <list>       Only these projects; '*' stands for any text",
  title: "--title <list>         Only these titles; '*' stands for any text",
  path: '--path <list>          Only workspaces in these folders or below them, as their host writes them',
  worktree: '--worktree <selector>  Only this workspace (one host at a time)',
  agent: '--agent <list>         Only these agents, for example claude,codex',
  kind: '--kind <list>          chat or terminal',
  owner:
    '--owner <list>         Only agents working for these bots of this computer, by name or ID',
  item: '--item <list>          Only agents working on these item numbers of this computer',
  except:
    '--except <list>        Leave out these orca_session_id: IDs; me is the agent running this'
}

export const AGENT_EVENT_COMMAND_FLAG_HELP: Record<string, Record<string, string>> = {
  'agent list': {
    ...FILTERS,
    state: '--state <list>         Only agents in these states: working, blocked, waiting, done'
  },
  'agent watch': {
    ...FILTERS,
    state: ENTERED_STATE,
    hosts: HOSTS,
    cursor: CURSOR,
    timeout: '--timeout <seconds>    Stop after this long, with exit code 0'
  },
  'agent events': {
    ...FILTERS,
    state: ENTERED_STATE,
    hosts: HOSTS,
    cursor: CURSOR,
    since: '--since <iso>          Read from this time on, oldest first',
    limit: '--limit <n>            Changes to print (default 100, at most 1000)'
  }
}
