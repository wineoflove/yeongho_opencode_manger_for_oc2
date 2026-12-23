import { t } from '@/i18n/translate'
export interface GitIdentityValues {
  name?: string | null
  email?: string | null
}

export function formatGitIdentity(identity: GitIdentityValues): string {
  const name = identity.name
  const email = identity.email
  if (!name && !email) return t('Not configured')
  return `${name || t('No name')} <${email || t('No email')}>`
}
