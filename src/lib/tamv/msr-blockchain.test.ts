// @vitest-environment node
import { describe, expect, it } from "vitest";
import { confirmLedgerTx, type MSREntry } from "./msr-blockchain";

const entry: MSREntry = {
  id: "entry-1",
  type: "SYSTEM_EVENT",
  actor_did: "did:tamv:test",
  timestamp: "2026-11-30T00:00:00.000Z",
  payload_hash: "sha-256:payload",
  chain_hash: "sha-256:chain",
  signature: null,
  ledger_ready: true,
  ledger_tx_id: null,
};

describe("MSR external ledger receipt handling", () => {
  it("stores the supplied transaction ID and clears the pending flag", () => {
    const result = confirmLedgerTx(entry, "  0xabc123  ");
    expect(result.ledger_tx_id).toBe("0xabc123");
    expect(result.ledger_ready).toBe(false);
    expect(entry.ledger_tx_id).toBeNull();
    expect(entry.ledger_ready).toBe(true);
  });

  it("rejects an empty transaction identifier", () => {
    expect(() => confirmLedgerTx(entry, "  ")).toThrow(/transaction ID is required/u);
  });
});
