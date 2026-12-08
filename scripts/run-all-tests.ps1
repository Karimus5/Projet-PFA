# Lance TOUS les tests et écrit un résumé (preuve pour le rapport) dans reports/tests-summary.md.
#
#   powershell -ExecutionPolicy Bypass -File scripts\run-all-tests.ps1
#
# Ordre : 1. mvnw clean verify (services ARRÊTÉS d'abord, avec votre accord : sous Windows, un
# service lancé par spring-boot:run verrouille target/ et « clean » échoue) ; 2. pytest (service
# IA) ; 3. npm test (Vitest) ; 4. plateforme de DÉMONSTRATION démarrée (start-all.ps1 -Demo) ;
# 5. scripts d'intégration (test-notifications, test-live-updates, test-stats) ; 6. Playwright.
# Les tests d'intégration et Playwright créent leurs propres comptes dans les bases de DÉMONSTRATION
# (jamais dans les bases de travail).
#
# Options : -Yes (accord donné d'avance pour arrêter les services, affiché dans le résumé),
# -SkipMaven, -SkipPython, -SkipFrontend, -SkipIntegration, -SkipE2E, -StopAfter (arrête la
# plateforme à la fin). Journaux complets : reports/logs/ (ignoré par Git).
# test-claim-service.ps1 n'est pas lancé : il affiche ses résultats pour une lecture humaine, sans
# verdict OK/ECHEC ni code de sortie (ses scénarios sont couverts par Maven, test-live-updates et
# Playwright).

param(
  [switch]$Yes,
  [switch]$SkipMaven,
  [switch]$SkipPython,
  [switch]$SkipFrontend,
  [switch]$SkipIntegration,
  [switch]$SkipE2E,
  [switch]$StopAfter
)

$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'lib\Common.ps1')
$root = $script:RepoRoot
$reports = Join-Path $root 'reports'
$logs = Join-Path $reports 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$startedAll = Get-Date
$results = New-Object System.Collections.ArrayList
$notes = @()

$javaHome = if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) { $env:JAVA_HOME } else { $script:DefaultJavaHome }
$env:JAVA_HOME = $javaHome
$env:Path = "$javaHome\bin;$env:Path"
$python = Join-Path $root 'services\ai-classifier-service\venv\Scripts\python.exe'

function Add-Result([string]$Suite, [int]$Total, [int]$Passed, [int]$Failed, [int]$Skipped, [double]$Seconds, [string]$Detail = '') {
  $ok = ($Failed -eq 0 -and $Total -gt 0)
  [void]$results.Add([pscustomobject]@{ Suite = $Suite; Total = $Total; Passed = $Passed; Failed = $Failed; Skipped = $Skipped; Seconds = [math]::Round($Seconds); Ok = $ok; Detail = $Detail })
  $color = if ($ok) { 'Green' } else { 'Red' }
  Write-Host ("{0} {1} : {2} test(s), {3} réussi(s), {4} échec(s), {5} ignoré(s), {6} s {7}" -f $(if ($ok) { 'OK   ' } else { 'ECHEC' }), $Suite, $Total, $Passed, $Failed, $Skipped, [math]::Round($Seconds), $Detail) -ForegroundColor $color
}

# Lit des rapports JUnit XML → { Total, Failed, Skipped }.
function Read-JUnit([string[]]$Files) {
  $t = 0; $f = 0; $s = 0
  foreach ($file in $Files) {
    try { [xml]$x = [IO.File]::ReadAllText($file) } catch { continue }
    $suites = if ($x.testsuites) { @($x.testsuites.testsuite) } else { @($x.testsuite) }
    foreach ($su in $suites) {
      if (-not $su) { continue }
      $t += [int]$su.tests; $f += [int]$su.failures + [int]$su.errors; $s += [int]$su.skipped
    }
  }
  [pscustomobject]@{ Total = $t; Failed = $f; Skipped = $s }
}

