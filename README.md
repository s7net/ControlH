https://github.com/user-attachments/assets/5b54b18a-e1ad-436f-83ea-656eb4f524be

# HectorPRO

A fork of [ErfJabs/Hector](https://github.com/ErfJabs/Hector) that adds several
Hetzner projects and Floating IPs. Already using Hector?
[Switch in place](#switch-from-the-original-hector) and keep your settings.

A single-admin web panel for the **Hetzner Cloud API**. One Go binary
(Fiber v2) serves both the API and an embedded React app — there is no
database. Server data comes live from `api.hetzner.cloud`, optionally through a
SOCKS5 or HTTP proxy; project tokens are kept in a local JSON file.

## Features

- several Hetzner projects in one panel, one API token each, like the Hetzner
  console: open a project to see its servers and Floating IPs
- Floating IPs: create, assign, rDNS, protection, delete
- fleet list + server detail (status, IPs, specs, traffic)
- power actions, rebuild, rescue, ISO / snapshot management
- rescale with background jobs and progress
- metrics charts (CPU, disk, network)
- SSH key selection when creating a server
- pricing / catalog helpers for picking a server
- single admin login (JWT session), dark "Red Grid" UI, mobile + desktop

## Requirements

Server: Linux with systemd and `apt` (Debian or Ubuntu), on amd64, arm64, armv7
or armv6.

Only to build from source: Go 1.26+ and Node 20.19+ or 22.12+.

## Switch from the original Hector

Already running [ErfJabs/Hector](https://github.com/ErfJabs/Hector)? Replace it
in place, as **root**. The folder, service name, port, `.env` and login all
stay the same. Do not run `hector install` or `hector remove`.

1. Back up the instances (the copy contains your tokens and password):

   ```sh
   cp -a /opt/erfjab/hector /opt/erfjab/hector-backup
   ```

2. Replace the `hector` command with this version. The old command's own
   `script-update` would fetch the original again, so use the full line:

   ```sh
   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/HectorPRO/master/install.sh)" @ script-install
   ```

3. Find your instance name, then update it (`mypanel` is an example):

   ```sh
   hector list
   hector update mypanel master
   ```

   For every running instance at once: `hector update-all master`.

On first start the `HCLOUD_TOKEN` from your `.env` is imported as a project
named **Default**. Add more with **Projects → New project**. They are stored
in `data/accounts.json` inside the instance folder and survive updates.

While `HCLOUD_TOKEN` stays in `.env`, deleting every project in the panel brings
**Default** back on the next restart. Remove the line once you no longer need to
go back.

**Go back to the original** (needs `HCLOUD_TOKEN` in `.env`; projects added in
the panel are not used by it):

```sh
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/ErfJabs/Hector/master/install.sh)" @ script-install
hector update mypanel master
```

## Install & use

The panel is installed and managed with the `hector` helper script. Run the
commands below on your Linux server as **root** (or with `sudo`). Binaries
come from GitHub releases, so nothing has to be built on the server. The
examples use the name `mypanel` — pick any name you like.

<details>
<summary><b>1 · Install the script</b> — one time per server</summary>

```sh
sudo bash -c "$(curl -sL https://raw.githubusercontent.com/s7net/HectorPRO/master/install.sh)" @ script-install
```

Downloads the `hector` command to `/usr/local/bin`. From then on you can type
`hector …` anywhere. Run the same command again anytime to update the script.
</details>

<details>
<summary><b>2 · Install the panel</b> — create an instance</summary>

```sh
hector install mypanel master
```

This will:

1. create `/opt/erfjab/hector/mypanel`,
2. download the newest build for your server's CPU,
3. create a fresh `.env` and open it in **nano** — set an
   `ADMIN_PASSWORD`, then save with `Ctrl+O`, `Enter`
   and close with `Ctrl+X`,
4. create a systemd service, start the panel and show the live log.

Then open the panel, sign in and add your Hetzner API token with
**Projects → New project** (create one in the Hetzner console → Security → API tokens, with read + write).

Repeat with another name (`hector install panel-b master`) to run more
instances on the same server — give each one its own `API_PORT` in its `.env`.
</details>

<details>
<summary><b>Start it</b></summary>

```sh
hector start mypanel
```
</details>

<details>
<summary><b>Stop it</b></summary>

```sh
hector stop mypanel
```
</details>

<details>
<summary><b>Restart it</b></summary>

```sh
hector restart mypanel
```
</details>

<details>
<summary><b>Is it running?</b></summary>

```sh
hector status mypanel
```
</details>

<details>
<summary><b>Read the logs</b></summary>

```sh
hector logs mypanel
```

Shows the last 20 lines and keeps following them. For more history first:
`hector logs mypanel 200`.
</details>

<details>
<summary><b>Update it</b> — newest build of the branch</summary>

```sh
hector update mypanel master
```

Downloads the newest binary of that branch and swaps it in — your `.env` and
settings stay as they are, and the service restarts on its own.
</details>

<details>
<summary><b>Update everything</b> — all instances at once</summary>

```sh
hector update-all master
```

Stopped instances are skipped.
</details>

<details>
<summary><b>List all instances</b></summary>

```sh
hector list
```
</details>

<details>
<summary><b>Find an instance folder</b></summary>

```sh
hector dir mypanel
```
</details>

<details>
<summary><b>Edit an instance .env</b></summary>

```sh
hector env mypanel
```

Opens the file in nano and asks if you want to restart the panel so the
changes apply.
</details>

<details>
<summary><b>Delete an instance</b> — permanently</summary>

```sh
hector remove mypanel
```

Stops and disables the service and deletes `/opt/erfjab/hector/mypanel`
including its `.env` and saved projects. This cannot be undone.
</details>

<details>
<summary><b>Uninstall the script itself</b></summary>

```sh
hector script-remove
```

Removes the `hector` command. Instances are untouched — delete them with
`hector remove <name>` first.
</details>

<details>
<summary><b>All commands at a glance</b></summary>

```sh
hector help
```
</details>

## Community

Telegram channel of the original author: [@erfjabs](https://t.me/erfjabs)

