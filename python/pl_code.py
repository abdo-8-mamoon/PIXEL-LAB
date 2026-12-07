"""Render the shared Python snippets in python/op_code.json.

The studio (js/python-engine.js) does exactly the same substitution in the
browser, so the code this module produces is the code that runs.
"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PATH = os.path.join(HERE, "op_code.json")

PLACEHOLDER = re.compile(r"\{\{(\w+)(?::([\w.]+))?\}\}")


def load(path=DEFAULT_PATH):
    """Load the shared snippet file."""
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def format_value(value, spec):
    """Format one parameter the way the browser formats it."""
    if spec == "b":
        return "True" if value else "False"
    if spec == "s":
        return json.dumps(str(value))
    if spec == "raw":
        return str(value)
    if spec == "d":
        return str(int(round(float(value))))
    match = re.match(r"^\.(\d)f$", spec or "")
    if match:
        return f"{float(value):.{int(match.group(1))}f}"
    return str(value)


def render(op_id, params, variant=None, source=None):
    """Return the exact Python text for one operation."""
    src = source or load()
    entry = src["ops"][op_id]
    if "variants" in entry:
        if variant not in entry["variants"]:
            raise KeyError(f"{op_id} has no variant {variant!r}")
        lines = entry["variants"][variant]
    else:
        lines = entry["code"]

    def substitute(match):
        key, spec = match.group(1), match.group(2)
        if key not in params:
            raise KeyError(f"missing parameter {key!r} for {op_id}")
        return format_value(params[key], spec)

    return PLACEHOLDER.sub(substitute, "\n".join(lines))