# Exécute une commande (cmd /c) avec sortie dans un journal ; renvoie { ExitCode, Seconds }.
function Invoke-Logged([string]$Name, [string]$WorkDir, [string]$CommandLine) {
  $log = Join-Path $logs "$Name.log"
  $t0 = Get-Date
  Push-Location $WorkDir
  try { cmd /c "$CommandLine > `"$log`" 2>&1" } finally { Pop-Location }
  [pscustomobject]@{ ExitCode = $LASTEXITCODE; Seconds = ((Get-Date) - $t0).TotalSeconds; Log = $log }
}

function First-Line([string]$CommandLine) {
  try { ((cmd /c "$CommandLine 2>&1") | Where-Object { $_ } | Select-Object -First 1).ToString().Trim() } catch { '?' }
}

# --- Versions des outils ---------------------------------------------------------------------------
Write-Step 'Versions des outils'
$versions = [ordered]@{
  'Système'          = (Get-CimInstance Win32_OperatingSystem).Caption + ' ' + (Get-CimInstance Win32_OperatingSystem).Version
  'PowerShell'       = $PSVersionTable.PSVersion.ToString()
  'Java'             = First-Line "`"$javaHome\bin\java.exe`" -version"
  'Maven (wrapper)'  = First-Line "`"$root\mvnw.cmd`" -v -q"
  'Python'           = First-Line "`"$python`" --version"
  'pytest'           = First-Line "`"$python`" -m pytest --version"
  'Node.js'          = First-Line 'node -v'
  'npm'              = First-Line 'npm -v'
  'Playwright'       = First-Line "`"$root\frontend\node_modules\.bin\playwright.cmd`" --version"
  'Docker'           = First-Line 'docker version --format "{{.Server.Version}}"'
  'Commit Git'       = (First-Line "git -C `"$root`" rev-parse --short HEAD") + $(if ((cmd /c "git -C `"$root`" status --porcelain") ) { ' (modifications non commitées)' } else { '' })
}
foreach ($k in $versions.Keys) { Write-Host ("  {0,-16} {1}" -f $k, $versions[$k]) }

# --- 1. Maven ---------------------------------------------------------------------------------------
if (-not $SkipMaven) {
  Write-Step '1. mvnw clean verify (tous les modules)'
  $state = Read-PlatformState
  $running = $state -and @($state.services | Where-Object { Get-Process -Id $_.pid -ErrorAction SilentlyContinue }).Count
  if ($running) {
    Write-Host "La plateforme lancée par start-all tourne (mode $($state.mode)). Elle doit être ARRÊTÉE pour « clean »." -ForegroundColor Yellow
    if ($Yes) { Write-Host "Accord donné par l'option -Yes : arrêt des services lancés par start-all." ; $notes += "Services arrêtés avant Maven (accord : option -Yes)." }
    else {
      $answer = Read-Host "Arrêter les services lancés par start-all.ps1 ? (O/N)"
      if ($answer -notmatch '^[oOyY]') { Write-Host "Refusé : tests arrêtés, rien n'a été modifié." -ForegroundColor Red; exit 1 }
      $notes += "Services arrêtés avant Maven (accord donné interactivement)."
    }
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'stop-all.ps1') | Out-Host
  }
  $r = Invoke-Logged 'maven' $root '.\mvnw.cmd -B clean verify'
  $modules = @()
  foreach ($dir in Get-ChildItem $root -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'pom.xml') }) {
    $files = @(Get-ChildItem (Join-Path $dir.FullName 'target\surefire-reports') -Filter 'TEST-*.xml' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    $files += @(Get-ChildItem (Join-Path $dir.FullName 'target\failsafe-reports') -Filter 'TEST-*.xml' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    if (-not $files.Count) { continue }
    $j = Read-JUnit $files
    $modules += [pscustomobject]@{ Module = $dir.Name; Total = $j.Total; Failed = $j.Failed; Skipped = $j.Skipped }
  }
  $sumT = ($modules | Measure-Object Total -Sum).Sum; $sumF = ($modules | Measure-Object Failed -Sum).Sum; $sumS = ($modules | Measure-Object Skipped -Sum).Sum
  if ($r.ExitCode -ne 0 -and $sumF -eq 0) { $sumF = 1; $notes += "Maven : code de sortie $($r.ExitCode) sans test en échec (compilation ? voir reports/logs/maven.log)." }
  Add-Result "Maven (JUnit, $(@($modules).Count) modules)" $sumT ($sumT - $sumF - $sumS) $sumF $sumS $r.Seconds
  foreach ($m in $modules) { Write-Info ("{0,-24} {1,4} test(s), {2} échec(s), {3} ignoré(s)" -f $m.Module, $m.Total, $m.Failed, $m.Skipped) }
  $script:MavenModules = $modules
}

# --- 2. pytest --------------------------------------------------------------------------------------
if (-not $SkipPython) {
  Write-Step '2. pytest (ai-classifier-service)'
  $xml = Join-Path $logs 'pytest.xml'
  Remove-Item $xml -ErrorAction SilentlyContinue
  $r = Invoke-Logged 'pytest' (Join-Path $root 'services\ai-classifier-service') ".\venv\Scripts\python.exe -m pytest -q -p no:cacheprovider --junitxml=`"$xml`""
  $j = Read-JUnit @($xml)
  if ($r.ExitCode -ne 0 -and $j.Failed -eq 0) { $j.Failed = 1 }
  Add-Result 'pytest (service IA)' $j.Total ($j.Total - $j.Failed - $j.Skipped) $j.Failed $j.Skipped $r.Seconds
}

# --- 3. Vitest --------------------------------------------------------------------------------------
if (-not $SkipFrontend) {
  Write-Step '3. npm test (Vitest, frontend)'
  $xml = Join-Path $logs 'vitest.xml'
  Remove-Item $xml -ErrorAction SilentlyContinue
  $r = Invoke-Logged 'vitest' (Join-Path $root 'frontend') "npx.cmd vitest run --reporter=default --reporter=junit --outputFile.junit=`"$xml`""
  $j = Read-JUnit @($xml)
  if ($r.ExitCode -ne 0 -and $j.Failed -eq 0) { $j.Failed = 1 }
  Add-Result 'Vitest (frontend)' $j.Total ($j.Total - $j.Failed - $j.Skipped) $j.Failed $j.Skipped $r.Seconds
}

# --- 4. Plateforme de démonstration -----------------------------------------------------------------
if (-not ($SkipIntegration -and $SkipE2E)) {
  Write-Step '4. Plateforme de démonstration'
  $state = Read-PlatformState
  $running = $state -and @($state.services | Where-Object { Get-Process -Id $_.pid -ErrorAction SilentlyContinue }).Count
  if ($running -and $state.mode -ne 'demo') {
    Write-Host "Une plateforme tourne en mode $($state.mode) : les tests d'intégration exigent le mode démo." -ForegroundColor Red
    Write-Host "Arrêtez-la (scripts\stop-all.ps1) puis relancez ce script." ; exit 1
  }
  if (-not $running) {
    $t0 = Get-Date
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'start-all.ps1') -Demo | Tee-Object -FilePath (Join-Path $logs 'start-all.log') | Out-Host
    if ($LASTEXITCODE -ne 0) { Add-Result 'Démarrage de la plateforme (démo)' 1 0 1 0 ((Get-Date) - $t0).TotalSeconds; $SkipIntegration = $true; $SkipE2E = $true }
    else { $notes += "Plateforme de démonstration démarrée en $([int]((Get-Date) - $t0).TotalSeconds) s." }
  } else { Write-Info "Plateforme de démonstration déjà lancée." }
}

