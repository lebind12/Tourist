"""Read the readiness pool settings without importing the support application."""

import ast
import json
import sys

module = ast.parse(sys.stdin.read())
bindings = {}
for statement in module.body:
    if isinstance(statement, ast.Assign):
        for target in statement.targets:
            if isinstance(target, ast.Name):
                bindings[target.id] = statement.value
    elif isinstance(statement, ast.AnnAssign) and isinstance(statement.target, ast.Name):
        bindings[statement.target.id] = statement.value

pools = [
    node for node in ast.walk(module)
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
    and node.func.attr == "create_pool"
    and isinstance(node.func.value, ast.Name) and node.func.value.id == "asyncpg"
]
if len(pools) != 1:
    sys.exit("Expected one dedicated asyncpg pool in the support application")

settings = {}
for keyword in pools[0].keywords:
    if keyword.arg not in {"max_size", "command_timeout"}:
        continue
    value = keyword.value
    if isinstance(value, ast.Name):
        value = bindings.get(value.id)
    if not isinstance(value, ast.Constant) or type(value.value) not in (int, float):
        sys.exit(f"Readiness pool {keyword.arg} must resolve to a numeric setting")
    settings[keyword.arg] = value.value

print(json.dumps(settings))
