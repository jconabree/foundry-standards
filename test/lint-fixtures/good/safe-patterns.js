// expect: no messages
export const html = (el) => el.innerHTML;
export const Editor = foundry.applications.ux.TextEditor.implementation;
export class Panel extends foundry.applications.api.ApplicationV2 {}
export function localHelpers(source) {
    const duplicate = (value) => structuredClone(value);
    const getProperty = (object, key) => object[key];
    return getProperty(duplicate(source), 'a');
}
export function clear(el) {
    el.replaceChildren();
}
export const isNil = (value) => value == null;
