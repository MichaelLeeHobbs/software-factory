export class Store {
  total(values: number[]): number {
    return values.reduce((a, b) => a + b, 0);
  }

  toString(): string {
    return 'Store';
  }
}
