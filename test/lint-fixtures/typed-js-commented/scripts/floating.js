// expect: no messages
async function load() {
    return 1;
}

export function run() {
    load();
}
