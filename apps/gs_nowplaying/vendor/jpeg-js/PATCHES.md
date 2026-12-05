# jpeg-js 0.4.4 (vendor)

Source: npm package `jpeg-js@0.4.4` (BSD-3-Clause, https://github.com/jpeg-js/jpeg-js), copied from a local
copy of the package (`lib/decoder.js` and `LICENSE` only). Only the decoder is used.

Changes:

1. Line 1109: `var opts = {...defaultOpts, ...userOpts};` → `var opts = Object.assign({}, defaultOpts, userOpts);`
   The car runs Node 8.16; object spread is not used in the app.
