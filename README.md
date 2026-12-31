<img src="frontend/public/logo.svg" alt="" width="64">

# ControlH

A fork of [ErfJabs/Hector](https://github.com/ErfJabs/Hector).

ControlH is a web panel for your Hetzner Cloud servers. Add one API token per
Hetzner project, open a project and manage everything in it from your browser or
phone. It is a single program with no database, and one command, `ctld`, installs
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
- **Passkeys:** sign in with a fingerprint, face or device PIN.
- **Proxy:** send Hetzner requests through a proxy, for the whole panel or for one
  project.
- **Look:** dark and light themes, on desktop and mobile.

## Install

You need a Debian or Ubuntu server with systemd, on amd64, arm64, armv7 or
armv6. Run this on it:

```sh
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/ControlH/master/install.sh)"
```

It installs the `ctld` command and opens its menu.

1. Choose **Install the panel**.
2. Open the setup link it prints. The link works once.
3. Choose a username and password.
4. Add your first project: a name and its API token. Create the token in the
   Hetzner console under **Security → API tokens**, with read and write access.

There is no file to edit. If you lose the link before using it, run
`sudo ctld setup` to see it again.

The panel uses plain HTTP. Before you use it over the internet, put it behind a
reverse proxy with HTTPS, such as Caddy or nginx. The setup link then works with
your own domain in place of the IP address and port.

## Admins, passkeys and Object Storage

- Open the key icon at the top to add admins and passkeys. Only the first
  account, the owner, can add projects, admins and S3 keys.
- Passkeys need HTTPS and a domain name. Browsers do not offer them on a plain
  HTTP address.
- Object Storage needs its own keys. In the Hetzner console, open the project,
  then **Security → S3 Credentials**, and paste the pair into the panel's
  **Object Storage** page. Uploads are limited to 5 GB per file.
- `/up` answers `Online` while the panel is running, for uptime monitors.

## The ctld command

Run `sudo ctld` to open the menu. Move with the arrow keys, choose with Enter,
leave with `q`. Next to each choice, the menu shows the command that does the
same thing:

| Command | What it does |
| --- | --- |
| `ctld` | Open the menu |
| `ctld status` | Show the panel's address and state |
| `ctld start` | Start the panel |
| `ctld stop` | Stop the panel |
| `ctld restart` | Restart the panel |
| `ctld logs [lines]` | Follow the log, `Ctrl+C` to leave |
| `ctld update [branch]` | Update the panel and the `ctld` command |
| `ctld install [branch]` | Install the panel and print its setup link |
| `ctld setup` | Show the setup link again |
| `ctld env` | Edit the settings file, then restart if you want |
| `ctld dir` | Print the panel's folder |
| `ctld uninstall` | Delete the panel, its data and the `ctld` command |
| `ctld help` | Show every command |

Run them as root or with `sudo`. The branch is `master` unless you name one. In
scripts, add `-y` to skip questions.

`ctld update` goes back to the previous build if the new one does not start.

## Move from Hector

ControlH takes over a Hector panel in place. The port, settings and login stay
the same. Don't run `ctld install` or `ctld uninstall` for this.

1. Install the `ctld` command. This does not change your panel yet. Leave the
   menu with `q`.

   ```sh
   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/ControlH/master/install.sh)"
   ```

2. Back up the panel. The copy contains your tokens and password.

   ```sh
   sudo cp -a "$(sudo ctld dir)" /root/controlh-backup
   ```

3. Update.

   ```sh
   sudo ctld update
   ```

The `HCLOUD_TOKEN` in your settings file becomes a project named **Default**.
While that line stays there, deleting every project brings **Default** back on
the next restart. The old `hector` command keeps working and runs `ctld`.

**Several panels on one server:** put the panel's name after the command, for
example `sudo ctld update mypanel`. You can also add all your projects to one
panel and remove the others with `sudo ctld uninstall <name>`.

**To go back**, put the backed-up program in place:

```sh
sudo ctld stop
sudo cp -a /root/controlh-backup/hector "$(sudo ctld dir)/hector"
sudo ctld start
```

The older program reads only `HCLOUD_TOKEN`, not the projects you added in the
panel.

## Settings and data

Everything is in the folder that `ctld dir` prints:

| File | What it holds |
| --- | --- |
| `.env` | Port, bind address and proxy. The file explains every setting. |
| `data/accounts.json` | Projects and their API tokens, readable by root only |
| `data/admin.json` | Your username and a hash of your password |

**Lost password:** run `sudo ctld env`, set `ADMIN_PASSWORD` and restart. Then
sign in as `ADMIN_USERNAME` with that password.

## Build from source

You need Go 1.26+ and Node 20.19+ or 22.12+.

```sh
cd frontend && npm ci && cd ..
make release
```
