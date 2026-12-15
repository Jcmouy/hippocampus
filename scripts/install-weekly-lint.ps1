# Registers a per-user weekly Windows scheduled task that runs the deterministic vault lint (no LLM, read-only).
# The report goes to <vault>\.lint-report.txt; the session-start cue mentions it only when it has findings.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\install-weekly-lint.ps1 -Vault "$HOME\brain"
# Remove with: Unregister-ScheduledTask -TaskName HippocampusWeeklyLint -Confirm:$false
param([string]$Vault = "$HOME\brain")
$ErrorActionPreference = "Stop"
$Vault = (Resolve-Path $Vault).Path # the task runs from another folder, so it needs the full path (and the vault must exist)
$cli = Join-Path (Split-Path -Parent $PSScriptRoot) "bin\hippo.js"
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$cli`" lint --report --quiet --vault `"$Vault`"" -WorkingDirectory $Vault
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At 9:00AM
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "HippocampusWeeklyLint" -Action $action -Trigger $trigger -Settings $settings `
  -Description "Hippocampus vault lint (deterministic, no LLM)" -Force | Select-Object TaskName, State
