import { useEffect, useState } from 'react'
import { Server } from 'lucide-react'
import { toast } from 'sonner'
import type { SessionEventServer } from '#shared/remote-runtime/host-store/session-event-server'
import { Switch } from '@/components/ui/switch'
import { SettingsInsetRow } from '@/components/bots/settings-view/BotSettingsRows'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSubsectionHeader } from '../../form-controls/SettingsFormControls'
import {
  SETTINGS_GROUP_BLOCK_CLASS,
  SettingsGroupInsetList
} from '../../section-layout/SettingsGroup'

/** One switch per saved server: whether agents and automations here may follow its agents' status.
 *  The only place it can be turned on. */
export function SessionEventServersSection({
  serversKey
}: {
  /** Changes when the saved servers do, so the list is read again. */
  serversKey: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api.runtimeEnvironments.sessionEvents
  const [servers, setServers] = useState<readonly SessionEventServer[]>([])
  useEffect(() => {
    let current = true
    void api?.list().then(
      (list) => current && setServers(list),
      () => {}
    )
    return () => {
      current = false
    }
  }, [api, serversKey])
  if (!api || servers.length === 0) {
    return null
  }
  const title = t('settings.sessionEvents.title', 'Session events')
  const change = async (environmentId: string, on: boolean): Promise<void> => {
    try {
      setServers(await api.set({ environmentId, on }))
    } catch {
      toast.error(
        t('settings.sessionEvents.saveFailed', 'Couldn’t save the session events setting.')
      )
    }
  }
  return (
    <section className={SETTINGS_GROUP_BLOCK_CLASS}>
      <SettingsSubsectionHeader
        title={title}
        description={t(
          'settings.sessionEvents.description',
          'Agents on this computer can follow when agents on these servers start, finish or need input. Servers that are off are never contacted for this.'
        )}
      />
      <SettingsGroupInsetList rowCount={servers.length} label={title}>
        {servers.map(({ environmentId, name, on }) => (
          <SettingsInsetRow
            key={environmentId}
            className="text-sm"
            icon={<Server />}
            title={name}
            end={
              <Switch
                checked={on}
                aria-label={t(
                  'settings.sessionEvents.switchLabel',
                  'Receive session events from {{server}}',
                  {
                    server: name
                  }
                )}
                onCheckedChange={(next) => void change(environmentId, next)}
              />
            }
          />
        ))}
      </SettingsGroupInsetList>
    </section>
  )
}
