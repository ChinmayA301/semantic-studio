export function reference({
  role,
  resource,
  account_active,
}: {
  role: string;
  resource: string;
  account_active: boolean;
}) {
  if (!account_active) return { result: 'deny' };
  if (role === 'admin') return { result: 'allow' };
  if (role === 'editor' && resource === 'article') return { result: 'allow' };
  if (role === 'viewer' && resource === 'article') return { result: 'read_only' };
  return { result: 'deny' };
}
