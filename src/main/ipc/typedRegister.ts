import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { IPC_CHANNEL_SENDER_POLICY } from '@shared/ipcChannelPolicy'
import type { IpcInvokeChannel, IpcInvokeContract, IpcSendChannel, IpcSendContract } from '@shared/ipcContract'
import type { IpcContext } from './context'

export interface HandleTypedIpcOptions<C extends IpcInvokeChannel> {
  /**
   * Optional structured fallback returned on `'shell'` channels when an unauthorized caller
   * invokes the handler instead of throwing `'Unauthorized IPC sender'`.
   */
  unauthorizedReturn?: (
    ...args: IpcInvokeContract[C]['args']
  ) => IpcInvokeContract[C]['result'] | Promise<IpcInvokeContract[C]['result']>
  /**
   * Override whether unauthorized rejection returns a rejected/resolved Promise rather than
   * throwing synchronously. Defaults to matching whether `handler` is an `async` function.
   */
  async?: boolean
}

function isAuthorizedShellSender(ctx: IpcContext, sender: WebContents): boolean {
  if (typeof ctx.isShellSender === 'function') {
    return ctx.isShellSender(sender)
  }
  return ctx.resolveShellRuntime(sender) !== null
}

/**
 * Registers a typed `ipcMain.handle` handler bound to `IPC_CHANNEL_SENDER_POLICY`.
 *
 * Channels with policy `'shell'` automatically verify `ctx.isShellSender(event.sender)`
 * before dispatching, whereas `'game'`, `'overlay'`, `'public-read'`, and
 * `'shell-or-overlay'` channels never apply `isShellSender` automatically.
 */
export function handleTypedIpc<C extends IpcInvokeChannel>(
  ctx: IpcContext,
  channel: C,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: IpcInvokeContract[C]['args']
  ) => IpcInvokeContract[C]['result'] | Promise<IpcInvokeContract[C]['result']>,
  options?: HandleTypedIpcOptions<C>,
): void {
  const policy = IPC_CHANNEL_SENDER_POLICY[channel]
  const rejectAsync = options?.async ?? handler.constructor?.name === 'AsyncFunction'
  ipcMain.handle(channel, (event, ...args: IpcInvokeContract[C]['args']) => {
    if (policy === 'shell' && !isAuthorizedShellSender(ctx, event.sender)) {
      if (options?.unauthorizedReturn) {
        return rejectAsync
          ? Promise.resolve(options.unauthorizedReturn(...args))
          : options.unauthorizedReturn(...args)
      }
      const err = new Error('Unauthorized IPC sender')
      if (rejectAsync) {
        return Promise.reject(err)
      }
      throw err
    }
    return handler(event, ...args)
  })
}

/**
 * Registers a typed `ipcMain.on` listener bound to `IPC_CHANNEL_SENDER_POLICY`.
 *
 * Channels with policy `'shell'` ignore non-shell senders early; `'game'` and
 * `'overlay'` channels dispatch directly so game/overlay P0 paths are never broken.
 */
export function onTypedIpc<C extends IpcSendChannel>(
  ctx: IpcContext,
  channel: C,
  listener: (event: IpcMainEvent, ...args: IpcSendContract[C]) => void,
): void {
  const policy = IPC_CHANNEL_SENDER_POLICY[channel]
  ipcMain.on(channel, (event, ...args: IpcSendContract[C]) => {
    if (policy === 'shell' && !isAuthorizedShellSender(ctx, event.sender)) {
      return
    }
    listener(event, ...args)
  })
}
