param([string]$TargetRoot = (Split-Path -Parent $PSScriptRoot), [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($TargetRoot).TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $root 'scripts\auto-local-update.mjs'))) { throw 'Extract the complete corrected package first.' }
$hash = [Security.Cryptography.SHA256]::Create()
try { $suffix = ([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant())))).Replace('-','').Substring(0,12) } finally { $hash.Dispose() }
$name = 'Shelricktech-Safe-Updates-' + $suffix
if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host 'Automatic update task removed. App, data and trading state unchanged.'
  exit 0
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$script = Join-Path $root 'scripts\auto-local-update.mjs'
$action = New-ScheduledTaskAction -Execute $node -Argument ('"' + $script + '" --target "' + $root + '"') -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -StartWhenAvailable
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'CI-approved main updates only when local services are stopped. Never restarts MT5 or enables trading.' -Force | Out-Null
Write-Host ('Installed current-user automatic update task: ' + $name)
Write-Host 'Checks every five minutes while signed in. Running/unknown local services defer application.'
Write-Host 'No passwords, administrator elevation, trading activation or automatic service restart.'
