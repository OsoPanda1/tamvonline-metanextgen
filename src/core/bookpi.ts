/**
 * BookPI™ — Core BookPI Class
 * Registro en memoria con encadenamiento SHA mediante Web Crypto.
 * No es almacenamiento persistente ni una blockchain distribuida.
 */

export interface BookPIConfig {
  hashAlgo?: string;
  defaultAuditLevel?: string;
  redactSecrets?: boolean;
  jurisdiction?: string;
  dataClassification?: string;
  contextTag?: string;
  originCity?: string;
  originCountry?: string;
}

export interface BookPIEventPayload {
  domain: string;
  type: string;
  level: "low" | "normal" | "high" | "critical";
  data: Record<string, unknown>;
  candidateForLedger?: boolean;
  subject?: string;
}

export interface BookPIAnchorResult {
  anchorId: string;
  hash: string;
  prevHash: string | null;
  ts: number;
  candidateForLedger: boolean;
}

export type BookPIEventType = string;

export class BookPI {
  private readonly config: BookPIConfig;
  private anchors: BookPIAnchorResult[] = [];
  private lastHash: string | null = null;
  private anchorQueue: Promise<void> = Promise.resolve();

  constructor(config?: BookPIConfig) {
    this.config = {
      hashAlgo: "SHA-256",
      defaultAuditLevel: "normal",
      redactSecrets: true,
      jurisdiction: "MX",
      dataClassification: "standard",
      contextTag: "tamv",
      originCity: "Real-del-Monte",
      originCountry: "MX",
      ...config,
    };
    if (!this.normalizedHashAlgorithm()) {
      throw new Error("Unsupported BookPI hash algorithm. Use SHA-256, SHA-384, or SHA-512.");
    }
  }

  async anchorEvent(payload: BookPIEventPayload): Promise<BookPIAnchorResult> {
    const task = this.anchorQueue.then(async () => {
      const ts = Date.now();
      const cryptoApi = globalThis.crypto;
      if (!cryptoApi?.subtle || typeof cryptoApi.randomUUID !== "function") {
        throw new Error("Web Crypto is required to create a cryptographic BookPI anchor.");
      }
      const anchorId = `bpi_${ts}_${cryptoApi.randomUUID()}`;
      const prevHash = this.lastHash;
      const hash = await this.computeHash(payload, ts, prevHash);
      const result: BookPIAnchorResult = {
        anchorId, hash, prevHash, ts,
        candidateForLedger: payload.candidateForLedger ?? false,
      };
      this.anchors.push(result);
      this.lastHash = hash;
      return result;
    });
    this.anchorQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  getAnchors(): BookPIAnchorResult[] { return [...this.anchors]; }
  getLastHash(): string | null { return this.lastHash; }
  getConfig(): BookPIConfig { return { ...this.config }; }

  private normalizedHashAlgorithm(): "SHA-256" | "SHA-384" | "SHA-512" | null {
    const normalized = this.config.hashAlgo?.trim().toUpperCase().replaceAll("_", "-");
    if (normalized === "SHA-256" || normalized === "SHA-384" || normalized === "SHA-512") return normalized;
    return null;
  }

  private async computeHash(payload: BookPIEventPayload, ts: number, prevHash: string | null): Promise<string> {
    const algorithm = this.normalizedHashAlgorithm();
    if (!algorithm) throw new Error("Unsupported BookPI hash algorithm. Use SHA-256, SHA-384, or SHA-512.");
    const normalizedPayload = normalizeForAudit(payload, this.config.redactSecrets !== false);
    const raw = stableStringify({
      payload: normalizedPayload, ts, prevHash,
      jurisdiction: this.config.jurisdiction,
      contextTag: this.config.contextTag,
      dataClassification: this.config.dataClassification,
    });
    const bytes = new TextEncoder().encode(raw);
    const digest = await globalThis.crypto.subtle.digest(algorithm, bytes);
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${algorithm.toLowerCase()}:${hex}`;
  }
}

const REDACTED = "[REDACTED]";
const SENSITIVE_KEY = /(password|passwd|secret|token|authorization|api[_-]?key|client[_-]?secret|private[_-]?key|refresh[_-]?token|access[_-]?token|cookie|session)/i;

function normalizeForAudit(value: unknown, redactSecrets: boolean, key = "", ancestors = new Set<object>()): unknown {
  if (redactSecrets && SENSITIVE_KEY.test(key)) return REDACTED;
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return "[UNSERIALIZABLE]";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "[INVALID_DATE]" : value.toISOString();
  if (typeof value !== "object") return String(value);
  if (ancestors.has(value)) throw new TypeError("BookPI event payload must not contain circular references.");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => normalizeForAudit(item, redactSecrets, "", ancestors));
    const input = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const property of Object.keys(input).sort()) output[property] = normalizeForAudit(input[property], redactSecrets, property, ancestors);
    return output;
  } finally { ancestors.delete(value); }
}

function stableStringify(value: unknown): string { return JSON.stringify(value); }

/**
 * Compatibility adapter for existing MSR callers.
 * The singleton is process-local memory only; it does not provide durable storage or ledger anchoring.
 */
const defaultBookPI = new BookPI();

export async function anchorEvent(
  type: BookPIEventType,
  actorId: string,
  data: Record<string, unknown>,
  eventName?: string,
): Promise<BookPIAnchorResult> {
  const normalizedType = eventName || type || "UNSPECIFIED";
  const level = /critical|security|integrity/i.test(normalizedType) ? "critical" : "normal";
  return defaultBookPI.anchorEvent({
    domain: "tamv",
    type: normalizedType,
    level,
    subject: actorId,
    data: { actorId, ...data },
    candidateForLedger: level === "critical",
  });
}
