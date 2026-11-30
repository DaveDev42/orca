import { useState } from 'react'
import { Copy } from 'lucide-react-native'
import { ActionSheetModal, type ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useClipboardWriter } from '../../platform/clipboard/clipboard'
import { triggerError, triggerSuccess } from '../../platform/haptics/haptics'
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
  // Absent where an Orca browser tab cannot open (floating workspace, or a host without streaming).
  openInOrca?: (url: string) => void
  // The places a link can open; defaults to the app's own list.
  targets?: readonly LinkOpenTarget[]
}): React.JSX.Element {
  const { url, onClose, openInOrca, targets = LINK_OPEN_TARGETS } = props
  const t = useMobileTranslation()
  const clipboard = useClipboardWriter()
  const [visible, setVisible] = useState(true)
  const [copied, setCopied] = useState(false)
  const env = { openOnHost: openInOrca, sameMachine: false }
  const actions: ActionSheetAction[] = availableLinkOpenTargets(url, env, targets).map(
    (target) => ({
      id: target.id,
      label: target.label(t),
      icon: target.icon,
      closeBeforePress: true,
      onPress: () => target.open(url, env)
    })
  )
  actions.push({
    id: 'copyLink',
    label: copied
      ? t('common.copied', 'Copied')
      : t('session.linkActionSheet.copyLink', 'Copy link'),
    icon: Copy,
    onPress: () => {
      void clipboard.writeText(url).then(
        () => {
          triggerSuccess()
          setCopied(true)
        },
        () => triggerError()
      )
    }
  })
  return (
    <ActionSheetModal
      visible={visible}
      title={url}
      actions={actions}
      onClose={() => setVisible(false)}
      onAfterClose={onClose}
    />
  )
}
