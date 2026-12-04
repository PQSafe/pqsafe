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

## Current-source warning: whole-valued floats

The `{"n":200.0}` difference is still present in the current source; it has not been fixed. TypeScript's `JSON.parse` represents the JSON number as a JavaScript `Number`, and the current [TypeScript implementation](../agent-pay/src/canonical.ts) delegates to `canonicalize`, which serializes the whole-valued number as `200`. Python's `json.loads` preserves the distinction between an integer and a float: parsing `200.0` produces a `float`. The current [Python implementation](../python-sdk/src/pqsafe/canonical.py) passes that value to `canonicaljson`, which serializes it as `200.0`; the subsequent `_normalize_neg_zero` pass only rewrites negative-zero forms and does not change this positive number.

With the repository dependencies and the Python SDK from this checkout installed, run these benign offline reproducers from the repository root. The TypeScript command prints `{"n":200}` and asserts the current result:

```sh
node --import tsx --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { canonicalJsonString } from './agent-pay/src/canonical.ts';

const result = canonicalJsonString(JSON.parse('{"n":200.0}'));
console.log(result);
assert.equal(result, '{"n":200}');
JS
```

The Python command prints `{"n":200.0}` and asserts the current result:

```sh
python - <<'PY'
import json
from pqsafe.canonical import canonical_json_string

result = canonical_json_string(json.loads('{"n":200.0}'))
print(result)
assert result == '{"n":200.0}'
PY
```

The existing [positive TypeScript test](../agent-pay/tests/canonicalization.test.ts) already covers `200`, `200.0`, and `2e2`. These commands demonstrate that the same benign synthetic JSON currently produces different bytes in the two SDKs; the historical table alone does not establish this current behavior.

## Current-source warning: UTF-16 key ordering

The U+E000/U+10000 difference is still present in the current source; it has not been resolved. Python orders these string keys by Unicode code point, so U+E000 (57344) precedes U+10000 (65536). TypeScript orders them by UTF-16 code unit, so U+10000 (whose first code unit is U+D800, or 55296) precedes U+E000. The current [TypeScript implementation](../agent-pay/src/canonical.ts) uses `canonicalize`, while the [Python implementation](../python-sdk/src/pqsafe/canonical.py) delegates key ordering to `canonicaljson` without converting keys to UTF-16 sort keys.

With the repository dependencies and the Python SDK from this checkout installed, run these benign offline reproducers from the repository root. The TypeScript command prints `{"𐀀":"supplementary","":"bmp"}` and asserts that U+10000 is first:

```sh
node --import tsx --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { canonicalJsonString } from './agent-pay/src/canonical.ts';

const result = canonicalJsonString({'': 'bmp', '\u{10000}': 'supplementary'});
console.log(result);
assert.equal(result, '{"\u{10000}":"supplementary","":"bmp"}');
JS
```

The Python command prints `{"":"bmp","𐀀":"supplementary"}` and asserts that U+E000 is first:

```sh
python - <<'PY'
from pqsafe.canonical import canonical_json_string

result = canonical_json_string({"": "bmp", "\U00010000": "supplementary"})
print(result)
assert result == '{"":"bmp","\U00010000":"supplementary"}'
PY
```

The existing [positive TypeScript test](../agent-pay/tests/canonicalization.test.ts) covers this key pair, but the historical table alone does not establish the current Python behavior. The two commands above demonstrate that the current helpers still produce different bytes for this benign synthetic JSON object.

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

## Current-source warning: exponent spelling

The `{"n":1e-7}` input also produces different bytes in the current source; this discrepancy has not been fixed. This is distinct from the whole-valued-float difference above: both SDKs serialize a non-integer JSON number in exponent notation, but they spell the exponent differently. The current [TypeScript implementation](../agent-pay/src/canonical.ts) delegates to `canonicalize`, which uses ECMAScript number formatting and produces `1e-7`. Python's `json.loads` produces a `float`, and the current [Python implementation](../python-sdk/src/pqsafe/canonical.py) passes it to `canonicaljson`, which preserves Python's exponent spelling and produces `1e-07`. The subsequent `_normalize_neg_zero` pass does not affect this positive number.

With the repository dependencies and the Python SDK from this checkout installed, run these benign offline reproducers from the repository root. The TypeScript command prints `{"n":1e-7}` and asserts the current result:

```sh
node --import tsx --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { canonicalJsonString } from './agent-pay/src/canonical.ts';

const result = canonicalJsonString(JSON.parse('{"n":1e-7}'));
console.log(result);
assert.equal(result, '{"n":1e-7}');
JS
```

The Python command prints `{"n":1e-07}` and asserts the current result:

```sh
python - <<'PY'
import json
from pqsafe.canonical import canonical_json_string

result = canonical_json_string(json.loads('{"n":1e-7}'))
print(result)
assert result == '{"n":1e-07}'
PY
```

The existing [positive TypeScript test](../agent-pay/tests/canonicalization.test.ts) already asserts the `1e-7` result for both canonicalization helpers. These commands demonstrate the remaining cross-SDK exponent-spelling difference; they do not indicate that it has been resolved.
