param(
  [string]$AppUrl = "https://ais-pre-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app",
  [string]$AppDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "app"),
  [switch]$ForceLocal
)

$ErrorActionPreference = "SilentlyContinue"

try {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor 12288
} catch {
  try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 } catch {}
}
try {
  [System.Net.ServicePointManager]::DefaultConnectionLimit = 32
  [System.Net.ServicePointManager]::Expect100Continue = $false
} catch {}

Add-Type -AssemblyName System.Net.Http

function Find-DesktopAppBrowser {
  $pf = ${env:ProgramFiles}
  $pf86 = ${env:ProgramFiles(x86)}
  $la = ${env:LocalAppData}

  $candidates = New-Object System.Collections.Generic.List[string]
  foreach ($base in @($pf86, $pf, $la)) {
    if ([string]::IsNullOrWhiteSpace($base)) { continue }
    $candidates.Add((Join-Path $base "Microsoft\Edge\Application\msedge.exe"))
    $candidates.Add((Join-Path $base "Google\Chrome\Application\chrome.exe"))
    $candidates.Add((Join-Path $base "BraveSoftware\Brave-Browser\Application\brave.exe"))
    $candidates.Add((Join-Path $base "Vivaldi\Application\vivaldi.exe"))
    $candidates.Add((Join-Path $base "Chromium\Application\chrome.exe"))
  }

  foreach ($p in $candidates) {
    if ($p -and (Test-Path $p)) { return $p }
  }

  foreach ($regBase in @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths"
  )) {
    foreach ($exeName in @("msedge.exe", "chrome.exe", "brave.exe", "vivaldi.exe")) {
      $keyPath = Join-Path $regBase $exeName
      if (Test-Path $keyPath) {
        $val = (Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue).'(default)'
        if ($val -and (Test-Path $val)) { return $val }
      }
    }
  }

  foreach ($cmdName in @("msedge.exe", "chrome.exe", "brave.exe")) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $cmd.Source }
  }

  return $null
}

function Open-NeuronWindow([string]$TargetUrl, [string]$BrowserExe, [string]$ProfileDir) {
  if ($BrowserExe) {
    Start-Process -FilePath $BrowserExe -ArgumentList "--app=$TargetUrl", "--user-data-dir=$ProfileDir", "--no-first-run", "--no-default-browser-check"
  } else {
    Start-Process $TargetUrl
  }
}

$browserExe = Find-DesktopAppBrowser
$ProfileDir = Join-Path $env:LocalAppData "NeuronMind\browser-profile"
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

# Ensure bundled app/ exists; only fall back to remote URL directly if no local bundle is present
$HasLocalBundle = Test-Path (Join-Path $AppDir "index.html")
if (-not $HasLocalBundle) {
  Open-NeuronWindow -TargetUrl $AppUrl -BrowserExe $browserExe -ProfileDir $ProfileDir
  exit 0
}

# Check if a healthy Neuron Mind desktop bridge is already running on port 41735..41745
$TargetPrefix = $null
$listener = $null
$BoundPort = 41735

for ($p = 41735; $p -le 41745; $p++) {
  $testUrl = "http://localhost:${p}/api/desktop-bridge-ping"
  try {
    $ping = Invoke-WebRequest -Uri $testUrl -TimeoutSec 1 -UseBasicParsing
    if ($ping.StatusCode -eq 200 -and $ping.Content -like "*desktop-bridge*") {
      Open-NeuronWindow -TargetUrl "http://localhost:${p}/" -BrowserExe $browserExe -ProfileDir $ProfileDir
      exit 0
    }
  } catch {}
}

