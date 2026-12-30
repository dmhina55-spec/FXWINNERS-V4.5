# IC Markets live feed
## Run locally
1. Register an app at openapi.ctrader.com and authorise it to get tokens and your ctidTraderAccountId.
2. `cd server && cp .env.example .env`, fill it in, then `npm install && npm run dev`.
3. From the repo root: `npx serve .` (or `python -m http.server 3000`) and open `/live-feed.html`.
Check `http://localhost:8080/health` returns `{"ready":true}`.

## Deploy the relay (Railway or Render)
- Root directory: `server`. Build: `npm install && npm run build`. Start: `npm start`.
- Add the `.env.example` variables in the host settings. Set `ALLOWED_ORIGINS` to your site's origin, e.g. `https://fxwinners.vercel.app`.
- Put the relay's https URL in `js/feed-config.js`, then deploy the site as usual.
- Run one instance that does not sleep.

## API
- `GET /api/history?symbol=EURUSD&resolution=15&from=&to=&countback=` (from/to in seconds)
- `ws(s)://host/stream`: send `{"action":"subscribe","symbol":"EURUSD","resolution":"15"}`
