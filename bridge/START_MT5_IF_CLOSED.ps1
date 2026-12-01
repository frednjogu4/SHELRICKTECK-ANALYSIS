param([string]$PathFile = (Join-Path $PSScriptRoot 'terminal_path.txt'), [switch]$NoPrompt)
$ErrorActionPreference = 'Stop'

function Save-TerminalPath([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) {
    # Preserve existing configuration on cancellation or ambiguity.
    return
  }
  $parent = Split-Path -Parent $PathFile
  if ($parent -and !(Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  [System.IO.File]::WriteAllText($PathFile, $Path, [System.Text.Encoding]::Default)
}

function Add-TerminalCandidate([string]$Value, [string]$Source, [int]$Priority) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return }
  $candidate = [Environment]::ExpandEnvironmentVariables($Value.Trim().Trim('"'))
  if (Test-Path -LiteralPath $candidate -PathType Container) {
    $candidate = Join-Path $candidate 'terminal64.exe'
  }
  if (!(Test-Path -LiteralPath $candidate -PathType Leaf)) { return }
  $full = [System.IO.Path]::GetFullPath($candidate)
  if (!($script:Candidates | Where-Object { $_.Path -ieq $full })) {
    $script:Candidates += [pscustomobject]@{ Path = $full; Source = $Source; Priority = $Priority }
  }
}

# Never kill or restart a terminal. If one is already open, identify and save
# the executable path so the Python connector attaches to that exact install.
# Multiple open terminals are not guessed: let the user choose interactively,
# or reuse a previously saved path only when it matches a running instance.
$running = @(Get-Process -Name 'terminal64', 'terminal' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  $runningPaths = @()
  try {
    $processIds = @($running | ForEach-Object { [int]$_.Id })
    $processFilter = ($processIds | ForEach-Object { "ProcessId=$_" }) -join ' OR '
    $processDetails = @(Get-CimInstance -ClassName Win32_Process -Filter $processFilter -ErrorAction Stop)
    foreach ($process in $processDetails) {
      if ($process.ExecutablePath) {
        $runningPaths += [System.IO.Path]::GetFullPath([string]$process.ExecutablePath)
      }
    }
  } catch { }
  if ($runningPaths.Count -eq 0) {
    foreach ($process in $running) {
      try { if ($process.Path) { $runningPaths += [System.IO.Path]::GetFullPath([string]$process.Path) } } catch { }
    }
  }
  $runningPaths = @($runningPaths | Where-Object { $_ } | Select-Object -Unique)

  $savedPath = ''
  if (Test-Path -LiteralPath $PathFile -PathType Leaf) {
    try { $savedPath = [Environment]::ExpandEnvironmentVariables((Get-Content -LiteralPath $PathFile -Raw).Trim().Trim('"')) } catch { }
    if ($savedPath -and (Test-Path -LiteralPath $savedPath -PathType Container)) { $savedPath = Join-Path $savedPath 'terminal64.exe' }
    try { if ($savedPath) { $savedPath = [System.IO.Path]::GetFullPath($savedPath) } } catch { Write-Host '[X] Saved terminal path is invalid; preserved without fallback.'; exit 2 }
  }
  $configuredPath = ''
  if ($env:AURUM_MT5_PATH) {
    $configuredPath = [Environment]::ExpandEnvironmentVariables($env:AURUM_MT5_PATH.Trim().Trim('"'))
    if ($configuredPath -and (Test-Path -LiteralPath $configuredPath -PathType Container)) { $configuredPath = Join-Path $configuredPath 'terminal64.exe' }
    try { $configuredPath = [System.IO.Path]::GetFullPath($configuredPath) } catch { Write-Host '[X] Configured terminal path is invalid; no fallback.'; exit 2 }
  }

  # A saved/explicit installation is authoritative. Never replace it merely
  # because another installation is the only one running.
  $requiredPath = if ($configuredPath) { $configuredPath } else { $savedPath }
  if ($requiredPath -and !($runningPaths | Where-Object { $_ -ieq $requiredPath })) {
    Write-Host '[X] Configured MT5 installation does not match a visible running terminal. Configuration preserved; inspect locally. No fallback.' -ForegroundColor Red
    exit 2
  }
  if ($runningPaths.Count -eq 0) {
    Write-Host '[X] Running MT5 path is unavailable. Cannot verify installation; configuration preserved.' -ForegroundColor Red
    exit 2
  }
  $selectedRunningPath = $null
  foreach ($preferredPath in @($configuredPath, $savedPath)) {
    if ($preferredPath -and ($runningPaths | Where-Object { $_ -ieq $preferredPath })) {
      $selectedRunningPath = $preferredPath
      break
    }
  }
  if (!$selectedRunningPath -and $runningPaths.Count -eq 1) {
    $selectedRunningPath = $runningPaths[0]
  }
  if (!$selectedRunningPath -and $runningPaths.Count -gt 1 -and !$NoPrompt) {
    Write-Host '[!] Several MT5 installations are already running. Choose the Exness terminal; none will be closed.' -ForegroundColor Yellow
    for ($i = 0; $i -lt $runningPaths.Count; $i++) { Write-Host (('  {0}. {1}' -f ($i + 1), $runningPaths[$i])) }
    $answer = Read-Host 'Enter the number of the Exness terminal, or press Enter to skip'
    $number = 0
    if ([int]::TryParse($answer, [ref]$number) -and $number -ge 1 -and $number -le $runningPaths.Count) {
      $selectedRunningPath = $runningPaths[$number - 1]
    }
  }

  if ($selectedRunningPath -and !$requiredPath) {
    if ($NoPrompt -or (Read-Host ('Confirm this exact MT5 installation: ' + $selectedRunningPath + '. Type YES')) -cne 'YES') { exit 2 }
  }
  if ($selectedRunningPath) {
    if (!$requiredPath) { Save-TerminalPath $selectedRunningPath }
    Write-Host ('MT5 is already running; leaving it untouched and saving its path: ' + $selectedRunningPath) -ForegroundColor Green
  } else {
    Write-Host '[X] Ambiguous or unavailable MT5 installation; configuration preserved. No bridge start.' -ForegroundColor Red
    exit 2
  }
  exit 0
}

