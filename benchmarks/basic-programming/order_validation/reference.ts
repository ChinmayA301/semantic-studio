export function reference({
  items,
  payment_confirmed,
  address,
}: {
  items: { sku: string; quantity: number }[];
  payment_confirmed: boolean;
  address: string;
}) {
  if (items.length === 0) return { result: 'invalid' };
  if (!payment_confirmed) return { result: 'payment_required' };
  if (!address) return { result: 'address_required' };
  return { result: 'valid' };
}
