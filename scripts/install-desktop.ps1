# ppipac desktop installer for Windows (PowerShell 5+).
#
#   irm https://ppipac.solta.tech/i.ps1 | iex
#
# Downloads the newest published desktop-v* GitHub release, verifies its
# sha256, installs ppipac-desktop.exe under %LOCALAPPDATA%\ppipac\desktop and
# adds that directory to the user PATH. No admin rights, no system dirs.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Windows PowerShell 5.1 defaults to SSL3/TLS 1.0 on older builds; GitHub needs
# TLS 1.2+. Ignore failures on host PowerShell versions that lack the enum.
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { }

$Repo = 'clipspace/ppipac'
$Api = "https://api.github.com/repos/$Repo/releases?per_page=30"
$Feed = "https://github.com/$Repo/releases.atom"
$AssetName = 'ppipac-desktop-windows-x86_64.zip'
$Headers = @{
    'User-Agent' = 'ppipac-desktop-installer'
    'Accept'     = 'application/vnd.github+json'
}

function Say([string]$Message) {
    Write-Host "ppipac: $Message"
}

function Die([string]$Message) {
    throw "ppipac: $Message"
}

# Newest published desktop-v* tag. The API lists newest first with draft and
# prerelease flags; the atom feed is the fallback when GitHub rate-limits an
# anonymous client (60 requests an hour per address). The tag pattern skips
# suffixed pre-release tags such as desktop-v0.2.0-rc.1.
$tag = $null
try {
    $releases = @(Invoke-RestMethod -Uri $Api -Headers $Headers -UseBasicParsing)
    foreach ($release in $releases) {
        if ($release.draft -eq $true -or $release.prerelease -eq $true) { continue }
        if ($release.tag_name -match '^desktop-v[0-9]+(\.[0-9]+)*$') {
            $tag = $release.tag_name
            break
        }
    }
} catch {
    $tag = $null
}

if (-not $tag) {
    try {
        Say 'github api unavailable, falling back to the release feed'
        $feedText = (Invoke-WebRequest -Uri $Feed -UseBasicParsing).Content
        $match = [regex]::Match($feedText, 'releases/tag/(desktop-v[0-9]+(\.[0-9]+)*)"')
        if ($match.Success) { $tag = $match.Groups[1].Value }
    } catch { }
}

if (-not $tag) {
    Die "no desktop-v* release found at https://github.com/$Repo/releases"
}

$base = "https://github.com/$Repo/releases/download/$tag/ppipac-desktop-windows-x86_64"
$zipUrl = "${base}.zip"
$shaUrl = "${base}.zip.sha256"

if (-not $env:LOCALAPPDATA) {
    Die 'LOCALAPPDATA is not set; cannot choose an install directory'
}
$installDir = Join-Path $env:LOCALAPPDATA 'ppipac\desktop'

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("ppipac-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
try {
    $zipPath = Join-Path $tmp 'ppipac-desktop.zip'
    $shaPath = Join-Path $tmp 'ppipac-desktop.zip.sha256'
    $extractPath = Join-Path $tmp 'extract'

    try {
        Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
    } catch {
        Die "no windows-x86_64 build in $tag ($zipUrl)"
    }
    try {
        Invoke-WebRequest -Uri $shaUrl -OutFile $shaPath -UseBasicParsing
    } catch {
        Die "cannot download the checksum $shaUrl"
    }

    $want = ((Get-Content -Raw -Path $shaPath).Trim() -split '\s+')[0].ToLowerInvariant()
    $got = (Get-FileHash -Algorithm SHA256 -Path $zipPath).Hash.ToLowerInvariant()
    if ($want -ne $got) {
        Die "checksum mismatch: expected $want, got $got"
    }

    Expand-Archive -Path $zipPath -DestinationPath $extractPath -Force
    $exe = Get-ChildItem -Path $extractPath -Filter 'ppipac-desktop.exe' -File -Recurse |
        Select-Object -First 1
    if ($null -eq $exe) {
        Die 'the archive contains no ppipac-desktop.exe'
    }

    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    $dest = Join-Path $installDir 'ppipac-desktop.exe'
    # Write beside the target, then move it into place (best effort if the old
    # binary is currently running; the user may need to close it first).
    $staging = Join-Path $installDir ('.ppipac-desktop.exe.' + $PID)
    Copy-Item -Path $exe.FullName -Destination $staging -Force
    try {
        Move-Item -LiteralPath $staging -Destination $dest -Force
    } catch {
        Remove-Item -LiteralPath $staging -Force -ErrorAction SilentlyContinue
        Die "cannot replace $dest; close ppipac-desktop.exe if it is running and try again"
    }

    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ($null -eq $userPath) { $userPath = '' }
    $present = $false
    foreach ($entry in ($userPath -split ';')) {
        if ($entry.Trim().TrimEnd('\') -ieq $installDir.TrimEnd('\')) {
            $present = $true
            break
        }
    }
    if (-not $present) {
        if ($userPath.Trim()) {
            $newPath = $userPath.TrimEnd(';') + ';' + $installDir
        } else {
            $newPath = $installDir
        }
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        Say "added $installDir to your user PATH (open a new terminal to pick it up)"
    }

    $sessionPath = $env:Path -split ';'
    $inSession = $false
    foreach ($entry in $sessionPath) {
        if ($entry.Trim().TrimEnd('\') -ieq $installDir.TrimEnd('\')) {
            $inSession = $true
            break
        }
    }
    if (-not $inSession) {
        $env:Path = $env:Path.TrimEnd(';') + ';' + $installDir
    }

    Write-Host "installed $dest ($tag)"
    Write-Host 'launch it with: ppipac-desktop.exe'
    Write-Host 'note: the binary is not code-signed; SmartScreen may say "unknown publisher" (More info -> Run anyway).'

    # Start menu shortcut; the client works without it.
    try {
        $startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
        New-Item -ItemType Directory -Path $startMenuDir -Force | Out-Null
        $shortcutPath = Join-Path $startMenuDir 'ppipac.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($shortcutPath)
        $shortcut.TargetPath = $dest
        $shortcut.WorkingDirectory = $installDir
        $shortcut.Description = 'ppipac desktop client'
        $shortcut.Save()
        Say "added to the Start menu: $shortcutPath"
    } catch {
        Say "warning: cannot create Start menu shortcut: $_"
    }
} finally {
    Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