# --- 5. Scripts d'intégration -----------------------------------------------------------------------
if (-not $SkipIntegration) {
  Write-Step "5. Scripts d'intégration (via la gateway, base de démonstration)"
  foreach ($name in 'test-notifications', 'test-live-updates', 'test-stats') {
    $log = Join-Path $logs "$name.log"
    $t0 = Get-Date
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "$name.ps1") *> $log
    $code = $LASTEXITCODE
    $text = [IO.File]::ReadAllText($log)
    $okCount = ([regex]::Matches($text, '(?m)^OK\s')).Count
    $koCount = ([regex]::Matches($text, '(?m)^ECHEC\s')).Count
    if ($code -ne 0 -and $koCount -eq 0) { $koCount = 1 }
    Add-Result "Intégration : $name.ps1" ($okCount + $koCount) $okCount $koCount 0 ((Get-Date) - $t0).TotalSeconds
  }
}

# --- 6. Playwright ----------------------------------------------------------------------------------
if (-not $SkipE2E) {
  Write-Step '6. Playwright (Chromium, plateforme de démonstration)'
  $json = Join-Path $root 'frontend\test-results\e2e-results.json'
  Remove-Item $json -ErrorAction SilentlyContinue
  $r = Invoke-Logged 'playwright' (Join-Path $root 'frontend') 'npx.cmd playwright test'
  $total = 0; $passed = 0; $failed = 0; $skipped = 0
  if (Test-Path $json) {
    $res = [IO.File]::ReadAllText($json) | ConvertFrom-Json
    $passed = [int]$res.stats.expected; $failed = [int]$res.stats.unexpected + [int]$res.stats.flaky; $skipped = [int]$res.stats.skipped
    $total = $passed + $failed + $skipped
  }
  if ($r.ExitCode -ne 0 -and $failed -eq 0) { $failed = 1 }
  Add-Result 'Playwright (bout en bout)' $total $passed $failed $skipped $r.Seconds
}

