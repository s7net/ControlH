#!/bin/bash
# ctrlh: installs and runs ControlH. Run it without arguments for the menu.

USERNAME="s7net"
REPO_NAME="ControlH"
COMMAND="ctrlh"
# Folder, service and binary names match the original Hector on purpose, so
# this script takes over panels that are already installed.
SCRIPT_NAME="hector"
# Branch used when a command names none. Override for testing: CTRLH_BRANCH=dev
DEFAULT_BRANCH="${CTRLH_BRANCH:-master}"
INSTALL_BASE_DIR="/opt/controlh"
# Where panels were before; `ctrlh update` moves them.
OLD_BASE_DIR="/opt/erfjab/${SCRIPT_NAME}"
[[ ! -e "$INSTALL_BASE_DIR" && -d "$OLD_BASE_DIR" ]] && INSTALL_BASE_DIR="$OLD_BASE_DIR"
SERVICE_DIR="/etc/systemd/system"
SCRIPT_PATH="/usr/local/bin/${COMMAND}"
OLD_SCRIPT_PATHS=(/usr/local/bin/ctld /usr/local/bin/hector) # the command's earlier names
RAW_URL="https://raw.githubusercontent.com/${USERNAME}/${REPO_NAME}"
RELEASE_URL="https://github.com/${USERNAME}/${REPO_NAME}/releases/download"
# Folder of a new install. Older ones could have any name, and several of them.
NEW_INSTANCE="panel"
ASSUME_YES=""

### Output
if [[ -t 1 && -z "$NO_COLOR" ]]; then
    RED=$'\e[38;5;203m' GREEN=$'\e[38;5;114m' YELLOW=$'\e[38;5;221m' DIM=$'\e[2m' BOLD=$'\e[1m' NC=$'\e[0m'
else
    RED="" GREEN="" YELLOW="" DIM="" BOLD="" NC=""
fi
success() { echo "  ${GREEN}✓${NC} $1"; }
warn() { echo "  ${YELLOW}!${NC} $1"; }
error() { echo "  ${RED}✗ $1${NC}" >&2; [[ -n "$2" ]] && echo "    $2" >&2; exit 1; }

interactive() { [[ -t 0 && -t 1 ]]; }

# step "Label" command...: runs the command behind a spinner. Its output is
# shown only when it fails.
step() {
    local label="$1" out rc i=0 frames='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
    shift
    out=$(mktemp) || error "Could not create a temporary file"
    if interactive; then
        "$@" > "$out" 2>&1 &
        local pid=$!
        while kill -0 "$pid" 2>/dev/null; do
            printf '\r  %s%s%s %s' "$RED" "${frames:i++%10:1}" "$NC" "$label"
            sleep 0.1
        done
        wait "$pid"; rc=$?
        printf '\r\e[K'
    else
        "$@" > "$out" 2>&1; rc=$?
    fi
    if (( rc == 0 )); then
        success "$label"
    else
        echo "  ${RED}✗ $label${NC}" >&2
        sed 's/^/    /' "$out" >&2
    fi
    rm -f "$out"
    return "$rc"
}

confirm() {
    local answer
    [[ -n "$ASSUME_YES" ]] && return 0
    read -rp "  $1 [y/N] " answer
    [[ "$answer" =~ ^[Yy]$ ]]
}

