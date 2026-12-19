// expect: no messages
function load() {
    return Promise.resolve(1);
}

export function run() {
    return load();
}
