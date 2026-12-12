// expect: no messages
export const merged = foundry.utils.mergeObject({}, {});
export const Dialog2 = foundry.applications.api.DialogV2;
export const render = foundry.applications.handlebars.renderTemplate;
export function setText(el, x) {
    el.textContent = x;
}
export function legacy() {
    // eslint-disable-next-line no-console -- legacy: see CLAUDE.md "Known legacy patterns"
    console.log('x');
}
