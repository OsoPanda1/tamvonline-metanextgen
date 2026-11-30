// @vitest-environment node
import { describe, expect, it } from "vitest";
import { anchorEvent } from "../../core/bookpi";
import { confirmLedgerTx, createMSREntry, getChainHead, type MSREntry } from "./msr-blockchain";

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

  it("exposes the async BookPI adapter expected by MSR callers", async () => {
    const result = await anchorEvent("AUTH_EVENT", "actor-test", { action: "login" }, "MSR_ANCHORED");
    expect(result.hash).toMatch(/^sha-256:[a-f0-9]{64}$/u);
  });

  it("serializes concurrent MSR writes and leaves chain head at the last returned entry", async () => {
    const entries = await Promise.all([
      createMSREntry("EVENT_ONE", "actor-test", { z: 1, a: { y: true, b: 2 } }),
      createMSREntry("EVENT_TWO", "actor-test", { action: "two" }),
      createMSREntry("EVENT_THREE", "actor-test", { action: "three" }),
    ]);
    expect(new Set(entries.map((item) => item.chain_hash)).size).toBe(3);
    expect(getChainHead()).toBe(entries[2].chain_hash);
    expect(entries.every((item) => /^[a-f0-9]{64}$/u.test(item.payload_hash))).toBe(true);
  });

  it("rejects cyclic payloads during canonical serialization", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await expect(createMSREntry("CYCLIC_TEST", "actor-test", cyclic)).rejects.toThrow(/circular references/u);
  });
});
