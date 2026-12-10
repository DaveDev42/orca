import { useLayoutEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react-native'
import { ActionSheetModal, type ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useClipboardWriter } from '../../platform/clipboard/clipboard'
import { triggerError } from '../../platform/haptics/haptics'
import type { OpenUrlInOrca } from '../tab-navigation/use-open-url-in-orca'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  availableLinkOpenTargets,
  LINK_OPEN_TARGETS,
  type LinkOpenTarget
} from './link-open-targets'

// Choices for a web link: every place it can open from here, or the clipboard.
export function MobileLinkActionSheet(props: {
  url: string
  // Called once the sheet has slid away; the URL stays on screen until then.
  onClose: () => void
  // Absent where an Orca browser tab cannot open (a host without streaming, or an older one in the Floating Workspace).
  openInOrca?: OpenUrlInOrca
  // The places a link can open; defaults to the app's own list.
  targets?: readonly LinkOpenTarget[]
}): React.JSX.Element {
  const { url, onClose, openInOrca, targets = LINK_OPEN_TARGETS } = props
  const t = useMobileTranslation()
  const clipboard = useClipboardWriter()
  const [visible, setVisible] = useState(true)
  // Back, drags and backdrop taps animate before onClose runs.
  const phase = useRef<'open' | 'dismissing' | 'closed'>('open')
  const [copied, setCopied] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const cancelWait = () => {
    pending.current = null
    setWaiting(false)
  }
  // Hidden chats retain state. Cancel the wait before a different link or visit takes over.
  useLayoutEffect(() => cancelWait, [url, openInOrca])
  const close = () => {
    phase.current = 'closed'
    cancelWait()
    setVisible(false)
  }
  const tryOrca = () => {
    if (phase.current !== 'open' || pending.current || !openInOrca) {
      return
    }
    openInOrca(url, (ready) => {
      pending.current = ready
      setWaiting(true)
      void ready.then((canRetry) => {
        if (pending.current === ready) {
          cancelWait()
          if (canRetry) {
            tryOrca()
          }
        }
      })
    })
    if (!pending.current) {
      close()
    }
  }
  const env = { openOnHost: openInOrca, sameMachine: false }
  const actions: ActionSheetAction[] = availableLinkOpenTargets(url, env, targets).map((target) => {
    const onHost = target.id === 'host'
    return {
      id: target.id,
      label: target.label(t),
      icon: target.icon,
      loading: onHost && waiting,
      skipAutoClose: true,
      onPress: () => {
        // The host's browser may still be getting ready, so the sheet waits for it.
        if (onHost) {
          tryOrca()
        } else if (phase.current === 'open') {
          close()
          target.open(url, env)
        }
      }
    }
  })
  actions.push({
    id: 'copyLink',
    label: copied
      ? t('common.copied', 'Copied')
      : t('session.linkActionSheet.copyLink', 'Copy link'),
    icon: Copy,
    onPress: () => {
      void clipboard.writeText(url).then(
        () => setCopied(true),
        () => triggerError()
      )
    }
  })
  return (
    <ActionSheetModal
      visible={visible}
      title={url}
      actions={actions}
      onClose={close}
      onDismissChange={(dismissing) => {
        if (phase.current !== 'closed') {
          phase.current = dismissing ? 'dismissing' : 'open'
          if (dismissing) {
            cancelWait()
          }
        }
      }}
      onAfterClose={onClose}
    />
  )
}
