# AGENTS.md

## Always update the user's browser

After every change to the extension (source, manifest, version or dependencies), build it into the user's Zen Browser
before you finish, without being asked:

```bash
pnpm build:firefox
```

That is the whole step: no copy, install, manual reload or restart. Zen loads the extension from `dist/` through the
proxy file `~/.zen/yehdp2a0.Default (release)/extensions/tab-time-tracker@dest_tracker.local`. The build ends by
writing `dist/build-id`, and the running extension reloads itself within 5 seconds of seeing a new one
(`src/self-update.ts`), including manifest and permission changes.

- Use this script, not a bare `vite build`: without its last two steps Zen keeps the old build, and even a restart
  keeps the old manifest.
- Never build experiments into `dist/`; it is live. Test in a copy of the repo.
- The build failed: say so. The browser keeps the last finished build.
- `about:addons` may show an older version number until Zen restarts; the running code is current.
