const RATE = 10;

export function price(qty: number, discount: number): number {
  const RATE = 2;
  const calc = (x: number) => x * RATE - discount;
  return calc(qty);
}
