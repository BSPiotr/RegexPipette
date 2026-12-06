// The frontends whose files Regex Pipette reads. Each one has a format adapter in
// src/core/formats/<id>/ and a reference page in docs/. See docs/frontends.md.
//
// The pipeline runs every script with SillyTavern's rules. An adapter converts another
// frontend's scripts to SillyTavern's fields and lists each difference that changes the
// output as a ConversionNote.

export type FrontendId = 'sillytavern' | 'lumiverse' | 'tavo';

export interface FrontendInfo {
    id: FrontendId;
    /** Name shown in the UI. */
    name: string;
    /** Where the behavior was confirmed. */
    reference: {
        /** Git repository, for frontends with public source. */
        repo?: string;
        /** Branch the clone in reference/<id>/ follows. */
        branch?: string;
        /** Commit the adapter and the reference page were checked against. */
        commit?: string;
        /** Version at that commit. */
        version?: string;
        /** Documentation pages, for frontends without public source. */
        docs?: string[];
    };
    /** docs/ page with the findings, with file and line references. */
    notes: string;
    /**
     * `port`: code may be ported, with a header comment that names the source file and commit.
     * `behavior-only`: the license doesn't allow copying; adapters reimplement documented behavior.
     */
    sourcePolicy: 'port' | 'behavior-only';
    /**
     * `native`: the pipeline matches this frontend.
     * `converted`: scripts run with SillyTavern's rules after conversion, and the notes list what differs.
     * `unconfirmed`: as `converted`, but the format comes from documentation and no real file yet.
     */
    support: 'native' | 'converted' | 'unconfirmed';
}

export const FRONTENDS: Record<FrontendId, FrontendInfo> = {
    sillytavern: {
        id: 'sillytavern',
        name: 'SillyTavern',
        reference: {
            repo: 'https://github.com/SillyTavern/SillyTavern',
            branch: 'staging',
            commit: 'c96a1d0c6a8fccf458591829146f9df4acea4d9f',
            version: '1.19.1',
        },
        notes: 'docs/st-reference.md',
        sourcePolicy: 'port',
        support: 'native',
    },
    lumiverse: {
        id: 'lumiverse',
        name: 'Lumiverse',
        reference: {
            repo: 'https://github.com/AMousePad/Lumiverse',
            // `staging` stopped at 2026-06-04 and `main` merged it for 1.1.6, so `main` is the newest branch.
            branch: 'main',
            commit: '8fc5c4615acf3d22935f96b2f12b33a0b7c9aea8',
            version: '1.1.6',
        },
        notes: 'docs/lumiverse-reference.md',
        sourcePolicy: 'behavior-only',
        support: 'converted',
    },
    tavo: {
        id: 'tavo',
        name: 'Tavo',
        reference: {
            docs: [
                'https://docs.tavoai.dev/en/guides/javascript-api/',
                'https://docs.tavoai.dev/en/guides/regular/',
                'https://docs.tavoai.dev/en/guides/supported-macros/',
            ],
        },
        notes: 'docs/tavo-reference.md',
        sourcePolicy: 'behavior-only',
        support: 'unconfirmed',
    },
};