$explicitPath = if ($env:AURUM_MT5_PATH) { $env:AURUM_MT5_PATH.Trim().Trim('"') } else { '' }
if (!$explicitPath -and (Test-Path -LiteralPath $PathFile -PathType Leaf)) { $explicitPath = (Get-Content -LiteralPath $PathFile -Raw).Trim().Trim('"') }
if ($explicitPath -and !(Test-Path -LiteralPath ([Environment]::ExpandEnvironmentVariables($explicitPath)))) {
  Write-Host '[X] Configured terminal path is missing. Configuration preserved; no fallback.' -ForegroundColor Red
  exit 2
}
$script:Candidates = @()
if ($env:AURUM_MT5_PATH) { Add-TerminalCandidate $env:AURUM_MT5_PATH 'AURUM_MT5_PATH setting' 0 }
$storedPath = $PathFile
if (Test-Path -LiteralPath $storedPath) {
  try { Add-TerminalCandidate (Get-Content -LiteralPath $storedPath -Raw) 'previously selected Exness terminal' 1 } catch { }
}

# Look up registered MetaTrader/Exness terminal installations.
$registryRoots = @(
  'Registry::HKEY_CURRENT_USER\Software\MetaQuotes\Terminal',
  'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\MetaQuotes\Terminal',
  'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\MetaQuotes\Terminal'
)
foreach ($root in $registryRoots) {
  if (!(Test-Path -LiteralPath $root)) { continue }
  $keys = @()
  try { $keys += Get-Item -LiteralPath $root } catch { }
  try { $keys += Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue } catch { }
  foreach ($key in $keys) {
    try {
      $props = Get-ItemProperty -LiteralPath $key.PSPath
      $source = 'MetaTrader registry'
      if ($key.Name -match '(?i)exness') { $source = 'Exness registry' }
      foreach ($name in @('InstallPath', 'Path', 'TerminalPath')) {
        $property = $props.PSObject.Properties[$name]
        if ($property -and $property.Value) { Add-TerminalCandidate ([string]$property.Value) $source 2 }
      }
    } catch { }
  }
}

# Search named Desktop and Start Menu shortcuts, preferring an Exness-labelled shortcut.
try {
  $shell = New-Object -ComObject WScript.Shell
  $shortcutRoots = @(
    [Environment]::GetFolderPath('Desktop'),
    (Join-Path $env:PUBLIC 'Desktop'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique
  foreach ($folder in $shortcutRoots) {
    Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.BaseName -match '(?i)Exness|MetaTrader|MT5' } |
      ForEach-Object {
        try {
          $target = $shell.CreateShortcut($_.FullName).TargetPath
          $isExness = ($_.BaseName -match '(?i)Exness') -or ($target -match '(?i)Exness')
          $source = if ($isExness) { 'Exness shortcut' } else { 'MetaTrader shortcut' }
          $priority = if ($isExness) { 2 } else { 3 }
          Add-TerminalCandidate $target $source $priority
        } catch { }
      }
  }
} catch { }

# Common install locations and top-level Program Files folders (e.g. "MetaTrader 5 EXNESS"); no broad disk scan is done.
$programRoots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA, (Join-Path $env:LOCALAPPDATA 'Programs'))
foreach ($base in ($programRoots | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)) {
  foreach ($folder in @('MetaTrader 5 EXNESS', 'Exness MT5', 'Exness MetaTrader 5', 'Exness', 'MetaTrader 5', 'MetaTrader5')) {
    $isEx = $folder -match '(?i)Exness'
    Add-TerminalCandidate (Join-Path (Join-Path $base $folder) 'terminal64.exe') ($(if ($isEx) { 'Exness installation folder' } else { 'common installation folder' })) ($(if ($isEx) { 2 } else { 4 }))
  }
  foreach ($sub in (Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue)) {
    if ($sub.Name -match '(?i)Exness|MetaTrader|MT5') {
      $isEx = $sub.Name -match '(?i)Exness'
      $exe64 = Join-Path $sub.FullName 'terminal64.exe'
      $exe32 = Join-Path $sub.FullName 'terminal.exe'
      if (Test-Path -LiteralPath $exe64 -PathType Leaf) {
        Add-TerminalCandidate $exe64 ($(if ($isEx) { 'Exness installation folder' } else { 'common installation folder' })) ($(if ($isEx) { 2 } else { 4 }))
      } elseif (Test-Path -LiteralPath $exe32 -PathType Leaf) {
        Add-TerminalCandidate $exe32 ($(if ($isEx) { 'Exness installation folder' } else { 'common installation folder' })) ($(if ($isEx) { 2 } else { 4 }))
      }
    }
  }
}

