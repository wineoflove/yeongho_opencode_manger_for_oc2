import assert from 'node:assert/strict'
import { test } from 'node:test'
import { categorize, collectTokens, extractCustomProperties, extractStyleBlocks } from '../src/tokens.mjs'
import { tempDir, writeTree } from './helpers.mjs'

test('extractCustomProperties reads declarations with their selector, including nested at-rules', () => {
  const css = `/* --ignored: 1px */
:root { --color-primary: #1A4D8F; --space-4:  16px ; color: red; }
@media (prefers-color-scheme: dark) { [data-theme="dark"] { --color-primary: oklch(70% 0.1 250) } }`
  assert.deepEqual(extractCustomProperties(css), [
    { name: '--color-primary', value: '#1A4D8F', selector: ':root' },
    { name: '--space-4', value: '16px', selector: ':root' },
    { name: '--color-primary', value: 'oklch(70% 0.1 250)', selector: '[data-theme="dark"]' },
  ])
})

test('categorize groups tokens by name and value', () => {
  assert.equal(categorize('--color-primary', '#fff'), 'color')
  assert.equal(categorize('--surface', 'rgb(0 0 0 / 50%)'), 'color')
  assert.equal(categorize('--font-body', '"Inter", sans-serif'), 'typography')
  assert.equal(categorize('--radius-md', '8px'), 'radius')
  assert.equal(categorize('--space-2', '8px'), 'dimension')
  assert.equal(categorize('--shadow-card', '0 1px 2px #0003'), 'shadow')
  assert.equal(categorize('--duration-fast', '120ms'), 'motion')
  assert.equal(categorize('--z-modal', '50'), 'other')
})

test('extractStyleBlocks returns inline CSS from HTML', () => {
  assert.equal(extractStyleBlocks('<style>a{}</style><p></p><STYLE media="x">b{}</STYLE>'), 'a{}\nb{}')
})

test('collectTokens scans CSS and HTML, deduplicates and reports theme variants', async (t) => {
  const root = await tempDir(t)
  await writeTree(root, {
    'styles/tokens.css': ':root{--accent:#f60;--radius-sm:4px}[data-theme=dark]{--accent:#fa3}',
    'index.html': '<html><style>:root{--accent:#f60}</style></html>',
    'notes.md': '--not-a-token: 1px',
  })
  const result = await collectTokens(root)
  assert.equal(result.scannedFiles, 2)
  assert.equal(result.tokenCount, 3)
  assert.deepEqual(
    result.byCategory.color.map((token) => [token.value, token.selector, token.file]),
    [
      ['#f60', ':root', 'index.html'],
      ['#fa3', '[data-theme=dark]', 'styles/tokens.css'],
    ],
  )
  assert.deepEqual(result.byCategory.radius, [
    { name: '--radius-sm', value: '4px', selector: ':root', file: 'styles/tokens.css' },
  ])
  assert.deepEqual(result.variants, [
    {
      name: '--accent',
      values: [
        { value: '#f60', selector: ':root' },
        { value: '#fa3', selector: '[data-theme=dark]' },
      ],
    },
  ])
})
