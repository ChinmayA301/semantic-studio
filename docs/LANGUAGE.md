# Semantic language v1.0

A document begins with `PROGRAM id`, program NAME, DESCRIPTION, VERSION, SCHEMA, INPUT, OUTPUT, CONSTRAINTS and TESTS directives. Header values are JSON except IDs and versions. Each block begins with its uppercase kind and stable ID, and ends with `END`.

```text
DECISION fizzbuzz
NAME "FizzBuzz"
VERSION 1
GROUP "Compute"
INTENT "Select a label with the combined divisor taking precedence."
INPUT
  n: Number
OUTPUT
  result: Text
BIND {"n":"n"}
MUST []
EXAMPLES []
TESTS []
DECIDE result
WHEN n % 15 == 0 THEN "FizzBuzz"
WHEN n % 3 == 0 THEN "Fizz"
WHEN n % 5 == 0 THEN "Buzz"
OTHERWISE text(n)
END
```

Block port lines are indented and use `name: Type`, quoted enum alternatives such as `"allow" | "deny"`, or a JSON port object. Supported types: Text, Number, Money, Boolean, Enum, List and Object. JSON port objects express `nullable`, `items`, `properties` and enum `values`.

FUNCTION uses `LET output = expression`. DECISION uses `DECIDE output`, ordered `WHEN condition THEN value` and final `OTHERWISE value`. CONSTRAINT uses `ASSERT expression`, `MESSAGE "text"` and `APPLIES TO ["block_id"]`. MODEL and EFFECT use `CONFIG {...}` with their schema-defined configuration. Common directives include `ONLY WHEN expression`, `ON FAILURE block_id`, and `POSITION {"x":100,"y":200}`.

Edges appear outside blocks:

```text
CONNECT number_to_label normalize_number.number -> fizzbuzz.n
```

The edge takes over the destination input; it cannot also have a BIND. A constraint attachment appears in the target's MUST list, the constraint's APPLIES TO list, and the program's CONSTRAINTS list. This explicit reciprocal representation is validated.

## Expressions

Literals: finite numeric syntax, double-quoted JSON strings, true, false, null. Variables refer only to local input port names. Parentheses and ternaries are supported.

| Family | Operators |
|---|---|
| Numeric | `+ - * / %`, unary `-` |
| Comparison | `== != < <= > >=` |
| Boolean | `&& || !` |
| Conditional | `condition ? yes : no` |
| Builtins | `abs(x)`, `round(x)`, `min(a,b)`, `max(a,b)`, `text(x)`, `length(x)`, `lower(x)`, `contains(text, substring)` |

Multiplication/division/modulo bind before addition/subtraction, then ordering, equality, AND and OR. Ternary has lowest precedence. Boolean operators and ternary short-circuit. Equality is strict. Nonfinite arithmetic fails. Explicit `text(x)` transforms numeric values to Text. Money is nominally distinct from Number at ports; arithmetic supports numeric operands and produces Money for additive/multiplicative money expressions and Number for division/modulo.

There is no property access, assignment, indexing, arbitrary calls, eval, source-code escape hatch or loop. Expressions are limited to 4096 characters and 512 tokens. Intent and comments never execute. Lines beginning with `#` are ignored and normalized away.

The `.semantic` fixtures in each benchmark directory are complete runnable examples. Schema and tests are the authoritative specification of accepted V1 syntax.
