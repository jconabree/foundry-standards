// expect: @typescript-eslint/no-non-null-assertion
export function first(items: string[]): string {
    return items.at(0)!;
}
