/// <reference types="vite/client" />
import type { UpdateDialogApi } from '@shared/types'
import type { GbfShellApi } from '../preload/shellPreload'

declare global {
  interface Window {
    gbfShell: GbfShellApi
    updateDialog?: UpdateDialogApi
  }
}

export {}
