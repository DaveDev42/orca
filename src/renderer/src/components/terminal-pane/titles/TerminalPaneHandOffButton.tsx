import { MessageSquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

/** The pane header's "Hand off to agent" button, apart from the header so its actions fit the file budget. */
export function TerminalPaneHandOffButton({
  onHandOff
}: {
  onHandOff: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="pane-title"
          size="icon-xs"
          aria-label={t(
            'components.agentSessionContinuation.handOffToAnotherAgent',
            'Hand Off to Agent'
          )}
          onClick={(event) => {
            event.stopPropagation()
            onHandOff()
          }}
        >
          <MessageSquarePlus className="size-3" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {t('components.agentSessionContinuation.handOffToAnotherAgent', 'Hand Off to Agent')}
      </TooltipContent>
    </Tooltip>
  )
}
