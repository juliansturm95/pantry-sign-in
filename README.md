# Pantry Sign-In Sheets

A web app that reads photos of food pantry sign-in sheets on the device itself. Nothing is uploaded or stored.

- `docs/` is the whole app. Put it on any static host that uses HTTPS. After the first visit it opens without internet.
- `test/core.test.js` checks the counting rules: `node --test test/core.test.js`.
- When any file in `docs/` changes, raise the number in `NAME` in `docs/sw.js` and in "Version" in `docs/index.html` so that devices pick up the new version.
