// The cells of a sheet of SheetJS. Its other properties begin with an exclamation mark.

/** The addresses of all cells that a sheet has. */
export const addressesOf = ws => Object.keys(ws ?? {}).filter(key => !key.startsWith('!'));
