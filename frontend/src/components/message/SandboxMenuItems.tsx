import { Box, Cpu } from 'lucide-react'
import { DropdownMenuCheckboxItem, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { formatSandboxResources, shouldShowSandboxResources, type SandboxToggleState } from '@/lib/sandboxResources'
import { t } from '@/i18n/translate'

interface SandboxMenuItemsProps {
  sandbox: SandboxToggleState
  onOpenResources: () => void
}

export function SandboxMenuItems({ sandbox, onOpenResources }: SandboxMenuItemsProps) {
  return (
    <>
      {sandbox.available ? (
        <DropdownMenuCheckboxItem
          checked={sandbox.isSandboxed}
          disabled={sandbox.disabled}
          onCheckedChange={sandbox.toggle}
        >
          <span className="flex items-start gap-2">
            <Box className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex min-w-0 flex-col">
              <span>{t('Sandbox commands')}</span>
              {sandbox.disabled ? <span className="text-xs text-muted-foreground">{sandbox.label}</span> : null}
            </span>
          </span>
        </DropdownMenuCheckboxItem>
      ) : null}
      {shouldShowSandboxResources(sandbox) ? (
        <DropdownMenuItem className="pl-8" aria-haspopup="dialog" onSelect={() => setTimeout(onOpenResources, 0)}>
          <span className="flex items-start gap-2">
            <Cpu className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex min-w-0 flex-col">
              <span>{t('Sandbox resources…')}</span>
              <span className="text-xs text-muted-foreground">
                {formatSandboxResources(sandbox.effectiveResources!)}{sandbox.resources ? ` · ${t('custom')}` : ''}
              </span>
            </span>
          </span>
        </DropdownMenuItem>
      ) : null}
    </>
  )
}
