import type { InstructionSource } from '@/lib/chapter-instructions'

type LiteralCheck = { kind: 'include' | 'exclude'; values: string[]; position?: 'start' | 'end'; choice?: 'one' | 'any'; sentence?: true }
type CountCheck = { kind: 'paragraphs' | 'characters' | 'words'; min: number; max: number }
type Check = LiteralCheck | CountCheck

export type Requirement = { id: string; source: InstructionSource; quote: string; check?: Check }
