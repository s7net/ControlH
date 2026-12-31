<img src="frontend/public/logo.svg" alt="" width="64">

# ControlH

A fork of [ErfJabs/Hector](https://github.com/ErfJabs/Hector).

ControlH is a web panel for your Hetzner Cloud servers. Add one API token per
Hetzner project, open a project and manage everything in it from your browser or
phone. It is a single program with no database, and one command, `ctrlh`, installs
and runs it.

## What you can do

- **Projects:** keep all your Hetzner projects in one panel and switch between
  them. Each browser tab stays in its own project.
- **Servers:** create, rename, rescale, rebuild and delete servers. Turn them on
  and off, use rescue mode, mount ISOs, take snapshots and reset the root
  password.
- **Metrics:** see CPU, disk and network charts, traffic used and monthly cost.
- **IPs:** create Primary and Floating IPs, assign and move them, and set reverse
  DNS and delete protection.
- **Everything else in the project:** volumes, load balancers, networks,
  firewalls, DNS zones and records, storage boxes, snapshots and backups, SSH
  keys, certificates, placement groups and inference.
- **Object Storage:** create buckets, upload, download and share files, and set
  visibility, versioning, CORS, lifecycle and policy.
- **Admins with limited access:** choose which projects each admin sees, and
  whether they can change anything or only look.
- **CDN only:** let the panel answer only visitors who come through your CDN, set with `ctrlh`.
- **HTTPS:** get a free certificate from Let's Encrypt, or use a Cloudflare Origin
  certificate or your own.
- **Server console:** see the server's screen and type into it from the browser.
- **Account:** change your username and password and manage your passkeys.
- **Passkeys:** sign in with a fingerprint, face or device PIN.
- **Proxy:** send Hetzner requests through a proxy, for the whole panel or for one
  project. SOCKS5, HTTP and HTTPS work, with or without a login.
- **Notes and invoices:** keep a note on each project, and see how many days are left
  until its Hetzner invoice. Tick it when it is paid; until then the panel and the bot
  remind you now and then.
- **Telegram and Bale bots:** get an alert when a server turns off, is running out of
  traffic or has an invoice coming, and manage servers from the chat: power, snapshots,
  backups, usage, rescue mode, root password, name, reverse DNS, size, reinstall and
  delete. Reinstalling and deleting ask you to type the server's name. The owner adds the bots under Settings → Bots; then every admin
  links their own chat there, with a 5-minute link or their numeric ID, and gets the same
  access as in the panel. Telegram goes through
  `PROXY_URL` when it is set; Bale is always reached directly. For alerts the panel looks
  at the servers every 2 minutes. A project with its own proxy is left alone and gets only
  invoice reminders. Lists of all projects show the servers as they were when each project
  was last opened. The bots speak Persian.
- **Look:** dark and light themes, on desktop and mobile.

## Install

You need a Debian or Ubuntu server with systemd, on amd64, arm64, armv7 or
armv6. Run this on it:

```sh
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/ControlH/master/install.sh)"
```

It installs the `ctrlh` command and opens its menu.

1. Choose **Install the panel**.
2. Open the setup link it prints. The link works once.
3. Choose a username and password.
4. Add your first project: a name and its API token. Create the token in the
   Hetzner console under **Security → API tokens**, with read and write access.

There is no file to edit. If you lose the link before using it, run
`sudo ctrlh setup` to see it again.

## SSL certificate

The panel starts on plain HTTP. Before you use it over the internet, run
`sudo ctrlh ssl` and choose where the certificate comes from:

- **Let's Encrypt:** point a domain to the server, open port 80 and the
  panel's port, and enter the domain. The panel gets the certificate and renews it.
- **Cloudflare Origin certificate:** in Cloudflare open **SSL/TLS → Origin Server
  → Create Certificate** and paste both parts. Set the SSL/TLS mode to
  **Full (strict)** and keep the DNS record proxied. Browsers trust this
  certificate only through Cloudflare.
- **My own certificate:** paste the certificate chain and its private key. Run
  the command again before it expires.

The panel stops for a moment while the new settings are checked. If they do not
work, the old ones stay. The same without questions:

```bash
sudo ctrlh ssl letsencrypt panel.example.com
```

```bash
sudo ctrlh ssl custom cert.pem key.pem 8443
```

HTTPS takes over the port the panel already has, so the address stays the same except for
`https://`. You can also name another port, as above. Cloudflare connects to port 443 by
itself; for any other port add an Origin Rule that sends your domain to it.

From then on the panel no longer answers over plain HTTP. Port 80, if it is free, only
forwards to HTTPS. If you cannot open the panel, `sudo ctrlh ssl off`
brings plain HTTP back.

A reverse proxy such as Caddy or nginx works too. Then leave HTTPS off.

## Who can reach the panel

`sudo ctrlh allow` limits the panel to visitors who come through Cloudflare,
Fastly, Amazon CloudFront or your own IP ranges. Everyone else gets `Forbidden`.
Open the panel through the CDN's address from then on.

- `sudo ctrlh allow edit` changes the IP ranges in use.
- `sudo ctrlh allow-all` lets everyone in again, also if you locked yourself out.

## Settings, admins and Object Storage

- The settings icon at the top opens **Account**, **Admins** and **Bots**. Under Account
  you change your username and password, add or delete passkeys, and sign out.
- **Admins** is for the owner. Only the first account, the owner, can add projects,
  admins and S3 keys.
- Passkeys need HTTPS and a domain name. Browsers do not offer them on a plain
  HTTP address.
- Object Storage needs its own keys. In the Hetzner console, open the project,
  then **Security → S3 Credentials**, and paste the pair into the panel's
  **Object Storage** page. Uploads are limited to 5 GB per file.
- `/up` answers `Online` while the panel is running, for uptime monitors.

## The ctrlh command

Run `sudo ctrlh` to open the menu. Move with the arrow keys, choose with Enter,
leave with `q`. The menu has every command, and next to each choice it
shows the command that does the same thing:

| Command | What it does |
| --- | --- |
| `ctrlh` | Open the menu |
| `ctrlh status` | Show the panel's address and state |
| `ctrlh start` | Start the panel |
| `ctrlh stop` | Stop the panel |
| `ctrlh restart` | Restart the panel |
| `ctrlh logs [lines]` | Follow the log, `Ctrl+C` to leave |
| `ctrlh update [branch]` | Update the panel and the `ctrlh` command |
| `ctrlh install [branch]` | Install the panel and print its setup link |
| `ctrlh setup` | Show the setup link again |
| `ctrlh env` | Edit the settings file, then restart if you want |
| `ctrlh ssl` | Turn HTTPS on or off and choose its certificate |
| `ctrlh ssl off` | Turn HTTPS off, for example when it does not open |
| `ctrlh allow` | Choose who can reach the panel and edit the IP ranges |
| `ctrlh allow edit` | Change the IP ranges in use |
| `ctrlh allow-all` | Let every IP address reach the panel again |
| `ctrlh cache redis` or `memory` | Choose where the panel keeps Hetzner's answers |
| `ctrlh dir` | Print the panel's folder |
| `ctrlh script-update` | Update only the `ctrlh` command, not the panel |
| `ctrlh uninstall` | Delete the panel, its data and the `ctrlh` command |
| `ctrlh help` | Show every command |

Run them as root or with `sudo`. The branch is `master` unless you name one. In
scripts, add `-y` to skip questions.

`ctrlh update` goes back to the previous build if the new one does not start.
Panels installed before live in `/opt/erfjab/hector`; the update moves them to `/opt/controlh`.

## Cache

The panel keeps Hetzner's answers for a short time, so pages open quickly. `ctrlh` runs a
small Redis for this. It has no network port, only a socket that root can open, uses at most
64 MB and writes nothing to disk. Without Redis the panel uses its own memory.
**Settings → Cache** shows what is stored and clears it.

## Move from Hector

ControlH takes over a Hector panel in place. The port, settings and login stay
the same. Don't run `ctrlh install` or `ctrlh uninstall` for this.

1. Install the `ctrlh` command. This does not change your panel yet. Leave the
   menu with `q`.

   ```sh
   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/ControlH/master/install.sh)"
   ```

2. Back up the panel. The copy contains your tokens and password.

   ```sh
   sudo cp -a "$(sudo ctrlh dir)" /root/controlh-backup
   ```

3. Update.

   ```sh
   sudo ctrlh update
   ```

The `HCLOUD_TOKEN` in your settings file becomes a project named **Default**.
While that line stays there, deleting every project brings **Default** back on
the next restart. The earlier commands `ctld` and `hector` keep working and run `ctrlh`.

**Several panels on one server:** put the panel's name after the command, for
example `sudo ctrlh update mypanel`. You can also add all your projects to one
panel and remove the others with `sudo ctrlh uninstall <name>`.

**To go back**, put the backed-up program in place:

```sh
sudo ctrlh stop
sudo cp -a /root/controlh-backup/hector "$(sudo ctrlh dir)/hector"
sudo ctrlh start
```

The older program reads only `HCLOUD_TOKEN`, not the projects you added in the
panel.

## Settings and data

Everything is in the folder that `ctrlh dir` prints:

| File | What it holds |
| --- | --- |
| `.env` | Port, bind address and proxy. The file explains every setting. |
| `data/accounts.json` | Projects and their API tokens, readable by root only |
| `data/users.json` | Admins with limited access and all passkeys |
| `data/tls/` | HTTPS settings, certificate and private key |
| `data/ip-ranges/*.txt` | IP ranges of each CDN, one per line. Change them with `ctrlh allow edit`. |
| `data/admin.json` | Your username and a hash of your password |

**Lost password:** run `sudo ctrlh env`, set `ADMIN_PASSWORD` and restart. Then
sign in as `ADMIN_USERNAME` with that password. Under Settings → Account you can then
move this login into the panel, which removes it from the settings file.

## Build from source

You need Go 1.26+ and Node 20.19+ or 22.12+.

```sh
cd frontend && npm ci && cd ..
make release
```
