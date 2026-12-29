# Fetch official Microsoft.Web.WebView2 NuGet package and prepare GZip-compressed resources
# for single-file AnyCPU embedding into TashanPet.exe (zero SDK / NuGet CLI required).
param(
  [string]$Version = "1.0.2903.40"
)
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$CacheDir = Join-Path $Root ".wv2_cache"
$VerDir = Join-Path $CacheDir $Version
$PkgDir = Join-Path $VerDir "pkg"
$ResDir = Join-Path $CacheDir "res"
$CoreDst = Join-Path $CacheDir "Microsoft.Web.WebView2.Core.dll"
$WpfDst  = Join-Path $CacheDir "Microsoft.Web.WebView2.Wpf.dll"

$Required = @(
  $CoreDst,
  $WpfDst,
  (Join-Path $ResDir "Microsoft.Web.WebView2.Core.dll.gz"),
  (Join-Path $ResDir "Microsoft.Web.WebView2.Wpf.dll.gz"),
  (Join-Path $ResDir "WebView2Loader_x64.dll.gz"),
  (Join-Path $ResDir "WebView2Loader_x86.dll.gz")
)

$AllReady = $true
foreach ($f in $Required) {
  if (-not (Test-Path $f) -or (Get-Item $f).Length -lt 4096) {
    $AllReady = $false
    break
  }
}
if ($AllReady) {
  Write-Host "WebView2 SDK $Version cache ready."
  exit 0
}

New-Item -ItemType Directory -Force -Path $VerDir | Out-Null
New-Item -ItemType Directory -Force -Path $ResDir | Out-Null

$ZipPath = Join-Path $VerDir "webview2.zip"
if (-not (Test-Path $PkgDir)) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $Url = "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/$Version"
  Write-Host "Downloading Microsoft.Web.WebView2 $Version from NuGet..."
  Invoke-WebRequest -Uri $Url -OutFile $ZipPath -UseBasicParsing
  New-Item -ItemType Directory -Force -Path $PkgDir | Out-Null
  Expand-Archive -Path $ZipPath -DestinationPath $PkgDir -Force
}

$CoreSrc = Join-Path $PkgDir "lib\net462\Microsoft.Web.WebView2.Core.dll"
$WpfSrc  = Join-Path $PkgDir "lib\net462\Microsoft.Web.WebView2.Wpf.dll"
$X64Src  = Join-Path $PkgDir "runtimes\win-x64\native\WebView2Loader.dll"
$X86Src  = Join-Path $PkgDir "runtimes\win-x86\native\WebView2Loader.dll"

foreach ($src in @($CoreSrc, $WpfSrc, $X64Src, $X86Src)) {
  if (-not (Test-Path $src)) {
    throw "Missing expected WebView2 binary in package: $src"
  }
}

Copy-Item -Path $CoreSrc -Destination $CoreDst -Force
Copy-Item -Path $WpfSrc  -Destination $WpfDst  -Force

function Compress-ToGz([string]$InFile, [string]$OutFile) {
  $bytes = [System.IO.File]::ReadAllBytes($InFile)
  $fs = [System.IO.File]::Create($OutFile)
  try {
    $gz = New-Object System.IO.Compression.GZipStream($fs, [System.IO.Compression.CompressionMode]::Compress)
    try {
      $gz.Write($bytes, 0, $bytes.Length)
    } finally {
      $gz.Dispose()
    }
  } finally {
    $fs.Dispose()
  }
}

Compress-ToGz $CoreSrc (Join-Path $ResDir "Microsoft.Web.WebView2.Core.dll.gz")
Compress-ToGz $WpfSrc  (Join-Path $ResDir "Microsoft.Web.WebView2.Wpf.dll.gz")
Compress-ToGz $X64Src  (Join-Path $ResDir "WebView2Loader_x64.dll.gz")
Compress-ToGz $X86Src  (Join-Path $ResDir "WebView2Loader_x86.dll.gz")

Write-Host "Prepared WebView2 SDK $Version for single-file embedding."
