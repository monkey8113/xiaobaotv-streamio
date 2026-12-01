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
