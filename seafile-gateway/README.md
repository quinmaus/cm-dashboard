# Charles Cloud gateway

The CM Apps dashboard uses the signed-in Google account to request a two-minute
Files grant. The gateway verifies that grant and stores the independently
verified Seafile account token in an encrypted, per-account file. Existing
Seafile permissions apply to library reads and writes. Connections can be
removed from the dashboard.

Run `server.cjs` with Node.js 22 or later as a dedicated unprivileged service.
Set `CM_FILES_STATE` to a persistent directory accessible only to that service.
Generate two independent 32-byte random values as 64-character hexadecimal
strings. Set `CM_FILES_SIGNING_KEY` on the service and set the matching value
in the existing Apps Script project's script property `files.gateway.signing-key`.
Keep `CM_FILES_ENCRYPTION_KEY` on the gateway only, and back it up separately
from the encrypted state. Keep both keys out of Git and service logs.

Add this location to the existing HTTPS virtual host for
`files.charlesmaus.com`. Test the full Nginx configuration before reloading it.

```nginx
location /cm-files/ {
    client_max_body_size 100m;
    proxy_pass http://127.0.0.1:8791/;
    proxy_http_version 1.1;
    proxy_read_timeout 190s;
}
```

Check `/cm-files/health` before releasing the Apps Script and GitHub Pages
changes. Ensure the Seafile profile can issue an account API token with
`ENABLE_GET_AUTH_TOKEN_BY_SESSION`. In separate CM Apps sessions, verify two
distinct Seafile accounts and ensure each sees only its own permitted libraries.
Use a test folder to upload and download a file, create and rename a folder,
and verify that a disconnected account loses access through the dashboard.
Encrypted libraries open in Charles Cloud.
