import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const SPEECH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['speech', 'openai-key', 'status'],
    summary: 'Show whether this host has an OpenAI key for cloud voice dictation',
    usage: 'orca speech openai-key status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['orca speech openai-key status --json']
  },
  {
    path: ['speech', 'openai-key', 'set'],
    summary: 'Save the OpenAI key cloud voice dictation uses on this host, read from stdin',
    usage: 'orca speech openai-key set [--json] < key-file',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Reads the key from stdin so it never lands in shell history or a process list.',
      'The host that runs dictation seals it, so a headless `orca serve` host can use it.'
    ],
    examples: [
      'printf %s "$OPENAI_API_KEY" | orca speech openai-key set',
      '$env:OPENAI_API_KEY | orca speech openai-key set'
    ]
  },
  {
    path: ['speech', 'openai-key', 'clear'],
    summary: 'Remove the OpenAI key cloud voice dictation uses on this host',
    usage: 'orca speech openai-key clear [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['orca speech openai-key clear']
  }
]

export const SPEECH_VOICE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['speech', 'settings', 'show'],
    summary: "Show this host's dictation prompt, phone auto-stop window and vocabulary size",
    usage: 'orca speech settings show [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['orca speech settings show']
  },
  {
    path: ['speech', 'settings', 'set'],
    summary:
      "Change this host's dictation prompt, cloud vocabulary switch or phone auto-stop window",
    usage:
      'orca speech settings set [--auto-stop-ms <600-3000>] [--style-prompt <text> | --style-prompt-file <path>] [--cloud-vocabulary on|off] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'auto-stop-ms',
      'style-prompt',
      'style-prompt-file',
      'cloud-vocabulary'
    ],
    notes: [
      '--auto-stop-ms is how long a paired phone waits after you stop talking before it ends a tap-started dictation.',
      'An empty --style-prompt clears it.'
    ],
    examples: [
      'orca speech settings set --auto-stop-ms 1000',
      'orca speech settings set --style-prompt-file style.txt --cloud-vocabulary off'
    ]
  },
  {
    path: ['speech', 'vocabulary', 'import'],
    summary: 'Add a heard-as/term list to the personal dictation vocabulary on this host',
    usage: 'orca speech vocabulary import --list-file <path|-> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'list', 'list-file'],
    notes: [
      'One entry per line: `heard as<TAB>term`, `heard as,term`, or a bare term. Blank lines and # comments are ignored.',
      'Entries already in the list are counted, not added twice; the list holds at most 2000 entries.'
    ],
    examples: ['orca speech vocabulary import --list-file vocabulary.tsv']
  },
  {
    path: ['speech', 'vocabulary', 'export'],
    summary: 'Print the personal dictation vocabulary on this host as a heard-as/term list',
    usage: 'orca speech vocabulary export',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['orca speech vocabulary export > vocabulary.tsv']
  }
]
