// Minimal Web/Node runtime globals used by @inkiva/export-renderer and
// @inkiva/inkivaya/headless without pulling in full DOM globals.
declare class TextEncoder {
  encode(input?: string): Uint8Array
  encodeInto(source: string, destination: Uint8Array): { read: number; written: number }
}

declare class TextDecoder {
  constructor(label?: string, options?: { ignoreBOM?: boolean; fatal?: boolean })
  decode(input?: Uint8Array): string
}

declare const performance: {
  now(): number
}
