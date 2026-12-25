import type { AppLanguage, AppTheme } from '@shared/types'

export type OverlayLifecyclePolicy = 'eager' | 'lazy' | 'idle-recycle'

export interface ManagedOverlayEntry {
  readonly id: string
  readonly policy: OverlayLifecyclePolicy
  syncOpacity?: (opacity: number) => void
  syncAlwaysOnTop?: (alwaysOnTop: boolean) => void
  syncTheme?: (theme: AppTheme) => void
  syncLanguage?: (language: AppLanguage) => void
  syncDisplayMetrics?: () => void
  hideForBossKey?: (muteOnHide: boolean) => void
  restoreFromBossKey?: (alwaysOnTop?: boolean) => void
  dispose: () => void
}

export interface StandardOverlayAdapterTarget {
  syncOpacity?: (opacity: number) => void
  syncAlwaysOnTop?: (alwaysOnTop: boolean) => void
  setTheme?: (theme: AppTheme) => void
  syncTheme?: (theme: AppTheme) => void
  setLanguage?: (language: AppLanguage) => void
  syncDisplayMetrics?: () => void
  hideImmediate?: () => void
  hideForBossKey?: (muteOnHide: boolean) => void
  restoreFromBossKey?: (alwaysOnTop?: boolean) => void
  dispose: () => void
  toManagedOverlayEntry?: (id?: string) => ManagedOverlayEntry
}

/**
 * Adapts a standard overlay/auxiliary window instance (or partial test stub) into a
 * `ManagedOverlayEntry`. Prefers `target.toManagedOverlayEntry(id)` when implemented.
 */
export function toManagedOverlayEntry(
  id: string,
  policy: OverlayLifecyclePolicy,
  target: StandardOverlayAdapterTarget,
  overrides?: Partial<Omit<ManagedOverlayEntry, 'id' | 'policy'>>,
): ManagedOverlayEntry {
  const base: ManagedOverlayEntry =
    typeof target.toManagedOverlayEntry === 'function'
      ? target.toManagedOverlayEntry(id)
      : {
          id,
          policy,
          syncOpacity: (opacity) => {
            target.syncOpacity?.(opacity)
          },
          syncAlwaysOnTop: (alwaysOnTop) => {
            target.syncAlwaysOnTop?.(alwaysOnTop)
          },
          syncTheme: (theme) => {
            if (typeof target.syncTheme === 'function') {
              target.syncTheme(theme)
            } else {
              target.setTheme?.(theme)
            }
          },
          syncLanguage: (language) => {
            target.setLanguage?.(language)
          },
          syncDisplayMetrics: () => {
            target.syncDisplayMetrics?.()
          },
          hideForBossKey: (muteOnHide) => {
            if (typeof target.hideForBossKey === 'function') {
              target.hideForBossKey(muteOnHide)
            } else {
              target.hideImmediate?.()
            }
          },
          restoreFromBossKey: (alwaysOnTop) => {
            target.restoreFromBossKey?.(alwaysOnTop)
          },
          dispose: () => {
            target.dispose()
          },
        }
  return overrides ? { ...base, ...overrides } : base
}

/**
 * Centralized registry for auxiliary overlays and helper windows that share lifecycle broadcasts
 * (`opacity`, `alwaysOnTop`, `theme`, `language`, `display-metrics-changed`, Boss Key, teardown).
 * Preserves registration order for deterministic Boss Key and teardown sequencing.
 */
export class OverlayLifecyclePool {
  private readonly entries = new Map<string, ManagedOverlayEntry>()

  register(entry: ManagedOverlayEntry): () => void {
    this.entries.set(entry.id, entry)
    return () => {
      if (this.entries.get(entry.id) === entry) {
        this.entries.delete(entry.id)
      }
    }
  }

  unregister(id: string): boolean {
    return this.entries.delete(id)
  }

  has(id: string): boolean {
    return this.entries.has(id)
  }

  get(id: string): ManagedOverlayEntry | undefined {
    return this.entries.get(id)
  }

  get size(): number {
    return this.entries.size
  }

  list(): ManagedOverlayEntry[] {
    return Array.from(this.entries.values())
  }

  syncOpacity(opacity: number): void {
    for (const entry of this.list()) {
      entry.syncOpacity?.(opacity)
    }
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    for (const entry of this.list()) {
      entry.syncAlwaysOnTop?.(alwaysOnTop)
    }
  }

  syncTheme(theme: AppTheme): void {
    for (const entry of this.list()) {
      entry.syncTheme?.(theme)
    }
  }

  syncLanguage(language: AppLanguage): void {
    for (const entry of this.list()) {
      entry.syncLanguage?.(language)
    }
  }

  syncDisplayMetrics(): void {
    for (const entry of this.list()) {
      entry.syncDisplayMetrics?.()
    }
  }

  hideForBossKey(muteOnHide: boolean): void {
    for (const entry of this.list()) {
      entry.hideForBossKey?.(muteOnHide)
    }
  }

  restoreFromBossKey(alwaysOnTop?: boolean): void {
    for (const entry of this.list()) {
      entry.restoreFromBossKey?.(alwaysOnTop)
    }
  }

  disposeAll(): void {
    const snapshot = this.list()
    this.entries.clear()
    for (const entry of snapshot) {
      entry.dispose()
    }
  }
}
