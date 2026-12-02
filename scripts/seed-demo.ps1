# Jeu de données de DÉMONSTRATION créé par l'API (via la gateway), étape 10.
#
#   powershell -ExecutionPolicy Bypass -File scripts\seed-demo.ps1
#
# Prérequis : plateforme lancée par « scripts\start-all.ps1 -Demo » (sinon refus ; -AllowWorkDb pour
# passer outre, déconseillé). Le service IA doit tourner pour les classements automatiques (sinon les
# réclamations sont classées à la main et le script le signale).
#
# Contenu (scripts\demo\demo-data.json, personnes fictives) : l'admin du .env, 6 agents (2 par
# service), 5 clients, 30 réclamations dans tous les statuts et les 3 catégories, commentaires
# publics et internes, un complément, 3 pièces jointes générées (PDF, PNG), classements IA confirmés,
# corrigés et à confirmer, classements manuels (confiance faible), une réclamation rejetée, une
# réouverte. Les textes ont été vérifiés avec le modèle v1.0.0 (confiance haute ou sous le seuil).
#
# Mots de passe : générés au hasard, enregistrés dans demo-accounts.local.json à la racine (ignoré
# par Git), JAMAIS affichés. Le fichier n'est jamais écrasé : seules les entrées manquantes sont
# ajoutées. L'admin reste celui du .env.
#
# Idempotent : comptes existants réutilisés (409), agents déjà rattachés ignorés, réclamation déjà
# présente (même titre pour le même client) ignorée. Rien n'est jamais supprimé.
# À la fin : resynchronisation de stats-service, puis liste des comptes (sans mot de passe).

param([switch]$AllowWorkDb)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\Common.ps1')
Assert-DemoMode -AllowWorkDb:$AllowWorkDb

$cfg = Read-DotEnv
if (-not $cfg -or -not $cfg.ADMIN_EMAIL -or -not $cfg.ADMIN_PASSWORD) { Write-Host ".env absent ou sans ADMIN_EMAIL / ADMIN_PASSWORD." -ForegroundColor Red; exit 1 }
$data = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'demo\demo-data.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json
$credFile = Join-Path $script:RepoRoot 'demo-accounts.local.json'
$started = Get-Date

