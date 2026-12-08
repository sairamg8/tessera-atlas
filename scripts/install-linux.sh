#!/usr/bin/env bash
# Tessera Atlas universal Linux installer (any distro).
# Usage:
#   ./scripts/install-linux.sh              # auto: native package if possible, else per-user install
#   ./scripts/install-linux.sh --user       # force per-user install of the portable binary (no root)
#   ./scripts/install-linux.sh --from-source# build from source, then per-user install
#   ./scripts/install-linux.sh --dir DIR    # directory containing release artifacts (default: ./releases)
set -euo pipefail

MODE="auto"; DIR="./releases"
while [ $# -gt 0 ]; do
  case "$1" in
    --user) MODE="user" ;;
    --from-source) MODE="source" ;;
    --dir) DIR="$2"; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

SUDO=""; [ "$(id -u)" -ne 0 ] && SUDO="sudo"
have() { command -v "$1" >/dev/null 2>&1; }
newest() { ls -1t "$DIR"/$1 2>/dev/null | head -n1 || true; }

install_user() {
  local tarball bin
  tarball="$(newest 'Tessera-Atlas-*linux*.tar.gz')"
  [ -z "$tarball" ] && tarball="$(newest 'Tessera-Atlas-*portable*.tar.gz')"
  if [ -z "$tarball" ]; then echo "No portable tar.gz found in $DIR" >&2; return 1; fi
  local dest="$HOME/.local/opt/tessera-atlas"
  rm -rf "$dest"; mkdir -p "$dest" "$HOME/.local/bin"
  tar -xzf "$tarball" -C "$dest" --strip-components=1
  bin="$(find "$dest" -maxdepth 2 -type f -name 'tessera-atlas-desktop' | head -n1)"
  [ -z "$bin" ] && { echo "Binary not found in archive" >&2; return 1; }
  chmod +x "$bin"
  ln -sf "$bin" "$HOME/.local/bin/tessera-atlas"
  echo "Installed to $dest (launch with: tessera-atlas). Ensure ~/.local/bin is on PATH."
}

install_source() {
  for t in node npm cargo; do have "$t" || { echo "Missing build tool: $t" >&2; exit 1; }; done
  npm ci
  npm --workspace=apps/web run tauri -- build --bundles deb,rpm || npm --workspace=apps/web run tauri -- build --no-bundle
  mkdir -p "$DIR"
  cp -f target/release/tessera-atlas-desktop "$HOME/.local/bin/tessera-atlas" 2>/dev/null \
    || { mkdir -p "$HOME/.local/bin" && cp -f target/release/tessera-atlas-desktop "$HOME/.local/bin/tessera-atlas"; }
  echo "Built from source and installed to ~/.local/bin/tessera-atlas"
}

install_native() {
  local pkg
  if have apt-get || have dpkg; then
    pkg="$(newest '*.deb')"; [ -z "$pkg" ] && return 1
    $SUDO apt-get install -y "$pkg" || $SUDO dpkg -i "$pkg"
  elif have dnf; then
    pkg="$(newest '*.rpm')"; [ -z "$pkg" ] && return 1
    $SUDO dnf install -y "$pkg"
  elif have zypper; then
    pkg="$(newest '*.rpm')"; [ -z "$pkg" ] && return 1
    $SUDO zypper --non-interactive --no-gpg-checks install "$pkg"
  elif have yum; then
    pkg="$(newest '*.rpm')"; [ -z "$pkg" ] && return 1
    $SUDO yum install -y "$pkg"
  else
    return 1
  fi
}

case "$MODE" in
  user) install_user ;;
  source) install_source ;;
  auto) install_native || { echo "No native package route; falling back to per-user install."; install_user; } ;;
esac
