# @pqsafe/agent-pay-langchain

LangChain integration for [PQSafe AgentPay](https://pqsafe.xyz) — post-quantum safe payments for AI agents.

[![npm version](https://img.shields.io/npm/v/@pqsafe/agent-pay-langchain.svg)](https://www.npmjs.com/package/@pqsafe/agent-pay-langchain)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

## What it does

`PQSafePaymentTool` extends LangChain's `Tool` class. Drop it into any LangChain agent and it gains the ability to execute payments bounded by a **PQ-signed SpendEnvelope** — an ML-DSA-65 authorization token that enforces recipient allowlist, amount ceiling, currency, and validity window.

No centralized API key. The envelope IS the authorization.

## Install

```bash
npm install @pqsafe/agent-pay-langchain @langchain/core langchain
```

## Usage

```typescript
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { createEnvelope, signEnvelope } from '@pqsafe/agent-pay'
import { PQSafePaymentTool } from '@pqsafe/agent-pay-langchain'

// 1. Issue a SpendEnvelope from the wallet owner's keypair
const { publicKey, secretKey } = ml_dsa65.keygen()
const envelope = createEnvelope({
  issuer: 'pq1' + 'a'.repeat(40), // explicitly synthetic, schema-valid address
  agent: 'my-langchain-agent',
  maxAmount: 200,
  currency: 'USD',
  allowedRecipients: ['anthropic.com/billing'],
  ttlSeconds: 3600,
})
const signed = signEnvelope(envelope, secretKey, publicKey)

// 2. Create the tool
const tool = new PQSafePaymentTool({ envelope: signed })

// 3. Use inside any LangChain agent
import { createReactAgent } from 'langchain/agents'
const agent = createReactAgent({ llm, tools: [tool] })
```

## Mock mode

Run examples with no credentials:

```typescript
const tool = new PQSafePaymentTool({
  envelope: signed,
  mockMode: true,  // returns synthetic txId, skips real rail
})
```

Build the local core SDK, then run the example script from the repository root of a source checkout:

```bash
cd agent-pay
npm install
npm run build
cd integrations/langchain
npm install
npx tsx examples/pay-anthropic-credits.ts
# PQSAFE_MOCK=false npx tsx examples/pay-anthropic-credits.ts  (live)
```

## Tool input format

The agent passes a JSON string to `pqsafe_pay`:

```json
{
  "amount": 49.99,
  "currency": "USD",
  "recipient": "anthropic.com/billing",
  "memo": "Claude API credits — April 2026"
}
```

## Tool output

```
Payment successful. txId=airwallex_txn_abc123 rail=stripe amount=49.99 USD recipient=anthropic.com/billing executedAt=2026-04-26T10:00:00.000Z
```

## Production rail setup

Set the Airwallex environment variables and select the rail on the envelope. `RailConfig` is only for the optional `usdcBase` override; it does not select a rail or contain Airwallex credentials.

```bash
export AIRWALLEX_CLIENT_ID=...
export AIRWALLEX_API_KEY=...
```

```typescript
const airwallexEnvelope = { ...envelope, rail: 'airwallex' as const }
const airwallexSigned = signEnvelope(airwallexEnvelope, secretKey, publicKey)

const tool = new PQSafePaymentTool({ envelope: airwallexSigned })
```

Supported rails: `airwallex` | `wise` | `stripe` | `usdc-base` | `x402`

## Guard rails

In live mode (`mockMode` omitted or `false`), the SDK enforces envelope signature, schema, temporal validity, recipient allowlist, and amount ceiling before any payment is attempted. Currency mismatch is rejected by the wrapper before the SDK call.

| Check | Behaviour on failure |
|---|---|
| ML-DSA-65 signature | Tool returns `Payment failed: ...` string |
| Recipient not in allowlist | Tool returns error string (no payment) |
| Amount > maxAmount | Tool returns error string (no payment) |
| Envelope expired | Tool returns error string (no payment) |
| Currency mismatch | Tool returns error string (no payment) |

Mock mode performs only the wrapper's input checks: valid JSON, a positive finite amount, a non-empty recipient, and a currency match when both currencies are available. It bypasses SDK envelope verification, so a mock success is not envelope authorization and does not establish signature, schema, temporal, allowlist, or amount-ceiling compliance.

## Related

- [`@pqsafe/agent-pay`](../../README.md) — core SDK
- [`@pqsafe/mcp-server`](../mcp/) — MCP server for Claude Desktop / Cursor
- [`crewai-pqsafe`](../crewai/) — CrewAI integration
