// Ambient Foundry globals may be optional-chained, and runtime guards that the types call unnecessary stay.
export function displayName(): string {
    return game?.user?.name ?? '';
}

export function pageName(page: { name: string }): string {
    return page.name ?? '';
}
