import { Mic, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

/** The composer's mic: a tap toggles dictation, or in hold mode it records while pressed. */
export function NativeChatDictationButton({
  disabled,
  isDictating,
  isHoldMode,
  onToggle,
  onHoldStart,
  onHoldEnd,
  compact = false,
  placement = 'composer'
}: {
  disabled: boolean
  isDictating: boolean
  isHoldMode: boolean
  onToggle: () => void
  onHoldStart: () => void
  onHoldEnd: () => void
  /** Compact 24px button for inline fields such as Needs-you "Other…" rows. */
  compact?: boolean
  /** 'pane-title' draws it like a terminal pane header's other buttons. */
  placement?: 'composer' | 'pane-title'
}): React.JSX.Element {
  const t = useTranslate()
  const label = isDictating
    ? t('components.native-chat.composer.stopDictation', 'Stop dictation')
    : t('components.native-chat.composer.startDictation', 'Start dictation')
  const holds = isHoldMode && !disabled
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={
            placement === 'pane-title'
              ? 'pane-title'
              : isDictating
                ? 'secondary'
                : compact
                  ? 'ghost-muted'
                  : 'ghost'
          }
          size={compact || placement === 'pane-title' ? 'icon-xs' : 'icon-sm'}
          aria-label={label}
          disabled={disabled}
          onClick={isHoldMode ? undefined : onToggle}
          onPointerDown={(event) => {
            if (!holds) {
              return
            }
            event.preventDefault()
            onHoldStart()
          }}
          onPointerUp={() => {
            if (holds) {
              onHoldEnd()
            }
          }}
          onPointerCancel={() => {
            if (holds) {
              onHoldEnd()
            }
          }}
          onPointerLeave={(event) => {
            if (holds && event.buttons === 1) {
              onHoldEnd()
            }
          }}
          className={
            placement === 'pane-title'
              ? undefined
              : compact
                ? 'pointer-coarse:size-8'
                : 'pointer-coarse:size-11'
          }
        >
          {isDictating ? (
            <Square
              className={
                compact || placement === 'pane-title'
                  ? 'size-3 fill-current'
                  : 'size-3.5 fill-current'
              }
            />
          ) : (
            <Mic
              className={placement === 'pane-title' ? 'size-3' : compact ? 'size-3.5' : 'size-4'}
            />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
