## Install KrishiMitra

Run the existing Node server from the directory containing the root server.js. Open the port printed in the terminal. Localhost supports PWA installation for testing on the same computer.

For phones, tablets, or other computers, deploy the same Node project and SQLite files on a host with a trusted HTTPS certificate. Serve the frontend and its API from the same origin. Keep the backend SQLite directory on persistent writable storage. Make sure the host serves /manifest.json, /sw.js, and /icons/ from the origin root as supplied here. An HTTP address using your computer's LAN IP does not enable PWA features on your phone.

On Android Chrome and desktop Chrome or Edge, use **Install App** on the home page when the browser offers it. If it is missing, use **How to install** or the browser's own install menu. On iPhone and iPad, open the HTTPS URL in Safari, select **Share → Add to Home Screen**, turn on **Open as Web App** if shown, and tap **Add**. On supported Mac Safari versions, use **File → Add to Dock**. The manifest provides the app icon and colors for browser-generated startup screens, which vary by platform.

## Test installation and offline behavior

1. Open the portal on localhost or HTTPS. On Chromium, check **Developer Tools → Application → Manifest** and **Service Workers** for the manifest, icons, and activated worker.
2. Install and launch from the operating system's app list or Home Screen. Confirm KrishiMitra opens in its own window. Test at phone and tablet sizes.
3. While online, test Farmer Login, location permission, a crop guide, a scheme, and the Crop Insurance Premium Calculator. Open Admin Panel 1563 on the existing authorized local origin to check content. The PWA uses the original login and admin rules.
4. After the first successful online visit, switch offline and reopen the home page. The portal shell and bundled guides can load from cache. Login, live location lookup, current published database content, market prices, and admin operations need internet. Admin and API data are excluded from the offline cache.
5. Restore the connection. The app requests current pages and assets online. If you change the worker or its offline asset list, increment CACHE_NAME in frontend/sw.js and deploy all files together. Use **Reload to update** after finishing any edits, or close all KrishiMitra windows to let the waiting worker activate on next launch.
