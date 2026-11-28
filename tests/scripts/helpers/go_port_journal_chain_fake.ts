/**
 * @module GoPortJournalChainFake
 * @path tests/scripts/helpers/go_port_journal_chain_fake.ts
 * @description Provides a fake chain runner that returns one distinct pinned-shaped value per request.
 * @architectural-layer Test
 */
import type {
  IJournalChainRequest,
  IJournalChainValue,
  TJournalChainRunner,
} from "../../../scripts/go_port/core_l1_journal_reference.ts";

function repeated(digit: string): string {
  return digit.repeat(64);
}

function valueOf(_snapshot: string, requests: readonly IJournalChainRequest[]): readonly IJournalChainValue[] {
  return requests.map((request, index) => ({
    head_hash: request.long_chain === undefined ? repeated("a") : repeated("b"),
    result: {
      ok: index % 4 !== 0,
      rows_checked: index,
      unhashed_prefix: Math.floor(index / 2),
      first_broken_id: index % 4 === 0 ? `broken-${index}` : null,
      expected_hash: index % 4 === 0 ? repeated("e") : null,
      actual_hash: index % 4 === 0 ? repeated("f") : null,
    },
  }));
}

/** Returns a deterministic value for every request so a second run records the same bytes. */
export const fakeChainRunner: TJournalChainRunner = (
  snapshot: string,
  requests: readonly IJournalChainRequest[],
): Promise<readonly IJournalChainValue[]> => Promise.resolve(valueOf(snapshot, requests));
