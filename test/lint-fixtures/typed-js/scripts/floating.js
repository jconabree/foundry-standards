// expect: @typescript-eslint/no-floating-promises
async function load() {
    return 1;
}

export function run() {
    load();
}
