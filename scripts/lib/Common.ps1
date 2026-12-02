# Fonctions partagées par les scripts de l'étape 10 (start-all, stop-all, reset-demo, seed-demo,
# shift-demo-dates, run-all-tests). À charger par « . (Join-Path $PSScriptRoot 'lib\Common.ps1') ».
#
# Windows PowerShell 5.1 : fichier en UTF-8 AVEC BOM (sinon les accents sont mal lus).
# Règles : aucun secret affiché (mots de passe, clés, jetons restent dans des variables) ; aucune
# suppression de données hors des bases de démonstration (voir Assert-DemoDatabase).

$script:RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # dossier scripts/lib → racine du dépôt
$script:RunDir = Join-Path $script:RepoRoot '.run'
$script:StateFile = Join-Path $script:RunDir 'platform.json'
$script:DefaultJavaHome = Join-Path $env:USERPROFILE '.jdks\openjdk-25'

# Console en UTF-8 (accents) ; sans effet si la console ne le permet pas.
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# --- Fichier .env ---------------------------------------------------------------------------------

function Read-DotEnv {
  $path = Join-Path $script:RepoRoot '.env'
  if (-not (Test-Path $path)) { return $null }
  $cfg = @{}
  Get-Content $path -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $cfg[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
  }
  $cfg
}

# --- Services de la plateforme (ordre de démarrage) ------------------------------------------------

# Kind : maven (mvnw -pl), python (venv du service IA), node (Vite). Health : URL qui doit répondre 200.
function Get-PlatformServices {
  @(
    [pscustomobject]@{ Name = 'config-server';        Kind = 'maven';  Port = 8888; Health = 'http://localhost:8888/actuator/health' }
    [pscustomobject]@{ Name = 'discovery-service';    Kind = 'maven';  Port = 8761; Health = 'http://localhost:8761/actuator/health' }
    [pscustomobject]@{ Name = 'api-gateway';          Kind = 'maven';  Port = 8080; Health = 'http://localhost:8080/actuator/health' }
    [pscustomobject]@{ Name = 'auth-service';         Kind = 'maven';  Port = 8081; Health = 'http://localhost:8081/actuator/health' }
    [pscustomobject]@{ Name = 'claim-service';        Kind = 'maven';  Port = 8082; Health = 'http://localhost:8082/actuator/health' }
    [pscustomobject]@{ Name = 'notification-service'; Kind = 'maven';  Port = 8083; Health = 'http://localhost:8083/actuator/health' }
    [pscustomobject]@{ Name = 'stats-service';        Kind = 'maven';  Port = 8084; Health = 'http://localhost:8084/actuator/health' }
    [pscustomobject]@{ Name = 'ai-classifier-service'; Kind = 'python'; Port = 8000; Health = 'http://127.0.0.1:8000/health' }
    [pscustomobject]@{ Name = 'frontend';             Kind = 'node';   Port = 5173; Health = 'http://localhost:5173/' }
  )
}

# --- Fichier d'état (.run/platform.json, ignoré par Git) ------------------------------------------

function Read-PlatformState {
  if (-not (Test-Path $script:StateFile)) { return $null }
  try { Get-Content $script:StateFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $null }
}

function Write-PlatformState($State) {
  if (-not (Test-Path $script:RunDir)) { New-Item -ItemType Directory -Path $script:RunDir | Out-Null }
  $json = $State | ConvertTo-Json -Depth 6
  [IO.File]::WriteAllText($script:StateFile, $json, (New-Object Text.UTF8Encoding($false)))
}

# Garde-fou (décision utilisateur, étape 10) : les scripts qui CRÉENT des données (seed, Playwright)
# refusent de tourner si la plateforme n'a pas été lancée par start-all.ps1 -Demo.
function Assert-DemoMode([switch]$AllowWorkDb) {
  if ($AllowWorkDb) {
    Write-Host "ATTENTION : -AllowWorkDb, aucun contrôle du mode (les données iront dans la base en cours)." -ForegroundColor Yellow
    return
  }
  $state = Read-PlatformState
  if (-not $state -or $state.mode -ne 'demo') {
    Write-Host "Refusé : la plateforme n'est pas en mode démonstration." -ForegroundColor Red
    Write-Host "Lancez d'abord : powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Demo"
    Write-Host "(ou -AllowWorkDb pour passer outre, à vos risques : les données iront dans la base de travail)."
    exit 2
  }
}

