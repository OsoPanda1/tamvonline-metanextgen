/**
 * Server-side client for the TAMV MSR 0.1.x HTTP node.
 *
 * This client forwards already-signed transactions. It never holds or creates
 * user, council, treasury, guardian, evaluator, or node keys.
 */
export interface MSRNodeInfo {
  chain: string;
  network: string;
  version: string;
  seq: number;
  head: string;
  params: Record<string, unknown>;
  fenix_cell: string;
  infra_cell: string;
}

export interface MSRSignedTransaction {
  body: {
    chain: string;
    type: string;
    actor: string;
    nonce: number;
    expires: number;
    payload: Record<string, unknown>;
  };
  signatures: Array<Record<string, string>>;
}

export interface MSRSubmitResult {
  seq: number;
  tx_hash: string;
  entry_hash: string;
  status: "APPROVED";
}

export interface MSRBalance {
  cell_id: string;
  balance_tc: number;
  frozen: boolean;
}

export class MSRNodeClientError extends Error {
  constructor(
    message: string,
    readonly code: "CONFIG" | "NETWORK" | "HTTP" | "PROTOCOL" | "CHAIN_MISMATCH" | "TIMEOUT",
    readonly status?: number,
  ) {
    super(message);
    this.name = "MSRNodeClientError";
  }
}

export interface MSRNodeClientOptions {
  baseUrl: string;
  expectedChain: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  maxResponseBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;
const HASH_RE = /^[a-f0-9]{64}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function validateBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MSRNodeClientError("MSR base URL must be an absolute URL.", "CONFIG");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) {
    throw new MSRNodeClientError("MSR must use HTTPS except for loopback development.", "CONFIG");
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new MSRNodeClientError("MSR base URL must be an origin without credentials, path, query, or fragment.", "CONFIG");
  }
  return url.origin;
}

export class MSRNodeClient {
  private readonly baseUrl: string;
  private readonly expectedChain: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly maxResponseBytes: number;