for ($p = 41735; $p -le 41745; $p++) {
  foreach ($hostCandidate in @("localhost", "127.0.0.1")) {
    $candidatePrefix = "http://${hostCandidate}:${p}/"
    $tryListener = New-Object System.Net.HttpListener
    try {
      $tryListener.Prefixes.Add($candidatePrefix)
      $tryListener.IgnoreWriteExceptions = $true
      $tryListener.Start()
      $listener = $tryListener
      $TargetPrefix = $candidatePrefix
      $BoundPort = $p
      break
    } catch {
      try { $tryListener.Close() } catch {}
    }
  }
  if ($listener) { break }
}

if (-not $listener) {
  Open-NeuronWindow -TargetUrl $AppUrl -BrowserExe $browserExe -ProfileDir $ProfileDir
  exit 0
}

# Build VPN/System-Proxy-aware HttpClient for concurrent /api/* forwarding
$httpHandler = New-Object System.Net.Http.HttpClientHandler
$httpHandler.UseProxy = $true
$httpHandler.UseCookies = $false
$httpHandler.AllowAutoRedirect = $true
try { $httpHandler.MaxConnectionsPerServer = 24 } catch {}
try {
  $sysProxy = [System.Net.WebRequest]::GetSystemWebProxy()
  $sysProxy.Credentials = [System.Net.CredentialCache]::DefaultCredentials
  $httpHandler.Proxy = $sysProxy
} catch {}

$httpClient = New-Object System.Net.Http.HttpClient($httpHandler)
$httpClient.Timeout = [TimeSpan]::FromSeconds(95)

# Open the desktop window immediately against the guaranteed-fast local server
Open-NeuronWindow -TargetUrl $TargetPrefix -BrowserExe $browserExe -ProfileDir $ProfileDir

$mimeMap = @{
  ".html" = "text/html; charset=utf-8"
  ".js" = "application/javascript; charset=utf-8"
  ".mjs" = "application/javascript; charset=utf-8"
  ".css" = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".webmanifest" = "application/manifest+json; charset=utf-8"
  ".svg" = "image/svg+xml"
  ".png" = "image/png"
  ".jpg" = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".webp" = "image/webp"
  ".gif" = "image/gif"
  ".ico" = "image/x-icon"
  ".woff2" = "font/woff2"
  ".woff" = "font/woff"
  ".wasm" = "application/wasm"
  ".txt" = "text/plain; charset=utf-8"
}

$CleanBaseUrl = $AppUrl.TrimEnd('/')
$idleDeadline = (Get-Date).AddHours(16)

$workerScriptText = @'
param($context, $AppDir, $CleanBaseUrl, $ForceLocal, $httpClient, $mimeMap, $BoundPort)

$ErrorActionPreference = "SilentlyContinue"

function Write-BridgeJson([System.Net.HttpListenerResponse]$Response, [int]$StatusCode, [string]$JsonBody, [bool]$MarkOffline = $false) {
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($JsonBody)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.AddHeader("Cache-Control", "no-store, no-cache, must-revalidate")
    $Response.AddHeader("X-Neuron-Bridge", "1")
    if ($MarkOffline) {
      $Response.AddHeader("X-Neuron-Bridge-Offline", "1")
    }
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
  } catch {}
}

