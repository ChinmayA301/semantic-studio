"""Syntax only. Run with -I -S, no target imports or interpreter hooks."""
import ast
import json
import re
import sys


def name(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return name(node.value) + "." + node.attr
    return ""


def literal(node):
    return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else ""


def kw(node, key):
    return next((arg.value for arg in node.keywords if arg.arg == key), None)


def facts(text):
    tree = ast.parse(text)
    imports, routes, prefixes = [], [], {}
    functions = {fn.name: fn for fn in tree.body if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            base = "." * node.level + (node.module or "")
            for alias in node.names:
                imports.append([base if node.module else base + alias.name, node.lineno])
        elif isinstance(node, ast.Import):
            imports.extend([x.name, node.lineno] for x in node.names)
        elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
            if name(node.value.func).split(".")[-1] in ("Blueprint", "APIRouter"):
                prefixes[name(node.targets[0])] = literal(kw(node.value, "url_prefix")) or literal(kw(node.value, "prefix"))
    for fn in functions.values():
        for d in fn.decorator_list:
            if not isinstance(d, ast.Call) or not d.args or not isinstance(d.func, ast.Attribute):
                continue
            verb = d.func.attr
            path = literal(d.args[0])
            if verb not in ("route", "get", "post", "patch", "put", "delete") or not path.startswith("/"):
                continue
            methods = [literal(x).upper() for x in getattr(kw(d, "methods"), "elts", [])] or ["GET" if verb == "route" else verb.upper()]
            rec = dict(path=prefixes.get(name(d.func.value), "") + path, methods=methods, line=d.lineno,
                       handler=fn.name, templates=[], fields=[], guards=[], access=[], stores=[], calls=[])
            for dec in fn.decorator_list:
                label = name(dec.func if isinstance(dec, ast.Call) else dec)
                if re.search("login|auth|permission|role", label, re.I):
                    rec["access"].append([label, dec.lineno])
            pending, visited = [fn], set()
            while pending and len(visited)<12:
                current = pending.pop()
                if current.name in visited:
                    continue
                visited.add(current.name)
                for x in ast.walk(current):
                    if isinstance(x, ast.Call):
                        target = name(x.func)
                        if target in functions and target not in visited:
                            pending.append(functions[target])
                            rec["calls"].append([target, x.lineno])
                        if target.endswith("render_template") and x.args and literal(x.args[0]):
                            rec["templates"].append([literal(x.args[0]), x.lineno])
                        if target.endswith(".execute") and x.args:
                            for m in re.finditer(r"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|FROM|JOIN)\s+([a-z_]\w*)", literal(x.args[0]), re.I):
                                rec["stores"].append([m[1].split()[0].upper(), m[2], x.lineno])
                        if target.endswith("abort") and x.args and getattr(x.args[0],"value",0) in (401,403):
                            rec["access"].append(["HTTP "+str(x.args[0].value),x.lineno])
                    if isinstance(x, ast.Subscript) and name(x.value) in ("request.form","request.json","request.args"):
                        key=literal(x.slice)
                        if re.fullmatch(r"[A-Za-z_]\w{0,48}",key):
                            rec["fields"].append([key,x.lineno])
                    if current is not fn or not isinstance(x, ast.If):
                        continue
                    cond=x.test
                    if not isinstance(cond,ast.UnaryOp) or not isinstance(cond.op,ast.Not):
                        continue
                    obj=cond.operand
                    trim=isinstance(obj,ast.Call) and name(obj.func).endswith(".strip")
                    field=name(obj.func.value if trim else obj)
                    if not re.fullmatch(r"[a-zA-Z_]\w{0,38}",field):
                        continue
                    for stmt in x.body:
                        if isinstance(stmt,ast.Assign) and any(name(y) in ("error","message") for y in stmt.targets) and literal(stmt.value):
                            rec["guards"].append(dict(field=field,trim=trim,line=x.lineno,result=literal(stmt.value)[:75]))
                        if isinstance(stmt,(ast.Return,ast.Raise)):
                            rec["guards"].append(dict(field=field,trim=trim,line=x.lineno,result="Exit early"))
            rec["guards"]=[g for g in rec["guards"] if g["field"] in {v[0] for v in rec["fields"]} or g["field"] in {a.arg for a in fn.args.args}]
            routes.append(rec)
    predicates=[]
    for fn in functions.values():
        body=[stmt for stmt in fn.body if not (isinstance(stmt,ast.Expr) and literal(stmt.value))]
        if not body or not isinstance(body[0],ast.If):
            continue
        guard=body[0]
        test=guard.test
        if not isinstance(test,ast.Compare) or len(test.ops)!=1 or name(test.left) not in {a.arg for a in fn.args.args}:
            continue
        op={ast.Lt:"<",ast.LtE:"<=",ast.Gt:">",ast.GtE:">=",ast.Eq:"=="}.get(type(test.ops[0]))
        value=getattr(test.comparators[0],"value",None)
        other=guard.orelse or body[1:]
        if op and type(value) is int and other and isinstance(guard.body[0],ast.Return) and isinstance(other[0],ast.Return):
            predicates.append(dict(field=name(test.left),op=op,value=value,result=literal(guard.body[0].value),fallback=literal(other[0].value),handler=fn.name,line=guard.lineno))
    return dict(imports=imports[:160],routes=routes[:100],predicates=predicates[:40])


out={}
for path,text in json.load(sys.stdin).items():
    try:
        out[path]=facts(text)
    except (SyntaxError,ValueError,RecursionError,OverflowError):
        pass
json.dump(out,sys.stdout)
