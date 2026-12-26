/** What differs in the online version, which GitHub Pages serves as plain files. See `next.config.ts`. */

const pagesPath = process.env.NEXT_PUBLIC_PAGES_PATH;

/** Whether this is the online version. It has no server that could pass a video on to the face check. */
export const ONLINE = pagesPath !== undefined;

/** How to check faces instead. */
export const INSTALL = "https://github.com/SHAYAN-ABRAR/telltale-heart#quick-start";

/** The address of a file in `public/`. Next.js adds the path only to links and to its own files. */
export const publicFile = (name: string) => `${pagesPath ?? ""}/${name}`;
