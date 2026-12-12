# Third-party skills in `.claude/skills`

Copied in on 2026-12-12, each at the commit named, after every copied file was read. Files are unchanged unless this page says otherwise. Each folder carries the licence it came with as `LICENSE.txt`.

| Folder(s) | Source | Commit | Licence | What was copied |
|---|---|---|---|---|
| `frontend-design` | [anthropics/skills](https://github.com/anthropics/skills), `skills/frontend-design` | `c82f95bc9d46711013adb11f692bcd915f559ce0` | Apache-2.0 (the skill's own `LICENSE.txt`) | The whole skill: `SKILL.md` |
| `emil-design-eng`, `animate`, `animation-performance`, `review-animations`, `remove-animations`, `fix-layout-shift`, `break-ui`, `interrupt-ui` | [emilkowalski/skills](https://github.com/emilkowalski/skills), `skills/<name>` | `8191efe18fc813cc77854c0b7dc10960d18130fa` | MIT, © 2026 Emil Kowalski | Each skill folder whole |
| `impeccable/reference/*.md` | [pbakaus/impeccable](https://github.com/pbakaus/impeccable), `.claude/skills/impeccable/reference` (version 4.13.8) | `d5d8b7526ed8818e8715ae446ed60dc3d949c900` | Apache-2.0 | 22 of the 49 reference files, unchanged. **`impeccable/SKILL.md` is not upstream's; it was written for this repository.** |

## What was left out, and why

**Impeccable's launcher, hooks and agents.** The upstream skill drives a launcher script that downloads a native program from the project's releases (checksum-verified), and whose output the skill tells Claude to follow. Through it the skill can upload critique and audit reports to the Impeccable service, write hook entries into `.claude/settings.local.json` or `~/.claude/settings.json` that run on every edit, patch `next.config` and `app/layout.tsx` for its live mode, and fetch fonts and reference images. Its repository also ships a `.claude/settings.json` that installs those hooks. None of that is needed for its design guidance, and a program that runs on every edit and can send data out is the owner's decision, not something to switch on in passing. So only reference files that work as plain instructions were copied, and the project's own `impeccable/SKILL.md` says how to do the launcher's steps by hand.
Left out with it: `live`, `generate`, `init`, `shape`, `craft`, the three `new-work` files, `overdrive`, `hooks`, `doctor`, `component-review`, `region-map`, `visualize`, `routing`, `degraded/*`, `mode-persuade`, `mode-read`, and the native references (`ios`, `android`, `*.native`). The upstream `NOTICE.md` concerns only files that were not copied.

If you want the full Impeccable, install it yourself, knowing the above:

```text
/plugin marketplace add pbakaus/impeccable
```

then choose it in `/plugin`. Its skills are then namespaced under the plugin and do not clash with this folder.

**From Emil Kowalski's collection:** `choreograph`, `gestures`, `ask-sonner` (written around the Motion, Base UI and Sonner libraries, which this app does not use), `pick-ui-library` (recommends adding libraries), `improve-animations`, `find-animation-opportunities` (add motion; this app wants less), `prototype`, `animation-vocabulary`, `learn-taste`, `ask-emil`, and the mobile and Swift skills. Some copied skills mention `../choreograph/SKILL.md` and `../pick-ui-library/SKILL.md`; those links lead nowhere here on purpose.
The whole collection can be installed as a plugin with `/plugin marketplace add emilkowalski/skills`.

## Where these skills and this project disagree, the project wins

`.claude/rules/web-ui.md` has the list. In short: no new dependency without the owner's agreement (`fix-layout-shift` suggests installing Playwright and downloading ffmpeg: use the browser pane instead, or ask first); `corepack pnpm`, never `npm` or `npx`; desktop first, not phone first; restrained motion; nothing that repaints large images.

## Updating

Clone the source at the new commit into a scratch folder, read the difference for every file to be copied, copy, and update the commit in the table. Do not copy scripts, hooks, agents or settings from any of them.
