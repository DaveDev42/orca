// Fork: a host whose Orca account was signed out kept its Relay offline with no retry, and paired
// phones simply failed to connect. Main marks that state on the relay status; this says so where
// phones are managed, with the same "Sign in again" action as Settings > Accounts > Orca account.
import { useEffect, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { Button } from '../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { cn } from '@/lib/class-names'
import { OrcaSignInButton, OrcaSignInWaitNotice } from '../orca-profiles/OrcaSignInProgress'
import { useMobileRelayStatus } from './use-mobile-relay-status'

// Dismissal lasts until the relay leaves this state, across every place the notice is shown.
let dismissedWhileWaiting = false

export function RelaySignInWaitNotice({
  className
}: {
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const waiting = useMobileRelayStatus().waitsForSignIn === true
  const browserWaiting = useAppStoreKey('orcaProfileSignInProgress', (progress) =>
    Boolean(progress?.link)
  )
  const [dismissed, setDismissed] = useState(dismissedWhileWaiting)
  // Why a ref: a fresh mount reads "not waiting" until the status arrives; only a seen recovery resets.
  const wasWaitingRef = useRef(false)
  useEffect(() => {
    if (wasWaitingRef.current && !waiting) {
      dismissedWhileWaiting = false
      setDismissed(false)
    }
    wasWaitingRef.current = waiting
  }, [waiting])
  if (!waiting || dismissed) {
    return null
  }
  return (
    <div
      className={cn(
        'flex w-full min-w-0 items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive',
        className
      )}
      data-testid="relay-sign-in-wait-notice"
    >
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="min-w-0" role="status">
          <span className="font-medium">
            {t(
              'auto.components.mobile.RelaySignInWaitNotice.title',
              'Phones can’t reach this computer over Relay.'
            )}
          </span>{' '}
          {t(
            'auto.components.mobile.RelaySignInWaitNotice.body',
            'The Orca account on this computer is signed out. Sign in again to reconnect them; LAN still works.'
          )}
        </p>
        {browserWaiting ? <OrcaSignInWaitNotice /> : null}
        <div className="flex flex-wrap gap-2">
          <OrcaSignInButton size="sm">
            {t('auto.components.settings.orcaAccount.signInAgain', 'Sign in again')}
          </OrcaSignInButton>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              dismissedWhileWaiting = true
              setDismissed(true)
            }}
          >
            {t('auto.components.mobile.RelaySignInWaitNotice.dismiss', 'Dismiss')}
          </Button>
        </div>
      </div>
    </div>
  )
}
