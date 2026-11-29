"""Check the support app's direct readiness wiring without importing the app."""

import ast
import json
import symtable
import sys


def one(items, error):
    matches = list(items)
    if len(matches) != 1:
        sys.exit(error)
    return matches[0]


def shape(node, expression):
    return isinstance(node, ast.AST) and ast.dump(node) == ast.dump(ast.parse(expression, mode="eval").body)


def assignments(body):
    for statement in body:
        if isinstance(statement, ast.Assign):
            for target in statement.targets:
                yield target, statement.value
        elif isinstance(statement, ast.AnnAssign) and statement.value is not None:
            yield statement.target, statement.value


def writes(tree, target):
    expression = ast.unparse(target)
    return [
        node for node in ast.walk(tree)
        if type(node) is type(target) and isinstance(node.ctx, (ast.Store, ast.Del))
        and ast.unparse(node) == expression
    ]


def keyword(call, name, error):
    if not isinstance(call, ast.Call) or any(arg.arg is None for arg in call.keywords):
        sys.exit(error)
    return one((arg.value for arg in call.keywords if arg.arg == name), error)


def check_handler(module, factory):
    error = "Cannot resolve the pool acquired by the /ready readiness handler"
    handler = one((
        node for node in factory.body if isinstance(node, ast.AsyncFunctionDef)
        and any(shape(decorator, 'app.get("/ready")') for decorator in node.decorator_list)
    ), error)
    getter = one((
        node for node in module.body if isinstance(node, ast.FunctionDef) and node.name == "get_runtime"
    ), error)
    returned_runtime = one((node.value for node in ast.walk(getter) if isinstance(node, ast.Return)), error)
    if not shape(returned_runtime, "request.app.state.runtime"):
        sys.exit(error)

    target, _ = one((
        (target, value) for target, value in assignments(handler.body)
        if isinstance(target, ast.Name) and shape(value, "get_runtime(request).readiness_pool")
    ), error)
    acquired = one((
        node.value.func.value for node in ast.walk(handler)
        if isinstance(node, ast.Await) and isinstance(node.value, ast.Call)
        and isinstance(node.value.func, ast.Attribute) and node.value.func.attr == "acquire"
    ), error)
    if not shape(acquired, target.id) or writes(handler, target) != [target]:
        sys.exit(error)


def pool_call(module):
    error = "Cannot resolve the dedicated readiness pool wired into app.state.runtime"
    factory, lifespan, service = (
        one((node for node in module.body if isinstance(node, kind) and node.name == name), error)
        for name, kind in (("create_app", ast.FunctionDef), ("lifespan", ast.AsyncFunctionDef),
                           ("service_lifespan", ast.AsyncFunctionDef))
    )
    exported, app_factory = named_assignment(module.body, "app", error)
    app_target, app = named_assignment(factory.body, "app", error)
    if (
        not shape(app_factory, "create_app()") or writes(module, exported) != [exported, app_target]
        or not shape(app, "FastAPI(lifespan=lifespan)")
        or not isinstance(factory.body[-1], ast.Return) or not shape(factory.body[-1].value, "app")
    ):
        sys.exit(error)
    one((
        item for node in lifespan.body if isinstance(node, ast.AsyncWith)
        for item in node.items if shape(item.context_expr, "service_lifespan(app)")
    ), error)
    check_handler(module, factory)

    # The with block must create the pool and pass its binding directly into Runtime.
    block, item = one((
        (node, item) for node in service.body if isinstance(node, ast.AsyncWith) for item in node.items
        if isinstance(item.context_expr, ast.Call) and shape(item.context_expr.func, "asyncpg.create_pool")
    ), error)
    runtime_target = ast.parse("app.state.runtime = None").body[0].targets[0]
    target, runtime = one((
        (target, value) for target, value in assignments(block.body)
        if ast.dump(target) == ast.dump(runtime_target)
    ), error)
    if not isinstance(runtime, ast.Call) or not shape(runtime.func, "Runtime"):
        sys.exit(error)
    pool = item.optional_vars
    cleanups = [
        node for statement in block.body if isinstance(statement, ast.Try)
        for node, value in assignments(statement.finalbody)
        if ast.dump(node) == ast.dump(runtime_target) and shape(value, "None")
    ]
    if (
        not isinstance(pool, ast.Name) or writes(service, pool) != [pool]
        or not shape(keyword(runtime, "readiness_pool", error), pool.id)
        or any(node is not target and node not in cleanups for node in writes(service, runtime_target))
    ):
        sys.exit(error)
    return item.context_expr, service


def named_assignment(body, identifier, error):
    return one((
        (target, value) for target, value in assignments(body)
        if isinstance(target, ast.Name) and target.id == identifier
    ), error)


def numeric_setting(call, name, module, scope, symbols):
    error = f"Readiness pool {name} must resolve to a numeric literal or unshadowed module constant"
    value = keyword(call, name, error)
    if isinstance(value, ast.Name):
        identifier = value.id
        # Python decides whether a name is local for the whole function, even before an assignment.
        if not scope.lookup(identifier).is_global() or identifier not in symbols.get_identifiers():
            sys.exit(error)
        symbol = symbols.lookup(identifier)
        if symbol.is_imported() or symbol.is_namespace() or any(
            isinstance(node, ast.Global) and identifier in node.names for node in ast.walk(module)
        ):
            sys.exit(error)
        target, value = named_assignment(module.body, identifier, error)
        if writes(module, target) != [target]:
            sys.exit(error)
    if not isinstance(value, ast.Constant) or type(value.value) not in (int, float):
        sys.exit(error)
    return value.value


def main():
    source = sys.stdin.read()
    module = ast.parse(source)
    call, service = pool_call(module)
    symbols = symtable.symtable(source, "app.py", "exec")
    scope = one((
        child for child in symbols.get_children()
        if child.get_name() == service.name and child.get_lineno() == service.lineno
    ), "Cannot resolve the scope of the readiness pool creation")
    print(json.dumps({
        name: numeric_setting(call, name, module, scope, symbols)
        for name in ("max_size", "command_timeout")
    }))


if __name__ == "__main__":
    main()
