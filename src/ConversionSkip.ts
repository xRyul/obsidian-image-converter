/**
 * "Skip conversion for next drop/paste": whether the next drop or paste is saved without
 * conversion. It is kept in memory only, so a reload clears it.
 */
export class ConversionSkip {
    private armed = false;

    /** Whether the next drop or paste will be saved without conversion. */
    get isArmed(): boolean {
        return this.armed;
    }

    /** Arms the skip, or cancels it when it is armed. Returns whether it is armed now. */
    toggle(): boolean {
        this.armed = !this.armed;
        return this.armed;
    }

    /** Uses the skip up. Returns whether it was armed. */
    consume(): boolean {
        if (!this.armed) return false;
        this.armed = false;
        return true;
    }
}
