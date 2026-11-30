import { describe, expect, it, vi } from "vitest";
import { MSRNodeClient, MSRNodeClientError } from "./msr-node-client";

const chain = "a".repeat(64);
const info = {
  chain, network: "tamv-msr-pilot", version: "0.1.0", seq: 3,
  head: "b".repeat(64), params: { creator_min_bps: 7500 },
  fenix_cell: "cell-fondo-fenix", infra_cell: "cell-infraestructura",
};
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});
const makeClient = (fetchImpl: typeof fetch, expectedChain = chain) =>
  new MSRNodeClient({ baseUrl: "https://msr.example", expectedChain, fetchImpl });

describe("MSRNodeClient", () => {
  it("rejects non-HTTPS remote origins and URL credential injection", () => {
    expect(() => new MSRNodeClient({ baseUrl: "http://msr.example", expectedChain: chain })).toThrow(MSRNodeClientError);
    expect(() => new MSRNodeClient({ baseUrl: "https://user:pass@msr.example", expectedChain: chain })).toThrow(MSRNodeClientError);
  });

  it("allows HTTP only for loopback development", () => {
    expect(() => new MSRNodeClient({ baseUrl: "http://127.0.0.1:8787", expectedChain: chain })).not.toThrow();
  });

  it("validates the pinned genesis chain from /v3/info", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(info));
    await expect(makeClient(fetchImpl).getInfo()).resolves.toMatchObject({ chain, seq: 3 });
    const wrong = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ...info, chain: "c".repeat(64) }));
    await expect(makeClient(wrong).getInfo()).rejects.toMatchObject({ code: "CHAIN_MISMATCH" });
  });

  it("refuses to forward a transaction for a different chain", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = makeClient(fetchImpl);
    await expect(client.submitSignedTransaction({
      body: { chain: "c".repeat(64), type: "mint", actor: "did:tamv:test", nonce: 0, expires: 1, payload: {} },
      signatures: [{ ed25519: "x", mldsa65: "y" }],
    })).rejects.toMatchObject({ code: "CHAIN_MISMATCH" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("forwards an already-signed transaction and validates the receipt", async () => {
    const receipt = { seq: 4, tx_hash: "d".repeat(64), entry_hash: "e".repeat(64), status: "APPROVED" };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(info)).mockResolvedValueOnce(jsonResponse(receipt, 201));
    const client = makeClient(fetchImpl);
    const result = await client.submitSignedTransaction({
      body: { chain, type: "create_cell", actor: "did:tamv:test", nonce: 0, expires: 1, payload: { cell_id: "test" } },
      signatures: [{ ed25519: "signature", mldsa65: "signature" }],
    });
    expect(result).toEqual(receipt);
    expect(fetchImpl).toHaveBeenCalledWith("https://msr.example/v3/tx", expect.objectContaining({ method: "POST", redirect: "error" }));
  });

  it("validates balance schema and URL-encodes cell IDs", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(info)).mockResolvedValueOnce(jsonResponse({ cell_id: "cell/a", balance_tc: 42, frozen: false }));
    const result = await makeClient(fetchImpl).getBalance("cell/a");
    expect(result.balance_tc).toBe(42);
    expect(fetchImpl).toHaveBeenCalledWith("https://msr.example/v3/msr/balance/cell%2Fa", expect.any(Object));
  });

  it("does not expose remote error bodies", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ secret: "never-forward" }, 500));
    await expect(makeClient(fetchImpl).getInfo()).rejects.toMatchObject({ code: "HTTP", message: "MSR returned HTTP 500." });
  });

  it("rejects oversized responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(info), {
      headers: { "content-type": "application/json" },
    }));
    const client = new MSRNodeClient({ baseUrl: "https://msr.example", expectedChain: chain, maxResponseBytes: 8, fetchImpl });
    await expect(client.getInfo()).rejects.toMatchObject({ code: "PROTOCOL" });
  });

  it("validates BookPI inclusion proof hashes and contract", async () => {
    const proof = { entry_hash: "f".repeat(64), master_msr_root: "9".repeat(64), included: true };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(info)).mockResolvedValueOnce(jsonResponse(proof));
    await expect(makeClient(fetchImpl).getInclusionProof(proof.entry_hash)).resolves.toMatchObject(proof);
    const invalid = vi.fn<typeof fetch>();
    await expect(makeClient(invalid).getInclusionProof("not-a-hash")).rejects.toMatchObject({ code: "PROTOCOL" });
    expect(invalid).not.toHaveBeenCalled();
  });

  it("rejects transaction receipts with malformed hashes", async () => {
    const badReceipt = { seq: 4, tx_hash: "not-a-hash", entry_hash: "e".repeat(64), status: "APPROVED" };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(info)).mockResolvedValueOnce(jsonResponse(badReceipt, 201));
    await expect(makeClient(fetchImpl).submitSignedTransaction({
      body: { chain, type: "create_cell", actor: "did:tamv:test", nonce: 0, expires: 1, payload: {} },
      signatures: [{ ed25519: "signature", mldsa65: "signature" }],
    })).rejects.toMatchObject({ code: "PROTOCOL" });
  });

  it("rejects non-JSON upstream responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("upstream internal error", {
      status: 502, headers: { "content-type": "text/plain" },
    }));
    await expect(makeClient(fetchImpl).getInfo()).rejects.toMatchObject({ code: "PROTOCOL" });
  });

});
