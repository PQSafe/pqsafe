# Sharing a conformance report

For a reproducible report, share the complete JSON produced by the reporter's
[`formatJson`](src/reporter.ts), rather than only the TAP output or console
summary. The CLI's `--json` option uses this machine-readable format; see the
[README](README.md#options) for invocation details.

## Minimal synthetic example

The following is a synthetic, passing, one-vector report. It shows every
required field in [`ConformanceReport` and `TestResult`](src/types.ts), using
the same names and nesting as `formatJson` (`JSON.stringify(report, null, 2)`).
The URL, fingerprint, timestamp, and duration are examples, not a real run.

```json
{
  "timestamp": "2026-01-02T03:04:05.000Z",
  "fixturesUrl": "https://example.invalid/ap2-pq-test-vectors.json",
  "pubkeyFingerprint": "0123456789abcdef",
  "total": 1,
  "passed": 1,
  "failed": 0,
  "skipped": 0,
  "results": [
    {
      "id": "tc1-minimal",
      "description": "Minimal 5-field mandate verifies",
      "expectValid": true,
      "passed": true,
      "actual": {
        "valid": true
      },
      "durationMs": 1
    }
  ]
}
```

### What each field preserves

| Field | Reproduction detail |
| --- | --- |
| `timestamp` | When the run occurred. |
| `fixturesUrl` | The exact test-vector source used by the runner. |
| `pubkeyFingerprint` | The fixture public-key fingerprint, so recipients can confirm they used the same key material. |
| `total`, `passed`, `failed`, `skipped` | The complete run totals, including vectors that did not execute. |
| `results` | Every per-vector result, not only failures or an aggregate score. |
| `results[].id`, `results[].description` | The vector's stable identifier and reporter-supplied description. |
| `results[].expectValid` | The expected verification outcome. |
| `results[].passed` | Whether the observed outcome matched that expectation. |
| `results[].actual.valid` | The verifier's actual verification outcome. |
| `results[].durationMs` | The measured duration of that vector's verification. |

Also share `results[].actual.reason` and `results[].failureReason` whenever
they are present. These optional diagnostics are especially important for a
failed result; the passing example above omits them just as JSON output does
when they are undefined. Preserve the complete `results` array and all emitted
fields when forwarding a real report.