# --- Mots de passe (fichier local, jamais affichés) -----------------------------------------------
$creds = @{}
if (Test-Path $credFile) {
  $raw = [IO.File]::ReadAllText($credFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
  foreach ($a in @($raw.accounts)) { $creds[$a.email] = $a }
}
function Save-Credentials {
  $list = @($creds.Values | Sort-Object role, email | ForEach-Object { [ordered]@{ role = $_.role; name = $_.name; email = $_.email; password = $_.password } })
  $doc = [ordered]@{ _comment = 'Comptes de démonstration (seed-demo.ps1). Fichier local ignoré par Git : ne pas le partager.'; accounts = $list }
  [IO.File]::WriteAllText($credFile, ($doc | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
}
function New-Password {
  $alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  $bytes = New-Object byte[] 18
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
}
# « Karim Idrissi » → karim.idrissi@<domaine>
function Get-DemoEmail([string]$Name) {
  $plain = $Name.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', ''
  (($plain.ToLowerInvariant() -replace '[^a-z ]', '').Trim() -replace '\s+', '.') + '@' + $data.domain
}

# --- 1. Connexion admin et attente des services ----------------------------------------------------
Write-Step '1. Connexion admin et services'
$admin = Get-ApiToken $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD
Write-Check "Connexion de l'admin du .env" ([bool]$admin)
if (-not $admin) { exit 1 }
$deadline = (Get-Date).AddSeconds(90)
do {
  $ready = ((Invoke-Api GET '/api/claims/services' $admin).Status -eq 200) -and ((Invoke-Api GET '/api/stats/overview' $admin).Status -eq 200)
  if (-not $ready) { Start-Sleep -Seconds 3 }
} while (-not $ready -and (Get-Date) -lt $deadline)
Write-Check "claim-service et stats-service joignables" $ready
if (-not $ready) { exit 1 }
$aiUp = Test-HttpOk 'http://127.0.0.1:8000/health'
if ($aiUp) { Write-Check "Service IA joignable" $true }
else { Write-Host "       Service IA arrêté : les réclamations seront classées à la main (aucun classement IA)." -ForegroundColor Yellow }

$letters = @{ F = 'Facturation'; S = 'Support technique'; L = 'Livraison' }
$services = @{}; $categories = @{}
foreach ($s in @((Invoke-Api GET '/api/claims/services' $admin).Body)) { $services[$s.name] = $s }
foreach ($c in @((Invoke-Api GET '/api/claims/categories' $admin).Body)) { $categories[$c.name] = $c }
$missingRef = @($letters.Values | Where-Object { -not $services[$_] -or -not $categories[$_] })
Write-Check "Référentiels Facturation, Support technique, Livraison présents" ($missingRef.Count -eq 0) "(manquant : $($missingRef -join ', '))"
if ($missingRef.Count) { exit 1 }

# --- 2. Comptes ------------------------------------------------------------------------------------
Write-Step '2. Agents et clients'
$allUsers = @((Invoke-Api GET '/api/auth/admin/users' $admin).Body)
$created = @{ agents = 0; clients = 0; claims = 0; resumed = 0; skipped = 0; attachments = 0 }
$agents = @{}   # clé → { id, name, email, service, token }
$clients = @{}

foreach ($a in @($data.agents)) {
  $email = Get-DemoEmail $a.name
  if (-not $creds[$email]) { $creds[$email] = [pscustomobject]@{ role = 'AGENT'; name = $a.name; email = $email; password = (New-Password) }; Save-Credentials }
  $r = Invoke-Api POST '/api/auth/admin/users' $admin @{ name = $a.name; email = $email; password = $creds[$email].password; role = 'AGENT' }
  if ($r.Status -eq 201) { $id = $r.Body.id; $created.agents++ }
  elseif ($r.Status -eq 409) { $id = @($allUsers | Where-Object { $_.email -eq $email })[0].id }
  else { Write-Check "Agent $($a.name)" $false "(HTTP $($r.Status))"; continue }
  $token = Get-ApiToken $email $creds[$email].password
  if (-not $token) { Write-Host "       $($a.name) : connexion impossible (mot de passe du fichier local différent ?) ; l'admin agira à sa place." -ForegroundColor Yellow }
  $svc = $services[$letters[$a.service]]
  $attached = @((Invoke-Api GET "/api/claims/services/$($svc.id)/agents" $admin).Body | Where-Object { $_.agentId -eq $id -or $_.id -eq $id })
  if (-not $attached.Count) {
    $r = Invoke-Api POST "/api/claims/admin/services/$($svc.id)/agents" $admin @{ agentId = $id; agentName = $a.name }
    if ($r.Status -notin 200, 201, 409) { Write-Check "Rattachement de $($a.name) à $($svc.name)" $false "(HTTP $($r.Status))" }
  }
  $agents[$a.key] = [pscustomobject]@{ id = $id; name = $a.name; email = $email; service = $a.service; token = $token }
}
Write-Check "$(@($data.agents).Count) agents prêts et rattachés ($($created.agents) créé(s))" ($agents.Count -eq @($data.agents).Count)

foreach ($c in @($data.clients)) {
  $email = Get-DemoEmail $c.name
  if (-not $creds[$email]) { $creds[$email] = [pscustomobject]@{ role = 'CLIENT'; name = $c.name; email = $email; password = (New-Password) }; Save-Credentials }
  $r = Invoke-Api POST '/api/auth/register' $null @{ name = $c.name; email = $email; password = $creds[$email].password }
  if ($r.Status -eq 201) { $created.clients++ }
  elseif ($r.Status -ne 409) { Write-Check "Client $($c.name)" $false "(HTTP $($r.Status))"; continue }
  $token = Get-ApiToken $email $creds[$email].password
  if (-not $token) { Write-Check "Connexion de $($c.name)" $false "(compte existant avec un autre mot de passe que demo-accounts.local.json)"; continue }
  $clients[$c.key] = [pscustomobject]@{ name = $c.name; email = $email; token = $token }
}
Write-Check "$(@($data.clients).Count) clients prêts ($($created.clients) créé(s))" ($clients.Count -eq @($data.clients).Count)

# --- 3. Pièces jointes générées --------------------------------------------------------------------
function New-DemoPdf([string]$Text) {
  $objs = @(
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    $null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  )
  $stream = "BT /F1 14 Tf 72 770 Td ($Text) Tj ET"
  $objs[3] = "<< /Length $($stream.Length) >>`nstream`n$stream`nendstream"
  $sb = New-Object Text.StringBuilder
  [void]$sb.Append("%PDF-1.4`n")
  $offsets = @()
  for ($i = 0; $i -lt $objs.Count; $i++) { $offsets += $sb.Length; [void]$sb.Append("$($i + 1) 0 obj`n$($objs[$i])`nendobj`n") }
  $xref = $sb.Length
  [void]$sb.Append("xref`n0 $($objs.Count + 1)`n0000000000 65535 f `n")
  foreach ($o in $offsets) { [void]$sb.Append(('{0:D10} 00000 n ' -f $o) + "`n") }
  [void]$sb.Append("trailer`n<< /Size $($objs.Count + 1) /Root 1 0 R >>`nstartxref`n$xref`n%%EOF`n")
  ,[byte[]][Text.Encoding]::ASCII.GetBytes($sb.ToString())
}
# PNG 1×1 valide (signature binaire vérifiée par claim-service).
$pngBytes = [byte[]][Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')

# --- 4. Réclamations -------------------------------------------------------------------------------
# Chaque scénario est REPRENABLE : une réclamation déjà présente (même titre pour le même client)
# avance depuis son statut actuel jusqu'au statut prévu ; commentaires, complément et pièce jointe
# ne sont ajoutés que s'ils manquent. Une exécution interrompue se termine donc à la suivante.
Write-Step '3. Réclamations (30 scénarios)'
$existing = @{}
foreach ($k in $clients.Keys) {
  $list = @()
  $page = 0
  do {
    $r = Invoke-Api GET "/api/claims?size=100&page=$page" $clients[$k].token
    $list += @($r.Body.content)
    $page++
  } while ($r.Status -eq 200 -and $page -lt $r.Body.totalPages)
  $existing[$k] = $list
}

$warnings = @()
function Step([string]$Label, $Response, [int[]]$Expected) {
  if ($Response.Status -notin $Expected) {
    $msg = if ($Response.Body.message) { $Response.Body.message } else { '' }
    throw "$Label : HTTP $($Response.Status) $msg"
  }
  $Response
}
function Get-Detail([long]$Id) { (Step 'Lecture du détail' (Invoke-Api GET "/api/claims/$Id" $admin) 200).Body }

$index = 0
foreach ($c in @($data.claims)) {
  $index++
  $client = $clients[$c.client]
  if (-not $client) { $warnings += "n° $index : client $($c.client) indisponible"; continue }
  try {
    $categoryName = if ($c.category) { $letters[$c.category] } else { $null }
    $agentPool = @($agents.Values | Where-Object { $_.service -eq $c.category } | Sort-Object id)
    $agentIdx = if ($null -ne $c.agent) { [int]$c.agent } else { 0 }
    $agent = if ($agentPool.Count) { $agentPool[[Math]::Min($agentIdx, $agentPool.Count - 1)] } else { $null }
    $agentToken = if ($agent -and $agent.token) { $agent.token } else { $admin }
    $tokenOf = @{ client = $client.token; agent = $agentToken; admin = $admin }

    $found = @($existing[$c.client] | Where-Object { $_.title -eq $c.title })[0]
    if ($found) {
      $id = $found.id
      if ($found.status -eq $c.target) { $created.skipped++; continue }
      $resumed = $true
    } else {
      $id = (Step 'Création' (Invoke-Api POST '/api/claims' $client.token @{ title = $c.title; description = $c.description }) 201).Body.id
      $created.claims++
      $resumed = $false
    }
    $d = Get-Detail $id
    $aiApplied = $d.aiPrediction -and $d.aiPrediction.outcome -eq 'APPLIED'
    if (-not $resumed) {
      if ($c.ai -eq 'manual' -and $aiApplied) { $warnings += "n° $index « $($c.title) » : classée par l'IA alors qu'un classement manuel était prévu" }
      if ($c.ai -in 'confirm', 'correct', 'none' -and -not $aiApplied) { $warnings += "n° $index « $($c.title) » : pas de classement IA (service IA arrêté ?), classée à la main" }
    }

    # Ajouts du client, tant que la réclamation est ouverte.
    if ($c.complement -and -not $d.description.Contains($c.complement) -and $d.status -notin 'CLOSED', 'REJECTED') {
      $null = Step 'Complément' (Invoke-Api POST "/api/claims/$id/complements" $client.token @{ text = $c.complement }) 200, 201
    }
    if ($c.attachment -and -not @($d.attachments).Count -and $d.status -notin 'CLOSED', 'REJECTED') {
      if ($c.attachment -eq 'pdf') { $bytes = New-DemoPdf 'Releve bancaire (document de demonstration)'; $name = 'releve-bancaire.pdf'; $type = 'application/pdf' }
      else { $bytes = $pngBytes; $name = 'photo-colis.png'; $type = 'image/png' }
      $null = Step 'Pièce jointe' (Invoke-ApiUpload "/api/claims/$id/attachments" $client.token $name $bytes $type) 200, 201
      $created.attachments++
    }
    $postComments = {
      param($Who)
      $present = @((Get-Detail $id).comments | ForEach-Object { $_.content })
      foreach ($m in @($c.comments | Where-Object { & $Who $_.by })) {
        if ($present -contains $m.text) { continue }
        $null = Step "Commentaire $($m.by)" (Invoke-Api POST "/api/claims/$id/comments" $tokenOf[$m.by] @{ content = $m.text; internal = [bool]$m.internal }) 200, 201
      }
    }

    # Avance jusqu'au statut prévu (au plus 8 transitions : garde-fou contre une boucle).
    # Étiquette : dans un switch, « continue » / « break » sans étiquette ne visent que le switch.
    :advance for ($guard = 0; $guard -lt 8; $guard++) {
      $d = Get-Detail $id
      switch ($d.status) {
        'NEW' {
          if ($c.target -eq 'NEW') { break advance }
          if ($c.target -eq 'REJECTED') {
            $null = Step 'Rejet' (Invoke-Api PATCH "/api/claims/$id/status" $admin @{ status = 'REJECTED'; note = $c.rejectNote }) 200
            break advance
          }
          $null = Step 'Classement manuel' (Invoke-Api PUT "/api/claims/$id/classification" $admin @{ categoryId = $categories[$categoryName].id }) 200
          continue advance
        }
        'CLASSIFIED' {
          $p = $d.aiPrediction
          $undecided = $p -and $p.outcome -eq 'APPLIED' -and -not $p.decision
          if ($undecided -and $c.ai -eq 'correct') {
            $null = Step 'Correction du classement IA' (Invoke-Api PUT "/api/claims/$id/classification" $admin @{ categoryId = $categories[$categoryName].id }) 200
          } elseif ($undecided -and $c.ai -eq 'confirm') {
            $null = Step 'Confirmation du classement IA' (Invoke-Api POST "/api/claims/$id/classification/confirmation" $agentToken $null) 200
          }
          & $postComments { param($by) $by -eq 'admin' }
          if ($c.target -eq 'CLASSIFIED') { break advance }
          $null = Step 'Affectation' (Invoke-Api PUT "/api/claims/$id/assignment" $admin @{ serviceId = $services[$categoryName].id; agentId = $agent.id }) 200
          continue advance
        }
        'ASSIGNED' {
          if ($c.target -eq 'ASSIGNED') { break advance }
          $null = Step 'Prise en charge' (Invoke-Api PATCH "/api/claims/$id/status" $agentToken @{ status = 'IN_PROGRESS' }) 200
          continue advance
        }
        'IN_PROGRESS' {
          $reopened = @($d.history | Where-Object { $_.oldStatus -eq 'RESOLVED' -and $_.newStatus -eq 'IN_PROGRESS' }).Count -gt 0
          if ($reopened) {
            if (@($d.comments | Where-Object { $_.content -eq $c.reopenComment }).Count -eq 0) {
              $null = Step 'Commentaire de réouverture' (Invoke-Api POST "/api/claims/$id/comments" $client.token @{ content = $c.reopenComment }) 200, 201
            }
            break advance
          }
          & $postComments { param($by) $by -ne 'admin' }
          if ($c.target -eq 'IN_PROGRESS' -and -not $c.reopen) { break advance }
          $null = Step 'Résolution' (Invoke-Api PATCH "/api/claims/$id/status" $agentToken @{ status = 'RESOLVED'; note = $c.resolveNote }) 200
          continue advance
        }
        'RESOLVED' {
          if ($c.reopen) {
            $null = Step 'Réouverture' (Invoke-Api PATCH "/api/claims/$id/status" $client.token @{ status = 'IN_PROGRESS'; note = 'Problème non résolu' }) 200
            continue advance
          }
          if ($c.target -eq 'RESOLVED') { break advance }
          $null = Step 'Clôture' (Invoke-Api PATCH "/api/claims/$id/status" $client.token @{ status = 'CLOSED' }) 200
          continue advance
        }
        default { break advance }
      }
      break advance
    }
    if ($resumed) { $created.resumed++ }
  } catch {
    $warnings += "n° $index « $($c.title) » : $($_.Exception.Message)"
  }
}
Write-Check "Réclamations : $($created.claims) créée(s), $($created.resumed) reprise(s), $($created.skipped) déjà complète(s), $($created.attachments) pièce(s) jointe(s)" ($warnings.Count -eq 0)
foreach ($w in $warnings) { Write-Host "       $w" -ForegroundColor Yellow }

# Statut final de chaque réclamation de démonstration (vu par son client).
$byStatus = @{}
$mismatch = @()
$index = 0
foreach ($c in @($data.claims)) {
  $index++
  $client = $clients[$c.client]; if (-not $client) { continue }
  $list = (Invoke-Api GET '/api/claims?size=100' $client.token).Body.content
  $found = @($list | Where-Object { $_.title -eq $c.title })[0]
  if (-not $found) { $mismatch += "n° $index introuvable"; continue }
  $byStatus[$found.status] = 1 + [int]$byStatus[$found.status]
  if ($found.status -ne $c.target) { $mismatch += "n° $index « $($c.title) » : $($found.status) au lieu de $($c.target)" }
}
Write-Check "Chaque réclamation de démonstration est dans le statut prévu" ($mismatch.Count -eq 0) "($($mismatch -join ' ; '))"
Write-Info (($byStatus.Keys | Sort-Object | ForEach-Object { "$_ $($byStatus[$_])" }) -join ' · ')

# --- 5. Statistiques -------------------------------------------------------------------------------
Write-Step '4. Resynchronisation de stats-service'
$r = Invoke-Api POST '/api/stats/admin/resync' $admin
Write-Check "Resynchronisation (POST /api/stats/admin/resync)" ($r.Status -eq 200) "(HTTP $($r.Status))"
if ($r.Status -eq 200) { Write-Info "$($r.Body.claims) réclamations lues : $($r.Body.created) créées, $($r.Body.updated) corrigées, $($r.Body.unchanged) à jour" }

# --- 6. Comptes (sans mot de passe) ----------------------------------------------------------------
Write-Step 'Comptes de démonstration (mots de passe dans demo-accounts.local.json, jamais affichés)'
Write-Host ("  {0,-7} {1,-20} {2}" -f 'ADMIN', '(compte du .env)', $cfg.ADMIN_EMAIL)
foreach ($a in @($data.agents)) { $ag = $agents[$a.key]; if ($ag) { Write-Host ("  {0,-7} {1,-20} {2}  ({3})" -f 'AGENT', $ag.name, $ag.email, $letters[$ag.service]) } }
foreach ($c in @($data.clients)) { $cl = $clients[$c.key]; if ($cl) { Write-Host ("  {0,-7} {1,-20} {2}" -f 'CLIENT', $cl.name, $cl.email) } }

# Jetons effacés.
$admin = $null; foreach ($v in $agents.Values) { $v.token = $null }; foreach ($v in $clients.Values) { $v.token = $null }
Write-Host ""
$secs = [int]((Get-Date) - $started).TotalSeconds
if ($script:CheckKo -eq 0) { Write-Host "Données de démonstration prêtes ($secs s). Délais réalistes : scripts\shift-demo-dates.ps1" -ForegroundColor Green; exit 0 }
Write-Host "$($script:CheckKo) vérification(s) en échec ($secs s)." -ForegroundColor Red
exit 1
