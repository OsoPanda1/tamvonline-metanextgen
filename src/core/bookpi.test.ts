// @vitest-environment node
import { describe, expect, it } from "vitest";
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
