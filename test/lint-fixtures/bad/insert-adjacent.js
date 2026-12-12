// expect: no-restricted-syntax
export function f(el, x) {
    el.insertAdjacentHTML('beforeend', x);
}
