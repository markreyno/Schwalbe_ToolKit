# Administration

Administrators configure the website database, the FastAPI server, and the Cloudflare Tunnel from **Administration** in the desktop app. The same controls are available at `/admin` on the website after an administrator signs in. Standard employees do not see that page, and the server refuses their administration requests.

The Tailscale freight upload service is separate. Administration does not change it.

## Sign-in

The first time the website server can reach PostgreSQL, create the administrator account on the host computer. Later sign-ins use that email and password. The session stays in the desktop main process. The screen shows the administrator's email and permissions, not the session token.

On the website, Cloudflare Access still identifies employees when remote access is on. An administrator email in the Remote access settings keeps full administration access until that person is stored as an employee. After an employee record exists, the database role and revoked flag decide access. A revoked account is rejected even when Cloudflare Access accepts the sign-in.

Assign an employee the administrator role, or leave them as an employee and grant individual permissions such as backup, audit, or session review. An employee with no administration permission cannot open the section.

## Services

PostgreSQL, the website server, and the Cloudflare Tunnel can be started, stopped, and restarted. Each action asks you to type START, STOP, or RESTART, and the server checks that phrase before it queues the command. The desktop app runs the command. Docker must be available for the local database container.

If the website server is stopped, the host computer can still start PostgreSQL and the website server. After an administrator password has been saved on that computer, those recovery starts ask for the password. Stop, restart, restore, and connection changes wait until the website server is running and an administrator is signed in.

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
