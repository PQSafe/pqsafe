# @pqsafe/mcp-server

PQSafe AgentPay MCP server — exposes post-quantum payment tools to Claude Desktop, Cursor, Windsurf, and any MCP-compatible host.

[![npm version](https://img.shields.io/npm/v/@pqsafe/mcp-server.svg)](https://www.npmjs.com/package/@pqsafe/mcp-server)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

## Tools

| Tool | Description |
|---|---|
| `pqsafe.create_envelope` | Issuer builds + ML-DSA-65 signs a SpendEnvelope |
| `pqsafe.verify_envelope` | Standalone signature + schema verification |
| `pqsafe.execute_payment` | Verify envelope + route payment to rail |
| `pqsafe.get_envelope_status` | Inspect expiry, declared `maxAmount` ceiling (not a balance), revocation stub; does not authenticate the envelope or signature |

## Install

```bash
npm install -g @pqsafe/mcp-server
# or run directly:
npx @pqsafe/mcp-server
```

## Claude Desktop configuration

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "pqsafe": {
      "command": "npx",
      "args": ["@pqsafe/mcp-server"]
    }
  }
}
```

Or if installed globally:

```json
{
  "mcpServers": {
    "pqsafe": {
      "command": "pqsafe-mcp"
    }
  }
}
```

## Cursor configuration

Add to `.cursor/mcp.json` in your project root:

```json
{
  "mcpServers": {
    "pqsafe": {
      "command": "npx",
      "args": ["@pqsafe/mcp-server"]
    }
  }
}
```

## Usage with Claude

Once connected, Claude can:

1. **Create an envelope** (mock mode — no key needed):
   > "Create a PQSafe SpendEnvelope for agent 'my-bot' with max $100 USD to recipient 'anthropic.com/billing', valid 1 hour"

2. **Execute a payment** (mock mode):
   > "Execute a mock payment of $49.99 to anthropic.com/billing using the envelope above"

3. **Check envelope status**:
   > "What is the status of my SpendEnvelope? Is it expired?"

   Status inspection only parses the caller-supplied `envelope_json`; it does not authenticate the envelope or verify its ML-DSA-65 signature. The returned `maxAmount` is the declared spending ceiling, not a verified remaining balance. Use `pqsafe.verify_envelope` to verify the signature, schema, and temporal validity before relying on the status.

## Mock mode

Credential-free local operations are distinct from mock payment execution:

- `pqsafe.create_envelope`: omit `secret_key_hex` → generates throw-away test keypair
- `pqsafe.verify_envelope`: verifies the signature, schema, and temporal validity locally
- `pqsafe.get_envelope_status`: parses `envelope_json` and inspects its status locally; it does not authenticate the envelope or signature
- `pqsafe.execute_payment`: set `mock_mode: true` → still verifies the signature, schema, and temporal validity and enforces the recipient allowlist and amount ceiling before returning a synthetic `txId`; mock execution is not authorization-free, skips the live-mode path, and does not call a payment rail

## Dev / inspect

```bash
# Run locally with MCP Inspector
cd agent-pay/integrations/mcp
npm install
npm run inspect
```

## Smithery / MCP registry

See `smithery.yaml` for registry submission metadata (post-YC publish).

## Related

- [`@pqsafe/agent-pay`](../../README.md) — core SDK
- [`@pqsafe/agent-pay-langchain`](../langchain/) — LangChain integration
- [`crewai-pqsafe`](../crewai/) — CrewAI integration
- [`@pqsafe/mastra`](../mastra/) — Mastra integration
