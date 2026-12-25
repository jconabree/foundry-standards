/** One-line JSDoc stays on one line. */
export class Sheet {
    #count = 0;

    render() {
        this.#bump();
        return this._prepareContext();
    }

    _prepareContext() {
        return { count: this.#count };
    }

    #bump() {
        this.#count += 1;
    }
}
