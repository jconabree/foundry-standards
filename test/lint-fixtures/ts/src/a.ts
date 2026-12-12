// expect: @typescript-eslint/no-floating-promises
async function load(): Promise<number> {
    return 1;
}

export function run(): void {
    load();
}
