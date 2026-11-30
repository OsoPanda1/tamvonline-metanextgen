# TAMV integration with the MSR pilot node

## Status and scope

This connector targets the uploaded TAMV MSR node contract at version 0.1.x. It is a server-side HTTP client for the existing Python node. It does not turn the single-node pilot into a decentralized blockchain, does not implement BFT, and does not claim external anchoring.

## Configuration

Use server-only environment variables; never prefix these values with `VITE_` or expose them to browser bundles.

- `TAMV_MSR_NODE_URL`: origin of the node, e.g. `https://msr.example`. HTTP is accepted only for loopback development.
- `TAMV_MSR_CHAIN`: the trusted 64-character lowercase hexadecimal genesis hash obtained and pinned through a separate trusted channel.

Example server setup:

```ts
import { MSRNodeClient } from "@/lib/tamv/msr-node-client";

const msr = new MSRNodeClient({
  baseUrl: process.env.TAMV_MSR_NODE_URL!,
  expectedChain: process.env.TAMV_MSR_CHAIN!,
});
const info = await msr.getInfo();
```

## Security model

- The client forwards already-signed transaction envelopes to `POST /v3/tx`; it never creates signatures or stores keys.
- The envelope's `body.chain` and the node's `/v3/info.chain` must match the configured genesis pin.
- Remote redirects are rejected; requests have a bounded timeout; response bodies are size-limited and schema-checked.
- Remote response bodies are not copied into thrown errors, preventing accidental propagation of sensitive server details.
- User/council/treasury/guardian/evaluator keys remain with their respective signers.
- The service URL and chain pin must be configured only in a trusted server runtime. Do not put them in client-side Vite variables.

## Endpoints covered

- `GET /v3/info`: node identity, version, sequence, chain head and policy parameters.
- `POST /v3/tx`: forwards an already-signed transaction envelope.
- `GET /v3/msr/balance/{cell_id}`: validates balance response.
- `GET /v3/bookpi/verify/{entry_hash}`: fetches an inclusion proof.

## Acceptance criteria

1. Remote URL must be HTTPS; only loopback may use HTTP.
2. Genesis pin must be 64 lowercase hexadecimal characters.
3. Wrong-chain transactions are rejected before any network call.
4. Node responses are JSON, bounded in size and validated against their response contract.
5. HTTP errors never expose upstream response bodies.
6. Tests use deterministic fake responses and do not require a live node.

## What remains external

A deployment operator must supply the trusted URL and chain pin, deploy the Python MSR node, secure its HTTPS ingress, and configure signers to produce the hybrid Ed25519 + ML-DSA-65 envelope. This connector does not provide an EOCT risk engine, private Tamvcrumbs, distributed consensus, external blockchain anchoring, or multi-node key ceremony.
