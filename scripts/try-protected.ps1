# Switches on Windows' ransomware protection and uses the app with Documents as its save folder.
# Every file must still be saved, without anyone changing a setting. Only for GitHub's test computers.
param([string]$App)
if (-not $env:GITHUB_ACTIONS) { throw 'This only runs on GitHub''s test computers.' }
Set-MpPreference -DisableRealtimeMonitoring $false
Set-MpPreference -EnableControlledFolderAccess Enabled
Start-Sleep 5
"protection: realtime $((Get-MpComputerStatus).RealTimeProtectionEnabled), folders $((Get-MpPreference).EnableControlledFolderAccess)"
$env:SAVES = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'MorphKit'
$env:PROTECTED = '1'
New-Item -ItemType Directory -Force $env:SAVES | Out-Null
node scripts/try-app.mjs $App tried/protected
$result = $LASTEXITCODE
Set-MpPreference -EnableControlledFolderAccess Disabled
$env:SAVES = $env:PROTECTED = $null
exit $result
