# ThinkStore WhatsApp server

This is a staged backend for moving WhatsApp processing and its operational data to the ThinkServer while retaining the existing `/.netlify/functions/...` URLs used by the website and Meta. The ZIP is an overlay patch, not a complete ThinkStore site.

## What it moves

- WhatsApp inbox, workspace, media, both WhatsApp Meta webhooks, service relay, scheduled debt reminders, and the existing leads endpoint.
- Instagram inbox actions, signed Meta webhook, background event processing, AI replies, and its private records in the local `whatsapp_message_log` table.
- The listed Netlify functions become a bridge when `WHATSAPP_SERVER_BACKEND_URL` is set. With that setting empty, they continue to run locally on Netlify, which provides a rollback switch.
- The server reads and writes the local Supabase REST API using the local service role key. Staff session validation continues to use the existing ThinkStore Auth project so the sign-in flow and public page paths remain unchanged.
- The Instagram callback URL remains `https://thinkstore.com.ve/.netlify/functions/instagram-webhook`; Netlify forwards it to ThinkServer after the server URL is enabled. Instagram credentials belong in the ThinkServer `.env` only.

## Install on the ThinkServer

1. Extract this patch over the root of the matching ThinkStore project. Deploy those Netlify function changes through the project's existing GitHub/Netlify workflow while leaving the backend URL unset; the current Netlify handlers remain active in this state.
2. Copy the complete updated ThinkStore project to `/srv/thinkstore-whatsapp/` and create `whatsapp-server/.env` from `.env.example`.
3. Fill in secrets on the server only. Generate a long random value with `openssl rand -hex 32` and use it for `WHATSAPP_BRIDGE_SECRET` in the server file and Netlify. Set `WHATSAPP_LOCAL_SUPABASE_URL` and its service-role key to the local main database. Put the Instagram account ID, access token, app secret, verify token, graph version, and username in this server `.env`; keep `INSTAGRAM_ENABLED=false` until the account and webhook health check succeeds. `MAIN_SUPABASE_SERVICE_ROLE_KEY` remains the existing Cloud Main key because shared staff sign-in is still validated there. Set the two Support variables to the local database only after confirming its service tables are present; otherwise keep the existing Support database configuration.
4. Start the service with `docker compose -f whatsapp-server/compose.yml up -d --build`.
5. Confirm locally with `curl -fsS http://127.0.0.1:8091/healthz`.
6. Add a separate Tailscale Funnel on HTTPS port 8443 pointing to `http://127.0.0.1:8091` with `sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8091`. Keep the existing media Funnel on 443 unchanged.
7. In Netlify Main, set `WHATSAPP_SERVER_BACKEND_URL` to `https://thinkserver.tail394b65.ts.net:8443` and set `WHATSAPP_BRIDGE_SECRET` to the same random secret used in the server `.env`. Redeploy Main. Leave the existing function paths and Meta callback URLs as they are.

## Rollback

Unset `WHATSAPP_SERVER_BACKEND_URL` in Netlify Main and redeploy. The existing Netlify handlers become active again. Do not enable both databases as simultaneous write targets.

## Important configuration checks

- Do not expose port 8000 or the local database directly through Funnel.
- The backend is bound to loopback and rejects requests without the shared bridge secret.
- `WHATSAPP_STRICT_LOGGING=true` makes webhook database write errors return 503 so Meta can retry instead of silently acknowledging a message that was not saved.
- Keep `WHATSAPP_DEBT_AUTOMATION_ENABLED=false` until the local Support tables, consent rules, approved template, and a controlled test are verified.
- The app's sign-in still depends on the existing Supabase Auth project. This migration moves WhatsApp and Instagram inbox operations and records; it does not move ThinkStore's shared staff authentication, public website chatbot, catalog, or other app databases. Authentication calls therefore remain a Cloud dependency.
