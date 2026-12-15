// Trees in 3D View: the library format and where each tree goes. Pure, so
// tested and re-exported from `index.ts`; `trees.ts` draws it (three.js).
//
// A tree library is pre-grown, never grown at runtime: an app's build grows
// John Bacus's L-system generator (commonplace-technologies/trees) once per
// form, trunk class and seed, and ships the segments. Each tree in an
// inventory is then one instance of one pre-grown tree: chosen by its taxon
// and trunk diameter, turned about its trunk, and scaled to its class's
// measured height. That is how the city repo's NYC view draws 900,000
// census trees in a few dozen draw calls.

/** One trunk class of a form: its size, and its pre-grown variants. */
export interface TreeClass {
    /** Trunk diameter at breast height the class was grown for, cm. */
    dbh: number;
    /** Height, m. */
    h: number;
    /** Crown diameter, m. */
    cd: number;
    /** Each variant: line segments at unit height, z up, base at the origin, as flat xyz pairs. */
    variants: number[][];
}

export interface TreeLibrary {
    /** Where it was grown from (the generator's commit). */
    source?: string;
    /** Trunk class centers, cm; `forms[k][i]` was grown at `bins[i]`. */
    bins: number[];
    /** An inventory's taxon (or its genus, the first word) to a form. */
    genus: Record<string, string>;
    forms: Record<string, TreeClass[]>;
}

/** A tree to stand: where its trunk meets the ground (world meters), its trunk, and its taxon. */
export interface TreeSite {
    x: number;
    y: number;
    z: number;
    /** Trunk diameter, cm; a tree without one is drawn at the smallest class. */
    dbh?: number;
    taxon?: string;
}

/** Every tree drawn from one pre-grown variant: per instance x, y, z, heading (rad), height (m). */
export interface TreeBucket {
    form: string;
    cls: number;
    variant: number;
    segments: number[];
    /** Five floats per instance. */
    place: number[];
    /** Crown proxies for shadow: per instance x, y, z of the crown's center, radius, half-height, heading. */
    crowns: number[];
}

/** The class whose center is nearest the diameter, in log terms (trunks grow in proportion). */
export function treeClass(bins: readonly number[], dbh: number): number {
    let best = 0;
    for (let i = 1; i < bins.length; i++) if (Math.abs(Math.log(dbh / bins[i])) < Math.abs(Math.log(dbh / bins[best]))) best = i;
    return best;
}

/** The form a taxon draws as: the taxon itself, else its first word (the genus), else `fallback`. */
export function treeForm(lib: TreeLibrary, taxon: string | undefined, fallback: string): string {
    const t = (taxon ?? '').trim();
    const f = lib.genus[t] ?? lib.genus[t.split(/[\s,]+/)[0]];
    return f && lib.forms[f] ? f : fallback;
}

/**
 * Sort an inventory into buckets, one per pre-grown tree. Deterministic: a
 * tree's variant and heading come from its index, so the same inventory
 * draws the same way every time.
 */
export function placeTrees(lib: TreeLibrary, sites: readonly TreeSite[], fallback?: string): TreeBucket[] {
    const forms = Object.keys(lib.forms);
    const fb = fallback && lib.forms[fallback] ? fallback : forms[0];
    const buckets = new Map<string, TreeBucket>();
    if (!fb) return [];
    sites.forEach((s, k) => {
        const form = treeForm(lib, s.taxon, fb);
        const dbh = Math.max(lib.bins[0] / 2, s.dbh && s.dbh > 0 ? s.dbh : lib.bins[0]);
        const cls = treeClass(lib.bins, dbh);
        const c = lib.forms[form][cls];
        const hash = Math.imul(k + 1, 2654435761) >>> 0;
        const variant = hash % c.variants.length;
        const heading = ((hash >>> 8) % 3600) * Math.PI / 1800;
        // Height from the class, nudged by where the trunk falls inside it.
        const h = c.h * Math.min(1.15, Math.max(0.85, Math.pow(dbh / c.dbh, 0.4)));
        const key = `${form}|${cls}|${variant}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = { form, cls, variant, segments: c.variants[variant], place: [], crowns: [] }));
        b.place.push(s.x, s.y, s.z, heading, h);
        b.crowns.push(s.x, s.y, s.z + h * 0.62, (c.cd / c.h) * h * 0.5, h * 0.3, heading);
    });
    return [...buckets.values()];
}
