export function reference({
  weight,
  country,
  priority,
}: {
  weight: number;
  country: string;
  priority: boolean;
}) {
  let price = weight * 2;
  if (country !== 'US') price += 15;
  if (priority) price += 10;
  if (weight > 20) price += 12;
  return { result: price };
}
