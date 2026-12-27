#!/bin/sh
# Install or update the local copy of Hi There on macOS. No administrator rights.
#   curl -fsSL https://github.com/jxu-dev-c/hi-there/releases/latest/download/install.sh | sh
# Remove it and its saved keys with: ... | sh -s -- --uninstall
set -eu

base="${HI_THERE_DOWNLOAD:-https://github.com/jxu-dev-c/hi-there/releases/latest/download}"
root="$HOME/.hi-there"
label=com.github.jxu-dev-c.hi-there
agent="$HOME/Library/LaunchAgents/$label.plist"
url=http://localhost:4317

main() {
  [ "$(uname -s)" = Darwin ] || { echo "这个安装脚本只支持 macOS。Windows 请使用 install.ps1。" >&2; exit 1; }
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  if [ "${1:-}" = --uninstall ]; then
    rm -rf "$root" "$agent"
    echo "已移除 Hi There 和保存的密钥。"
    exit 0
  fi

  # uname reports x86_64 when a Terminal runs under Rosetta.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; else arch=x64; fi
  name="hi-there-darwin-$arch.tar.gz"
  mkdir -p "$root" "$HOME/Library/LaunchAgents"
  chmod 700 "$root"
  work="$(mktemp -d "$root/install.XXXXXX")"
  trap 'rm -rf "$work"' EXIT
  echo "正在下载 Hi There…"
  curl -fL --progress-bar -o "$work/$name" "$base/$name"
  curl -fsSL -o "$work/SHA256SUMS" "$base/SHA256SUMS"
  (cd "$work" && grep "  $name\$" SHA256SUMS | shasum -a 256 -c - >/dev/null) || { echo "下载的文件校验失败，请重试。" >&2; exit 1; }
  tar -xzf "$work/$name" -C "$work"
  rm -rf "$root/app"
  mv "$work/app" "$root/app"

  # The installed web app needs its local server, so start it at login.
  cat > "$agent" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>$root/app/node</string><string>$root/app/server.mjs</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$root/server.log</string>
  <key>StandardErrorPath</key><string>$root/server.log</string>
</dict></plist>
EOF
  # bootout returns before launchd has finished removing the previous version.
  tries=0
  until launchctl bootstrap "gui/$(id -u)" "$agent" 2>/dev/null; do
    tries=$((tries + 1))
    [ $tries -lt 20 ] || { echo "无法启动本地服务，请重新运行安装命令。" >&2; exit 1; }
    sleep 0.5
  done
  tries=0
  until curl -fsS "$url/api/status" 2>/dev/null | grep -q '"login":"local"'; do
    tries=$((tries + 1))
    [ $tries -lt 40 ] || { echo "本地服务没有响应，请查看 $root/server.log。端口 4317 可能已被占用。" >&2; exit 1; }
    sleep 0.5
  done
  echo "已安装。正在打开 $url，填入 OpenAI API 密钥后即可安装为应用。"
  [ -n "${CI:-}" ] || open "$url"
}
# Run only after the whole script has arrived.
main "$@"
