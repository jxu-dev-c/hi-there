# Install or update the local copy of Hi There on Windows. No administrator rights.
#   irm https://github.com/jxu-dev-c/hi-there/releases/latest/download/install.ps1 | iex
# Messages stay in ASCII because Windows PowerShell 5.1 misreads UTF-8 downloads.
& {
  $ErrorActionPreference = 'Stop'
  $base = if ($env:HI_THERE_DOWNLOAD) { $env:HI_THERE_DOWNLOAD } else { 'https://github.com/jxu-dev-c/hi-there/releases/latest/download' }
  $root = Join-Path $env:LOCALAPPDATA 'HiThere'
  $app = Join-Path $root 'app'
  $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $url = 'http://localhost:4317'
  $name = 'hi-there-win-x64.tar.gz'
  $work = Join-Path $root 'install'

  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  New-Item $work -ItemType Directory -Force | Out-Null
  Write-Host 'Downloading Hi There...'
  foreach ($file in $name, 'SHA256SUMS') {
    curl.exe -fsSL -o (Join-Path $work $file) "$base/$file"
    if ($LASTEXITCODE) { throw "Download failed: $file" }
  }
  $line = Get-Content (Join-Path $work 'SHA256SUMS') | Where-Object { $_.EndsWith("  $name") }
  $hash = (Get-FileHash (Join-Path $work $name) -Algorithm SHA256).Hash
  if (-not $line -or $line.Split(' ')[0] -ne $hash) { throw 'The download is damaged. Please try again.' }
  & "$env:SystemRoot\System32\tar.exe" -xzf (Join-Path $work $name) -C $work
  if ($LASTEXITCODE) { throw 'Could not unpack the download.' }

  # Only stop the copy that runs from this folder.
  $node = Join-Path $app 'node.exe'
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } | ForEach-Object { $_ | Stop-Process -Force; $_.WaitForExit() }
  if (Test-Path $app) { Remove-Item $app -Recurse -Force }
  Move-Item (Join-Path $work 'app') $app
  Remove-Item $work -Recurse -Force

  # The installed web app needs its local server, so start it at sign-in without a window.
  $conhost = "$env:SystemRoot\System32\conhost.exe"
  $arguments = "--headless `"$node`" `"$(Join-Path $app 'server.mjs')`""
  # A new Windows account may not have this key. -Force would erase other startup entries.
  if (-not (Test-Path $run)) { New-Item $run | Out-Null }
  Set-ItemProperty $run -Name HiThere -Value "`"$conhost`" $arguments"
  Start-Process $conhost -ArgumentList $arguments
  $ready = $false
  for ($i = 0; $i -lt 40 -and -not $ready; $i++) {
    # Windows PowerShell can spend seconds on IPv6 before it reaches a server on 127.0.0.1.
    $ready = "$(curl.exe -s --noproxy '*' --max-time 2 http://127.0.0.1:4317/api/status)".Contains('"login":"local"')
    if (-not $ready) { Start-Sleep -Milliseconds 500 }
  }
  if (-not $ready) { throw 'The local server did not respond. Port 4317 may be in use.' }
  Write-Host "Installed. Open $url, enter your OpenAI API key, then install the app from the browser."
  if (-not $env:CI) { Start-Process $url }
}
