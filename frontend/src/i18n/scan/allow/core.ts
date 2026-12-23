export interface AllowedText {
  readonly file: string
  readonly text: string
  readonly reason: string
}

export const coreAllowed: readonly AllowedText[] = [
  { file: 'src/api/oauth.ts', text: 'Infinity', reason: 'Serialized non-finite number in the OAuth form schema.' },
  { file: 'src/api/oauth.ts', text: 'NaN', reason: 'Serialized non-finite number in the OAuth form schema.' },
  { file: 'src/contexts/TTSContext.tsx', text: 'NotAllowedError', reason: 'DOM exception name used to detect blocked playback.' },
]
