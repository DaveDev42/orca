import { Mic, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'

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
  /** 'pane-title' draws it like a terminal pane header's other buttons; 'field' sits inside a text field. */
  placement?: 'composer' | 'field' | 'pane-title'
}): React.JSX.Element {
  const t = useTranslate()
  const label = isDictating
    ? t('components.native-chat.composer.stopDictation', 'Stop dictation')
    : t('components.native-chat.composer.startDictation', 'Start dictation')
  const shortcut = useOptionalShortcutLabel('voice.dictation')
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
                  : 'chat-ghost'
          }
          size={placement === 'composer' && !compact ? 'icon-sm' : 'icon-xs'}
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
            compact
              ? 'pointer-coarse:size-8'
              : placement === 'composer'
                ? 'pointer-coarse:size-11'
                : undefined
          }
        >
          {isDictating ? (
            // Pulses while recording, like the pill's grapes at rest.
            <Square
              className={cn(
                'animate-pulse fill-current motion-reduce:animate-none',
                placement === 'composer' && !compact ? 'size-3.5' : 'size-3'
              )}
            />
          ) : (
            <Mic
              className={compact ? 'size-3.5' : placement === 'composer' ? 'size-4' : 'size-3'}
            />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
        {shortcut ? <span className="ml-2 opacity-60">{shortcut}</span> : null}
      </TooltipContent>
    </Tooltip>
  )
}
