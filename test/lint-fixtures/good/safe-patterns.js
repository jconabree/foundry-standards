// expect: no messages
// eslint-disable-next-line unicorn/prefer-dom-node-html-methods -- fixture proves reading innerHTML is allowed
export const html = (el) => el.innerHTML;
export const Editor = foundry.applications.ux.TextEditor.implementation;
export class Panel extends foundry.applications.api.ApplicationV2 {}
export function localHelpers(source) {
    const duplicate = () => structuredClone(source);
    const getProperty = (key) => duplicate()[key];
    return getProperty('a');
}
export function clear(el) {
    el.replaceChildren();
}
export const isNil = (value) => value == null;
