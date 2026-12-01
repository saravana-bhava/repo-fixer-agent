// Applies a percentage discount and returns the price rounded to cents.
export function applyDiscount(price, percent) {
  if (percent < 0 || percent > 100) throw new RangeError('percent must be 0-100');
  const discounted = price - price * percent;
  return Math.round(discounted * 100) / 100;
}
