# Install OpStack as an app

OpStack can be installed from the browser as a home-screen app (a web app; there is no App Store download).

- **Every page** carries `<link rel="manifest" href="/manifest.webmanifest">` and the Apple home-screen tags (`apple-mobile-web-app-capable`, title OpStack, default status bar), added with the site icons in `server.js` (`installableApp`). The manifest (`public/manifest.webmanifest`, public route, `application/manifest+json`) opens `/` in its own window (`display: standalone`) with 192/512 px and a padded maskable 512 px icon generated from the platform icon.
- **`public/install-app.js`** (parent shell only: `persistent-shell.js` keeps it in the shell and strips it from content frames) provides `window.appInstall.open()`: browsers that offer an install prompt (Chrome, Edge, Android) get a real **Install app** button; iPad/iPhone get three illustrated steps (Share → Add to Home Screen → Add, with iPad/iPhone toolbar positions and a Safari hint for other iOS browsers); other browsers get menu wording.
- **Entry points:** **Install app** in the account menu, **Install the app** under the sign-in form and **Install as an app** on the kiosk pairing screen. All are hidden when OpStack is already running as an installed app.
- The installed app keeps its own browser storage, so people sign in again inside it and kiosk iPads must be paired inside the installed app (the popup says so). There is no service worker: nothing is cached offline and installing never changes accounts, sessions or data. Display only.
