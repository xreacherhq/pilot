# Xreacher Pilot installer for Windows (PowerShell). No admin rights needed.
#   irm https://raw.githubusercontent.com/xreacherhq/pilot/main/install.ps1 | iex
# Checks for Node 22.19+, installs the npm release (xreacher@latest: the release, not the 0.0.1 placeholder),
# checks that xr runs and prints the next step. It never installs Node.

& {
  $ErrorActionPreference = 'Stop'

  function Fail($msg) { Write-Host $msg -ForegroundColor Red; throw 'Xreacher Pilot was not installed.' }

  $getNode = "Install it with:  winget install OpenJS.NodeJS.LTS`n(or from nodejs.org), then open a new PowerShell and run this again."
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail "Xreacher Pilot needs Node 22.19 or newer. Node is not installed.`n$getNode" }
  $v = ((node -v) -replace '^v', '').Trim()
  $p = $v.Split('.')
  if ([int]$p[0] -lt 22 -or ([int]$p[0] -eq 22 -and [int]$p[1] -lt 19)) { Fail "Xreacher Pilot needs Node 22.19 or newer. You have Node $v.`n$getNode" }
  if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { Fail "npm was not found. Install Node from nodejs.org (it includes npm), then run this again." }
  Write-Host "Found Node $v"

  Write-Host 'Installing xreacher with npm...'
  npm.cmd install -g xreacher@latest --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Fail 'npm install failed (see above).' }

  # npm's folder for commands, on the PATH for this window and for new ones.
  $bin = (npm.cmd prefix -g).Trim()
  if ($bin -and -not (($env:Path -split ';') -contains $bin)) {
    $env:Path = "$bin;$env:Path"
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not (($user -split ';') -contains $bin)) {
      [Environment]::SetEnvironmentVariable('Path', ($(if ($user) { "$bin;$user" } else { $bin })), 'User')
      Write-Host "Added $bin to your PATH for new windows."
    }
  }

  # npm.cmd and xr.cmd: a strict script policy blocks the .ps1 shims, not these.
  $ver = $null
  try { $ver = (& xr.cmd --version 2>$null | Select-Object -First 1) } catch {}
  if ("$ver" -notmatch '^\d+\.\d+') { Fail "xreacher installed, but xr does not run yet. Open a new PowerShell and run: xr --version (help: github.com/xreacherhq/pilot/blob/main/docs/install.md)" }
  Write-Host "Installed Xreacher Pilot $ver" -ForegroundColor Green

  if (Get-Command xr.ps1 -ErrorAction SilentlyContinue) {
    $policy = Get-ExecutionPolicy
    if ($policy -eq 'Restricted' -or $policy -eq 'AllSigned') {
      Write-Host "PowerShell blocks scripts here. Use xr.cmd, or allow them for your user:  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned"
    }
  }

  Write-Host ''
  Write-Host 'Next: run  xr try yoursite.com   (about 25 leads for your site, no signup)'
  Write-Host '  or run  xr                     (start Pilot in this folder)'
  Write-Host 'Inside Claude Code or Codex:  xr connect'
}
