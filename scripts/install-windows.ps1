# Hippocampus guided installer for Windows (Windows PowerShell 5.1 or PowerShell 7).
#
# Paste this one line into PowerShell:
#   irm https://raw.githubusercontent.com/Jcmouy/hippocampus/main/scripts/install-windows.ps1 | iex
# or, from a clone of the repo:
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
#
# It asks a few questions (language, the name Claude calls you, the vault folder, Obsidian or not), shows the plan,
# and only after a yes installs what is missing: Node.js and Git (with winget), Claude Code (its official installer),
# the Hippocampus plugin, Obsidian if wanted, and creates the vault. It never signs in for you. Safe to run again.
# Everything it prints also goes to a log file in your home folder.
#
# The file stays plain ASCII (accented letters are written as \uXXXX and decoded at run time), so it reads the same
# when piped into iex as when run from disk. Testing only: HIPPO_MARKETPLACE points the plugin install at another
# marketplace (a path or owner/repo).

& {
# Continue, not Stop: Windows PowerShell 5.1 turns any line a program writes to stderr into a stopping error when
# Stop is set. Each step checks its own result instead, and .NET errors still reach the catch at the end.
$ErrorActionPreference = 'Continue'
$IsWin = ($env:OS -eq 'Windows_NT')
$Market = 'Jcmouy/hippocampus'
if ($env:HIPPO_MARKETPLACE) { $Market = $env:HIPPO_MARKETPLACE }
$NodeNeeded = 22
$Log = Join-Path $HOME 'hippocampus-install.log'
$script:es = $false

# Only \u followed by four hex digits is decoded, so a Windows path in the text (C:\Users\...) is left as it is.
function U([string]$s) { [regex]::Replace($s, '\\u([0-9a-f]{4})', { param($m) [string][char][Convert]::ToInt32($m.Groups[1].Value, 16) }) }
function T([string]$es, [string]$en) { if ($script:es) { U $es } else { U $en } }
function Say([string]$es, [string]$en, [string]$color = 'Gray') { Write-Host (T $es $en) -ForegroundColor $color }
function Step([string]$es, [string]$en) { Write-Host ''; Write-Host ('== ' + (T $es $en)) -ForegroundColor Cyan }
function Good([string]$es, [string]$en) { Write-Host ('   ' + (T $es $en)) -ForegroundColor Green }
function Warn([string]$es, [string]$en) { Write-Host ('   ' + (T $es $en)) -ForegroundColor Yellow }
function Ask([string]$q, [string]$default = '') {
  $shown = $q
  if ($default) { $shown = "$q [$default]" }
  $a = Read-Host $shown
  if ($null -eq $a) { $a = '' }
  $a = $a.Trim()
  if (-not $a) { return $default }
  return $a
}
function YesNo([string]$es, [string]$en, [bool]$yes = $true) {
  $hint = '(s/n)'
  if (-not $script:es) { $hint = '(y/n)' }
  $d = 'n'
  if ($yes) { $d = 's'; if (-not $script:es) { $d = 'y' } }
  $a = (Ask ((T $es $en) + ' ' + $hint) $d).ToLower()
  return ($a -match '^(s|si|y|yes)')
}
function Have([string]$cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Refresh-Path {
  if ($IsWin) {
    $parts = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')) | Where-Object { $_ }
    $env:Path = ($parts -join ';')
  }
  $local = Join-Path (Join-Path $HOME '.local') 'bin'
  if ((Test-Path $local) -and (($env:Path -split [IO.Path]::PathSeparator) -notcontains $local)) { $env:Path = $local + [IO.Path]::PathSeparator + $env:Path }
}
function Node-Major {
  if (-not (Have 'node')) { return 0 }
  try { $v = (& node -v) 2>$null; if ($v -match '^v(\d+)') { return [int]$Matches[1] } } catch {}
  return 0
}
# A name Hippocampus accepts: up to five words of letters, with spaces, dots, apostrophes or hyphens between them,
# 40 characters at most.
function Good-Name([string]$n) { return ($n.Length -le 40 -and @($n -split ' ').Count -le 5 -and $n -match "^\p{L}[\p{L}\p{M}]*([ .'-]{1,2}\p{L}[\p{L}\p{M}]*)*\.?$") }
function Install-WithWinget([string]$id, [string]$label) {
  if (-not (Have 'winget')) {
    Warn "No encontr\u00e9 winget (el instalador de aplicaciones de Windows). Instale $label a mano y vuelva a correr este instalador." "winget (the Windows app installer) was not found. Install $label by hand and run this installer again."
    return $false
  }
  Say "   Instalando $label con winget. Si Windows pide permiso o pregunta si acepta los t\u00e9rminos, responda que s\u00ed." "   Installing $label with winget. If Windows asks for permission or asks you to accept the terms, say yes."
  & winget install -e --id $id --source winget
  Refresh-Path
  return ($LASTEXITCODE -eq 0)
}
function Plugin-Info {
  try {
    $j = (& claude plugin list --json 2>$null) -join "`n"
    $list = $j | ConvertFrom-Json
    foreach ($p in @($list)) { if ($p.id -eq 'hippocampus@hippocampus') { return $p } }
  } catch {}
  return $null
}
function Obsidian-Path {
  if (-not $IsWin -or -not $env:LOCALAPPDATA) { return $null }
  $exe = Join-Path $env:LOCALAPPDATA 'Programs\Obsidian\Obsidian.exe'
  if (Test-Path $exe) { return $exe }
  return $null
}
# Adds a setting to the vault's .hippocampus.json only when it is not there yet, so a choice made earlier stays.
function Add-Setting([string]$file, [string]$section, [string]$key, [string]$value) {
  $o = $null
  if (Test-Path $file) { try { $o = [IO.File]::ReadAllText($file).TrimStart([char]0xFEFF) | ConvertFrom-Json } catch { return 'unreadable' } } else { $o = New-Object PSObject }
  $sec = $o.$section
  if ($null -eq $sec) { $sec = New-Object PSObject; $o | Add-Member -NotePropertyName $section -NotePropertyValue $sec }
  if ($sec.PSObject.Properties[$key] -and "$($sec.$key)" -ne '') { if ("$($sec.$key)" -eq $value) { return 'same' }; return 'kept' }
  $sec | Add-Member -NotePropertyName $key -NotePropertyValue $value -Force
  [IO.File]::WriteAllText($file, ($o | ConvertTo-Json -Depth 10) + "`n", (New-Object Text.UTF8Encoding $false))
  return 'added'
}

# Text to and from claude and node is UTF-8, so a folder or a name with accents comes through whole.
$oldEnc = [Console]::OutputEncoding
$oldOut = $OutputEncoding
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch {}
$OutputEncoding = New-Object Text.UTF8Encoding $false
$logging = $false
try { Start-Transcript -Path $Log -Append | Out-Null; $logging = $true } catch {}
try {
  Write-Host ''
  Write-Host '  Hippocampus' -ForegroundColor Cyan
  Write-Host (U '  Memoria para Claude Code / Memory for Claude Code') -ForegroundColor Cyan
  Write-Host ''

  # ---- 1. Questions ----
  Write-Host (U '  1) Espa\u00f1ol   2) English   3) Otro idioma / Another language')
  $pick = Ask (U 'Idioma de las notas / Notes language') '1'
  $notes = 'Spanish'
  if ($pick -match '^(2|en|english|ingl)') { $notes = 'English' }
  elseif ($pick -match '^(3|otro|other)') {
    $notes = ''
    while (-not $notes) {
      $l = Ask (U 'Nombre del idioma en ingl\u00e9s, por ejemplo Portuguese / Language name in English, for example Portuguese')
      if ($l -match '^\p{L}[\p{L}()-]*( [\p{L}()-]+)?$' -and $l.Length -le 30) { $notes = $l }
    }
  }
  $script:es = ($notes -eq 'Spanish')

  $name = ''
  for ($i = 0; $i -lt 3 -and -not $name; $i++) {
    $n = Ask (T "\u00bfC\u00f3mo quiere que Claude le llame? (por ejemplo Ana o Dr. P\u00e9rez; Enter para omitir)" "What should Claude call you? (for example Ana or Dr. Lee; Enter to skip)")
    if (-not $n) { break }
    if (Good-Name $n) { $name = $n } else { Warn "Use solo letras (con espacios, puntos o guiones), hasta cinco palabras." "Use letters only (with spaces, dots or hyphens), up to five words." }
  }

  $default = Join-Path $HOME 'brain'
  $vault = ''
  while (-not $vault) {
    $v = Ask (T "Carpeta donde se guardan las notas" "Folder for the notes") $default
    $v = [Environment]::ExpandEnvironmentVariables($v)
    if ($v.StartsWith('~')) { $v = $HOME + $v.Substring(1) }
    try { $v = [IO.Path]::GetFullPath($v) } catch { Warn "Esa carpeta no es v\u00e1lida." "That folder is not valid."; continue }
    $cloud = @($env:OneDrive, $env:OneDriveCommercial, $env:OneDriveConsumer) | Where-Object { $_ -and $v.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) }
    if ($cloud -or $v -match '(?i)[\\/]OneDrive') {
      Warn "Esa carpeta est\u00e1 en OneDrive. Elija una fuera de OneDrive: la sincronizaci\u00f3n puede romper la memoria y subir\u00eda las notas a la nube." "That folder is in OneDrive. Pick one outside it: syncing can break the memory and would upload the notes."
      continue
    }
    $vault = $v
  }

  $wantObsidian = $false
  if ($IsWin -and -not (Obsidian-Path)) { $wantObsidian = YesNo "\u00bfInstalar Obsidian para leer y editar las notas?" "Install Obsidian to read and edit the notes?" $true }

  # ---- 2. The plan ----
  $nodeOk = ((Node-Major) -ge $NodeNeeded)
  $gitOk = (Have 'git')
  Refresh-Path
  $claudeOk = (Have 'claude')
  Step "Esto es lo que voy a hacer" "This is what I will do"
  if (-not $nodeOk) { Say "   - Instalar Node.js (lo usa la memoria)" "   - Install Node.js (the memory runs on it)" }
  if (-not $gitOk) { Say "   - Instalar Git (lo necesita Claude Code en Windows)" "   - Install Git (Claude Code needs it on Windows)" }
  if (-not $claudeOk) { Say "   - Instalar Claude Code con su instalador oficial" "   - Install Claude Code with its official installer" }
  Say "   - Instalar o actualizar el plugin Hippocampus" "   - Install or update the Hippocampus plugin"
  Say "   - Crear la memoria en $vault (no se pisa nada que ya exista)" "   - Create the memory in $vault (nothing already there is overwritten)"
  $shownLang = $notes
  if ($script:es) { $shownLang = U 'espa\u00f1ol' }
  Say "   - Notas en: $shownLang" "   - Notes in: $notes"
  if ($name) { Say "   - Claude le llamar\u00e1: $name" "   - Claude will call you: $name" }
  if ($wantObsidian) { Say "   - Instalar Obsidian" "   - Install Obsidian" }
  if (-not (YesNo "\u00bfSeguimos?" "Go ahead?" $true)) { Say "Listo, no se cambi\u00f3 nada." "OK, nothing was changed."; return }

  # ---- 3. Node.js and Git ----
  if (-not $nodeOk) {
    Step "Node.js" "Node.js"
    [void](Install-WithWinget 'OpenJS.NodeJS.LTS' 'Node.js')
    if ((Node-Major) -lt $NodeNeeded) {
      Warn "Node.js $NodeNeeded o m\u00e1s nuevo no aparece todav\u00eda. Cierre esta ventana, abra una nueva de PowerShell y vuelva a correr el instalador." "Node.js $NodeNeeded or newer is not there yet. Close this window, open a new PowerShell window and run the installer again."
      return
    }
  }
  Good "Node.js $(& node -v)" "Node.js $(& node -v)"
  if (-not $gitOk) {
    Step "Git" "Git"
    [void](Install-WithWinget 'Git.Git' 'Git')
    if (-not (Have 'git')) {
      Warn "Git no aparece todav\u00eda. Cierre esta ventana, abra una nueva de PowerShell y vuelva a correr el instalador." "Git is not there yet. Close this window, open a new PowerShell window and run the installer again."
      return
    }
  }
  Good "Git listo" "Git ready"

  # ---- 4. Claude Code ----
  if (-not $claudeOk) {
    Step "Claude Code" "Claude Code"
    if ($IsWin) { Invoke-RestMethod 'https://claude.ai/install.ps1' -ErrorAction Stop | Invoke-Expression } else { Warn "Instale Claude Code a mano: https://code.claude.com" "Install Claude Code by hand: https://code.claude.com"; return }
    Refresh-Path
    $local = Join-Path (Join-Path $HOME '.local') 'bin'
    if ($IsWin -and (Test-Path $local)) {
      $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
      if (-not $userPath) { $userPath = '' }
      if (($userPath -split ';') -notcontains $local) { [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $local).TrimStart(';'), 'User'); Good "Agregu\u00e9 $local al PATH de su usuario." "Added $local to your user PATH." }
    }
    if (-not (Have 'claude')) { Warn "Claude Code no aparece todav\u00eda. Cierre esta ventana, abra una nueva y vuelva a correr el instalador." "Claude Code is not there yet. Close this window, open a new one and run the installer again."; return }
  }
  Good "Claude Code $((& claude --version) 2>$null)" "Claude Code $((& claude --version) 2>$null)"

  # ---- 5. The plugin ----
  Step "Plugin Hippocampus" "Hippocampus plugin"
  $isDefault = ($vault.TrimEnd('\', '/') -eq $default)
  $info = Plugin-Info
  if ($info) {
    & claude plugin marketplace update hippocampus | Out-Null
    & claude plugin update hippocampus@hippocampus | Out-Null
  } else {
    $args2 = @('plugin', 'install', 'hippocampus', '--marketplace', $Market, '--json')
    if (-not $isDefault) { $args2 += @('--config', "vault=$vault") }
    $out = (& claude @args2 2>&1 | ForEach-Object { "$_" }) -join "`n"
    if ($LASTEXITCODE -ne 0) { Warn "No se pudo instalar el plugin:" "The plugin could not be installed:"; Write-Host $out; return }
  }
  if ($info -and -not $isDefault) {
    $cfg = '{"vault": ' + (ConvertTo-Json $vault) + '}'
    $cfg | & claude plugin configure hippocampus@hippocampus --values-stdin | Out-Null
  }
  $info = Plugin-Info
  if (-not $info -or -not $info.installPath) { Warn "El plugin no aparece instalado. Revise $Log" "The plugin does not show as installed. See $Log"; return }
  Good "Hippocampus $($info.version)" "Hippocampus $($info.version)"

  # ---- 6. The vault ----
  Step "La memoria" "The memory"
  $hippo = Join-Path (Join-Path $info.installPath 'bin') 'hippo.js'
  $initArgs = @($hippo, 'init', $vault, '--language', $notes, '--no-install')
  if ($name) { $initArgs += @('--name', $name) }
  $initOut = (& node @initArgs 2>&1 | ForEach-Object { "$_" }) -join "`n"
  if ($LASTEXITCODE -ne 0) { Warn "No se pudo crear la memoria:" "The memory could not be created:"; Write-Host $initOut; return }
  $settings = Join-Path $vault '.hippocampus.json'
  $r1 = Add-Setting $settings 'sleep' 'language' $notes
  $r2 = 'none'
  if ($name) { $r2 = Add-Setting $settings 'user' 'name' $name }
  if ($r1 -eq 'kept' -or $r2 -eq 'kept') { Warn "La memoria ya ten\u00eda una opci\u00f3n guardada y la dej\u00e9 como estaba (en $settings)." "The memory already had a saved choice, so I left it as it was (in $settings)." }
  if ($r1 -eq 'unreadable') { Warn "No pude leer $settings, as\u00ed que no lo cambi\u00e9." "I could not read $settings, so I did not change it." }
  $fixes = @($initOut -split "`n" | Where-Object { $_ -match '^FIX ' }).Count
  Good "Memoria creada en $vault" "Memory created in $vault"
  if ($fixes) { Warn "La revisi\u00f3n encontr\u00f3 $fixes punto(s) a mirar:" "The check found $fixes thing(s) to look at:"; Write-Host $initOut -ForegroundColor DarkGray }

  # ---- 7. Obsidian ----
  if ($wantObsidian) {
    Step "Obsidian" "Obsidian"
    if (-not (Install-WithWinget 'Obsidian.Obsidian' 'Obsidian')) { Warn "Obsidian no se instal\u00f3; puede bajarlo de https://obsidian.md" "Obsidian was not installed; you can get it from https://obsidian.md" }
  }

  # ---- 8. What is left ----
  Step "Listo. Falta esto" "Done. What is left"
  Say "   1. Cierre esta ventana y abra una nueva de PowerShell." "   1. Close this window and open a new PowerShell window."
  Say "   2. Escriba claude y pulse Enter. La primera vez pide iniciar sesi\u00f3n con su cuenta de Claude." "   2. Type claude and press Enter. The first time it asks you to sign in: use your own Claude account."
  if ($name) { Say "   3. Salude a Claude: ya sabe que tiene que llamarle $name." "   3. Say hello: Claude already knows to call you $name." }
  if ($wantObsidian -or (Obsidian-Path)) { Say "   4. En Obsidian elija Abrir carpeta como b\u00f3veda y seleccione $vault" "   4. In Obsidian choose Open folder as vault and pick $vault" }
  Write-Host ''
  Say "   Privacidad: las notas quedan en esta computadora. Claude lee lo que haga falta con su cuenta; revise en claude.ai, Configuraci\u00f3n, Privacidad, si permite usar sus chats para mejorar los modelos." "   Privacy: the notes stay on this computer. Claude reads what it needs through your account; check in claude.ai, Settings, Privacy, whether your chats may be used to improve the models."
  Say "   Registro de esta instalaci\u00f3n: $Log" "   Log of this install: $Log" 'DarkGray'
} catch {
  Write-Host ''
  Write-Host ((T "Algo fall\u00f3: " "Something failed: ") + $_.Exception.Message) -ForegroundColor Red
  Write-Host (T "Nada de lo que ya estaba se borr\u00f3. Puede volver a correr el instalador; el registro est\u00e1 en $Log" "Nothing that was there was deleted. You can run the installer again; the log is in $Log") -ForegroundColor Red
} finally {
  if ($logging) { try { Stop-Transcript | Out-Null } catch {} }
  try { [Console]::OutputEncoding = $oldEnc } catch {}
  $OutputEncoding = $oldOut
}
}
