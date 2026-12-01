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