if ($StopAfter) { & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'stop-all.ps1') | Out-Host }

# --- Résumé -----------------------------------------------------------------------------------------
$elapsed = (Get-Date) - $startedAll
$allOk = @($results | Where-Object { -not $_.Ok }).Count -eq 0 -and $results.Count -gt 0
$tot = ($results | Measure-Object Total -Sum).Sum; $pas = ($results | Measure-Object Passed -Sum).Sum
$fai = ($results | Measure-Object Failed -Sum).Sum; $ski = ($results | Measure-Object Skipped -Sum).Sum

$md = New-Object Text.StringBuilder
[void]$md.AppendLine('# Résumé des tests')
[void]$md.AppendLine()
# Heure : celle de l'horloge du PC (Windows), avec son fuseau et l'heure UTC, pour lever toute
# ambiguïté. Java utilise sa propre base de fuseaux (IANA) : sur ce poste, Windows calcule
# « Morocco Standard Time » en UTC+00:00 alors que Java applique Africa/Casablanca en UTC+01:00 ;
# les heures des journaux Maven / Spring peuvent donc différer d'une heure (signalé ci-dessous).
$now = Get-Date
$offset = [TimeZoneInfo]::Local.GetUtcOffset($now)
$offsetText = 'UTC{0}{1:hh\:mm}' -f $(if ($offset -lt [TimeSpan]::Zero) { '-' } else { '+' }), $offset.Duration()
$whenText = "$($now.ToString('yyyy-MM-dd HH:mm')) (heure du PC, fuseau Windows « $([TimeZoneInfo]::Local.Id) », $offsetText ; soit $($now.ToUniversalTime().ToString('HH:mm')) UTC)"
$mavenLog = Join-Path $logs 'maven.log'
if (Test-Path $mavenLog) {
  $finished = Select-String -Path $mavenLog -Pattern 'Finished at: \S+?([+-]\d\d:\d\d|Z)\s*$' | Select-Object -Last 1
  if ($finished) {
    $javaOffset = $finished.Matches[0].Groups[1].Value
    $pcOffset = $offsetText.Substring(3)
    if ($javaOffset -eq 'Z') { $javaOffset = '+00:00' }
    if ($javaOffset -ne $pcOffset) {
      $notes += "Fuseau : Java (base IANA) calcule UTC$javaOffset alors que Windows calcule $offsetText : les heures des journaux Maven / Spring (reports/logs/) diffèrent de l'heure du PC. Les heures de ce résumé sont celles du PC."
    }
  }
}
[void]$md.AppendLine("Généré par ``scripts/run-all-tests.ps1`` le $whenText ; durée totale : $([int][Math]::Floor($elapsed.TotalMinutes)) min $($elapsed.Seconds) s.")
[void]$md.AppendLine()
[void]$md.AppendLine("**Résultat global : $(if ($allOk) { 'TOUT VERT' } else { 'ÉCHECS' })** — $tot tests, $pas réussis, $fai en échec, $ski ignorés.")
[void]$md.AppendLine()
[void]$md.AppendLine('| Suite | Tests | Réussis | Échecs | Ignorés | Durée | Statut |')
[void]$md.AppendLine('|---|---:|---:|---:|---:|---:|---|')
foreach ($x in $results) { [void]$md.AppendLine("| $($x.Suite) | $($x.Total) | $($x.Passed) | $($x.Failed) | $($x.Skipped) | $($x.Seconds) s | $(if ($x.Ok) { 'OK' } else { 'ÉCHEC' }) |") }
if ($script:MavenModules) {
  [void]$md.AppendLine()
  [void]$md.AppendLine('## Détail Maven par module')
  [void]$md.AppendLine()
  [void]$md.AppendLine('| Module | Tests | Échecs | Ignorés |')
  [void]$md.AppendLine('|---|---:|---:|---:|')
  foreach ($m in $script:MavenModules) { [void]$md.AppendLine("| $($m.Module) | $($m.Total) | $($m.Failed) | $($m.Skipped) |") }
}
[void]$md.AppendLine()
[void]$md.AppendLine('## Environnement')
[void]$md.AppendLine()
foreach ($k in $versions.Keys) { [void]$md.AppendLine("- $k : $($versions[$k])") }
[void]$md.AppendLine()
[void]$md.AppendLine('## Remarques')
[void]$md.AppendLine()
[void]$md.AppendLine('- Les scripts d''intégration et Playwright tournent contre la plateforme de DÉMONSTRATION (profil `demo`, bases `*_db_demo`) ; ils créent leurs propres comptes.')
[void]$md.AppendLine('- Intégration : un « test » = une vérification OK/ECHEC du script. `test-claim-service.ps1` n''est pas inclus (résultats à lire, sans verdict automatique).')
[void]$md.AppendLine('- Journaux complets : `reports/logs/` (non versionné) ; rapport Playwright : `frontend/playwright-report/`.')
foreach ($n in $notes) { [void]$md.AppendLine("- $n") }
[IO.File]::WriteAllText((Join-Path $reports 'tests-summary.md'), $md.ToString(), (New-Object Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "================ RÉSUMÉ ================" -ForegroundColor Cyan
foreach ($x in $results) { Write-Host ("{0,-6} {1,-42} {2,5} tests  {3,5} OK  {4,3} échec(s)  {5,3} ignoré(s)  {6,5} s" -f $(if ($x.Ok) { 'OK' } else { 'ECHEC' }), $x.Suite, $x.Total, $x.Passed, $x.Failed, $x.Skipped, $x.Seconds) -ForegroundColor $(if ($x.Ok) { 'Green' } else { 'Red' }) }
Write-Host ("TOTAL : {0} tests, {1} réussis, {2} en échec, {3} ignorés ({4} min)" -f $tot, $pas, $fai, $ski, [int][Math]::Floor($elapsed.TotalMinutes))
Write-Host "Résumé enregistré : reports\tests-summary.md"
if ($allOk) { Write-Host "TOUT VERT" -ForegroundColor Green; exit 0 }
exit 1
