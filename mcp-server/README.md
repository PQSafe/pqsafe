# PQSafe MCP Server

Cloudflare Worker exposing PQSafe AgentPay as MCP tools for Claude Desktop, Cursor, and any other MCP-compatible host.

## Tools

| Tool | Description |
|------|-------------|
| `pqsafe_create_envelope` | Build a SpendEnvelope JSON ready for ML-DSA-65 signing |
| `pqsafe_pay` | Verify a signed envelope and execute a payment via the PQSafe API |
| `pqsafe_check_balance` | Unverified, read-only inspection of envelope constraints (max amount, expiry, recipients); `maxAmount` is a spending ceiling, not a verified remaining balance |
| `pqsafe_commit_onchain` | Compute envelope and signature identifiers and return operator-backend instructions; does not submit an on-chain transaction |

### `pqsafe_check_balance` required inputs

The advertised `tools/call` schema requires all three arguments:

- `envelope_json`: the canonical envelope JSON string.
- `signature`: the ML-DSA-65 signature, hex-encoded.
- `dsa_public_key`: the issuer's ML-DSA-65 public key, hex-encoded.

`signature` and `dsa_public_key` are required schema inputs, but `pqsafe_check_balance` does not use them to authenticate the envelope: it only parses `envelope_json` locally. The inspection is unverified and read-only; signature verification happens when `pqsafe_pay` calls the PQSafe API.

### `pqsafe_commit_onchain` required inputs

The advertised `tools/call` schema requires all three arguments:

- `envelope_json`: the canonical envelope JSON string from the signed envelope.
- `signature`: the ML-DSA-65 signature, hex-encoded.
- `airwallex_tx_id`: the Airwallex transaction ID returned by `pqsafe_pay`.

`pqsafe_commit_onchain` derives its returned `envelopeId` locally with SHA-256 over the `envelope_json` bytes. This local reference is not interchangeable with the core SDK's Keccak-256 `computeEnvelopeId()` result used as the on-chain primary key. The tool returns operator-backend instructions for `commitEnvelopeToArbitrum()` and does not submit an on-chain transaction.

## Claude Desktop config

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "pqsafe": {
      "url": "https://mcp.pqsafe.xyz/mcp"
    }
  }
}
```

Restart Claude Desktop. You will see PQSafe tools in the tool picker.

## Deploy

### Prerequisites

```bash
npm install -g wrangler
wrangler login
```

### First deploy

```bash
cd mcp-server
npm install

# Set the API key secret (must match PQSAFE_API_KEY on the Fly.io API server)
npm run secret:set

# Deploy the Worker
npm run deploy
```

### Custom domain

After deploying, add a CNAME in your DNS (see `api-reference/deploy/DNS_INSTRUCTIONS.md`):

| Type  | Host | Value                   |
|-------|------|-------------------------|
| CNAME | mcp  | pqsafe-mcp.workers.dev. |

Then verify:

```bash
curl https://mcp.pqsafe.xyz/health
# {"status":"ok","service":"pqsafe-mcp","version":"0.1.0"}
```

### Subsequent deploys

```bash
npm run deploy
```

## Usage example

Once connected via Claude Desktop, Claude can:

```
User: I need Perplexity Pro to finish this research task. Can you pay for it?

Claude: I'll use PQSafe to execute this payment autonomously.
[calls pqsafe_check_balance → inspects an unverified $50 spending ceiling, not a remaining balance]
[calls pqsafe_pay → returns transferId awx_sbx_af82cb1e, status: SUBMITTED]

Payment executed:
  Transfer ID: awx_sbx_af82cb1e
  Amount: $20 USD
  Recipient: perplexity.ai
  Status: SUBMITTED — resuming task.
```

## Architecture

```
Claude Desktop / Cursor
        |
        | MCP (HTTP POST /mcp)
        v
mcp.pqsafe.xyz  (this Cloudflare Worker)
        |
        | REST (HTTPS POST /v1/pay)
        v
api.pqsafe.xyz  (Fly.io FastAPI — verifies ML-DSA-65, enforces envelope constraints)
        |
        | OAuth2 + REST
        v
Airwallex / Wise / Stripe / USDC-Base
```

## Environment variables

| Variable | Description | Set via |
|----------|-------------|---------|
| `PQSAFE_API_URL` | PQSafe REST API base URL | `wrangler.toml` [vars] |
| `PQSAFE_API_KEY` | Bearer token for write endpoints | `wrangler secret put` |

## Local development

```bash
npm run dev
# Worker runs at http://localhost:8787

# Test locally
curl -X POST http://localhost:8787/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```
