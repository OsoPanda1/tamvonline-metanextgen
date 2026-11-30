/**
 * MSR™ — Meta-System Registry / External Ledger Adapter
 * Prepares an in-memory event-chain entry and a payload for an external ledger.
 * It does not submit a transaction or independently verify external confirmation.
 */

import { hash256 } from './dekateotl';
import { anchorEvent, type BookPIEventType } from './bookpi';

export interface MSREntry {
  id: string;
  type: BookPIEventType;
  actor_did: string;
  timestamp: string;
  payload_hash: string;
  chain_hash: string;
  signature: string | null;
  ledger_ready: boolean;
  ledger_tx_id: string | null;
}

let chainHead = '0x0000_GENESIS_TAMV';
let msrWriteQueue: Promise<void> = Promise.resolve();

function stableSerialize(value: unknown): string {
  const seen = new Set<object>();
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') {
      if (typeof input === 'bigint') return input.toString();
      if (typeof input === 'number' && !Number.isFinite(input)) return String(input);
      return input;
    }
    if (seen.has(input)) throw new TypeError('MSR payload must not contain circular references.');
    seen.add(input);
    try {
      if (Array.isArray(input)) return input.map(normalize);
      const object = input as Record<string, unknown>;
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(object).sort()) result[key] = normalize(object[key]);
      return result;
    } finally {
      seen.delete(input);
    }
  };
  return JSON.stringify(normalize(value));
}

/** Create an in-memory MSR entry in a serialized order. No persistence or external submission occurs. */
export async function createMSREntry(
  type: BookPIEventType,
  actorId: string,
  payload: Record<string, unknown>
): Promise<MSREntry> {
  const task = msrWriteQueue.then(async () => {
    const timestamp = new Date().toISOString();
    const payloadHash = await hash256(stableSerialize(payload));
    const chainHash = await hash256(`${chainHead}:${payloadHash}:${timestamp}`);
    const entry: MSREntry = {
      id: crypto.randomUUID(),
      type,
      actor_did: `did:tamv:${actorId}`,
      timestamp,
      payload_hash: payloadHash,
      chain_hash: chainHash,
      signature: null,
      ledger_ready: true,
      ledger_tx_id: null,
    };
    chainHead = chainHash;
    try {
      await anchorEvent(type, actorId, {
        ...payload,
        msr_entry_id: entry.id,
        msr_chain_hash: chainHash,
      }, 'MSR_ANCHORED');
    } catch {
      // The MSR entry is returned, but BookPI anchoring failure must be visible to callers/telemetry.
      // Do not log payloads or credentials.
      console.error('[MSR] BookPI anchor failed.');
    }
    return entry;
  });
  msrWriteQueue = task.then(() => undefined, () => undefined);
  return task;
}

export async function prepareLedgerPayload(entry: MSREntry): Promise<{
  contract_call: string;
  args: Record<string, string>;
  gas_estimate: string;
}> {
  return {
    contract_call: 'TAMVRegistry.anchor',
    args: {
      entryId: entry.id,
      payloadHash: entry.payload_hash,
      chainHash: entry.chain_hash,
      actorDid: entry.actor_did,
      timestamp: entry.timestamp,
      eventType: entry.type,
    },
    gas_estimate: '~50000',
  };
}

/** Records a caller-supplied transaction ID; does not query or verify a blockchain. */
export function confirmLedgerTx(entry: MSREntry, txId: string): MSREntry {
  if (typeof txId !== 'string' || txId.trim().length === 0) throw new Error('A non-empty external ledger transaction ID is required.');
  return { ...entry, ledger_ready: false, ledger_tx_id: txId.trim() };
}

export function getChainHead(): string { return chainHead; }
