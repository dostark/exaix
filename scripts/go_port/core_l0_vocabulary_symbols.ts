#!/usr/bin/env -S deno run -A
/**
 * @module GoPortCoreL0VocabularySymbols
 * @path scripts/go_port/core_l0_vocabulary_symbols.ts
 * @description Defines tagged-JSON vocabulary row types for Go vocabulary code generation.
 * Usage: imported by the Go-port scripts.
 */

/** A JSON value that may also carry the tags that stand for a pattern, a set or an absent value. */
export type TTaggedJson = string | number | boolean | null | readonly TTaggedJson[] | {
  readonly [key: string]: TTaggedJson;
};

export interface IVocabularySymbolRow {
  readonly module: string;
  readonly symbol: string;
  readonly kind: string;
  readonly target: string;
  readonly value: TTaggedJson;
}
