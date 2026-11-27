import type { zh } from './zh'

type DeepString<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : DeepString<T[K]>
}

export type TranslationSchema = DeepString<typeof zh>
