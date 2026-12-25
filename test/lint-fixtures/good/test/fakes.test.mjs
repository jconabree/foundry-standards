const calls = [];

export const fake = { pan: (target) => calls.push(target) };

export function wrapped(...args) {
    calls.push(args);
    return this;
}
