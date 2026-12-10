import { ipcMain, systemPreferences, type IpcMainEvent } from 'electron'
import type { Store } from '../persistence/loading-store/store'
import type { CommitMessageAgentEnvironmentResolvers } from '../text-generation/execution/commit-message-agent-environment'
import { ensureSpeechServiceFactories } from '../speech/speech-runtime-service'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'

import { SPEECH_IPC_CHANNELS } from '#shared/backend/backend-document-ipc'

export async function requestSpeechMicrophone(): Promise<void> {
  const micStatus = systemPreferences.getMediaAccessStatus('microphone')
  if (micStatus !== 'granted') {
    await systemPreferences.askForMediaAccess('microphone')
    const newStatus = systemPreferences.getMediaAccessStatus('microphone')
    if (newStatus !== 'granted') {
      throw new Error(
        'Microphone access not granted. In System Settings > Privacy & Security > Microphone, ' +
          'click "+" and add the Electron app, then restart Orca.'
      )
    }
  }
}

export function registerLazySpeechHandlers(
  store: Store,
  agentEnvResolvers?: CommitMessageAgentEnvironmentResolvers
): void {
  let audioPortHandler: ((event: IpcMainEvent, sessionId: string) => void) | null = null
  const pendingAudioPortEvents: { event: IpcMainEvent; sessionId: string }[] = []

  // The renderer's dictation stages for the timing trace; numbers and ids only, re-checked against its schema.
  ipcMain.on('speech:traceDictationTiming', (_event, stage: unknown, fields: unknown) => {
    void import('../diagnostics/dictation-timing-trace').then(
      ({ traceDesktopDictationTiming }) => traceDesktopDictationTiming(stage, fields),
      () => undefined
    )
  })

  ipcMain.on('speech:audioPort', (event, sessionId: string) => {
    if (audioPortHandler) {
      audioPortHandler(event, sessionId)
      return
    }
    pendingAudioPortEvents.push({ event, sessionId })
  })

  // A composer taking focus re-warms the model; this stays out of the lazy group so it never loads the handlers.
  ipcMain.handle('speech:prewarm', async () => {
    const { requestSpeechModelPrewarm } = await import('../speech/speech-model-warmup')
    requestSpeechModelPrewarm()
  })

  registerLazyIpcHandleGroup(SPEECH_IPC_CHANNELS, async (ipc) => {
    const [, { registerSpeechHandlers }] = await Promise.all([
      ensureSpeechServiceFactories(),
      import('./speech')
    ])
    audioPortHandler = registerSpeechHandlers(
      store,
      agentEnvResolvers,
      ipc,
      requestSpeechMicrophone
    )
    for (const queued of pendingAudioPortEvents.splice(0)) {
      audioPortHandler(queued.event, queued.sessionId)
    }
  })
}
