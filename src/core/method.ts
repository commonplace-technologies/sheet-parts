/**
 * What the page calls the method it follows, in one place, so the name can
 * change without a search through the code. The internal id stays 'lamina'
 * (`Params.method`, corpus file names); only these strings are shown.
 */
export const METHOD = {
    /** The program the method follows. */
    name: 'Lamina',
    author: 'Paul Haeberli',
    year: 2004,
    patent: 'US patent 6,819,966',
} as const;

/** The triangulated method's entry in the Parts menu. */
export const TRIANGULATED_LABEL = `Triangulated (${METHOD.name})`;

/** The credit line under the settings. */
export const CREDIT = `After ${METHOD.author}'s ${METHOD.name} (${METHOD.year}).`;
