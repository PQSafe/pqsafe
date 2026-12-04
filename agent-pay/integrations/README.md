# PQSafe AgentPay — Framework Integrations

Post-quantum safe payments for AI agents, across every major framework.

Matching the bar set by [Stripe Agent Toolkit](https://github.com/stripe/agent-toolkit) — native integrations for LangChain, CrewAI, MCP, and Mastra.

## Integrations

| Framework | Package | Install | Status |
|---|---|---|---|
| **LangChain** | `@pqsafe/agent-pay-langchain` | [Source checkout](./langchain/README.md#mock-mode) | Not currently available from npm |
| **CrewAI** | `crewai-pqsafe` | `pip install crewai-pqsafe` | [![PyPI](https://img.shields.io/pypi/v/crewai-pqsafe.svg)](https://pypi.org/project/crewai-pqsafe/) |
| **MCP** | `@pqsafe/mcp-server` | `npx @pqsafe/mcp-server` | [![npm](https://img.shields.io/npm/v/@pqsafe/mcp-server.svg)](https://www.npmjs.com/package/@pqsafe/mcp-server) |
| **Mastra** | `@pqsafe/mastra` | `npm install @pqsafe/mastra` | [![npm](https://img.shields.io/npm/v/@pqsafe/mastra.svg)](https://www.npmjs.com/package/@pqsafe/mastra) *(experimental)* |

---

## LangChain

`@pqsafe/agent-pay-langchain` is not currently available from npm. Use a source checkout and follow the guide's [local core SDK build and integration installation steps](./langchain/README.md#mock-mode).

```typescript
import { PQSafePaymentTool } from '@pqsafe/agent-pay-langchain'

const tool = new PQSafePaymentTool({ envelope: signedEnvelope, mockMode: true })
const agent = createReactAgent({ llm, tools: [tool] })
```

[Full docs](./langchain/README.md)

---

## CrewAI

```bash
pip install crewai-pqsafe
```

```python
from crewai_pqsafe import PQSafePaymentTool

finance_agent = Agent(
    role="Finance Agent",
    tools=[PQSafePaymentTool()],
)
```

[Full docs](../../plugins/crewai-pqsafe/README.md)

---

## MCP (Claude Desktop, Cursor, Windsurf)

```bash
npx @pqsafe/mcp-server
```

Claude Desktop `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "pqsafe": { "command": "npx", "args": ["@pqsafe/mcp-server"] }
  }
}
```

Tools exposed: `pqsafe.create_envelope`, `pqsafe.verify_envelope`, `pqsafe.execute_payment`, `pqsafe.get_envelope_status`

[Full docs](./mcp/README.md)

---

## Mastra *(experimental)*

Two source packages in this repository use the npm name `@pqsafe/mastra`, but their APIs are not interchangeable:

- [`agent-pay/integrations/mastra`](./mastra/README.md) provides `pqsafeToolConfig` and the local/mock-mode `createPQSafeIntegration({ mockMode: true })`.
- [`plugins/mastra-pqsafe`](../../plugins/mastra-pqsafe/README.md) provides the HTTP integration configured with `createPQSafeIntegration({ apiUrl: 'https://api.pqsafe.xyz/v1' })`.

The following example uses the published HTTP package:

```bash
npm install @pqsafe/mastra
```

```typescript
import { createPQSafeIntegration } from '@pqsafe/mastra'

const pqsafe = createPQSafeIntegration({ apiUrl: 'https://api.pqsafe.xyz/v1' })
```

[Full docs](../../plugins/mastra-pqsafe/README.md)

---

## Architecture

```
wallet (PQSafe extension)
  └── createEnvelope() + signEnvelope()    ← ML-DSA-65 post-quantum signing
        │
        ▼
  SignedEnvelope (authorization token)
        │
        ├── Local SDK integrations
        │     ├── LangChain PQSafePaymentTool  ← @pqsafe/agent-pay-langchain
        │     ├── MCP server                   ← @pqsafe/mcp-server (stdio)
        │     └── Mastra pqsafeToolConfig      ← agent-pay/integrations/mastra (source)
        │           │
        │           ▼
        │     @pqsafe/agent-pay (core SDK)
        │       ├── verifyEnvelope()           ← ML-DSA-65 verify
        │       ├── allowlist check
        │       ├── amount ceiling check
        │       └── routePayment()             ← airwallex / stripe / wise / usdc-base / x402
        │
        └── HTTP integrations
              ├── CrewAI PQSafePaymentTool       ← crewai-pqsafe (published)
              └── Mastra createPQSafeIntegration ← @pqsafe/mastra (published)
                    │
                    ▼
              PQSafe REST API
```

## Mock mode

The integrations below support mock mode — runnable with zero credentials:

| Framework | How to enable |
|---|---|
| LangChain | `new PQSafePaymentTool({ envelope, mockMode: true })` |
| CrewAI ([source checkout](./crewai/README.md#mock-mode) only) | `PQSafePaymentTool(mock_mode=True)` |
| MCP | `pqsafe.execute_payment` with `mock_mode: true` |
| Mastra (`agent-pay/integrations/mastra`) | `createPQSafeIntegration({ mockMode: true })` |

## Core SDK

For integrations that use it, [`@pqsafe/agent-pay`](../README.md) provides local
envelope verification, guard-rails, and rail routing. The published CrewAI and
Mastra packages are HTTP clients for the PQSafe REST API rather than local
wrappers around the core SDK.
