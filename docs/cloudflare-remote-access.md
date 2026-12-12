# Remote access through Cloudflare Tunnel

Employees open a normal browser and sign in with Cloudflare Access. They do not install Cloudflare, `cloudflared`, or Tailscale. The desktop app on the host computer runs the website and the tunnel. The tunnel stays off until the checks below have been completed. Do not point the website at production company data until an employee account can sign in and an account outside the company is rejected.

The website listens on `127.0.0.1:8787` only. The database is not published. The tunnel has one public hostname and no private network route, so it cannot reach the database port, the filesystem, or other services on the network.

## Host computer

1. Install the website dependencies in `web/` and keep PostgreSQL available to that computer. The default connection is the local `schwalbe_toolkit` database. A different PostgreSQL URL can be saved in the desktop app. It is stored in the OS user profile, not in git, and it is not shown again.
2. Install `cloudflared` with `winget install Cloudflare.cloudflared`, Homebrew, the official package, or the **Install cloudflared** button. The button downloads the official GitHub release and checks its published checksum. On macOS, install the official package and choose the executable in the app.
3. Open **Remote access** in the desktop app.

The token and database connection are written to the Electron user-data folder `remote-access/`, with the directory private to the user. They are not compiled into the app or sent to the website.

## Cloudflare dashboard

1. Open **Zero Trust → Networks → Tunnels → Create a tunnel**, choose **Cloudflared**, and name it `schwalbe-toolkit`.
2. Copy the tunnel token into **Remote access** in the desktop app. Do not paste it into source code, chat, or a ticket.
3. Add one public hostname:
   - Subdomain and domain: the dedicated toolkit hostname, such as `toolkit.example.com`.
   - Service type: **HTTP**.
   - URL: `127.0.0.1:8787`.
4. Do not add a private network, a CIDR route, or any other public hostname. Do not publish port 5432 or any other local port.
5. Open **Access → Applications → Add an application → Self-hosted**. Use the same hostname.
6. Add a policy that allows only the employee identity provider or employee email addresses. Leave the default deny in place for everyone else.
7. Copy the application **AUD** tag and the team domain, such as `schwalbe.cloudflareaccess.com`, into the desktop app.
8. Leave the tunnel disconnected. From a normal browser, open the hostname. Confirm an employee reaches the tool hub and an account outside the employee domain is rejected. Also confirm the browser cannot open anything except that hostname.
9. Check **Cloudflare Access has been tested** and choose **Enable remote access**. The desktop app starts the website, waits until it answers on `127.0.0.1:8787`, then starts `cloudflared tunnel --no-autoupdate run`. The token is passed in the process environment, not on the command line.

The host needs outbound access to Cloudflare on port 7844. It does not need an inbound opening for port 8787.

## What the desktop app does

- Remote access is off until a hostname, team domain, audience tag, employee email domain, administrator email, saved token, `cloudflared`, and the tested checkbox are all present.
- The website process requires a Cloudflare Access JWT on every page and API request. The desktop health check uses a separate random token that is accepted only by `/api/health`.
- Employee email addresses must use the configured employee domain. Administrator emails are the only ones that can open `/api/admin/status`.
- API documentation routes are not served while remote access is on.
- If `cloudflared` drops, the app restarts it with a delay that grows from 2 seconds to 30 seconds. Turning remote access off, or quitting the desktop app, stops the tunnel and then the website. On Windows it closes the process tree.
- Connection logs are stored beside the settings and are redacted before they are written. The settings page shows the public URL, connection status, and recent redacted log lines. It never shows the token or database URL.
- Administrators can start and stop the tunnel from **Administration** as well. That control uses the same saved token and the same confirmation that remote access is tested. See [administration.md](administration.md).

## After a test

Turn remote access off before changing the hostname, token, or database. Keep the saved database on the local toolkit database until the Access test has passed. A production database should be used only after that test, and only through this authenticated website.
