// Stores only the next due task for each idle monitor in logarithmic time.
export class MinHeap<T extends object> {
  private readonly items: T[] = [];
  private readonly compare: (left: T, right: T) => number;

  constructor(compare: (left: T, right: T) => number) {
    this.compare = compare;
  }

  get size(): number {
    return this.items.length;
  }
  peek(): T | undefined {
    return this.items[0];
  }
  clear(): void {
    this.items.length = 0;
  }

  push(item: T): void {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const parent = this.items[parentIndex];
      if (!parent || this.compare(parent, item) <= 0) break;
      this.items[index] = parent;
      index = parentIndex;
    }
    this.items[index] = item;
  }

  pop(): T | undefined {
    const root = this.items[0];
    const tail = this.items.pop();
    if (!root || !tail || this.items.length === 0) return root;
    let index = 0;
    for (;;) {
      const leftIndex = index * 2 + 1;
      const left = this.items[leftIndex];
      if (!left) break;
      const right = this.items[leftIndex + 1];
      const useRight = right !== undefined && this.compare(right, left) < 0;
      const child = useRight ? right : left;
      const childIndex = useRight ? leftIndex + 1 : leftIndex;
      if (this.compare(tail, child) <= 0) break;
      this.items[index] = child;
      index = childIndex;
    }
    this.items[index] = tail;
    return root;
  }
}
