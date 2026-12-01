import { describe, expect, it } from 'vitest'
import {
  formatByteSize,
  formatReleaseDate,
  parseInlineSegments,
  parseReleaseNotesBlocks,
} from '../../src/shared/releaseNotes'

describe('releaseNotes helpers', () => {
  it('parses inline bold and code spans without interpreting HTML', () => {
    expect(parseInlineSegments('Added **Update Dialog** with `sandbox: true` & <script>')).toEqual([
      { type: 'text', text: 'Added ' },
      { type: 'bold', text: 'Update Dialog' },
      { type: 'text', text: ' with ' },
      { type: 'code', text: 'sandbox: true' },
      { type: 'text', text: ' & <script>' },
    ])
  })

  it('parses headings, bullet/numbered lists, and paragraphs cleanly', () => {
    const blocks = parseReleaseNotesBlocks(
      [
        '# What is new',
        '## **Highlights**',
        '- Custom `UpdateDialogWindow`',
        '* Smooth progress bar',
        '1. Safe restart flow',
        '',
        'Enjoy the faster updates!',
      ].join('\n'),
    )

    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'What is new' },
      { type: 'heading', level: 2, text: 'Highlights' },
      {
        type: 'list',
        items: [
          [
            { type: 'text', text: 'Custom ' },
            { type: 'code', text: 'UpdateDialogWindow' },
          ],
          [{ type: 'text', text: 'Smooth progress bar' }],
          [{ type: 'text', text: 'Safe restart flow' }],
        ],
      },
      {
        type: 'paragraph',
        segments: [{ type: 'text', text: 'Enjoy the faster updates!' }],
      },
    ])

    expect(parseReleaseNotesBlocks('')).toEqual([])
    expect(parseReleaseNotesBlocks(null)).toEqual([])
  })

  it('formats byte sizes cleanly across units', () => {
    expect(formatByteSize(0)).toBe('0 B')
    expect(formatByteSize(-10)).toBe('0 B')
    expect(formatByteSize(512)).toBe('512 B')
    expect(formatByteSize(1536)).toBe('1.50 KB')
    expect(formatByteSize(15 * 1024 * 1024)).toBe('15.0 MB')
    expect(formatByteSize(2 * 1024 * 1024 * 1024)).toBe('2.00 GB')
  })

  it('formats valid ISO release dates and rejects invalid inputs', () => {
    expect(formatReleaseDate('invalid-date', 'en')).toBeNull()
    expect(formatReleaseDate(null, 'zh')).toBeNull()
    const formatted = formatReleaseDate('2026-12-01T08:00:00Z', 'en')
    expect(formatted).toContain('2026')
  })
})
