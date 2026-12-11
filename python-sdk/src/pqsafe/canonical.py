"""
Deterministic JSON serialization for PQSafe AgentPay.

Uses ``canonicaljson`` to serialize JSON deterministically. Numeric negative
zero is normalized to the integer 0 before encoding. String keys and values
retain their contents. The Python encoder sorts keys by Unicode code point and
may retain a decimal point for whole-valued floats. These behaviors can differ
from the TypeScript SDK's RFC 8785 encoder.

References
----------
- RFC 8785: https://www.rfc-editor.org/rfc/rfc8785
- canonicaljson: https://github.com/matrix-org/python-canonicaljson

Examples
--------
>>> canonical_json_string({"b": 2, "a": 1})
'{"a":1,"b":2}'

>>> canonical_json_bytes({"b": 2, "a": 1})
b'{"a":1,"b":2}'
"""

from __future__ import annotations

import math
from typing import Any

import canonicaljson as _cjson


def _prepare_value(value: Any, path: str = "root") -> Any:
    """Validate JSON values and normalize numeric negative zero before encoding."""
    if isinstance(value, float):
        if math.isnan(value):
            raise ValueError(
                f"canonical_json_bytes: {path} contains NaN — "
                "NaN is not a valid JSON value"
            )
        if math.isinf(value):
            raise ValueError(
                f"canonical_json_bytes: {path} contains Infinity — "
                "Infinity is not a valid JSON value"
            )
        if value == 0 and math.copysign(1, value) < 0:
            return 0
    elif isinstance(value, dict):
        return {k: _prepare_value(v, f"{path}.{k}") for k, v in value.items()}
    elif isinstance(value, (list, tuple)):
        return [_prepare_value(v, f"{path}[{i}]") for i, v in enumerate(value)]
    elif callable(value):
        raise ValueError(
            f"canonical_json_bytes: {path} is a callable — "
            "functions are not JSON-serializable"
        )
    return value


def canonical_json_bytes(value: Any) -> bytes:
    """
    Serialize ``value`` deterministically and return its UTF-8 bytes.

    Callers signing this representation must use the same encoding when
    verifying the signature.

    Parameters
    ----------
    value : Any
        Any JSON-serializable value. Passing ``None`` produces ``b'null'``.

    Returns
    -------
    bytes
        UTF-8 bytes of the canonical JSON string.

    Raises
    ------
    ValueError
        If ``value`` contains ``NaN``, ``Infinity``, or a non-serializable
        type such as a function.

    Examples
    --------
    >>> canonical_json_bytes({"b": 2, "a": 1})
    b'{"a":1,"b":2}'
    """
    return _cjson.encode_canonical_json(_prepare_value(value))


def canonical_json_string(value: Any) -> str:
    """
    Serialize ``value`` to a deterministic JSON string.

    Prefer :func:`canonical_json_bytes` for signing. Use this for logging
    or human-readable output.

    Parameters
    ----------
    value : Any
        Any JSON-serializable value.

    Returns
    -------
    str
        Canonical JSON string with keys sorted by the Python encoder.

    Raises
    ------
    ValueError
        Same conditions as :func:`canonical_json_bytes`.

    Examples
    --------
    >>> canonical_json_string({"z": 3, "a": 1})
    '{"a":1,"z":3}'
    """
    return canonical_json_bytes(value).decode("utf-8")