# --- Réseau ---------------------------------------------------------------------------------------

# Processus à l'écoute sur un port (aucune action : simple liste).
function Get-PortOwner([int]$Port) {
  $conns = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
  foreach ($c in $conns) {
    $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    [pscustomobject]@{ Port = $Port; Pid = $c.OwningProcess; Name = $(if ($p) { $p.ProcessName } else { '?' }) }
  }
}

function Test-HttpOk([string]$Url, [int]$TimeoutSec = 3) {
  try {
    $req = [Net.HttpWebRequest]::Create($Url)
    $req.Timeout = $TimeoutSec * 1000
    $req.Method = 'GET'
    $res = $req.GetResponse()
    $code = [int]$res.StatusCode
    $res.Close()
    return ($code -ge 200 -and $code -lt 300)
  } catch { return $false }
}

# --- Client HTTP (API via la gateway) -------------------------------------------------------------

Add-Type -AssemblyName System.Net.Http
$script:Http = New-Object System.Net.Http.HttpClient
$script:Http.Timeout = [TimeSpan]::FromSeconds(60)
$script:ApiBase = 'http://localhost:8080'

# Appel JSON : renvoie { Status (0 = réseau), Body (JSON décodé ou $null), Text }.
# Les erreurs HTTP ne lèvent pas d'exception : le corps est lu directement (pas d'ErrorDetails 5.1).
function Invoke-Api([string]$Method, [string]$Path, [string]$Token, $Body) {
  $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), "$script:ApiBase$Path")
  if ($Token) { $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token) }
  if ($null -ne $Body) {
    $json = ConvertTo-Json $Body -Depth 6 -Compress
    $req.Content = New-Object System.Net.Http.StringContent($json, [Text.Encoding]::UTF8, 'application/json')
  }
  Send-ApiRequest $req
}

# Envoi multipart d'un fichier (pièce jointe). Les octets passent par [byte[]] (jamais par le pipeline).
function Invoke-ApiUpload([string]$Path, [string]$Token, [string]$FileName, [byte[]]$Bytes, [string]$ContentType) {
  $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$script:ApiBase$Path")
  $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token)
  $form = New-Object System.Net.Http.MultipartFormDataContent
  $part = New-Object System.Net.Http.ByteArrayContent(, $Bytes)
  $part.Headers.ContentType = New-Object System.Net.Http.Headers.MediaTypeHeaderValue($ContentType)
  $form.Add($part, 'files', $FileName)   # partie « files » attendue par claim-service
  $req.Content = $form
  Send-ApiRequest $req
}

