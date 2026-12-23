import { FetchError } from '@opencode-manager/shared'
import { isOAuthErrorCode, type OAuthErrorCode } from '@opencode-manager/shared/schemas'
import { msg, t } from '@/i18n/translate'

const ERROR_MESSAGES: Record<OAuthErrorCode, string> = {
  IntegrationNotFoundError: msg('This provider is no longer available. Please reopen settings and try again.'),
  IntegrationAttemptNotFoundError: msg('This authorization attempt expired. Please start the OAuth flow again.'),
  IntegrationMethodNotFoundError: msg('The selected authentication method is no longer available. Please choose another one.'),
  InvalidRequestError: msg('The provider rejected the authentication details. Please check them and try again.'),
  ClientError: msg('Could not reach the OpenCode server. Please try again.'),
}

export function mapOAuthError(cause: unknown, context: 'authorize' | 'callback' | 'credential'): string {
  const defaultMessage = context === 'authorize'
    ? t('Failed to initiate OAuth authorization')
    : context === 'callback'
      ? t('Failed to complete OAuth callback')
      : t('Failed to save API key. Please try again.')

  if (!(cause instanceof Error)) return defaultMessage

  if (cause instanceof FetchError && cause.code && isOAuthErrorCode(cause.code)) {
    return t(ERROR_MESSAGES[cause.code])
  }

  return cause.message || defaultMessage
}
