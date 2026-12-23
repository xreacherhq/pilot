# Installing Xreacher Pilot

The CLI is `xr` (`xreacher` is the same command). It needs Node 22.19 or newer.

## macOS and Linux

```sh
curl -fsSL https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh | sh
```

`curl -fsSL https://xreacher.com/install.sh | sh` is the same script.

- It checks for Node 22.19+ and tells you how to get it if it is missing. It never installs Node and never uses sudo.
- It installs the npm release (`xreacher`) with npm, pnpm or bun.
- In a real terminal it starts Pilot right away. In a script or CI, or with `XR_NO_START=1`, it installs and stops.
- `XREACHER_NO_ANIM=1` skips the animation.

**PATH.** A piped script can't change the PATH of the terminal you ran it in. So when npm's folder for commands is not on your PATH, the script links `xr` and `xreacher` into a folder that is (`~/.local/bin`, `~/bin`, `/usr/local/bin`). They then work in the terminal you already have open. If there is no such folder, it adds the PATH line to your shell's profile and shows the line to paste for this terminal.

**Permissions.** If npm's global folder belongs to root (system Node, or an old `sudo npm`), the script sets npm's prefix to `~/.local` instead of asking for sudo. If npm's cache has files owned by root, that run uses a temporary cache.

## Windows

In PowerShell (no admin needed):

```powershell
irm https://raw.githubusercontent.com/xreacherhq/pilot/main/install.ps1 | iex
```

It checks for Node 22.19+ (if missing: `winget install OpenJS.NodeJS.LTS`, then open a new PowerShell), runs `npm install -g xreacher`, checks that `xr` works, and prints the next step.

## By hand, any system

Same package everywhere:

```sh
npm install -g xreacher
pnpm add -g xreacher
bun add -g xreacher
npx xreacher                   # try it once, no install
```

From a clone of this repo: `npm install && npm run build && npm link`.

## Check the setup

```sh
xr doctor
```

It checks your setup and prints a fix for each problem it finds.

## Updates

`xr` keeps itself up to date. When it starts (at most once a day, without holding anything up) it checks whether `main` has moved on. If so, it builds the new version in the background next to the installed one (`~/.xreacher/builds`) and runs it from the next start. It says "Updated to the latest Pilot." once.

- Nothing is replaced under a running session. A failed check or build changes nothing.
- `xr config autoupdate off` stops it. `xr update` updates now.
- `xr version` shows which build runs and, when two installs are on your PATH, which one comes first.

## Uninstall

```sh
npm uninstall -g xreacher
rm -rf ~/.xreacher            # your local leads, mailboxes, keys and chats
```
