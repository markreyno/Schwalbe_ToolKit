# Administration

Administrators configure the website database, the FastAPI server, and the Cloudflare Tunnel from **Administration** in the desktop app. The same controls are available at `/admin` on the website after an administrator signs in. Standard employees do not see that page, and the server refuses their administration requests.

The Tailscale freight upload service is separate. Administration does not change it.

## Windows server setup

On the hosting PC, open **Administration → Server setup wizard** in the desktop app. The wizard and PowerShell launcher are desktop-only. Use a trusted Windows account with current WSL, hardware virtualization, Windows Python 3.12 (with the Python launcher or on PATH), and internet access. A Windows feature installation may require administrator approval and a restart. Reopen the wizard after restarting.

1. Install the dedicated **Schwalbe-ToolKit** Ubuntu 24.04 distribution under WSL 2. Use this same Windows account whenever hosting.
2. Install Ubuntu's Docker Engine, CLI and Compose packages. Manage this engine from PowerShell with `wsl -d Schwalbe-ToolKit -u root -- docker ps`. Docker Desktop is not required.
3. Prepare the website and inventory dependencies in a private Windows Python environment under the ToolKit profile.
4. Back up any existing database before starting. The wizard uses a separate Docker volume in WSL. It does not copy existing data, replace a configured external connection or stop competing services. Stop conflicting services on ports 5432, 8787 and 8080 before continuing.
5. Select **Start local server**. The wizard runs the PostgreSQL 16 Compose service, checks credentials, starts the website and inventory APIs and checks inventory database health. Open http://127.0.0.1:8787 on this PC and create accounts in **Employees**. Remote access must be configured separately.

Keep the desktop app running while hosting. Use **Automatic startup** to resume selected services or choose **Server setup wizard → Start local server** to start them manually. Windows hosts the APIs, while PostgreSQL persists in the WSL volume. Never unregister the distribution or delete its volume unless you have verified a backup.

**Open PowerShell terminal** opens a separate interactive window as the current Windows user. It starts beside the installed executable or at the repository root during development. Closing ToolKit leaves that terminal open.

## Automatic startup

On the host PC, open **Administration → Automatic startup**, select the options you want and choose **Save startup settings**. Settings apply to this Windows user on this computer. Complete Server setup before enabling the local database and inventory.

- **Start ToolKit when I sign in to Windows** launches the installed desktop app after sign-in. A signed-out computer will not start hosting.
- **Minimize to the system tray on close** keeps the app running when you close the window. Click its tray icon to reopen it. Right-click the icon and choose **Quit ToolKit and stop hosting** to exit.
- **Start PostgreSQL** starts the wizard's local WSL engine and PostgreSQL container before the APIs. It skips a separately configured external database.
- **Start the website** starts the local website on port 8787.
- **Start Inventory Management** starts the inventory API on port 8080. Browser counting also requires the website.
- **Reconnect Cloudflare Tunnel** resumes an already enabled tunnel together with its authenticated website. It cannot enable remote access for the first time. If you disable this option, enable Remote access manually next time you need it.
- **Restart failed services** checks for stopped managed processes every 30 seconds while ToolKit runs. Use the app's service controls for intentional stops. Docker also has its own container restart policy.

Login, tray and recovery preferences apply when saved. Startup choices take effect when ToolKit next opens. Existing hosts retain their Cloudflare reconnection behavior by default.

### Moving to Linux later

Schedule a counting pause, sync offline scans, and create a final backup in Administration. Copy the backup to a safe location outside WSL. On Linux, deploy the same `web/docker-compose.yml` using Docker Engine and Compose with a new private `POSTGRES_PASSWORD`. Restore the custom-format dump with PostgreSQL 16 pg_restore into a fresh database. Check products, employee accounts, list totals and scan logs before switching clients. The Compose file binds PostgreSQL to loopback. Plan to host the APIs alongside it or configure a private database connection. Migrating the APIs, host credentials and external access is a separate deployment step.

## Sign-in

Desktop Administration trusts the local host profile. Anyone using it has administrator access. Create the first browser administrator in **Employees**. Browser Inventory uses the same sign-in and employee role as the website.

On the website, Cloudflare Access still identifies employees when remote access is on. An administrator email in the Remote access settings keeps full administration access until that person is stored as an employee. After an employee record exists, the database role and revoked flag decide access. A revoked account is rejected even when Cloudflare Access accepts the sign-in.

Assign an employee the administrator role, or leave them as an employee and grant individual permissions such as backup, audit, or session review. An employee with no administration permission cannot open the section.

## Services

PostgreSQL, the website server, and the Cloudflare Tunnel can be started, stopped, and restarted. Each action asks you to type START, STOP, or RESTART, and the server checks that phrase before it queues the command. The desktop app runs the command. Docker must be available for the local database container.

The desktop can start PostgreSQL and the website server without a password. Service changes still require typed confirmation.

Turning the tunnel off uses the existing remote-access control and stops publishing the website. Turning it on still requires the hostname, Access application, tested checkbox, and saved tunnel token from the Remote access page.

## Database hosting

Local hosting uses the Docker container defined in `web/docker-compose.yml`. It listens on `127.0.0.1:5432`. The container password is stored with the host settings and is not shown again.

Remote hosting is the path to a dedicated PostgreSQL server. Enter the server, port, database, user, TLS mode, and password, then test the connection. Saving asks you to type MIGRATE. The password is written to the host profile with the operating system credential store when Electron can use it, and otherwise in a file private to the user account. The website and the audit log receive the host, database, user, and TLS mode only.

Changing the connection restarts the website server so it uses the new database. The local Docker volume is left in place.

## Backups

Create a backup from Administration. The server writes a PostgreSQL custom-format dump, stores a SHA-256 checksum, and checks that the file is a real dump before it keeps it. A restore is refused until that check passes, and you must type the backup id to confirm. The schedule runs once a day at the chosen host-computer time while the website server is running, and older copies beyond the retention count are removed.

## Audit, sessions, and logs

Configuration changes, service actions, sign-ins, revocations, backups, and restores are written to the audit log. The log does not store passwords, database URLs, or tunnel tokens. Active sessions can be revoked. Service logs shown in Administration are redacted the same way.

Keep at least one active administrator. You cannot revoke the account you are signed in with.
