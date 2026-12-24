# Local OIDC provider

The login page can offer single sign-on buttons next to the username and
password form, but only once an identity provider is registered. This runs a
[Keycloak](https://www.keycloak.org/) next to the platform to be that provider,
so the OIDC flow can be exercised end to end without a real one.

For local use only. The realm, its client secret and its test user are fixed in
this repository, and the Keycloak admin password defaults to `admin`.

To enable it, add `LOCAL_OIDC=true` to `.env` (or pass it on the `make`
command line, like `LOCAL_DEEPLYNX`). The Makefile then includes
`docker-compose.oidc.yml` in the platform project, so Keycloak shares the
platform's `agent-network` and lifecycle. See "Install from scratch" below.

## Install from scratch

From a fresh checkout (`git clone` with no `.env` yet):

### 1. Set the two `.env` flags

In `.env` (created by the first `make` via `scripts/init_env.py`):

```
LOCAL_OIDC=true
BACKEND_PUBLIC_URL=http://localhost:5150
```

`LOCAL_OIDC=true` adds `docker-compose.oidc.yml` to the platform project (like
`LOCAL_DEEPLYNX`), so Keycloak and its Postgres start with the rest of the
stack, share its `agent-network`, and follow its lifecycle (`make down`,
`make restart` include them).

`BACKEND_PUBLIC_URL` is the origin the **browser** uses to reach the platform.
The backend builds the OIDC `redirect_uri` from it — it has no other way to
know, because `request.base_url` inside the container is whatever the Vite dev
server or nginx used to proxy `/api`. The value must match what the realm
registered, **byte for byte**: `keycloak/realm-prometheus.json` allows both
`http://localhost:5150/api/auth/callback/keycloak` (`PROFILE=dev`) and
`http://localhost:8080/api/auth/callback/keycloak` (`PROFILE=prod`). Set it
**before the first `make up`**, otherwise "Sign in with Keycloak" fails with
`Invalid parameter: redirect_uri` and you need a rebuild/restart to pick it up.

### 2. Start the stack

```
cd platform
make up
```

The first start takes a little longer, while Keycloak runs its database
migrations and imports `keycloak/realm-prometheus.json`.

Keycloak then serves its admin console at http://localhost:8180 (`admin` /
`admin`). Like the local DeepLynx, the port is published on `127.0.0.1`, so
only your own machine reaches it. `KEYCLOAK_PORT`, `KEYCLOAK_ADMIN`,
`KEYCLOAK_ADMIN_PASSWORD` and `KEYCLOAK_DB_PASSWORD` in `.env` override the
defaults.

`make oidc-up` / `make oidc-down` start or stop just the two Keycloak
services without touching the rest of the platform. `make oidc-reset` also
deletes Keycloak's database so the realm file is imported again on the next
start. With `LOCAL_OIDC=true`, the main targets (`make down`, `make restart`)
include Keycloak in their lifecycle as well.

## Adding OIDC to an existing platform

If the platform is already up, you can enable OIDC without a full rebuild:

1. Add both lines above to `.env` (`LOCAL_OIDC=true` and
   `BACKEND_PUBLIC_URL=http://localhost:5150`).
2. Restart so the backend picks up `BACKEND_PUBLIC_URL` and Keycloak starts:

   ```
   make up
   ```

## Register the provider

Sign in as an admin, go to **Org settings → Identity providers**, add a **New provider**, and
fill in:

| Field | Value |
| --- | --- |
| Provider ID | `keycloak` |
| Display name | `Keycloak` |
| Issuer URL | `http://keycloak:8080/realms/prometheus` |
| Client ID | `prometheus-platform` |
| Client secret | `local-dev-only-not-a-real-secret` |
| Scopes | `openid profile email` |
| Default role | `user` |

The provider ID is part of the callback URL
(`<BACKEND_PUBLIC_URL>/api/auth/callback/<provider_id>`), so it has to be
exactly `keycloak` to match the redirect URI in the realm file. It cannot be
changed after the provider is created.

The issuer URL is the **container** address, not `localhost:8180`: it is the
backend that fetches the discovery document, over the Docker network. See
"Why two addresses" below.

The provider is stored in `admin-db` with its client secret encrypted, so it
survives restarts. `make down-v` and `make clobber` remove it.

## Sign in

Log out, and the login page now shows a **Sign in with Keycloak** button below
the password form. The realm has one user:

| Username | Password |
| --- | --- |
| `prometheus` | `prometheus` |

On the first sign-in the backend creates a matching platform account from the
ID token's claims, with the provider's default role. Later sign-ins reuse it
and refresh the email and display name.

## Managing users

Keycloak and the platform keep **separate records**. Keycloak authenticates;
the platform creates its own row in `admin-db` the first time someone signs in,
keyed on the provider and the `sub` claim. That has three consequences worth
knowing before you start editing users:

- Deleting someone in Keycloak does not delete their platform account or their
  conversations. Remove that under **Admin → Users** as well.
- Deleting and re-creating the same username in Keycloak produces a new `sub`,
  so the platform treats it as a different person. The old row still holds the
  username, so the new account is named `keycloak:<uuid>` instead. Delete the
  stale platform row first, or disable the Keycloak user rather than deleting.
- Role, and whether an account is active, live on the platform side. Changing
  them in Keycloak has no effect; the provider's default role only applies the
  first time someone signs in.

Always set an email and a first and last name. Without them the ID token
carries no `email` or `name` claim, and the platform account ends up named
after the user's UUID.

