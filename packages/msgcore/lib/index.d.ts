export type IntegerType = 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'int64' | 'uint64'
export type WritableType = IntegerType | 'null' | 'double' | 'bool' | 'string' | 'blob' | 'guid'
export type Scalar = null | boolean | number | bigint | string | Uint8Array
export type ListItem = boolean | number | bigint | string

export type Entry =
  | { name: string; kind: 'field'; field: Field }
  | { name: string; kind: 'list' | 'vector'; field?: undefined }

/**
 * A node in a Message. It stays valid while other fields change. Once its node is
 * deleted, every call throws an error with code `ERR_MSGCORE_STALE_FIELD`.
 */
export class Field {
  private constructor()
  readonly name: string
  /** 64-bit integers read as bigint; blobs read as a copy, in a Buffer. */
  readonly value: Scalar
  /** A WritableType, `float`, or `unknown(n)`. */
  readonly type: string
  readonly attributes: Record<string, Scalar>

  /** The child field, or undefined if there is none or it is a list or vector. */
  child(name: string): Field | undefined
  /** The child's value, or an array if it is a list. Names ignore case. */
  get(name: string): Scalar | ListItem[] | undefined
  has(name: string): boolean

  /** Replace the child with a list. */
  set(name: string, value: readonly ListItem[]): undefined
  /**
   * Create or update a child. Without a type, whole numbers in the 32-bit range are
   * int32, other numbers are double, and bigints are int64.
   */
  set(name: string, value: Scalar, options?: { type?: WritableType }): Field

  /** True if the child existed. */
  delete(name: string): boolean
  entries(): Entry[]
  /** The child fields, without lists and vectors. */
  [Symbol.iterator](): IterableIterator<Field>

  setAttribute(name: string, value: number | string): this
  deleteAttribute(name: string): boolean
}

/** A structured message: a named tree of typed fields. */
export class Message {
  /** The name defaults to "Message". */
  constructor(name?: string)
  /** Load a .p2p file. */
  static open(filename: string): Message
  /** `rooted` (default true) means the document is `{ "<name>": { ... } }`. */
  static fromJSON(text: string, options?: { rooted?: boolean }): Message
  static fromXML(text: string): Message

  name: string
  readonly root: Field

  /** Write a .p2p file. */
  save(filename: string): void
  /** Indent 0 (default) gives one line. */
  toJSONText(options?: { indent?: number; rooted?: boolean }): string
  toXML(options?: { indent?: number }): string
  /** Called by JSON.stringify. */
  toJSON(): unknown

  /** Free the native memory now instead of at garbage collection. */
  close(): void
  [Symbol.dispose](): void
}

/** The version of the Msgcore library inside the addon. */
export const msgcoreVersion: string
