// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookPI } from "./bookpi";

describe("BookPI cryptographic anchors", () => {
  it("uses an explicit Web Crypto SHA-256 digest instead of an arithmetic checksum", async () => {
    const bookpi = new BookPI({ hashAlgo: "SHA-256" });
    const anchor = await bookpi.anchorEvent({
      domain: "security",
      type: "test_anchor",
      level: "high",
      data: { action: "integrity-test" },
    });

    expect(anchor.hash).toMatch(/^sha-256:[a-f0-9]{64}$/u);
    expect(anchor.prevHash).toBeNull();
    expect(bookpi.getLastHash()).toBe(anchor.hash);
    expect(bookpi.getAnchors()).toHaveLength(1);
  });

  it("serializes concurrent anchor writes so each digest observes the preceding hash", async () => {
    const bookpi = new BookPI({ hashAlgo: "SHA-256" });
    const anchors = await Promise.all([
      bookpi.anchorEvent({ domain: "test", type: "one", level: "normal", data: { n: 1 } }),
      bookpi.anchorEvent({ domain: "test", type: "two", level: "normal", data: { n: 2 } }),
      bookpi.anchorEvent({ domain: "test", type: "three", level: "normal", data: { n: 3 } }),
    ]);

    expect(anchors).toHaveLength(3);
    expect(new Set(anchors.map((anchor) => anchor.hash)).size).toBe(3);
    expect(anchors[0].prevHash).toBeNull();
    expect(anchors[1].prevHash).toBe(anchors[0].hash);
    expect(anchors[2].prevHash).toBe(anchors[1].hash);
    expect(bookpi.getAnchors().map((anchor) => anchor.hash)).toEqual(anchors.map((anchor) => anchor.hash));
    expect(bookpi.getLastHash()).toBe(anchors[2].hash);
  });

  it("rejects unsupported algorithm names instead of silently ignoring configuration", () => {
    expect(() => new BookPI({ hashAlgo: "SHA3-512" })).toThrow(/Unsupported BookPI hash algorithm/u);
  });


  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("redacts credential-like fields before hashing by default", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const firstBook = new BookPI({ hashAlgo: "SHA-256" });
    const secondBook = new BookPI({ hashAlgo: "SHA-256" });
    const first = await firstBook.anchorEvent({
      domain: "security",
      type: "credential_event",
      level: "critical",
      data: { action: "login", api_token: "secret-value-one", nested: { password: "pass-one" } },
    });
    const second = await secondBook.anchorEvent({
      domain: "security",
      type: "credential_event",
      level: "critical",
      data: { action: "login", api_token: "secret-value-two", nested: { password: "pass-two" } },
    });

    // Both records redact these values, so changing only credentials does not alter the digest.
    expect(first.hash).toBe(second.hash);
  });

  it("uses stable object-key ordering when generating the digest", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const left = new BookPI({ hashAlgo: "SHA-256" });
    const right = new BookPI({ hashAlgo: "SHA-256" });
    const first = await left.anchorEvent({
      domain: "audit",
      type: "stable_json",
      level: "normal",
      data: { z: 3, a: 1, nested: { y: true, b: "value" } },
    });
    const second = await right.anchorEvent({
      domain: "audit",
      type: "stable_json",
      level: "normal",
      data: { nested: { b: "value", y: true }, a: 1, z: 3 },
    });

    expect(first.hash).toBe(second.hash);
  });

  it("rejects cyclic event data instead of producing an ambiguous audit record", async () => {
    const bookpi = new BookPI({ hashAlgo: "SHA-256" });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    await expect(bookpi.anchorEvent({
      domain: "audit",
      type: "cyclic_payload",
      level: "high",
      data: cyclic,
    })).rejects.toThrow(/circular references/u);
    expect(bookpi.getAnchors()).toHaveLength(0);
  });

  it("supports SHA-512 with an explicit digest identifier", async () => {
    const bookpi = new BookPI({ hashAlgo: "SHA-512" });
    const anchor = await bookpi.anchorEvent({
      domain: "security",
      type: "test_anchor",
      level: "normal",
      data: { action: "sha512-test" },
    });

    expect(anchor.hash).toMatch(/^sha-512:[a-f0-9]{128}$/u);
  });
});
