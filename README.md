# TAP WAR: Elemental Domination — Revised

## Play immediately on this Mac

Double-click **START GAME.command**. The local game server starts and opens `http://localhost:4173` automatically. Keep the Terminal window open while playing.

If macOS blocks the first double-click, right-click the file, choose **Open**, then confirm once. You can also open Terminal in this folder and run:

```sh
npm start
```

No package installation and no Netlify deployment are required.

## Remote PVP on two devices

1. Open the HTTPS game URL on two internet-connected devices.
2. On device one choose **REMOTE PVP → CREATE CODE**.
3. Send the six-character code to your rival.
4. On device two choose **REMOTE PVP**, enter the code, then select **APPLY CODE**.
5. The host selects **START REMOTE MATCH** when the rival is connected.

PeerJS provides the WebRTC signalling needed by the static GitHub Pages build. Match input and snapshots then travel directly between both devices while the host remains authoritative. Remote PVP requires internet access; Solo and Local Duel remain available offline after the PWA has cached the game.

## Controls

- Tap your zone to push the frontline.
- Time taps to the beat to build Groove.
- Press and hold: Hold Burst fires automatically when the meter reaches full. Lift and hold again to repeat.
- Tap the ultimate emblem when ready. The player zone changes colour while the ultimate is active.
- Single Player always places the user in the bottom zone, offers red/blue color selection, and includes Rookie, Tactical, Elite and Nightmare AI.
- At 1:00 the arena enters Nightmare Mode; at 2:00 it enters Abyss Mode.

## PWA

The manifest, service worker, 192 px icon, 512 px icon and Apple touch icon are included. On localhost—or any future HTTPS deployment—the browser can offer **Install Game** from Settings.

## GitHub Pages deployment

This repository is ready to publish directly from the `main` branch root through **Settings → Pages**. The included `.nojekyll` file keeps the build fully static, while the manifest and service worker use relative paths so the installable PWA works from a GitHub Pages project URL.

GitHub Pages hosts the solo game, local duel, music, icons, offline PWA and internet Remote PVP. The included `server.js` remains a convenient zero-install local launcher.
