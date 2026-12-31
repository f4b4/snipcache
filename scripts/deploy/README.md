# Deploy

SnipCache runs on the Linux server `tank` in Microsoft's unmodified ASP.NET Core
image, behind nginx. The build output is mounted into the container, so a runtime
patch is an image pull and a restart, with no rebuild. The shared scripts live in the
`tank-ops` repository (`/home/chris/Projects/tank-ops`, see its README); this folder
only holds what is specific to SnipCache.

```
scripts/deploy/
  apps/snipcache/
    app.conf                      name, domain, port, image, health and login URLs
    build.sh                      builds the backend and the SPA
    compose.yaml                  -> /etc/snipcache/compose.yaml
    nginx.conf                    -> /etc/nginx/sites-available/snipcache
    appsettings.Production.json   non-secret prod config (copied into the release)
    secrets.env.example           template for /etc/snipcache/secrets.env
  ddns/                           DuckDNS updater for the old address
```

## Deploy and roll back

```sh
pnpm deploy:snipcache                        # build, upload, switch, smoke test
../../../tank-ops/bin/rollback snipcache     # previous release (run from the repo root)
```

If the smoke test fails, the server goes back to the previous release by itself.
After editing `/etc/snipcache/secrets.env`, recreate the container:
`ssh tank "sudo docker compose --project-directory /etc/snipcache -p snipcache up -d --force-recreate"`.

## Layout on the server

| Path | Purpose |
| --- | --- |
| `/opt/snipcache/releases/<time>` | published backend, mounted read-only |
| `/var/www/snipcache/releases/<time>` | built SPA; `current` points to the active one |
| `/var/lib/snipcache/data` | Data Protection keys (logins persist) and logs |
| `/etc/snipcache/compose.yaml`, `.env` | container definition; image and active release |
| `/etc/snipcache/secrets.env` | `GitHub__Token`, `Bot__ApiKey` (mode 600) |

The backend listens on `127.0.0.1:5004`; nginx terminates TLS and proxies `/api/`,
`/auth/` and `/bot/`. Health: `https://snipcache.cestius.org/api/health`.

## DNS

`snipcache.cestius.org` is a CNAME to `home.cestius.org` in Cloudflare, set to "DNS only".
`tank-ddns` from the tank-ops project keeps `home.cestius.org` pointed at tank.

The old address `snipcache.duckdns.org` redirects to the new one for a while. Until it is
retired, `duckdns@snipcache.timer` keeps updating it; its files are in `ddns/`.

## Keycloak client

1. **Keycloak** (`cestius` realm on `auth-colmena.freeddns.org`), client `snipcache`:
   public, Standard flow, PKCE S256, client authentication off.
   - Valid redirect URIs: `https://snipcache.cestius.org/auth/*`, `https://localhost:5173/auth/*`
   - Valid post-logout redirect URIs: `https://snipcache.cestius.org/*`, `https://localhost:5173/*`
   - Web origins: `https://snipcache.cestius.org`, `https://localhost:5173`
   - Client role `snipcache-editor`, assigned to your user, plus a mapper
     "User Client Role" (client `snipcache`) with claim name `roles`, multivalued,
     **Add to ID token** on (the BFF reads roles from the ID token).