### In the admin console

At http://localhost:8180, **switch the realm picker in the top left from
`master` to `prometheus`** first. This is the easy thing to miss: a user added
to `master` is a Keycloak administrator, not someone who can sign in to the
platform.

- **Add**: Users → Add user → fill in username, email, first and last name, and
  turn *Email verified* on → Create → **Credentials** → Set password, with
  *Temporary* turned off.
- **Disable**: the user's Details tab → *Enabled* off. Takes effect at once and
  can be undone.
- **Remove**: the user → Action → Delete.

### From the command line

`kcadm.sh` ships in the container. `--server http://localhost:8080` is right:
that address is inside the container, not on your machine.

The snippet finds the container by its compose service label instead of going
through `docker compose`, which only knows the `keycloak` service when it is
given the same `-f` files the Makefile uses.

```bash
KC="docker exec $(docker ps -q --filter label=com.docker.compose.service=keycloak) /opt/keycloak/bin/kcadm.sh"

# Once per container; the login is cached
$KC config credentials --server http://localhost:8080 \
    --realm master --user admin --password admin

$KC get users -r prometheus --fields id,username,email

$KC create users -r prometheus \
    -s username=alice -s enabled=true -s emailVerified=true \
    -s email=alice@example.test -s firstName=Alice -s lastName=Example
$KC set-password -r prometheus --username alice --new-password 'alice-pw'

$KC update users/<id> -r prometheus -s enabled=false

ID=$($KC get users -r prometheus -q username=alice --fields id --format csv --noquotes)
$KC delete users/$ID -r prometheus
```

### In the realm file

Adding to the `users` array in `keycloak/realm-prometheus.json` is the way to
change the set of users *everyone* gets. It is not a way to add a user today:
the file is imported only into an empty database, so the change takes

```
make oidc-reset && make oidc-up
```

which discards every user and credential currently in Keycloak.

## Why two addresses

Keycloak is reachable at `localhost:8180` from the browser and at
`keycloak:8080` from inside the Docker network, and a single OIDC provider has
to work for both. The browser cannot resolve `keycloak`, and the backend
container's `localhost` is itself.

The discovery document is what splits them. `KC_HOSTNAME` pins Keycloak's
*frontchannel* URLs — the issuer, and the authorization endpoint the browser is
redirected to — to `http://localhost:8180`. `KC_HOSTNAME_BACKCHANNEL_DYNAMIC`
then lets the *backchannel* URLs — the token endpoint and the JWKS URI, which
only the backend fetches — be whatever host asked for the document. Fetched
from the backend at `http://keycloak:8080/...`, discovery comes back as:

```
issuer                   http://localhost:8180/realms/prometheus
authorization_endpoint   http://localhost:8180/realms/prometheus/protocol/openid-connect/auth
token_endpoint           http://keycloak:8080/realms/prometheus/protocol/openid-connect/token
jwks_uri                 http://keycloak:8080/realms/prometheus/protocol/openid-connect/certs
```

Each URL is then reachable by whoever uses it. This works because the backend
takes the issuer it expects in the ID token from the discovery document rather
than from the configured issuer URL (`verify_id_token` in `backend/app/oidc.py`), so the `iss`
claim the browser-facing issuer produces is the one it checks against.

This is intentionally lax: OIDC Discovery §4.3 requires the discovery `issuer`
to equal the URL it was fetched from, so a spec-compliant client would reject
this exact setup (discovery fetched from `keycloak:8080`, `issuer` on
`localhost:8180`). Tightening `backend/app/oidc.py` to verify against
`provider.issuer_url` would break local OIDC. The alternative is a single
hostname that resolves the same way from browser and backend (e.g.
`prometheus.host.internal:8180` via the `x-host-gateway` alias in
`docker-compose.yml`), tracked as a follow-up.

A provider without the backchannel split needs one address that resolves the
same way everywhere, which on Windows means an entry in the hosts file.

## Why `ssoSessionIdleTimeout` is 5 seconds

The realm sets `ssoSessionIdleTimeout` to 5 seconds. This is intentional: the
platform's `/api/auth/logout` does not yet do RP-initiated logout at Keycloak's
`end_session_endpoint`, so without it the next "Sign in with Keycloak" would
SSO you straight back in. The short timeout makes that re-login require the
password again. It also means Keycloak SSO sessions expire quickly while
debugging — sign in again if you hit an unexpected redirect to Keycloak.

## Troubleshooting

**"Invalid parameter: redirect_uri" on the Keycloak login page.** The
`redirect_uri` the backend sent is not the one the realm registered. Check that
`BACKEND_PUBLIC_URL` is `http://localhost:5150` (`PROFILE=dev`) or
`http://localhost:8080` (`PROFILE=prod`) with no trailing slash, that the
provider ID is `keycloak`, and that the backend was restarted after `.env`
changed.

**The button does not appear.** The provider is disabled, or
`GET /api/auth/providers` returns an empty list. Check it with
`curl -s localhost:8600/api/auth/providers`.

**"Could not fetch OIDC discovery document".** The backend cannot reach
Keycloak. Confirm the issuer URL is `http://keycloak:8080/realms/prometheus`
and that Keycloak is running: `make ps` (with `LOCAL_OIDC=true` it
is part of the platform project; `make oidc-up` also starts it on its own).

**Sign-in works, but the account is named `keycloak:<uuid>`.** The ID token
carried no `preferred_username` or `email`, which means the provider's scopes
do not include `profile` and `email`.
