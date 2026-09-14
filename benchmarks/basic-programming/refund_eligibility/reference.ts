export function reference({
  purchase_days_ago,
  item_condition,
  price,
  customer_tier,
}: {
  purchase_days_ago: number;
  item_condition: string;
  price: number;
  customer_tier: string;
}) {
  if (purchase_days_ago > 30) return { result: 'reject' };
  if (item_condition === 'damaged' || price > 500) return { result: 'human_review' };
  if (customer_tier === 'premium') return { result: 'approve' };
  return { result: item_condition === 'unopened' ? 'approve' : 'reject' };
}
