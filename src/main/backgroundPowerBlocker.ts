import { powerSaveBlocker } from 'electron'

export interface PowerSaveBlockerLike {
  start(type: 'prevent-app-suspension' | 'prevent-display-sleep'): number
  stop(id: number): boolean
  isStarted(id: number): boolean
}

/**
 * Coordinates Electron's `prevent-app-suspension` power save blocker with the
 * `keepRunningInBackground` setting so macOS App Nap / OS suspension does not
 * throttle hidden or minimized game sessions while still allowing display sleep.
 */
export class BackgroundPowerBlocker {
  private readonly blocker: PowerSaveBlockerLike
  private blockerId: number | null = null

  constructor(blocker: PowerSaveBlockerLike = powerSaveBlocker) {
    this.blocker = blocker
  }

  isActive(): boolean {
    if (this.blockerId === null) return false
    try {
      return this.blocker.isStarted(this.blockerId)
    } catch {
      return false
    }
  }

  sync(enabled: boolean): void {
    if (enabled) {
      if (!this.isActive()) {
        this.blockerId = this.blocker.start('prevent-app-suspension')
      }
      return
    }
    this.stopCurrent()
  }

  dispose(): void {
    this.stopCurrent()
  }

  private stopCurrent(): void {
    if (this.blockerId === null) return
    const id = this.blockerId
    this.blockerId = null
    try {
      if (this.blocker.isStarted(id)) {
        this.blocker.stop(id)
      }
    } catch {
      // Ignore shutdown race if Electron has already torn down power blockers
    }
  }
}