try {
  $req = $context.Request
  $res = $context.Response
  $rawPath = $req.Url.AbsolutePath
  $reqPath = $rawPath.TrimStart('/')

  if ($reqPath -eq "api/desktop-bridge-ping") {
    $pong = "{`"ok`":true,`"mode`":`"desktop-bridge`",`"port`":$BoundPort}"
    Write-BridgeJson -Response $res -StatusCode 200 -JsonBody $pong -MarkOffline $false
    return
  }

  if ($reqPath -like "api/*" -or $reqPath -eq "api") {
    if ($req.HttpMethod -eq "OPTIONS") {
      $res.StatusCode = 204
      $res.AddHeader("X-Neuron-Bridge", "1")
      $res.OutputStream.Close()
      return
    }

    if ($ForceLocal -or [string]::IsNullOrWhiteSpace($CleanBaseUrl)) {
      Write-BridgeJson -Response $res -StatusCode 503 -JsonBody '{"error":{"code":"OFFLINE_LOCAL_MODE","message":"Neuron Mind is running in offline local desktop mode."}}' -MarkOffline $true
      return
    }

    $targetUri = "${CleanBaseUrl}${rawPath}$($req.Url.Query)"
    $proxyReq = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($req.HttpMethod)), $targetUri)

    if ($req.HasEntityBody) {
      $ms = New-Object System.IO.MemoryStream
      $req.InputStream.CopyTo($ms)
      $bodyBytes = $ms.ToArray()
      $ms.Dispose()
      $proxyReq.Content = New-Object System.Net.Http.ByteArrayContent(,$bodyBytes)
      if ($req.ContentType) {
        try { $proxyReq.Content.Headers.TryAddWithoutValidation("Content-Type", $req.ContentType) | Out-Null } catch {}
      }
    }

    foreach ($hName in @("Authorization", "Accept", "X-Requested-With", "Cache-Control", "Pragma")) {
      $hVal = $req.Headers[$hName]
      if ($hVal) {
        try { $proxyReq.Headers.TryAddWithoutValidation($hName, $hVal) | Out-Null } catch {}
      }
    }

    $timeoutMs = if ($reqPath -eq "api/tools/download-stream") { 90000 } else { 28000 }
    $cts = New-Object System.Threading.CancellationTokenSource($timeoutMs)

    try {
      $upstreamRes = $httpClient.SendAsync($proxyReq, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead, $cts.Token).GetAwaiter().GetResult()
      $finalHost = if ($upstreamRes.RequestMessage -and $upstreamRes.RequestMessage.RequestUri) { $upstreamRes.RequestMessage.RequestUri.Host } else { "" }
      $ctVal = if ($upstreamRes.Content.Headers.ContentType) { $upstreamRes.Content.Headers.ContentType.ToString() } else { "" }

      $hasApiHeader = $false
      $apiHeaderVals = $null
      if ($upstreamRes.Headers.TryGetValues("X-Neuron-Api", [ref]$apiHeaderVals)) {
        foreach ($v in $apiHeaderVals) {
          if ($v -eq "1") { $hasApiHeader = $true }
        }
      }

      if (($finalHost -like "*accounts.google.com*") -or ((-not $hasApiHeader) -and ($ctVal -like "*text/html*"))) {
        try { $upstreamRes.Dispose() } catch {}
        Write-BridgeJson -Response $res -StatusCode 503 -JsonBody '{"error":{"code":"BRIDGE_UPSTREAM_HTML","message":"Remote server returned an HTML login/gateway page to the desktop proxy."}}' -MarkOffline $true
        return
      }

      $res.StatusCode = [int]$upstreamRes.StatusCode
      $res.ContentType = if ($ctVal) { $ctVal } else { "application/json; charset=utf-8" }
      $res.AddHeader("X-Neuron-Bridge", "1")

      foreach ($hdrName in @("X-Neuron-Api", "X-Download-Filename", "X-Download-Mime", "X-Download-Size", "X-Source-Url", "Content-Disposition", "Cache-Control")) {
        $vals = $null
        if ($upstreamRes.Headers.TryGetValues($hdrName, [ref]$vals)) {
          foreach ($v in $vals) {
            try { $res.AddHeader($hdrName, $v) } catch {}
          }
        } elseif ($upstreamRes.Content.Headers.TryGetValues($hdrName, [ref]$vals)) {
          foreach ($v in $vals) {
            try { $res.AddHeader($hdrName, $v) } catch {}
          }
        }
      }

      $stream = $upstreamRes.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
      $buffer = New-Object byte[] 16384
      while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $res.OutputStream.Write($buffer, 0, $read)
        $res.OutputStream.Flush()
      }
      $stream.Dispose()
      $upstreamRes.Dispose()
      $res.OutputStream.Close()
    } catch {
      Write-BridgeJson -Response $res -StatusCode 503 -JsonBody '{"error":{"code":"OFFLINE_LOCAL_MODE","message":"Remote Neuron Mind server is unreachable right now (offline or blocked by network/VPN). Local assistant mode remains active."}}' -MarkOffline $true
    } finally {
      try { $cts.Dispose() } catch {}
      try { $proxyReq.Dispose() } catch {}
    }
    return
  }

  if ([string]::IsNullOrWhiteSpace($reqPath)) { $reqPath = "index.html" }

  $safeRel = $reqPath.Replace('/', [IO.Path]::DirectorySeparatorChar)
  $filePath = Join-Path $AppDir $safeRel
  if (-not (Test-Path $filePath -PathType Leaf)) {
    $filePath = Join-Path $AppDir "index.html"
  }

  $ext = [IO.Path]::GetExtension($filePath).ToLowerInvariant()
  $contentType = if ($mimeMap.ContainsKey($ext)) { $mimeMap[$ext] } else { "application/octet-stream" }

  if ($ext -eq ".html") {
    $htmlText = [IO.File]::ReadAllText($filePath, [System.Text.Encoding]::UTF8)
    $escapedRemote = $CleanBaseUrl.Replace('\', '\\').Replace('"', '\"').Replace('<', '\u003c')
    $bridgeScript = "<script>window.__NEURON_DESKTOP_BRIDGE__=true;window.__NEURON_REMOTE_APP_URL__=`"$escapedRemote`";</script>"
    if ($htmlText.Contains("</head>")) {
      $htmlText = $htmlText.Replace("</head>", "${bridgeScript}</head>")
    } else {
      $htmlText = "${bridgeScript}${htmlText}"
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($htmlText)
    $res.AddHeader("Cache-Control", "no-store, no-cache, must-revalidate")
  } else {
    $bytes = [IO.File]::ReadAllBytes($filePath)
  }

  $res.StatusCode = 200
  $res.ContentType = $contentType
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.OutputStream.Close()
} catch {
  try { if ($context -and $context.Response) { $context.Response.Abort() } } catch {}
}
'@

$pool = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspacePool(1, 16)
$pool.Open()
$activeJobs = New-Object System.Collections.ArrayList

try {
  while ($listener.IsListening -and (Get-Date) -lt $idleDeadline) {
    # Reap finished background request workers before accepting the next request
    for ($j = $activeJobs.Count - 1; $j -ge 0; $j--) {
      $job = $activeJobs[$j]
      if ($job.Handle.IsCompleted) {
        try { $job.PowerShell.EndInvoke($job.Handle) } catch {}
        try { $job.PowerShell.Dispose() } catch {}
        $activeJobs.RemoveAt($j)
      }
    }

    $context = $null
    try {
      $context = $listener.GetContext()
    } catch {
      break
    }

    if ($null -eq $context) { continue }

    $ps = [PowerShell]::Create()
    $ps.RunspacePool = $pool
    [void]$ps.AddScript($workerScriptText)
    [void]$ps.AddArgument($context)
    [void]$ps.AddArgument($AppDir)
    [void]$ps.AddArgument($CleanBaseUrl)
    [void]$ps.AddArgument([bool]$ForceLocal)
    [void]$ps.AddArgument($httpClient)
    [void]$ps.AddArgument($mimeMap)
    [void]$ps.AddArgument($BoundPort)

    $handle = $ps.BeginInvoke()
    [void]$activeJobs.Add([PSCustomObject]@{ PowerShell = $ps; Handle = $handle })
  }
} finally {
  foreach ($job in $activeJobs) {
    try { $job.PowerShell.Stop() } catch {}
    try { $job.PowerShell.Dispose() } catch {}
  }
  try { $pool.Close() } catch {}
  try { $pool.Dispose() } catch {}
  try { $httpClient.Dispose() } catch {}
  try { $listener.Stop() } catch {}
}
