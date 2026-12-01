# XiaobaoTV for Stremio

A self-hosted add-on with live XiaobaoTV movie and series catalogs, Chinese-title search, episode lists, and optional TMDB artwork. It reads XiaobaoTV pages over HTTP and returns direct HLS links for the tested source families. A browser link is also available. Playback depends on the Stremio device's access to the upstream media.

## Install

1. Clone [this repository](https://github.com/monkey8113/xiaobaotv-streamio) and run `docker compose up --build -d` from the repository directory.
2. Open [Configure](http://127.0.0.1:17001/configure) on the Docker host.
3. Optionally enter a TMDB API Read Access Token for artwork, then select **Install in Stremio**.
4. Search for a title or open **XiaobaoTV Movies** or **XiaobaoTV Series** in Discover.

For a separate client device, use a trusted HTTPS reverse proxy pointed at `http://127.0.0.1:17001` on the Docker host. Open your HTTPS hostname at `/configure`. The default Docker binding is loopback.

Catalog posters come from XiaobaoTV. For detail pages, TMDB artwork is used when title and year can be matched reliably. The optional Compose variables are `TMDB_READ_TOKEN` and `TMDB_LANGUAGE` (default `zh-TW`). Configuration-page tokens stay in the `xiaobaotv-config` volume. Keep personalized install URLs private.

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Shared title IDs

Configure a TMDB API Read Access Token to enable shared IDs. XiaobaoTV matches titles against TMDB by title, type, and release year and keeps the XiaobaoTV, TMDB, and available IMDb IDs linked. A matching search result can use the IMDb ID when its episode numbering agrees with Cinemeta, or the TMDB ID otherwise. For uncertain episode mappings, the original XiaobaoTV video IDs remain available.

The manifest accepts IMDb and TMDB stream lookups when a TMDB token is configured. This allows other add-ons to return streams on the same title page if they support the requested ID. Older XiaobaoTV IDs continue to work. Browse catalogs keep XiaobaoTV IDs, and matching series detail pages can still link their episodes to shared IDs.
