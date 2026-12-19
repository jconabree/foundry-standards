// expect: no messages
let fixture;

export function resetFixture() {
    fixture = { id: 1 };
    globalThis.game = {};
}

export const getFixture = () => fixture;