function Send-ApiRequest($Request) {
  try { $res = $script:Http.SendAsync($Request).GetAwaiter().GetResult() }
  catch { return [pscustomobject]@{ Status = 0; Body = $null; Text = '' } }
  $text = [Text.Encoding]::UTF8.GetString($res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
  $data = $null
  if ($text) { try { $data = ConvertFrom-Json $text } catch { } }
  [pscustomobject]@{ Status = [int]$res.StatusCode; Body = $data; Text = $text }
}

# Jeton ou $null (jamais affiché).
function Get-ApiToken([string]$Email, [string]$Password) {
  $r = Invoke-Api POST '/api/auth/login' $null @{ email = $Email; password = $Password }
  if ($r.Status -eq 200) { $r.Body.accessToken } else { $null }
}

# --- PostgreSQL (conteneur reclamations-postgres) ------------------------------------------------

# Bases de démonstration : SEULES cibles autorisées pour une opération destructrice.
$script:DemoDatabases = @('auth_db_demo', 'claim_db_demo', 'notification_db_demo', 'stats_db_demo')

function Assert-DemoDatabase([string]$Database) {
  if ($script:DemoDatabases -notcontains $Database -or -not $Database.EndsWith('_demo')) {
    throw "Refusé : '$Database' n'est pas une base de démonstration (autorisées : $($script:DemoDatabases -join ', '))."
  }
}

# Lance « docker <arguments> » et lui envoie $InputText par l'ENTRÉE STANDARD, en UTF-8 SANS BOM,
# fins de ligne LF. Piège .NET Framework : Process.Start crée l'écrivain de l'entrée standard avec
# Console.InputEncoding et AutoFlush, ce qui écrit IMMÉDIATEMENT un BOM si cet encodage est UTF-8
# (« ﻿rabbitmqctl: not found ») ; on le remplace donc le temps du démarrage.
function Invoke-DockerWithInput([string]$Arguments, [string]$InputText) {
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = 'docker'
  $psi.Arguments = $Arguments
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  $previous = [Console]::InputEncoding
  try {
    [Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
    $p = [Diagnostics.Process]::Start($psi)
  } finally {
    try { [Console]::InputEncoding = $previous } catch { }
  }
  $bytes = (New-Object Text.UTF8Encoding($false)).GetBytes(($InputText -replace "`r", ''))
  $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
  $p.StandardInput.Close()
  $errTask = $p.StandardError.ReadToEndAsync()
  $out = $p.StandardOutput.ReadToEnd()
  $p.WaitForExit()
  [pscustomobject]@{ ExitCode = $p.ExitCode; Output = $out; Error = $errTask.Result }
}

# Exécute du SQL par l'entrée standard de psql (pas de guillemets imbriqués dans docker exec).
# Renvoie { ExitCode, Output, Error } ; -Csv : sortie sans alignement, séparateur « | ».
# $POSTGRES_USER est développé DANS le conteneur (sh) : rien de sensible sur la ligne de commande.
function Invoke-Psql([string]$Database, [string]$Sql, [switch]$Csv) {
  $flags = if ($Csv) { "-q -A -t -F '|'" } else { '-q' }
  Invoke-DockerWithInput "exec -i reclamations-postgres sh -c ""psql -v ON_ERROR_STOP=1 $flags -U `$POSTGRES_USER -d $Database""" $Sql
}

# Exécute un script sh DANS un conteneur, envoyé par l'entrée standard.
function Invoke-ContainerShell([string]$Container, [string]$Script) {
  Invoke-DockerWithInput "exec -i $Container sh" $Script
}

# Hôte virtuel RabbitMQ « demo » (nom FIXE) : création si absent + droits pour l'utilisateur du .env
# (variable RABBITMQ_DEFAULT_USER du conteneur, jamais affichée). Idempotent, ne supprime rien.
function Initialize-DemoVhost {
  $r = Invoke-ContainerShell 'reclamations-rabbitmq' @'
set -e
rabbitmqctl -q list_vhosts | grep -qx demo || rabbitmqctl -q add_vhost demo
rabbitmqctl -q set_permissions -p demo "$RABBITMQ_DEFAULT_USER" ".*" ".*" ".*"
'@
  return ($r.ExitCode -eq 0)
}

function Test-DockerReady {
  $null = & docker info --format '{{.ServerVersion}}' 2>$null
  return ($LASTEXITCODE -eq 0)
}

# --- Affichage ------------------------------------------------------------------------------------

$script:CheckOk = 0; $script:CheckKo = 0
function Write-Check([string]$Label, [bool]$Condition, [string]$Detail = '') {
  if ($Condition) { Write-Host "OK     $Label" -ForegroundColor Green; $script:CheckOk++ }
  else { Write-Host "ECHEC  $Label $Detail" -ForegroundColor Red; $script:CheckKo++ }
}
function Write-Info([string]$Text) { Write-Host "       $Text" -ForegroundColor DarkGray }
function Write-Step([string]$Text) { Write-Host ""; Write-Host "########## $Text ##########" -ForegroundColor Cyan }
