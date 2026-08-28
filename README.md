# TAP WAR: Elemental Domination — Revised

## Play immediately on this Mac

Double-click **START GAME.command**. The local game server starts and opens `http://localhost:4173` automatically. Keep the Terminal window open while playing.

If macOS blocks the first double-click, right-click the file, choose **Open**, then confirm once. You can also open Terminal in this folder and run:

```sh
npm start
```

No package installation and no Netlify deployment are required.

## Remote PVP on two devices

1. Put both devices on the same Wi-Fi network.
2. Start the game on the Mac. The Terminal prints a LAN address such as `http://192.168.1.10:4173`.
3. Open that same LAN address on both devices.
4. On device one choose **REMOTE PVP → CREATE CODE**.
5. On device two choose **REMOTE PVP**, enter the six-character code, then select **APPLY CODE**.
6. The host selects **START REMOTE MATCH** when the rival is connected.

The host is authoritative and relays game state through the included local server. This setup works without a cloud service. Internet-wide matchmaking would require a public signaling/relay server.

## Controls

- Tap your zone to push the frontline.
- Time taps to the beat to build Groove.
- Press and hold: Hold Burst fires automatically when the meter reaches full. Lift and hold again to repeat.
- Tap the ultimate emblem when ready. The player zone changes colour while the ultimate is active.
- Single Player offers Rookie, Tactical, Elite and Nightmare AI.
- At 1:00 the arena enters Nightmare Mode; at 2:00 it enters Abyss Mode.

## PWA

The manifest, service worker, 192 px icon, 512 px icon and Apple touch icon are included. On localhost—or any future HTTPS deployment—the browser can offer **Install Game** from Settings.

## GitHub Pages deployment

This repository is ready to publish directly from the `main` branch root through **Settings → Pages**. The included `.nojekyll` file keeps the build fully static, while the manifest and service worker use relative paths so the installable PWA works from a GitHub Pages project URL.

GitHub Pages hosts the solo game, local duel, music, icons and offline PWA. Remote PVP still requires `npm start` because its room-code relay is provided by `server.js`; a static Pages site cannot run that server process.
