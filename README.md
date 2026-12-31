# ControlH

A web panel for the **Hetzner Cloud API**. Add one API token per Hetzner
project, open a project and manage its servers and Floating IPs, like in the
Hetzner console. It is one Go binary with the web app inside and no database.

Already running Hector? [Switch in place](#switch-from-hector) and keep your
settings.

## Install

You need a Debian or Ubuntu server with systemd, on amd64, arm64, armv7 or
armv6. Run this on it:

```sh
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/ControlH/master/install.sh)"
```

It installs the `hector` command and opens its menu. The command keeps the name
of the original project, so servers that already run Hector can switch in place.

1. Choose **Install the panel**.
2. Open the setup link it prints. The link works once.
3. Choose a username and password.
4. Add your first project: a name and its API token. Create the token in the
   Hetzner console under **Security → API tokens**, with read and write access.

There is no file to edit. If you lose the link before using it, run
`sudo hector setup` to see it again.

The panel uses plain HTTP. Before you use it over the internet, put it behind a
reverse proxy with HTTPS, such as Caddy or nginx. The setup link then works with
your own domain in place of the IP address and port.

## The menu

```sh
sudo hector
```

Move with the arrow keys, choose with Enter, go back with `q`. The menu shows
the panel's address and state, and next to each choice the command that does the
same thing.

## Commands

Every command also works without the menu. Run them as root or with `sudo`.

| Command | What it does |
| --- | --- |
| `hector` | Open the menu |
| `hector status` | Show the panel's address and state |
| `hector start` | Start the panel |
| `hector stop` | Stop the panel |
| `hector restart` | Restart the panel |
| `hector logs [lines]` | Follow the log, `Ctrl+C` to leave |
| `hector update [branch]` | Update the panel and the `hector` command |
| `hector install [branch]` | Install the panel and print its setup link |
| `hector setup` | Show the setup link again |
| `hector env` | Edit the settings file, then restart if you want |
| `hector dir` | Print the panel's folder |
| `hector uninstall` | Delete the panel, its data and the `hector` command |
| `hector help` | Show every command |

The branch is `master` unless you name one. In scripts, add `-y` to skip
questions, for example `hector uninstall -y`.

### What changed from the older commands

- One panel per server. Add projects in the panel instead of installing more
  panels, so commands no longer need a name and `update-all` is gone.
- `install` no longer opens `.env`. It picks a free port and prints a setup link.
- `install`, `update`, `start` and `restart` wait until the panel answers, then
  return. They no longer stay in the log; use `hector logs` for that.
- `update` downloads first, and goes back to the previous build if the new one
  does not start. A stopped panel is updated and stays stopped.
- `update` also updates the `hector` command, so `script-update` is not needed.
- `uninstall` removes everything at once: panel, data, service and the `hector`
  command. It replaces `remove` and `script-remove`, and is the only command that
  asks for confirmation.

Older forms such as `hector update mypanel master` still work.

## Switch from Hector

Your panel keeps its folder, service name, port, `.env` and login. Don't run
`hector install` or `hector uninstall` for this.

1. Back up the panel. The copy contains your tokens and password.

   ```sh
   sudo cp -a /opt/erfjab/hector /opt/erfjab/hector-backup
   ```

2. Install the new `hector` command. This also opens the menu.

   ```sh
   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/s7net/ControlH/master/install.sh)"
   ```

3. In the menu choose **Update to the latest version**, or run `sudo hector update`.

If you had several panels on this server, `hector` asks which one you mean. You
can move their projects into one panel and remove the others:
`sudo hector uninstall <name>`.

The `HCLOUD_TOKEN` in your `.env` becomes a project named **Default**. While that
line stays in `.env`, deleting every project brings **Default** back on the next
restart.

**To go back**, put the backed-up program in place (`mypanel` is an example, see
`hector dir`):

```sh
sudo hector stop
sudo cp -a /opt/erfjab/hector-backup/mypanel/hector /opt/erfjab/hector/mypanel/hector
sudo hector start
```

The older version reads only `HCLOUD_TOKEN` from `.env`, not the projects you
added in the panel.

## Settings

Everything lives in the folder that `hector dir` prints:

| File | What it holds |
| --- | --- |
| `.env` | Port, bind address, proxy. Every setting is explained in the file. |
| `data/accounts.json` | Projects and their API tokens, readable by root only |
| `data/admin.json` | Your username and a hash of your password |

**Lost password:** run `hector env`, set `ADMIN_PASSWORD` and restart. You can
then sign in as `ADMIN_USERNAME` with it. To create a new login with a setup link
instead, leave `ADMIN_PASSWORD` empty, delete `data/admin.json`, run
`hector restart` and then `hector setup`. Your projects stay.

## Uninstall

```sh
sudo hector uninstall
```

It shows what will be deleted and asks once. Your servers at Hetzner are not
touched. A backup you made yourself stays where it is.

## Build from source

You need Go 1.26+ and Node 20.19+ or 22.12+.

```sh
cd frontend && npm ci && cd ..
make release
```
