# SOMNIA app

A dashboard for side projects that installs on a PC or phone. Each project is a moon, and its phase shows
how far along it is.

This repository holds only the app's code. The projects live as issues in a separate **private** repository,
and the app reads and writes them through the GitHub API with a key that you create and paste in. The key
stays in your browser on that device and is sent only to `api.github.com`.

## How it works

- `store.js` reads the issues, and saves each change as a comment. Unsent changes wait on the device.
- `alerts.js` turns phone and PC alerts on for a device. The private repository sends them.
- `app.js` draws the screens. `sw.js` keeps the app's own files for offline use.
- A workflow in the private repository turns the comments into totals and lists.

There is no build step and there are no outside scripts. To run it: `python3 -m http.server`.
Its end-to-end test lives with the private repository's code, because it runs both together.

## Key permissions

A fine-grained personal access token for the one private repository, with **Issues: Read and write**.

Fonts: Outfit and Figtree, under the SIL Open Font License (see `fonts/`).
