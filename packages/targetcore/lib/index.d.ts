import { EventEmitter } from 'node:events'
import type { Message } from '@ivyware/msgcore'

/** Exactly one of `tcp`, `pipe`, `serial` and `memory`. */
export type Transport =
  /** A TCP port. */
  | { tcp: number; host?: string; pipe?: undefined; serial?: undefined; memory?: undefined }
  /** A named pipe on this machine. */
  | { pipe: string; tcp?: undefined; serial?: undefined; memory?: undefined }
  /**
   * A serial line to another hub: `COM3`, or a path such as `/dev/ttyUSB0`. Always 115200 baud,
   * 8 data bits, no parity, 1 stop bit, no flow control. Needs key files or `'none'` security.
   */
  | { serial: string; tcp?: undefined; pipe?: undefined; memory?: undefined }
  /** Two hubs in this process. */
  | { memory: string; tcp?: undefined; pipe?: undefined; serial?: undefined }

/**
 * Who may connect.
 * - `'local'` (the default): programs on this machine, over any transport but serial. A pipe is open
 *   to this user, a TCP port to every user of the machine.
 * - `'none'`: anybody who can reach the port. Nothing is checked or encrypted.
 * - Key files: peers on the allow list. Made with createIdentity().
 */
export type Security = 'local' | 'none' | {
  /** The hub's own key file. */
  identity: string
  /** The peers this hub accepts, one allowListLine each. */
  allowList: string
  /** Keys that are no longer accepted, or false to go without such a list. */
  revocationList: string | false
  /** Encrypt messages so that hubs on the way cannot read them. Default true; reads `<identity>.seal`. */
  seal?: boolean
}

export interface WaitOptions {
  /** Stops the wait only. A connection that keeps trying goes on until the hub closes. */
  signal?: AbortSignal
}

export interface ReceivedMessage {
  readonly id: string
  /** The address of the hub that sent it. */
  readonly from: string
  /** The bytes, or null if the message was sent with a Message or with nothing. */
  readonly data: Buffer | null
  /** The structured body, or null if the message carries bytes. */
  readonly body: Message | null
  reply(id: string, data?: MessageData): void
}

/** A string is sent as UTF-8. */
export type MessageData = string | Uint8Array | Message | null

export interface Undeliverable {
  id: string
  to: string
  code: number
  reason: string
}

export interface ConnectFailure {
  peer: string
  /** True if the hub will try again by itself. */
  retrying: boolean
  error: Error & { code: string; errno: number; peer: string }
}

export interface HubEvents {
  listening: [accept: string]
  /** A peer has connected, in either direction. */
  open: [peer: string]
  disconnect: [peer: string, info: { retrying: boolean }]
  'connect-failed': [ConnectFailure]
  /** A hub on the way had no route for a message of this hub. */
  undeliverable: [Undeliverable]
  /** A message that no map(), next() or iterator took. */
  unhandled: [ReceivedMessage]
  close: []
}

/**
 * A hub has an address, such as `App.Server`, and passes messages on to the addresses
 * below and above it. It runs on its own native thread. It keeps the process alive until
 * close() or unref().
 */
export class Hub extends EventEmitter<HubEvents> implements AsyncIterable<ReceivedMessage> {
  constructor(address: string, options?: { security?: Security })
  readonly address: string
  readonly closed: boolean

  /**
   * Take connections from addresses that match `accept`, by default every address below
   * this hub's own. A hub has one listener for each pattern. TCP listens on this machine
   * only, unless `host` is `0.0.0.0` or `::`.
   */
  listen(transport: Transport, options?: WaitOptions & { accept?: string }): Promise<void>
  /** Connect to a hub, and keep trying until it answers. TCP goes to 127.0.0.1 without a `host`. */
  connect(peer: string, transport: Transport, options?: WaitOptions): Promise<void>

  /** Queue a message. It holds about 30 KB. `undeliverable` tells if no hub had a route for it. */
  send(to: string, id: string, data?: MessageData): void
  /** Call the handler for each message whose ID matches. `*` and `?` are wildcards; the first match wins. */
  map(pattern: string, handler: (this: this, message: ReceivedMessage) => void): this
  /** The next message whose ID matches, ahead of any map() handler. */
  next(pattern?: string, options?: WaitOptions & { from?: string }): Promise<ReceivedMessage>
  /** Messages that no map() handler took. Ends when the hub closes. */
  messages(pattern?: string): AsyncIterableIterator<ReceivedMessage>
  [Symbol.asyncIterator](): AsyncIterableIterator<ReceivedMessage>

  ref(): this
  unref(): this
  close(): Promise<void>
  [Symbol.asyncDispose](): Promise<void>
}

/**
 * Create a hub's key files, `file` and `file.seal`, or read them if they exist. Put the
 * allowListLine in the allow list of each peer. Only the line may leave this machine.
 */
export function createIdentity(address: string, file: string): {
  fingerprint: string
  created: boolean
  allowListLine: string
}

/** The version of the Targetcore library inside the addon. */
export const targetcoreVersion: string
