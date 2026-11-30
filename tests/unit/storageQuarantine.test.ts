import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  screen: { getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 })), getDisplayNearestPoint: vi.fn() },
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
    unregisterAll: vi.fn(),
  },
}))

import { AppSettingsManager } from '../../src/main/appSettingsManager'
import type { CorruptJsonFileReport } from '../../src/main/atomicFile'
import { BookmarkManager } from '../../src/main/bookmarkManager'
import { FloatingBallManager } from '../../src/main/floatingBallManager'
import { GestureManager } from '../../src/main/gestureManager'
import { createDefaultFloatingBallState } from '../../src/shared/floatingBall'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix = 'storage-quarantine-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function corruptFile(dir: string, name: string, contents = '{"broken":'): string {
  const filePath = path.join(dir, name)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, contents, 'utf8')
  return filePath
}

function expectQuarantined(reports: CorruptJsonFileReport[], original: string): void {
  expect(reports).toHaveLength(1)
  expect(reports[0].quarantinedPath).toBeTruthy()
  expect(fs.readFileSync(reports[0].quarantinedPath!, 'utf8')).toBe(original)
}

describe('user data stores survive a corrupt file', () => {
  it('quarantines a corrupt bookmarks.json and serves defaults', () => {
    const dir = makeTempDir()
    const original = '{"list":[{"id":"raid"'
    corruptFile(dir, 'bookmarks.json', original)

    const reports: CorruptJsonFileReport[] = []
    const manager = new BookmarkManager({
      userDataDir: dir,
      onCorruptStorage: (report) => reports.push(report),
    })

    expectQuarantined(reports, original)
    expect(manager.getState().list.length).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(dir, 'bookmarks.json'))).toBe(false)
  })

  it('quarantines a corrupt gestures.json and serves default bindings', () => {
    const dir = makeTempDir()
    const original = '{"bindings":'
    corruptFile(dir, 'gestures.json', original)

    const reports: CorruptJsonFileReport[] = []
    const manager = new GestureManager({
      userDataDir: dir,
      onCorruptStorage: (report) => reports.push(report),
    })

    expectQuarantined(reports, original)
    expect(manager.getConfig().bindings.length).toBeGreaterThan(0)
  })

  it('quarantines a corrupt floating-ball.json and serves an empty state', () => {
    const dir = makeTempDir()
    const original = '{"balls":null,'
    corruptFile(dir, 'floating-ball.json', original)

    const reports: CorruptJsonFileReport[] = []
    const manager = new FloatingBallManager({
      profileDataDir: dir,
      onCorruptStorage: (report) => reports.push(report),
    })

    expectQuarantined(reports, original)
    expect(manager.getState()).toEqual(createDefaultFloatingBallState())
  })

  it('quarantines a corrupt app-settings.json and serves defaults', () => {
    const dir = makeTempDir()
    const original = '{"theme":"dark"'
    corruptFile(dir, 'app-settings.json', original)

    const reports: CorruptJsonFileReport[] = []
    const manager = new AppSettingsManager({
      userDataDir: dir,
      onCorruptStorage: (report) => reports.push(report),
    })

    expectQuarantined(reports, original)
    expect(manager.getSettings().theme).toBe(DEFAULT_APP_SETTINGS.theme)
  })

  it('does not report or quarantine a missing or valid file', () => {
    const dir = makeTempDir()
    const reports: CorruptJsonFileReport[] = []

    new BookmarkManager({ userDataDir: dir, onCorruptStorage: (r) => reports.push(r) })
    fs.writeFileSync(path.join(dir, 'gestures.json'), '{"config":{}}', 'utf8')
    new GestureManager({ userDataDir: dir, onCorruptStorage: (r) => reports.push(r) })

    expect(reports).toHaveLength(0)
    expect(fs.readdirSync(dir).filter((name) => name.includes('.corrupt-'))).toEqual([])
  })
})

describe('frozen storage after a failed quarantine', () => {
  const canChmod = process.platform !== 'win32' && (process.getuid?.() ?? 1) !== 0

  it.skipIf(!canChmod)('keeps app-settings.json untouched when it cannot be quarantined', () => {
    const dir = makeTempDir()
    const settingsPath = path.join(dir, 'app-settings.json')
    const corrupt = '{"theme":"dark"'
    fs.writeFileSync(settingsPath, corrupt, 'utf8')
    fs.chmodSync(dir, 0o500)

    const reports: CorruptJsonFileReport[] = []
    let manager: AppSettingsManager
    try {
      manager = new AppSettingsManager({
        userDataDir: dir,
        onCorruptStorage: (report) => reports.push(report),
      })
    } finally {
      fs.chmodSync(dir, 0o700)
    }

    manager.setTheme('dark')
    manager.setDebugMode(true)
    manager.flush()

    expect(reports).toHaveLength(1)
    expect(reports[0].quarantinedPath).toBeNull()
    expect(fs.readFileSync(settingsPath, 'utf8')).toBe(corrupt)
  })
})
