/// <reference types="vite/client" />
import type { GbfShellApi } from '../preload/shellPreload'

declare global {
  interface Window {
    gbfShell: GbfShellApi
  }
}

export {}
