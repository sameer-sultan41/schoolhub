# Runbook — Rotate the dashboard client-IP signing keys

**Purpose.** Replace the key the dashboard signs the browser's IP with, on a schedule or
because it may have leaked, without putting every login back into one throttle bucket.

**How it works.** One Secrets Manager secret per environment:

| Secret | Terraform variable | Holds | Read by |
| --- | --- | --- | --- |
| `schoolhub-<env>/dashboard/client-ip-secrets` | `dashboard_client_ip_secrets_arn` | signing keys, comma-separated, newest first, each at least 32 characters | API (`DASHBOARD_CLIENT_IP_SECRETS`, `core/api/client_ip.py`) and dashboard (same name, `src/lib/env.ts`) |

Login, refresh and logout reach the API through the dashboard's auth proxy, so the API sees
the dashboard task's address, not the browser's. The dashboard forwards the browser's IP in
`X-SchoolHub-Client-IP`, signed with the **first** key in the list; the API accepts a signature
under **any** key in the list and keys `AuthEndpointThrottle` on that IP. A request whose
signature does not verify falls back to the dashboard's address, which every user shares:
eleven logins a minute across the platform would then lock everyone out. The order below keeps
every signature verifiable throughout.

The worker and beat receive the secret through `local.api_secrets` but never read it; only the
`api` and `dashboard` services need a redeploy.

**Never run `rotate-secrets.sh --rotate` on `*/dashboard/client-ip-secrets`.** It writes one
random value, which would drop the old key on the API before the dashboard stops signing with
it. The script refuses it.

## Preconditions

- [ ] You can write the secret in the environment's Secrets Manager.
- [ ] You can redeploy the `api` and `dashboard` services.
- [ ] Nobody else is rotating or deploying at the same time.
- [ ] If a key leaked: the incident is open ([`incident.md`](incident.md)).

## Steps

Set `ENV=staging` or `ENV=production` first. `<new>` and `<old>` are key values; never paste
them into a chat or a ticket, and keep them out of shell history (`read -rs NEW`).

1. **Generate a key** on a trusted machine, at least 32 characters:
   `openssl rand -base64 48 | tr -dc 'A-Za-z0-9'`. Read the current value (`<old>`) from the
   console.
2. **Put the new key first:** set the secret to `<new>,<old>`.

   ```sh
   aws secretsmanager put-secret-value --secret-id "schoolhub-${ENV}/dashboard/client-ip-secrets" \
     --secret-string "${NEW},${OLD}"
   ```

3. **Redeploy the API**, so every API task accepts both keys, and wait for it to settle.

   ```sh
   aws ecs update-service --cluster "schoolhub-${ENV}" --service "schoolhub-${ENV}-api" --force-new-deployment
   aws ecs wait services-stable --cluster "schoolhub-${ENV}" --services "schoolhub-${ENV}-api"
   ```

4. **Redeploy the dashboard**, which now signs with `<new>`.

   ```sh
   aws ecs update-service --cluster "schoolhub-${ENV}" --service "schoolhub-${ENV}-dashboard" --force-new-deployment
   aws ecs wait services-stable --cluster "schoolhub-${ENV}" --services "schoolhub-${ENV}-dashboard"
   ```

5. **Drop the old key:** set the secret to `<new>` alone, then **redeploy the API** again
   (the commands in step 3).

A dashboard task that starts between steps 2 and 3 signs with `<new>` while old API tasks still
hold only `<old>`; its auth calls fall back to the shared bucket for the minutes step 3 takes,
never longer.

## Verify

After each redeploy, sign in twice from two different networks (say, office and mobile data)
and confirm neither is throttled by the other: the API's `AuthEndpointThrottle` keys on each
browser's IP. The audit log's IP for a login shows the browser's address, not a private
`10.x` address of a dashboard task.

## Rollback

The secret keeps its previous version as `AWSPREVIOUS`. Put the old value back first, redeploy
the API (step 3), then the dashboard (step 4). The API must accept the key the dashboard signs
with before the dashboard restarts, the same order as a rotation.
