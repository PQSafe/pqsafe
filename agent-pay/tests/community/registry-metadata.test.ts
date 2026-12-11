/*
 * Run only this example from agent-pay:
 * npx vitest run tests/community/registry-metadata.test.ts
 */
import { expect, test } from 'vitest'
import {
  CHAIN_ANVIL_LOCAL,
  CHAIN_ARBITRUM_SEPOLIA,
  getRegistryDeployment,
  isPlaceholderAddress,
} from '../../src/contracts/registry-config.js'

test('test-chain placeholder metadata is distinct from local registry configuration', () => {
  expect({
    testChain: {
      deployment: getRegistryDeployment(CHAIN_ARBITRUM_SEPOLIA),
      placeholder: isPlaceholderAddress(CHAIN_ARBITRUM_SEPOLIA),
    },
    local: {
      deployment: getRegistryDeployment(CHAIN_ANVIL_LOCAL),
      placeholder: isPlaceholderAddress(CHAIN_ANVIL_LOCAL),
    },
  }).toEqual({
    testChain: {
      deployment: {
        address: '0x0000000000000000000000000000000000005e90',
        chainId: 421614,
        network: 'arbitrum-sepolia',
        contractVersion: '2.1.0',
        deployedAt: null,
        explorerUrl: null,
        subgraphUrl: null,
      },
      placeholder: true,
    },
    local: {
      deployment: {
        address: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        chainId: 31337,
        network: 'anvil-local',
        contractVersion: '2.1.0',
        deployedAt: 'local',
        explorerUrl: null,
        subgraphUrl: null,
      },
      placeholder: false,
    },
  })
})
