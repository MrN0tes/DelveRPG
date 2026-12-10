# Delve RPG on iOS

The iOS app is the web game wrapped with [Capacitor](https://capacitorjs.com). The game code stays in `src/`;
the Xcode project in `ios/` just bundles the built files and shows them full-screen.

## Day to day

Edit `src/` as usual, then:

```
npm install          # once
npm run ios:sync     # runs build.sh, copies the game into www/, then into the Xcode project
npm run ios:open     # opens Xcode (Mac only)
```

`www/` and `ios/App/App/public/` are generated. Don't edit them.

## What is set up

- App id `com.mrn0tes.delverpg`, name "Delve RPG" (`capacitor.config.json`). The id can change until the first upload to App Store Connect, never after.
- App icon and launch screen are drawn from `icons/icon.svg` (`ios/App/App/Assets.xcassets`). They are 1024×1024 and 2732×2732 and have no transparency.
- Status bar hidden, full-screen, portrait and landscape (`ios/App/App/Info.plist`).
- `ITSAppUsesNonExemptEncryption = false`: the game only uses standard HTTPS, so App Store Connect won't ask about export compliance for each build.
- The itch.io donation link in Credits is hidden in the app (`NATIVE_APP` in `src/6e-settings.js`), because Apple rejects outside payment links.
- The service worker is not used in the app. Files are served from inside the app bundle.
- `.github/workflows/ios.yml` compiles the project for the simulator on a GitHub Mac whenever `src/` or `ios/` changes.

## Playtesting on an iPhone over Wi-Fi (before TestFlight)

`npm run phone` builds the game and serves only www/ on port 8001 to your local network.
On an iPhone on the same Wi-Fi, open `http://<this PC's Wi-Fi address>:8001` in Safari
(`ipconfig` shows it as the Wi-Fi IPv4 address). Allow Python on private networks if Windows asks.
App-only behaviour (landscape lock, the app's sign-in path) still needs a TestFlight build.

## Sending a build to TestFlight (no Mac needed)

1. On GitHub, open **Actions → Send to TestFlight → Run workflow**.
2. Type the version players will see (1.0 for the first release; raise it, e.g. 1.1, once a version is live) and press **Run workflow**.
3. About 15-25 minutes later the build appears in App Store Connect under TestFlight, and in the TestFlight app on testers' phones.

It uses four repository secrets: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (the whole .p8 file) and `APPLE_TEAM_ID`.
The key needs Admin access so Xcode can create the signing certificates itself. The build number is the run number, so it always goes up.

## Shipping it by hand (needs a Mac)

1. Join the Apple Developer Program ($99/year).
2. In Xcode, open App → Signing & Capabilities and pick your team.
3. Test on a device or the simulator. Online play needs a connection; everything else works offline.
4. Product → Archive, then Distribute App to send the build to App Store Connect / TestFlight.
5. In App Store Connect, fill in the listing: screenshots (6.9" and 13" iPad sizes), description, age rating, a privacy policy URL, and privacy labels. The app collects an anonymous Firebase user id, the player name and gameplay data for online play.

## Before submitting, check

- **Firebase API key restrictions:** if the web key in `src/head.html` is limited to certain websites, allow the app too (the app's pages come from `capacitor://localhost`), or online play won't connect.
- **Account deletion:** Apple requires apps with accounts to let players delete them in the app. Online play uses anonymous accounts with a chosen name. Adding a "Delete my online data" button (removing `players/{uid}` and signing out) avoids any question in review.
- **Fonts** load from Google Fonts. With no connection the game falls back to system fonts.
