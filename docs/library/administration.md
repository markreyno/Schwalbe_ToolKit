# Administration

Administration is for people who maintain the website database, the website server, and remote access. Open it from the desktop sidebar, or from `/admin` on the website after you sign in as an administrator.

Employees without an administration permission do not see the page. The server rejects their requests.

## What you can do

- Start, stop, and restart PostgreSQL, the website server, and the Cloudflare Tunnel.
- Choose local Docker hosting or a dedicated PostgreSQL server.
- Test a database connection.
- Create a backup, schedule daily backups, and restore a backup after its checksum is verified.
- Add employees, assign a role and permissions, and revoke access.
- Review the audit log and active sessions.
- Read redacted service logs and database storage use.

Destructive actions ask you to type a confirmation word, such as STOP, MIGRATE, or the backup id. Passwords and the tunnel token are not shown after they are saved.

Freight Pictures still uses Tailscale on the local network. Administration does not change that upload service.