  constructor(options: MSRNodeClientOptions) {
    this.baseUrl = validateBaseUrl(options.baseUrl);
    if (!HASH_RE.test(options.expectedChain)) {
      throw new MSRNodeClientError("MSR expectedChain must be a 64-character lowercase hex genesis hash.", "CONFIG");
    }
    this.expectedChain = options.expectedChain;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.fetchImpl = options.fetchImpl ?? fetch;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > 60_000) {
      throw new MSRNodeClientError("MSR timeoutMs must be an integer from 100 to 60000.", "CONFIG");
    }
    if (!Number.isInteger(this.maxResponseBytes) || this.maxResponseBytes < 1 || this.maxResponseBytes > 8_388_608) {
      throw new MSRNodeClientError("MSR maxResponseBytes must be between 1 byte and 8 MiB.", "CONFIG");
    }
  }

  async getInfo(): Promise<MSRNodeInfo> {
    const data = await this.request("/v3/info");
    if (!isRecord(data)
      || typeof data.chain !== "string"
      || typeof data.network !== "string"
      || typeof data.version !== "string"
      || !Number.isSafeInteger(data.seq)
      || typeof data.head !== "string"
      || !isRecord(data.params)
      || typeof data.fenix_cell !== "string"
      || typeof data.infra_cell !== "string") {
      throw new MSRNodeClientError("MSR /v3/info response violates the expected contract.", "PROTOCOL");
    }
    this.assertChain(data.chain);
    return data as unknown as MSRNodeInfo;
  }

  async submitSignedTransaction(tx: MSRSignedTransaction): Promise<MSRSubmitResult> {
    if (!isRecord(tx) || !isRecord(tx.body) || !Array.isArray(tx.signatures)) {
      throw new MSRNodeClientError("Transaction must contain body and signatures.", "PROTOCOL");
    }
    this.assertChain(tx.body.chain);
    if (typeof tx.body.type !== "string" || !tx.body.type
      || typeof tx.body.actor !== "string" || !tx.body.actor
      || !Number.isSafeInteger(tx.body.nonce)
      || !Number.isSafeInteger(tx.body.expires)
      || !isRecord(tx.body.payload)
      || tx.signatures.length < 1) {
      throw new MSRNodeClientError("Signed transaction body is incomplete.", "PROTOCOL");
    }
    await this.getInfo();

    const data = await this.request("/v3/tx", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(tx),
    });
    if (!isRecord(data)
      || data.status !== "APPROVED"
      || !Number.isSafeInteger(data.seq)
      || typeof data.tx_hash !== "string" || !HASH_RE.test(data.tx_hash)
      || typeof data.entry_hash !== "string" || !HASH_RE.test(data.entry_hash)) {
      throw new MSRNodeClientError("MSR transaction response violates the expected contract.", "PROTOCOL");
    }
    return data as unknown as MSRSubmitResult;
  }

  async getBalance(cellId: string): Promise<MSRBalance> {
    if (!cellId.trim() || cellId.length > 256) {
      throw new MSRNodeClientError("cellId must contain 1–256 characters.", "PROTOCOL");
    }
    await this.getInfo();
    const data = await this.request(`/v3/msr/balance/${encodeURIComponent(cellId)}`);
    if (!isRecord(data)
      || data.cell_id !== cellId
      || !Number.isSafeInteger(data.balance_tc)
      || (data.balance_tc as number) < 0
      || typeof data.frozen !== "boolean") {
      throw new MSRNodeClientError("MSR balance response violates the expected contract.", "PROTOCOL");
    }
    return data as unknown as MSRBalance;
  }

  async getInclusionProof(entryHash: string): Promise<Record<string, unknown>> {
    if (!HASH_RE.test(entryHash)) {
      throw new MSRNodeClientError("entryHash must be a 64-character lowercase hex hash.", "PROTOCOL");
    }
    await this.getInfo();
    const data = await this.request(`/v3/bookpi/verify/${entryHash}`);
    if (!isRecord(data) || data.entry_hash !== entryHash || typeof data.master_msr_root !== "string") {
      throw new MSRNodeClientError("MSR inclusion proof response violates the expected contract.", "PROTOCOL");
    }
    return data;
  }

  private assertChain(chain: unknown): asserts chain is string {
    if (typeof chain !== "string" || chain !== this.expectedChain) {
      throw new MSRNodeClientError("MSR genesis chain does not match the configured trust pin.", "CHAIN_MISMATCH");
    }
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        redirect: "error",
        signal: controller.signal,
        headers: { accept: "application/json", ...init.headers },
      });
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new MSRNodeClientError("MSR returned a non-JSON response.", "PROTOCOL", response.status);
      }
      const declaredLength = Number(response.headers.get("content-length") ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > this.maxResponseBytes) {
        throw new MSRNodeClientError("MSR response exceeded the configured size limit.", "PROTOCOL", response.status);
      }
      const raw = await response.text();
      if (new TextEncoder().encode(raw).byteLength > this.maxResponseBytes) {
        throw new MSRNodeClientError("MSR response exceeded the configured size limit.", "PROTOCOL", response.status);
      }
      if (!response.ok) {
        // Deliberately do not relay remote response bodies; they may contain internal details.
        throw new MSRNodeClientError(`MSR returned HTTP ${response.status}.`, "HTTP", response.status);
      }
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        throw new MSRNodeClientError("MSR returned invalid JSON.", "PROTOCOL", response.status);
      }
    } catch (error) {
      if (error instanceof MSRNodeClientError) throw error;
      if (controller.signal.aborted) {
        throw new MSRNodeClientError(`MSR request timed out after ${this.timeoutMs} ms.`, "TIMEOUT");
      }
      throw new MSRNodeClientError("MSR request failed due to network, TLS, or redirect error.", "NETWORK");
    } finally {
      clearTimeout(timer);
    }
  }
}
