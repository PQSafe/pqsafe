# Comparing the TypeScript and Python canonical JSON helpers

At revision a32609fcef73af147b4986b3da1daa0454613f36, the two helpers produced different bytes for the following inputs. This matters to callers that compare digests across SDKs. Run the examples using that revision to reproduce the historical outputs. [TypeScript implementation](https://github.com/PQSafe/pqsafe/blob/a32609fcef73af147b4986b3da1daa0454613f36/agent-pay/src/canonical.ts) · [Python implementation](https://github.com/PQSafe/pqsafe/blob/a32609fcef73af147b4986b3da1daa0454613f36/python-sdk/src/pqsafe/canonical.py)

| JSON input | TypeScript result | Python result |
|---|---|---|
| `{"n":200.0}` | `{"n":200}` | `{"n":200.0}` |
| Object with keys U+E000 and U+10000 | U+10000 sorts first | U+E000 sorts first |
| `{"memo":"-0.0"}` | `{"memo":"-0.0"}` | `{"memo":"0"}` |

After installing the repository dependencies, run the TypeScript comparison from the repository root.

```sh
node --import tsx --input-type=module - <<'JS'
import { canonicalJsonString } from './agent-pay/src/canonical.ts';
for (const value of [{n: 200.0}, {'\uE000': 'bmp', '\u{10000}': 'supplementary'}, {memo: '-0.0'}])
  console.log(canonicalJsonString(value));
JS
```

Run the Python comparison with the Python SDK from the same revision installed.

```python
from pqsafe.canonical import canonical_json_string

for value in [{"n": 200.0}, {"\uE000": "bmp", "\U00010000": "supplementary"}, {"memo": "-0.0"}]:
    print(canonical_json_string(value))
```

## Current-source warning: negative-zero-like strings

The `{"memo":"-0.0"}` difference is still present in the current source; it is not only a historical result. The [Python implementation](../python-sdk/src/pqsafe/canonical.py) applies `_normalize_neg_zero` to the entire serialized JSON string. Its `_NEG_ZERO_RE` substitution is not restricted to JSON number tokens, so it also rewrites `-0.0` inside a string value. The [TypeScript implementation](../agent-pay/src/canonical.ts) returns the `canonicalize` result without this post-processing and preserves the string. This is separate from numeric negative zero, which both helpers normalize to `0`.

With the Python SDK from this checkout and its declared dependencies installed, run this benign offline reproducer from the repository root:

```sh
python - <<'PY'
from pqsafe.canonical import canonical_json_string

result = canonical_json_string({"memo": "-0.0"})
print(result)
assert result == '{"memo":"0"}'
PY
```

The command prints `{"memo":"0"}`. By contrast, current TypeScript produces `{"memo":"-0.0"}`; its [positive canonicalization test](../agent-pay/tests/canonicalization.test.ts) also covers preservation of negative-zero-like strings alongside numeric `-0` normalization. Do not use the Python string result as evidence that the cross-SDK discrepancy has been resolved.