# pick "Question" "value|label|note"...: arrow-key list, answer in $PICKED.
pick() {
    local question="$1" key rest i current=0 cols entry value label note
    shift
    local entries=("$@")
    PICKED=""
    interactive || error "This needs a terminal" "Name the command instead, see: $COMMAND help"
    cols=$(tput cols 2>/dev/null || echo 80)
    echo "  ${BOLD}$question${NC}"
    echo
    printf '\e[?25l'
    trap 'printf "\e[?25h\n"; exit 130' INT TERM
    while true; do
        for i in "${!entries[@]}"; do
            IFS='|' read -r value label note <<< "${entries[i]}"
            (( cols < 72 )) && note=""
            if (( i == current )); then
                printf '\r\e[K  %s›%s %s%-34s%s %s%s%s\n' "$RED" "$NC" "$BOLD" "$label" "$NC" "$DIM" "$note" "$NC"
            else
                printf '\r\e[K    %-34s %s%s%s\n' "$label" "$DIM" "$note" "$NC"
            fi
        done
        printf '\n\r\e[K  %s↑↓ move   enter select   q quit%s' "$DIM" "$NC"
        IFS= read -rsn1 key || key=q
        if [[ "$key" == $'\e' ]]; then
            rest=""
            read -rsn2 -t 0.1 rest
            key="esc$rest"
        fi
        case "$key" in
            'esc[A'|escOA|k) current=$(( (current + ${#entries[@]} - 1) % ${#entries[@]} )) ;;
            'esc[B'|escOB|j) current=$(( (current + 1) % ${#entries[@]} )) ;;
            '') entry="${entries[current]}"; PICKED="${entry%%|*}"; break ;;
            q|esc) break ;;
        esac
        printf '\e[%dA' $(( ${#entries[@]} + 1 ))
    done
    printf '\r\e[K\e[?25h\n'
    trap - INT TERM
}

### Instances
valid_name() { [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; }
instance_dir() { echo "$INSTALL_BASE_DIR/$1"; }
service() { echo "${SCRIPT_NAME}_$1"; }
is_running() { systemctl is-active --quiet "$(service "$1")" 2>/dev/null; }
setup_pending() { [[ -s "$(instance_dir "$1")/data/setup-token" ]]; }

instances() {
    local dir
    for dir in "${1:-$INSTALL_BASE_DIR}"/*/; do
        [[ -d "$dir" ]] && basename "$dir"
    done
}

env_value() {
    sed -n "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*//p" "$(instance_dir "$1")/.env" 2>/dev/null | tail -n1 | tr -d "\"' \r"
}
panel_port() { local port; port=$(env_value "$1" API_PORT); echo "${port:-8787}"; }

https_on() { [[ -s "$(instance_dir "$1")/data/tls/tls.json" ]]; }

# https_value NAME domain|port
https_value() { sed -n "s/.*\"$2\":\"\{0,1\}\([^\",}]*\).*/\1/p" "$(instance_dir "$1")/data/tls/tls.json" 2>/dev/null; }

panel_url() {
    local host domain port
    host=$(env_value "$1" API_HOST)
    if [[ -z "$host" || "$host" == "0.0.0.0" ]]; then
        host=$(hostname -I 2>/dev/null | awk '{print $1}')
    fi
    if https_on "$1"; then
        domain=$(https_value "$1" domain)
        port=$(https_value "$1" port)
        [[ "$port" == 443 ]] && port=""
        echo "https://${domain:-${host:-SERVER_IP}}${port:+:$port}"
        return
    fi
    echo "http://${host:-SERVER_IP}:$(panel_port "$1")"
}

# Sets $NAME to the installed panel. The original Hector allowed several on one
# server; then it is the one named on the command line, or one picked here.
resolve_instance() {
    local all=() name entries=()
    [[ -n "$NAME" ]] && return
    while IFS= read -r name; do all+=("$name"); done < <(instances)
    case ${#all[@]} in
        0) error "ControlH is not installed yet" "Install it: $COMMAND install" ;;
        1) NAME="${all[0]}" ;;
        *)
            interactive || error "This server has several older panels, name one: ${all[*]}"
            for name in "${all[@]}"; do entries+=("$name|$name|$(panel_url "$name")"); done
            pick "Which panel?" "${entries[@]}"
            [[ -n "$PICKED" ]] || exit 0
            NAME="$PICKED"
            ;;
    esac
}

### Building blocks
ensure_dependencies() {
    local missing=() pair
    for pair in curl:curl openssl:openssl iproute2:ss; do
        command -v "${pair#*:}" > /dev/null || missing+=("${pair%%:*}")
    done
    (( ${#missing[@]} == 0 )) && return
    install_packages() { apt-get update -qq && apt-get install -y "${missing[@]}"; }
    step "Installing ${missing[*]}" install_packages || error "Could not install: ${missing[*]}"
}

detect_arch() {
    case "$(uname -m)" in
        x86_64)  echo "amd64" ;;
        aarch64) echo "arm64" ;;
        armv7l)  echo "armv7" ;;
        armv6l)  echo "armv6" ;;
        *) return 1 ;;
    esac
}

# Leaves the new binary next to the old one, so a failed download changes nothing.
download_binary() {
    local dir arch
    dir=$(instance_dir "$1")
    arch=$(detect_arch) || { echo "Unsupported CPU: $(uname -m)"; return 1; }
    curl -fsSL -o "$dir/$SCRIPT_NAME.new" "$RELEASE_URL/$2-latest/${SCRIPT_NAME}-linux-${arch}" \
        && chmod +x "$dir/$SCRIPT_NAME.new" && return
    rm -f "$dir/$SCRIPT_NAME.new"
    echo "No download for branch '$2' ($arch)."
    return 1
}

free_port() {
    local port=8787
    while ss -ltnH | grep -qE ":$port[[:space:]]" || grep -qsE "^API_PORT=$port\$" "$INSTALL_BASE_DIR"/*/.env; do
        port=$((port + 1))
    done
    echo "$port"
}

create_env() {
    local env_file port
    env_file="$(instance_dir "$1")/.env"
    port=$(free_port)
    curl -fsSL -o "$env_file" "$RAW_URL/$2/.env.example" || return 1
    chmod 600 "$env_file"
    sed -i "s|^API_PORT=.*|API_PORT=$port|; s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|" "$env_file"
}

create_service() {
    local dir
    dir=$(instance_dir "$1")
    cat > "$SERVICE_DIR/$(service "$1").service" <<EOF
[Unit]
Description=$SCRIPT_NAME Service (Instance: $1)
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=$dir
ExecStart=$dir/$SCRIPT_NAME
Restart=always
RestartSec=3
TimeoutStopSec=3
KillMode=control-group
KillSignal=SIGKILL
StandardOutput=append:$dir/$1.log
StandardError=append:$dir/$1.log

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload && systemctl enable "$(service "$1")"
}

panel_answers() {
    local host
    if https_on "$1"; then
        https_answers "$(https_value "$1" domain)" "$(https_value "$1" port)"
        return
    fi
    host=$(env_value "$1" API_HOST)
    [[ -z "$host" || "$host" == "0.0.0.0" ]] && host=127.0.0.1
    curl -fs -m 2 -o /dev/null "http://$host:$(panel_port "$1")/api/health"
}

# Restarts the panel and waits until it answers.
start_healthy() {
    local _
    # systemd refuses a sixth start within 10 seconds, this clears its count
    systemctl reset-failed "$(service "$1")" 2>/dev/null
    systemctl restart "$(service "$1")" || return 1
    # at boot the panel first checks Hetzner and the proxy, up to 22 s when they are slow
    for _ in {1..60}; do
        panel_answers "$1" && is_running "$1" && return
        sleep 0.5
    done
    echo "The panel did not answer. Last log lines:"
    tail -n 8 "$(instance_dir "$1")/$1.log"
    return 1
}

# Moves every panel from the old folder to the new one.
move_folder() {
    local to="/opt/controlh" name running=() moved=1
    [[ "$INSTALL_BASE_DIR" == "$OLD_BASE_DIR" && ! -L "$OLD_BASE_DIR" ]] || return 0
    while IFS= read -r name; do
        is_running "$name" && running+=("$name")
    done < <(instances)
    trap '' INT HUP # the panels are stopped meanwhile and must come back
    for name in "${running[@]}"; do systemctl stop "$(service "$name")"; done
    if step "Moving the panel to $to" mv -T "$OLD_BASE_DIR" "$to"; then
        while IFS= read -r name; do
            sed -i "s|$OLD_BASE_DIR/|$to/|g" "$SERVICE_DIR/$(service "$name").service" "$to/$name/.env"
        done < <(instances "$to")
        INSTALL_BASE_DIR="$to"
        systemctl daemon-reload
        rmdir "${OLD_BASE_DIR%/*}" 2>/dev/null
    else
        moved=""
    fi
    for name in "${running[@]}"; do
        step "Starting the panel" start_healthy "$name" || warn "The panel did not start. Read more: $COMMAND logs"
    done
    trap - INT HUP
    [[ -n "$moved" ]] || warn "The panel stays in $OLD_BASE_DIR"
}

### Cache
# A Redis of its own per panel, reachable only through a socket that root can
# open. It keeps nothing on disk.
cache_service() { echo "$(service "$1")_redis"; }
cache_socket() { echo "/run/$(cache_service "$1")/redis.sock"; }
cache_on() { [[ "$(env_value "$1" REDIS_SOCKET)" == /* ]]; }

set_env() {
    local env_file
    env_file="$(instance_dir "$1")/.env"
    sed -i "/^[[:space:]]*$2[[:space:]]*=/d; \$a\\" "$env_file" && echo "$2=$3" >> "$env_file"
}

install_redis() {
    command -v redis-server > /dev/null && return
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y redis-server || return 1
    systemctl disable --now redis-server # the package's own, on a TCP port
    command -v redis-server > /dev/null
}

start_cache() {
    local unit _
    unit=$(cache_service "$1")
    cat > "$SERVICE_DIR/$unit.service" <<EOF
[Unit]
Description=Redis cache of ControlH ($1)
Before=$(service "$1").service

[Service]
ExecStart=$(command -v redis-server) --port 0 --unixsocket $(cache_socket "$1") --unixsocketperm 700 --save "" --appendonly no --maxmemory 64mb --maxmemory-policy allkeys-lru
DynamicUser=yes
RuntimeDirectory=$unit
RuntimeDirectoryMode=0700
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload && systemctl enable "$unit" && systemctl restart "$unit" || return 1
    for _ in {1..50}; do
        [[ -S "$(cache_socket "$1")" ]] && return
        sleep 0.1
    done
    journalctl -u "$unit" -n 8 --no-pager
    return 1
}

# The panel works without Redis, so a failure is only a warning.
enable_cache() {
    if step "Installing Redis" install_redis && step "Starting the cache" start_cache "$1"; then
        set_env "$1" REDIS_SOCKET "$(cache_socket "$1")"
        return
    fi
    warn "The panel keeps its cache in memory. Try again: $COMMAND cache redis"
    return 1
}

remove_cache() {
    local unit
    unit="$(cache_service "${1:?}").service"
    systemctl disable --now "$unit" > /dev/null 2>&1
    rm -f "${SERVICE_DIR:?}/${unit:?}"
}

cmd_cache() {
    local where="$1" now=memory
    resolve_instance
    cache_on "$NAME" && now=redis
    if [[ -z "$where" ]]; then
        pick "Where does the cache live? Now: $now" "redis|Redis|fast, survives a restart of the panel" "memory|The panel's memory|nothing else to run"
        [[ -n "$PICKED" ]] || return 0
        where="$PICKED"
    fi
    case "$where" in
        redis) enable_cache "$NAME" || exit 1 ;;
        memory) set_env "$NAME" REDIS_SOCKET off; remove_cache "$NAME" ;;
        *) error "There is no choice '$where'" "Use redis or memory" ;;
    esac
    is_running "$NAME" && cmd_start
    success "The cache is in: $where"
}

### Commands
cmd_install() {
    local name="$NEW_INSTANCE" branch="${1:-$DEFAULT_BRANCH}" dir
    [[ -z "$(instances)" ]] || error "ControlH is already installed" "Update it: $COMMAND update"
    dir=$(instance_dir "$name")
    ensure_dependencies
    mkdir -p "$dir" || error "Could not create $dir"
    if ! { step "Downloading the panel" download_binary "$name" "$branch" \
        && mv -f "$dir/$SCRIPT_NAME.new" "$dir/$SCRIPT_NAME" \
        && step "Writing the settings" create_env "$name" "$branch"; }; then
        rm -rf "$dir" # created above in this run
        error "Nothing was installed"
    fi
    step "Creating the service" create_service "$name" || error "The service could not be created"
    enable_cache "$name"
    step "Starting the panel" start_healthy "$name" || error "The panel is installed but did not start" "Read more: $COMMAND logs"
    cmd_setup
}

cmd_setup() {
    local token
    resolve_instance
    is_running "$NAME" || error "The panel is stopped" "Start it: $COMMAND start"
    # shortcut: assumes the default ACCOUNTS_FILE folder (data/), read it from .env if people move it
    token=$(cat "$(instance_dir "$NAME")/data/setup-token" 2>/dev/null)
    if [[ -z "$token" ]]; then
        success "The panel is already set up: $(panel_url "$NAME")"
        return
    fi
    echo
    echo "  ${BOLD}Open this link to create your login and first project:${NC}"
    echo
    echo "  ${GREEN}$(panel_url "$NAME")/setup#$token${NC}"
    echo
    echo "  ${DIM}It works once. Anyone with the link can claim the panel, so don't share it.${NC}"
    echo "  ${DIM}Show it again: $COMMAND setup${NC}"
    echo
}

cmd_update() {
    local branch="${1:-$DEFAULT_BRANCH}" dir cached=""
    resolve_instance
    # The new command does the rest, so one update brings everything. The
    # subshell: the panel can be updated even if this fails.
    if [[ -z "$CTRLH_UPDATED" ]] && ( cmd_script_install "$branch" ); then
        CTRLH_UPDATED=1 exec "$SCRIPT_PATH" update "$NAME" "$branch"
    fi
    move_folder
    dir=$(instance_dir "$NAME")
    step "Downloading the latest $branch build" download_binary "$NAME" "$branch" || error "The panel was not changed"
    [[ -n "$(env_value "$NAME" REDIS_SOCKET)" ]] || { enable_cache "$NAME" && cached=1; }
    if cmp -s "$dir/$SCRIPT_NAME.new" "$dir/$SCRIPT_NAME"; then
        rm -f "$dir/$SCRIPT_NAME.new"
        [[ -n "$cached" ]] && is_running "$NAME" && cmd_start
        success "The panel already has the latest build"
        return
    fi
    if [[ -f "$dir/$SCRIPT_NAME" ]]; then
        cp -p "$dir/$SCRIPT_NAME" "$dir/$SCRIPT_NAME.old" || error "Could not keep the old build, the panel was not changed"
    fi
    mv -f "$dir/$SCRIPT_NAME.new" "$dir/$SCRIPT_NAME" || error "Could not replace the build"
    if ! is_running "$NAME"; then
        success "The panel is updated and still stopped"
        return
    fi
    if step "Restarting the panel" start_healthy "$NAME"; then
        success "The panel is updated: $(panel_url "$NAME")"
        setup_pending "$NAME" && cmd_setup
        return 0
    fi
    [[ -f "$dir/$SCRIPT_NAME.old" ]] || error "The panel did not start"
    mv -f "$dir/$SCRIPT_NAME.old" "$dir/$SCRIPT_NAME"
    step "Going back to the previous build" start_healthy "$NAME"
    error "The new build did not start"
}

cmd_status() {
    local name state found=""
    while IFS= read -r name; do
        found=1
        state="${RED}○${NC} stopped"
        is_running "$name" && state="${GREEN}●${NC} running"
        setup_pending "$name" && state="${YELLOW}●${NC} waiting for setup"
        echo "  $state   $(panel_url "$name")   ${DIM}$(instance_dir "$name")${NC}"
    done < <(instances)
    [[ -n "$found" ]] || warn "ControlH is not installed yet. Install it: $COMMAND install"
}

cmd_start() {
    resolve_instance
    step "Starting the panel" start_healthy "$NAME" || error "The panel did not start" "Read more: $COMMAND logs"
}

cmd_stop() {
    resolve_instance
    step "Stopping the panel" systemctl stop "$(service "$NAME")" || error "The panel could not be stopped"
}

cmd_logs() {
    local lines="${1:-20}"
    [[ "$lines" =~ ^[0-9]+$ ]] || error "The number of lines must be a number"
    resolve_instance
    echo "  ${DIM}Ctrl+C to leave${NC}"
    tail -n "$lines" -f "$(instance_dir "$NAME")/$NAME.log"
}

# Runs one of the panel program's own commands, see cli.go.
panel_run() {
    local dir
    dir=$(instance_dir "$NAME")
    # an older build would ignore the command and start a second panel
    grep -aq "usage: hector https|allow|ranges" "$dir/$SCRIPT_NAME" || { echo "This panel is too old for that. Update it first: $COMMAND update"; return 1; }
    ( cd "$dir" && "./$SCRIPT_NAME" "$@" )
}

# ask "Question" "default": the answer is in $ANSWER.
ask() {
    interactive || error "Missing: $1" "See: $COMMAND help"
    read -erp "  $1${2:+ [$2]}: " ANSWER
    ANSWER="${ANSWER:-$2}"
}

edit_file() {
    local editor="${EDITOR:-nano}"
    interactive || error "This opens an editor and needs a terminal" "Name a file instead, see: $COMMAND help"
    command -v "${editor%% *}" > /dev/null || editor=vi
    $editor "$1"
}

# The panel must not hold the ports while the new settings are tried.
apply_https() { systemctl stop "$(service "$NAME")" && panel_run https "$@"; }

# The panel's own port, or the one HTTPS already has.
https_port() {
    local own
    own=$(https_value "$NAME" port)
    echo "${own:-$(panel_port "$NAME")}"
}

https_answers() {
    local host="${1:-localhost}"
    curl -fsk -m 5 --resolve "$host:$2:127.0.0.1" -o /dev/null "https://$host:$2/api/health"
}

cmd_https() {
    local mode="$1" port domain="" work tls running="" rc args entries expires
    resolve_instance
    tls="$(instance_dir "$NAME")/data/tls"
    if [[ -z "$mode" ]]; then
        entries=("letsencrypt|Let's Encrypt|free, renews itself"
            "cloudflare|Cloudflare Origin certificate|works only through Cloudflare"
            "custom|My own certificate|")
        if [[ -s "$tls/tls.json" ]]; then
            success "HTTPS is on: $(panel_url "$NAME")"
            if ! grep -q '"mode":"letsencrypt"' "$tls/tls.json"; then
                expires=$(openssl x509 -noout -enddate -in "$tls/cert.pem" 2>/dev/null)
                [[ -n "$expires" ]] && echo "    The certificate is valid until ${expires#*=}"
            fi
            entries+=("off|Turn off HTTPS|")
        fi
        pick "SSL Certificate: where does it come from?" "${entries[@]}"
        [[ -n "$PICKED" ]] || return 0
        mode="$PICKED"
        set -- "$mode"
    fi
    case "$mode" in
        off) cmd_https_off; return ;;
        letsencrypt)
            domain="$2" port="$3"
            echo "  The domain must point to this server, with port 80 and the panel's port open."
            echo "  ${DIM}By continuing you accept the terms of Let's Encrypt.${NC}"
            if [[ -z "$domain" ]]; then
                ask "Domain, such as panel.example.com"
                domain="$ANSWER"
            fi
            port="${port:-$(https_port)}"
            args=("$mode" "$domain" "$port")
            ;;
        cloudflare|custom)
            port="$4"
            work=$(mktemp -d) || error "Could not create a temporary folder"
            # shellcheck disable=SC2064
            trap "rm -rf '$work'" EXIT
            if [[ -z "$2" ]]; then
                [[ "$mode" == cloudflare ]] && echo "  Create it in Cloudflare: SSL/TLS, Origin Server, Create Certificate."
                ask "Press Enter to open an editor and paste the certificate and its private key"
                printf '%s\n' "#: Paste the certificate and the private key below, one after the other." "#: Then save and close the editor (nano: Ctrl+O, Enter, Ctrl+X)." "" > "$work/pasted.pem"
                edit_file "$work/pasted.pem"
                set -- "$mode" "$work/pasted.pem" "$work/pasted.pem"
            fi
            [[ -n "$3" ]] || error "Name the certificate file and the private key file" "$COMMAND ssl $mode cert.pem key.pem"
            [[ -r "$2" ]] || error "Cannot read $2"
            [[ -r "$3" ]] || error "Cannot read $3"
            # one block type per file, whatever they were pasted into
            sed -n '/-----BEGIN CERTIFICATE-----/,/-----END CERTIFICATE-----/p' "$2" > "$work/cert.pem"
            sed -n '/-----BEGIN .*PRIVATE KEY-----/,/-----END .*PRIVATE KEY-----/p' "$3" > "$work/key.pem"
            port="${port:-$(https_port)}"
            args=("$mode" "$work/cert.pem" "$work/key.pem" "$port")
            ;;
        *) error "There is no choice '$mode'" "Use letsencrypt, cloudflare, custom or off" ;;
    esac
    is_running "$NAME" && running=1
    trap '' INT HUP # the panel is stopped meanwhile and must come back
    if [[ "$mode" == letsencrypt ]]; then
        step "Getting the certificate, up to 80 seconds" apply_https "${args[@]}"; rc=$?
    else
        step "Checking the certificate" apply_https "${args[@]}"; rc=$?
    fi
    if [[ -n "$running" ]]; then
        step "Starting the panel" start_healthy "$NAME" || error "The panel did not start" "Read more: $COMMAND logs"
    fi
    trap - INT HUP
    (( rc == 0 )) || error "HTTPS was not changed"
    if [[ -n "$running" ]] && ! https_answers "$domain" "$port"; then
        error "HTTPS is saved but does not answer" "Read more: $COMMAND logs"
    fi
    success "HTTPS is on: $(panel_url "$NAME")"
    echo "    Plain HTTP is closed."
    if [[ "$mode" == cloudflare ]]; then
        echo "    In Cloudflare set SSL/TLS to Full (strict) and keep the DNS record proxied."
        [[ "$port" == 443 ]] || echo "    Cloudflare connects to port 443 by itself: under Rules, Origin Rules, send the domain to port $port."
    fi
    echo "    ${DIM}If it does not open, open port $port in the firewall. Turn it off: $COMMAND ssl off${NC}"
}

# Limits the panel to visitors who come through a CDN.
cmd_allow() {
    local mode="$1" file="$2" now work entries value label note
    resolve_instance
    now=$(cat "$(instance_dir "$NAME")/data/allow-only" 2>/dev/null)
    if [[ -z "$mode" ]]; then
        entries=()
        while IFS='|' read -r value label; do
            note=""
            [[ "$value" == "${now:-everyone}" ]] && note="now"
            entries+=("$value|$label|$note")
        done <<< "everyone|Everyone
cloudflare|Only through Cloudflare
fastly|Only through Fastly
cloudfront|Only through Amazon CloudFront
custom|Only my own IP ranges"
        [[ -n "$now" ]] && entries+=("edit|Edit the IP ranges in use|")
        pick "Who can reach the panel?" "${entries[@]}"
        [[ -n "$PICKED" ]] || return 0
        mode="$PICKED"
    fi
    case "$mode" in
        everyone) cmd_allow_all; return ;;
        edit) [[ -n "$now" ]] || error "Everyone can reach the panel, there is no list to edit" "Choose one first: $COMMAND allow" ;;
        cloudflare|fastly|cloudfront|custom) ;;
        *) error "There is no choice '$mode'" "Use everyone, cloudflare, fastly, cloudfront, custom or edit" ;;
    esac
    if [[ -n "$file" ]]; then
        [[ -r "$file" ]] || error "Cannot read $file"
        file=$(realpath "$file")
        [[ "$mode" == edit ]] && mode="$now"
    elif [[ "$mode" == edit || "$mode" == custom ]]; then
        [[ "$mode" == edit ]] && mode="$now"
        work=$(mktemp -d) || error "Could not create a temporary folder"
        # shellcheck disable=SC2064
        trap "rm -rf '$work'" EXIT
        file="$work/ranges.txt"
        panel_run ranges "$mode" > "$work/now" || error "$(cat "$work/now")"
        {
            echo "#: One IP range per line, such as 203.0.113.0/24. Save and close when done."
            [[ "$mode" == custom ]] || echo "#: Delete every line to go back to the built-in list."
            cat "$work/now"
        } > "$file"
        edit_file "$file"
        grep -v '^#:' "$file" > "$work/list"
        file="$work/list"
    fi
    warn "Every other address will get \"Forbidden\". Undo it here with: $COMMAND allow-all"
    confirm "Continue?" || { echo "  Nothing was changed."; return; }
    step "Saving the IP ranges" panel_run allow "$mode" ${file:+"$file"} || error "Nothing was changed"
    is_running "$NAME" && cmd_start
    success "Only visitors through this list reach the panel: $mode"
}

# The way back in after limiting the panel to a CDN.
cmd_allow_all() {
    resolve_instance
    rm -f "$(instance_dir "$NAME")/data/allow-only"
    cmd_start
    success "The panel answers every address again"
}

# The way back in when HTTPS does not open. The certificate stays in data/tls.
cmd_https_off() {
    resolve_instance
    rm -f "$(instance_dir "$NAME")/data/tls/tls.json"
    cmd_start
    success "HTTPS is off: $(panel_url "$NAME")"
}

cmd_env() {
    local env_file
    resolve_instance
    env_file="$(instance_dir "$NAME")/.env"
    edit_file "$env_file"
    confirm "Restart the panel to apply the changes?" && cmd_start
    return 0
}

# Removes everything: panel, data, service and this command. With an older
# panel's name it removes only that panel.
cmd_uninstall() {
    local all=() name
    while IFS= read -r name; do all+=("$name"); done < <(instances)
    # several older panels and one was chosen: the others and the command stay
    if [[ -n "$NAME" && ${#all[@]} -gt 1 ]]; then all=("$NAME"); else NAME=""; fi
    warn "This deletes the panel with its settings, login and saved projects:"
    for name in "${all[@]}"; do echo "      $(instance_dir "$name")"; done
    [[ -n "$NAME" ]] || echo "      $SCRIPT_PATH"
    echo "    Your servers at Hetzner are not touched. This cannot be undone."
    confirm "Uninstall?" || { echo "  Nothing was deleted."; return; }
    for name in "${all[@]}"; do
        systemctl disable --now "$(service "$name")" > /dev/null 2>&1
        is_running "$name" && error "The panel could not be stopped, it was not deleted" "$(instance_dir "$name")"
        remove_cache "$name"
        rm -f "$SERVICE_DIR/$(service "$name").service"
        rm -rf "$(instance_dir "$name")" || error "Could not delete $(instance_dir "$name")"
    done
    systemctl daemon-reload
    rmdir "$INSTALL_BASE_DIR" 2>/dev/null
    [[ -n "$NAME" ]] || rm -f "$SCRIPT_PATH" "${OLD_SCRIPT_PATHS[@]}" || error "Could not delete $SCRIPT_PATH"
    success "Uninstalled"
}

cmd_script_install() {
    ensure_dependencies
    local tmp="$SCRIPT_PATH.new"
    if ! step "Getting the $COMMAND command" curl -fsSL -o "$tmp" "$RAW_URL/${1:-$DEFAULT_BRANCH}/install.sh"; then
        rm -f "$tmp"
        error "The $COMMAND command was not changed"
    fi
    if ! head -n1 "$tmp" | grep -q '^#!' || ! bash -n "$tmp"; then
        rm -f "$tmp"
        error "The downloaded script is broken, nothing was changed"
    fi
    chmod +x "$tmp" && mv -f "$tmp" "$SCRIPT_PATH" || error "Could not write $SCRIPT_PATH"
    link_old_names
}

# An old copy would bring back the old program; as a link it keeps working.
link_old_names() {
    local old
    for old in "${OLD_SCRIPT_PATHS[@]}"; do
        [[ ! -e "$old" ]] || ln -sf "$SCRIPT_PATH" "$old"
    done
}

cmd_help() {
    cat <<EOF

  ${BOLD}$COMMAND${NC}                      open the menu

  ${BOLD}Everyday${NC}
    status                    show the panel's address and state
    start | stop | restart    control the panel
    logs [lines]              follow the log
    update [branch]           update everything, goes back if it fails

  ${BOLD}Set up${NC}
    install [branch]          install the panel and print its setup link
    setup                     show the one-time setup link again
    env                       edit the settings file

  ${BOLD}SSL Certificate and access${NC}
    ssl                       choose where the HTTPS certificate comes from
    ssl letsencrypt DOMAIN [port]
    ssl cloudflare|custom CERT_FILE KEY_FILE [port]
    ssl off                   turn off HTTPS, for example when it does not open
    allow                     choose who can reach the panel
    allow cloudflare|fastly|cloudfront
    allow custom [FILE]       only your own IP ranges
    allow edit [FILE]         change the IP ranges in use
    allow-all                 let every IP address in again

  ${BOLD}Other${NC}
    cache redis|memory        choose where Hetzner's answers are kept
    dir                       print the panel's folder
    script-update             update only this command
    uninstall                 delete the panel, its data and this command
    help                      show this help

  The branch is $DEFAULT_BRANCH unless you name one. Add -y to skip questions.

EOF
}

cmd_dir() {
    resolve_instance
    instance_dir "$NAME"
}

### Menu
menu_header() {
    clear
    echo
    echo "  ${RED}■${NC} ${BOLD}ControlH${NC}  ${DIM}Hetzner panel manager${NC}"
    echo
    cmd_status
    echo
}

# Runs a command from the menu; an error or Ctrl+C comes back here.
menu_run() {
    echo
    trap : INT
    ( trap - INT; "$@" )
    trap - INT
    echo
    read -rsn1 -p "  ${DIM}Press any key to go back${NC}"
}

menu() {
    local entries only loaded
    loaded=$(cksum < "$SCRIPT_PATH")
    while true; do
        entries=()
        menu_header
        if [[ -z "$(instances)" ]]; then
            NAME=""
            entries+=("cmd_install|Install the panel|$COMMAND install")
        else
            resolve_instance
            setup_pending "$NAME" && entries+=("cmd_setup|Finish setup|$COMMAND setup")
            if is_running "$NAME"; then
                entries+=("cmd_update|Update to the latest version|$COMMAND update"
                    "cmd_logs|Watch the log|$COMMAND logs"
                    "cmd_start|Restart|$COMMAND restart"
                    "cmd_stop|Stop|$COMMAND stop")
            else
                entries+=("cmd_start|Start|$COMMAND start"
                    "cmd_logs|Watch the log|$COMMAND logs"
                    "cmd_update|Update to the latest version|$COMMAND update")
            fi
            entries+=("cmd_status|Show the address and state|$COMMAND status"
                "cmd_env|Edit settings|$COMMAND env")
            if https_on "$NAME"; then
                entries+=("cmd_https|SSL Certificate: on|$COMMAND ssl"
                    "cmd_https_off|Turn off SSL|$COMMAND ssl off")
            else
                entries+=("cmd_https|SSL Certificate: off|$COMMAND ssl")
            fi
            only=$(cat "$(instance_dir "$NAME")/data/allow-only" 2>/dev/null)
            entries+=("cmd_allow|Who can reach it: ${only:-everyone}|$COMMAND allow")
            [[ -n "$only" ]] && entries+=("cmd_allow edit|Edit the IP ranges|$COMMAND allow edit"
                "cmd_allow_all|Let everyone in again|$COMMAND allow-all")
            if cache_on "$NAME"; then
                entries+=("cmd_cache|Cache: Redis|$COMMAND cache")
            else
                entries+=("cmd_cache|Cache: memory|$COMMAND cache")
            fi
            entries+=("cmd_dir|Show the panel's folder|$COMMAND dir")
            [[ "$(instances | wc -l)" -gt 1 ]] && entries+=("switch|Choose another panel|")
            entries+=("cmd_uninstall|Uninstall|$COMMAND uninstall")
        fi
        entries+=("cmd_script_install|Update only the $COMMAND command|$COMMAND script-update")
        entries+=("cmd_help|Show every command|$COMMAND help" "quit|Quit|")
        pick "What do you want to do?" "${entries[@]}"
        case "$PICKED" in
            ''|quit) return ;;
            switch) NAME="" ;;
            *) menu_run $PICKED ;; # a command and its argument
        esac
        [[ -e "$SCRIPT_PATH" ]] || return 0 # uninstalled
        # updated, or the panel's folder moved: start over with the new menu
        [[ "$(cksum < "$SCRIPT_PATH")" == "$loaded" && -d "$INSTALL_BASE_DIR" ]] || exec "$SCRIPT_PATH"
        [[ -d "$(instance_dir "$NAME")" ]] || NAME=""
    done
}

### Entry
args=()
for arg in "$@"; do
    case "$arg" in
        -y|--yes) ASSUME_YES=1 ;;
        *) args+=("$arg") ;;
    esac
done
set -- "${args[@]}"

case "$1" in
    help|-h|--help) cmd_help; exit 0 ;;
esac
[[ "$(id -u)" == 0 ]] || error "Run this as root" "sudo $COMMAND $*"
# An update by the command's earlier version saved this file under the old name.
if [[ ! -e "$SCRIPT_PATH" && "$0" -ef "${OLD_SCRIPT_PATHS[0]}" ]]; then
    cp -p "$0" "$SCRIPT_PATH" || error "Could not write $SCRIPT_PATH"
    link_old_names
fi

command="$1"
shift
# The older `update mypanel master` form: a panel's name may come first.
NAME=""
if valid_name "$1" && [[ -d "$(instance_dir "$1")" ]]; then
    NAME="$1"
    shift
fi
case "$command" in
    install|update|logs|cache) max_args=1 ;;
    allow) max_args=2 ;;
    https|ssl) max_args=4 ;;
    *) max_args=0 ;;
esac
(( $# <= max_args )) || error "'$command' does not take '${*: -1}'" "See every command: $COMMAND help"

case "$command" in
    '')
        # Piped from curl rather than run as the installed command: install it first.
        if [[ ! "$0" -ef "$SCRIPT_PATH" ]]; then
            cmd_script_install
            exec "$SCRIPT_PATH"
        fi
        if interactive; then menu; else cmd_help; fi
        ;;
    install)       cmd_install "$1" ;;
    setup)         cmd_setup ;;
    status|list)   cmd_status ;;
    update)        cmd_update "$1" ;;
    start|restart) cmd_start ;;
    stop)          cmd_stop ;;
    logs)          cmd_logs "$1" ;;
    env)           cmd_env ;;
    https|ssl)     cmd_https "$@" ;;
    allow)         cmd_allow "$@" ;;
    allow-all)     cmd_allow_all ;;
    https-off)     cmd_https_off ;;
    cache)         cmd_cache "$1" ;;
    dir)           cmd_dir ;;
    uninstall|remove) cmd_uninstall ;;
    script-install|script-update) cmd_script_install ;;
    *) error "There is no command '$command'" "See every command: $COMMAND help" ;;
esac