# Use an explicitly configured or previously selected path first. Otherwise
# prefer an Exness-labelled install, then a single unambiguous MT5 install.
$preferred = @($script:Candidates | Where-Object { $_.Priority -le 1 } | Sort-Object Priority)
$exness = @($script:Candidates | Where-Object { $_.Source -match '(?i)Exness' -or $_.Path -match '(?i)Exness' } | Sort-Object Priority)
$pool = if ($preferred.Count -gt 0) { $preferred } elseif ($exness.Count -gt 0) { $exness } else { @($script:Candidates | Sort-Object Priority) }
$selected = $null
if ($pool.Count -gt 0) {
  $bestPriority = ($pool | Measure-Object -Property Priority -Minimum).Minimum
  $best = @($pool | Where-Object { $_.Priority -eq $bestPriority } | Select-Object -ExpandProperty Path -Unique)
  if ($best.Count -eq 1) { $selected = $best[0] }
}

if (!$selected -and $pool.Count -gt 1 -and !$NoPrompt) {
  $choices = @($pool | Sort-Object Priority | Select-Object -ExpandProperty Path -Unique)
  Write-Host '[!] Several MT5 installations were found. Choose the Exness terminal path; nothing will be closed.' -ForegroundColor Yellow
  for ($i = 0; $i -lt $choices.Count; $i++) { Write-Host (('  {0}. {1}' -f ($i + 1), $choices[$i])) }
  try {
    $answer = Read-Host 'Enter the number to start, or press Enter to skip'
    $number = 0
    if ([int]::TryParse($answer, [ref]$number) -and $number -ge 1 -and $number -le $choices.Count) { $selected = $choices[$number - 1] }
  } catch { }
}

if (!$selected) {
  # No deletion, fallback attach or configuration reset.
  if ($script:Candidates.Count -gt 1) {
    Write-Host '[!] MT5 selection skipped or ambiguous; not guessing or opening the wrong terminal.' -ForegroundColor Yellow
  } else {
    Write-Host '[!] Could not locate Exness MT5 automatically.' -ForegroundColor Yellow
  }
  Write-Host '    Bridge startup is blocked. Set AURUM_MT5_PATH in bridge\SETUP_AND_RUN.bat to the correct terminal64.exe.' -ForegroundColor Yellow
  Write-Host '    If MT5 is installed but not found, open it manually; this launcher will not close any existing terminal.' -ForegroundColor Yellow
  exit 2
}

if ($NoPrompt -or (Read-Host ('Start the configured MT5 installation ' + $selected + '? Type YES')) -cne 'YES') { exit 2 }
Write-Host ('MT5 is closed; starting: ' + $selected) -ForegroundColor Cyan
try {
  $mt5Dir = Split-Path -Parent $selected
  $process = Start-Process -FilePath $selected -WorkingDirectory $mt5Dir -WindowStyle Normal -PassThru
  if (!$explicitPath) { Save-TerminalPath $selected }
  # Give the GUI time to initialize before the bridge attaches. We do not
  # enter or store any account credentials; sign in to MT5 yourself if needed.
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 1
    try {
      $process.Refresh()
      if ($process.HasExited) { throw 'The MT5 process exited during startup.' }
      if ($process.MainWindowHandle -ne 0) { break }
    } catch { throw }
  }
  Write-Host 'MT5 launch requested. Existing MT5 instances are never closed or restarted.' -ForegroundColor Green
  exit 0
} catch {
  Write-Host ('[!] MT5 could not be started: ' + $_.Exception.Message) -ForegroundColor Yellow
  Write-Host '    Bridge startup is blocked; open the intended Exness MT5 manually and inspect its path.' -ForegroundColor Yellow
  exit 2
}
