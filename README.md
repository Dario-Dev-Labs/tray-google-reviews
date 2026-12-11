# Tray Google Reviews

**English** | [Português (Brasil)](README.pt-BR.md)

Show your Google Business Profile reviews on a [Tray](https://www.tray.com.br/) store, using a Cloudflare Worker, Workers KV and a theme snippet. Built and used with a Tray theme by DevRocket.

> Independent study project. Not affiliated with or endorsed by Google, Tray, DevRocket or Cloudflare. The theme itself is not included.

![Demo with fictitious data](docs/preview.png)

## How it works

```
Google Business Profile API  --(cron, every 4h)-->  Cloudflare Worker  -->  KV
                                                          |
                                        Tray storefront  <-- GET /reviews (JSON)
```

Credentials stay in the Worker. The storefront only receives review data.

## Features

- Scheduled sync with pagination and de-duplication
- Carousel with average rating, photos, videos, owner replies and a "read more" modal
- Filters by rating, text, media and words; four sort orders
- Admin tab with colors and live preview

## Repository layout

| Path | What it is |
|---|---|
| `worker/src/index.js` | Cloudflare Worker |
| `worker/wrangler.toml` | Worker, KV and cron configuration |
| `worker/.dev.vars.example` | Variable names with fake values |
| `theme/elements/snippets/google-reviews.html` | Storefront carousel |
| `theme/home-include.html` | Line that includes it on the home page |
| `theme/admin/settings-tab.html` | Admin tab markup |
| `theme/admin/settings-preview.js` | Admin live preview |
| `demo/index.html` | Local demo with fictitious data |

## Setup

### 1. Google

1. You need a verified Business Profile, active for 60+ days, with a website.
2. Create a Google Cloud project and [request Business Profile API access](https://developers.google.com/my-business/content/prereqs). A quota of 0 QPM means not approved yet; 300 QPM means approved.
3. Enable **Google My Business API** and **My Business Account Management API**.
4. Create an OAuth client and get a refresh token with the scope `https://www.googleapis.com/auth/business.manage` (the [OAuth Playground](https://developers.google.com/oauthplayground) works, using your own client). If the consent screen is left in "Testing", the refresh token expires after 7 days.
5. Get your location ID (and, ideally, account ID).

### 2. Cloudflare

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create GOOGLE     # paste the id into wrangler.toml

npx wrangler secret put GMB_CLIENT_ID
npx wrangler secret put GMB_CLIENT_SECRET
npx wrangler secret put GMB_REFRESH_TOKEN
npx wrangler secret put GMB_LOCATION_ID
npx wrangler secret put GMB_ACCOUNT_ID      # optional
npx wrangler secret put ADMIN_TOKEN         # long random string

npx wrangler deploy
```

First sync (afterwards the cron does it):

```bash
curl -H "Authorization: Bearer YOUR_ADMIN_TOKEN" https://your-worker.your-subdomain.workers.dev/sync-reviews
```

### 3. Tray theme

Back up the theme first. Selectors and file names vary between themes.

1. Create `elements/snippets/google-reviews.html` with the file from this repository.
2. Paste `theme/home-include.html` into the home template.
3. In the theme settings page, add the menu item and `settings-tab.html` at the **same position** (tabs are matched by index).
4. Add the method from `settings-preview.js` to the dashboard script and call it in `init()` before the save function.
5. Set your Worker URL ending in `/reviews`, enable the section and save. Turn on the visual options you want: they are off until saved.

The snippet expects `Swiper` to be loaded by the theme. The admin tab relies on the theme's classes (`tab-show`, `check-drag`, `colorpicker-theme`) and jQuery.

## API

| Route | Auth | Description |
|---|---|---|
| `GET /reviews` | public | Filtered reviews from KV |
| `GET /sync-reviews` | token | Sync now |
| `GET /raw-reviews` | token | Raw Google response |
| `GET /reviews-kv-log` | token | Inspect what is stored |
| `GET /reviews-ultima-semana` | token | Last 7 days summary |
| `GET /reviews-3-meses` | token | Last 3 months summary |

Parameters of `/reviews`:

| Parameter | Values | Default |
|---|---|---|
| `min_rating` | 1 to 5 | 1 |
| `only_text` | 0, 1 | 1 |
| `only_photos` | 0, 1, none | 0 |
| `sort` | recent, rating, photos_first, random | recent |
| `limit` | number, 0 = all | 0 |
| `exclude` | comma-separated words | empty |
| `nocache` | 1 | off |

Field names in the code and JSON are in Portuguese (`avaliacoes` = reviews, `nota` = rating, `comentario` = comment, `midias` = media).

## Before using in production

- Read the [Business Profile API policies](https://developers.google.com/my-business/content/policies). Content may be stored for at most 30 days (the Worker sets that expiry) and must not be manipulated or aggregated.
- Filtering by rating or words can mislead shoppers and may conflict with Google's policies and consumer protection law. The defaults here show every rating; text-less ratings are hidden by `only_text`.
- The optional blue badge is drawn by this project. It is not a Google verification.
- Reviews contain personal data (names and photos). Consider LGPD/GDPR, and do not commit real review data.
- CORS is open (`*`). Restrict it to your store domain if you prefer.

## Author

Made by [Otávio Dario](https://github.com/otaviodario), founder of **Dario Dev Labs**.

[Portfolio](https://dariodevlabs.pages.dev/) · [LinkedIn](https://www.linkedin.com/in/otaviodario/)

## License

[MIT](LICENSE)
