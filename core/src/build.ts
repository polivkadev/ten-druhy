/** Changes on every start of the server; added to the web apps' file links so browsers and caches never run old code */
export const BUILD = Date.now().toString(36);
