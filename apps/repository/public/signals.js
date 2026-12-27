// File names are hints only. A diff or a runtime trace is needed to confirm behavior.
export function signals(paths) {
  const areas = [
    [
      "Permissions",
      /(^|[/_.-])(auth|authorization|permissions?|roles?|access|rbac|acl|polic(y|ies))([/_.-]|$)/i,
    ],
    [
      "Data",
      /(^|[/_.-])(db|migrations?|schema|models?|sql|database)([/_.-]|$)/i,
    ],
    [
      "API",
      /(^|[/_.-])(api|routes?|controllers?|endpoints?|graphql)([/_.-]|$)/i,
    ],
    ["Tests", /(^|[/_.-])(tests?|spec|__tests__)([/_.-]|$)/i],
    [
      "Interface",
      /(^|[/_.-])(components?|ui|pages?|css|tsx|jsx|vue)([/_.-]|$)/i,
    ],
  ];
  const groups = Object.fromEntries(
    areas.map(([label, pattern]) => [
      label,
      paths.filter((p) => pattern.test(p)),
    ]),
  );
  return {
    groups,
    values: {
      "Files changed": paths.length,
      ...Object.fromEntries(
        areas.map(([name]) => [name + " changed", groups[name].length > 0]),
      ),
    },
  };
}
