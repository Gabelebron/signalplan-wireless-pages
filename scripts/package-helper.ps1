param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
$root = Split-Path -Parent $PSScriptRoot
$code = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'signalplan-ai.mjs')).Replace('../backend/engineering.mjs','./engineering.mjs')
[IO.File]::WriteAllText((Join-Path $Destination 'signalplan-ai.mjs'), $code,[Text.UTF8Encoding]::new($false))
$files = @('signalplan-ai.mjs','engineering.mjs','Start SignalPlan AI.cmd','Forget saved key.cmd','Read me.txt')
Copy-Item -LiteralPath (Join-Path $root 'backend/engineering.mjs') -Destination $Destination -Force
foreach ($file in $files[2..4]) {
  $content = [IO.File]::ReadAllText((Join-Path $PSScriptRoot $file)) -replace "\r?\n","`r`n"
  [IO.File]::WriteAllText((Join-Path $Destination $file),$content,[Text.UTF8Encoding]::new($false))
}
Compress-Archive -LiteralPath ($files | ForEach-Object { Join-Path $Destination $_ }) -DestinationPath (Join-Path $root 'signalplan-ai.zip') -Force
