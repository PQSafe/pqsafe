# @pqsafe/mastra

> **Experimental** — Mastra's Tool interface is evolving. This integration tracks `@mastra/core >= 0.1.0`.

Mastra integration for [PQSafe AgentPay](https://pqsafe.xyz) — post-quantum safe payments for Mastra workflows.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-yellow.svg)](https://opensource.org/licenses/Apache-2.0)

Two source directories use the package name `@pqsafe/mastra`, but their APIs are not interchangeable:

- [`agent-pay/integrations/mastra`](./src/index.ts) (this page) exports `pqsafeToolConfig` and supports `createPQSafeIntegration({ mockMode: true })`.
- [`plugins/mastra-pqsafe`](../../../plugins/mastra-pqsafe/README.md) (the published npm package) exposes the HTTP-only `createPQSafeIntegration({ apiUrl, timeoutMs })` API.

`npm install @pqsafe/mastra` selects the published HTTP package. Follow its guide for that package; use the source-checkout instructions below for this page's `pqsafeToolConfig` and `mockMode` examples.

## Install from a source checkout

From the repository root, install and build the local AgentPay dependency, then install this integration:

```bash
npm install --prefix agent-pay
npm run build --prefix agent-pay
npm install --prefix agent-pay/integrations/mastra
```

The `createTool` example also requires Mastra:

```bash
npm install --no-save --prefix agent-pay/integrations/mastra @mastra/core
```

## Usage

The source-local imports below assume the TypeScript file is in `agent-pay/integrations/mastra`.

### With Mastra's createTool

```typescript
import { createTool } from '@mastra/core'
import { pqsafeToolConfig } from './src/index.js'

const pqsafeTool = createTool(pqsafeToolConfig)
```

### As a workflow step integration

```typescript
import { createPQSafeIntegration } from './src/index.js'

const pqsafe = createPQSafeIntegration({ mockMode: true })
// Mock mode bypasses SDK signature, schema, temporal, recipient-allowlist,
// and amount-ceiling enforcement; success does not prove envelope authorization.

// Inside any Mastra workflow step:
const result = await pqsafe.pay(context.signedEnvelope, {
  recipient: 'GB29NWBK60161331926819',
  amount: 1500,
  memo: 'SeniorDeli invoice #88',
})
```

## Mock mode

```typescript
const pqsafe = createPQSafeIntegration({ mockMode: true })
// No credentials needed — returns synthetic txId
// Only non-mock calls invoke executeAgentPayment; mock mode bypasses SDK
// signature, schema, temporal, recipient-allowlist, and amount-ceiling enforcement.
```

Run the example from the repository root after the source-checkout setup above:

```bash
npm run example --prefix agent-pay/integrations/mastra
```

The [example](./examples/supplier-payment-workflow.ts) generates and signs a test envelope locally and sets `mockMode: true` for both payment calls. After dependency installation, it runs offline without credentials; the mock path returns before `executeAgentPayment`.

## Tool input / output

Input:
- `envelopeJson` — canonical envelope JSON string
- `signature` — ML-DSA-65 signature (hex)
- `dsaPublicKey` — issuer public key (hex)
- `recipient` — rail-specific recipient address
- `amount` — payment amount
- `memo` (optional) — human-readable reference
- `mockMode` (optional) — bypass rail, return synthetic result

Output:
- `success`, `txId`, `rail`, `amount`, `currency`, `recipient`, `executedAt`
- `mockMode` (optional) — `true` for synthetic mock results; omitted from non-mock results
- `error` (if failed)

## Related

- [`@pqsafe/agent-pay`](../../README.md) — core SDK
- [`@pqsafe/agent-pay-langchain`](../langchain/) — LangChain integration
- [`crewai-pqsafe`](../crewai/) — CrewAI integration
- [`@pqsafe/mcp-server`](../mcp/) — MCP server
