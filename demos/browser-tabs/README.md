# Browser tabs through a Node.js hub

Tabs that send each other notes. The server gives each tab a hub of its own, such as `Web.Tab1`,
below the hub `Web`. A note is a Msgcore message, which the page writes and reads as JSON.

```
npm install
npm start
```

Open the address it prints in two tabs.

| File | What it shows |
|---|---|
| [`server.js`](server.js) | A hub for each tab, and JSON to and from a `Message` |
| [`public/page.js`](public/page.js) | The page, with server-sent events one way and `fetch` the other |

The server listens on this machine only, and refuses requests from other sites' pages. It has no
sign-in, so don't put it on a network as it is. `npm test` runs the page in two windows.
