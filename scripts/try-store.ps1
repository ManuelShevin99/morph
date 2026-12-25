# Installs the trial Store package on a throwaway test computer and uses it for real.
# Only for test computers: it makes that computer trust a certificate created on the spot.
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'This only runs on GitHub''s test computers.' }
$package = (Get-Item dist/MorphKit-*-Store-Test.appx).FullName
$cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=MorphKit Test' -KeyUsage DigitalSignature -FriendlyName 'MorphKit Test' -CertStoreLocation Cert:\CurrentUser\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
Export-Certificate -Cert $cert -FilePath "$env:RUNNER_TEMP\test.cer" | Out-Null
Import-Certificate -FilePath "$env:RUNNER_TEMP\test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
$signed = "$env:RUNNER_TEMP\MorphKit.appx"
Copy-Item $package $signed
& $signtool.FullName sign /fd SHA256 /sha1 $cert.Thumbprint $signed
if ($LASTEXITCODE) { throw 'The trial package could not be signed.' }
Import-Module Appx -UseWindowsPowerShell -WarningAction SilentlyContinue
Add-AppxPackage -Path $signed
$app = Get-AppxPackage MorphTest.MorphKit
"installed $($app.PackageFullName), status $($app.Status)"
node scripts/try-app.mjs "store:$($app.PackageFamilyName)!MorphKit" tried
$result = $LASTEXITCODE
'--- the same, with ransomware protection on'
./scripts/try-protected.ps1 -App "store:$($app.PackageFamilyName)!MorphKit"
if ($LASTEXITCODE) { $result = 1 }
'the app''s own files:'
Get-ChildItem "$env:LOCALAPPDATA\Packages\$($app.PackageFamilyName)\LocalCache" -Recurse -Depth 2 -ErrorAction SilentlyContinue | Select-Object -First 15 | ForEach-Object { "  $($_.FullName.Substring($env:LOCALAPPDATA.Length))" }
Get-AppxPackage MorphTest.MorphKit | Remove-AppxPackage
"left after uninstalling: $(@(Get-AppxPackage MorphTest.MorphKit).Count)"

# Microsoft's own checker, the same kind of checks the Store runs. Reported, not required.
$kit = "${env:ProgramFiles(x86)}\Windows Kits\10\App Certification Kit\appcert.exe"
if (Test-Path $kit) {
  $report = "$PWD\tried\certification.xml"
  $check = Start-Process $kit -ArgumentList 'test', '-appxpackagepath', "`"$signed`"", '-reportoutputpath', "`"$report`"" -PassThru -NoNewWindow
  if (-not $check.WaitForExit(600000)) { $check.Kill(); 'the certification check took too long' }
  if (Test-Path $report) {
    $xml = [xml](Get-Content $report)
    "certification: $($xml.REPORT.OVERALL_RESULT)"
    foreach ($t in $xml.SelectNodes('//TEST')) { $r = $t.RESULT.InnerText.Trim(); "  $r  $($t.NAME)"; if ($r -ne 'PASS') { foreach ($m in $t.SelectNodes('.//MESSAGE') | Select-Object -First 6) { "      $($m.TEXT)" } } }
  } else { 'certification: no report' }
} else { 'certification kit is not on this computer' }
exit $result
