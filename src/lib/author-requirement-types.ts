import type { InstructionSource } from '@/lib/chapter-instructions'

export type LiteralCheck = { kind: 'include' | 'exclude'; values: string[]; position?: 'start' | 'end'; choice?: 'one' | 'any'; sentence?: true }
export type CountCheck = { kind: 'paragraphs' | 'characters' | 'words'; min: number; max: number }
export type Check = LiteralCheck | CountCheck

export type Requirement = { id: string; source: InstructionSource; quote: string; check?: Check }
