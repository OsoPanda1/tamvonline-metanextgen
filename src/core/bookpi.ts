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

/**
 * BookPI — Libro civilizatorio de auditoría.
 * Genera digest criptográfico sobre el evento y el hash previo.
 * Los eventos críticos se marcan como candidatos a ledger (MSR); esto no confirma anclaje externo.
 */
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

  /**
   * Ancla un evento en el libro civilizatorio.
   */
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
        anchorId,
        hash,
        prevHash,
        ts,
        candidateForLedger: payload.candidateForLedger ?? false,
      };

      this.anchors.push(result);
      this.lastHash = hash;
      return result;
    });

    this.anchorQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  getAnchors(): BookPIAnchorResult[] {
    return [...this.anchors];
  }

  getLastHash(): string | null {
    return this.lastHash;
  }

  getConfig(): BookPIConfig {
    return { ...this.config };
  }

  private normalizedHashAlgorithm(): "SHA-256" | "SHA-384" | "SHA-512" | null {
    const normalized = this.config.hashAlgo?.trim().toUpperCase().replaceAll("_", "-");
    if (normalized === "SHA-256" || normalized === "SHA-384" || normalized === "SHA-512") {
      return normalized;
    }
    return null;
  }

  private async computeHash(payload: BookPIEventPayload, ts: number, prevHash: string | null): Promise<string> {
    const algorithm = this.normalizedHashAlgorithm();
    if (!algorithm) {
      throw new Error("Unsupported BookPI hash algorithm. Use SHA-256, SHA-384, or SHA-512.");
    }

    const raw = JSON.stringify({
      ...payload,
      ts,
      prevHash,
      jurisdiction: this.config.jurisdiction,
    });
    const bytes = new TextEncoder().encode(raw);
    const digest = await globalThis.crypto.subtle.digest(algorithm, bytes);
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${algorithm.toLowerCase()}:${hex}`;
  }
}
