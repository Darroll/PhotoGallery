# PhotoGallery

Self-hosted photo galleries for Unraid or any Docker host. Built first for sharing a youth team's game photos with the other parents: player tagging, a player filter and per-player pages, game details, and emails when new photos are up. Viewers need no account, and there is one admin.

**Source, docs and issues:** https://github.com/Darroll/PhotoGallery

![Home page](https://raw.githubusercontent.com/Darroll/PhotoGallery/main/docs/screenshots/home.png)

## Features

- **Galleries from folders.** Each gallery points at a folder in your photo library, which is mounted read-only. Nothing in it is ever changed.
- **Public, unlisted, password-protected or invite-only** galleries, plus share links with an expiry date and download limit.
- **Teams and seasons** with rosters, jerseys, team logos and colors.
- **Player tagging.** A vision model (Ollama on your own network, or a Claude or OpenAI API key) reads jersey numbers and suggests tags. Parents filter by player and save all her photos at once.
- **Search by description**, game details (opponent and score), and emails to parents when photos are up.
- **Downloads without quality loss:** the original, lossless PNG, WebP or TIFF sizes, RAW files and whole-gallery ZIPs.
- Slideshow, layouts per gallery, watermarks, moderated guest uploads, and a **?** help toggle on every page.

## Quick start

```bash
docker run -d --name photogallery \
  -p 8080:8080 \
  -v /path/to/photos:/photos:ro \
  -v /path/to/appdata:/data \
  --user 99:100 --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  darrollwalsh/photogallery:latest
```

Open `http://SERVER-IP:8080/admin`, choose an admin password, and create galleries from your folders. On Unraid, install **PhotoGallery** from the Apps tab, or use the template at `templates/photogallery.xml` in the GitHub repo.

| Path | What goes there |
|---|---|
| `/photos` | Your photo library, read-only |
| `/data` | Database, thumbnail cache, keys and guest uploads |

Every setting (admin password, single sign-on, sizes, rescan interval and more) is listed in the [README](https://github.com/Darroll/PhotoGallery#configuration).

## Tags

| Tag | What it is |
|---|---|
| `latest` | The newest release. Unraid's Check for Updates follows this. |
| `X.Y.Z`, `X.Y` | A specific release, or the newest patch of a minor version |
| `test` | Test builds and releases, for trying changes before a release |
| `edge`, `sha-<commit>` | Every build of `main`, and single builds |

The same images are on `ghcr.io/darroll/photogallery`. Runs on `linux/amd64`.

## Security

The port is meant for your home network. To share outside it, put a reverse proxy with HTTPS (SWAG, Nginx Proxy Manager) or a Cloudflare Tunnel in front, and never forward the port from your router. See [Proxy and tunnel setups](https://github.com/Darroll/PhotoGallery/blob/main/docs/PROXY.md). The app sends nothing home.

MIT license.
