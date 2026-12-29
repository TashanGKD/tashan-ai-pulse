# Xiaoyu (Chuanshu Desktop) Windows Installer
$ErrorActionPreference = "Stop"

$BaseUrl = if ($env:XIAOYU_URL) { $env:XIAOYU_URL.TrimEnd("/") } else { "https://preview.tashan.ac.cn/quota" }
$ExeUrl = "$BaseUrl/downloads/Xiaoyu-Windows.exe"
$InstallDir = Join-Path $env:LOCALAPPDATA "Xiaoyu"
$ExePath = Join-Path $InstallDir "小玉.exe"

Write-Host "=== 正在安装「小玉」Windows 客户端 ===" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.Path -eq $ExePath -or $_.ProcessName -in @("TashanPet", "小玉", "Xiaoyu-Windows")
} | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -Uri $ExeUrl -OutFile $ExePath -UseBasicParsing

$WshShell = New-Object -ComObject WScript.Shell
foreach ($Dir in @(
  [Environment]::GetFolderPath("Desktop"),
  (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs")
)) {
  if (Test-Path $Dir) {
    $Lnk = $WshShell.CreateShortcut((Join-Path $Dir "小玉.lnk"))
    $Lnk.TargetPath = $ExePath
    $Lnk.WorkingDirectory = $InstallDir
    $Lnk.IconLocation = "$ExePath,0"
    $Lnk.Description = "小玉 · 传书桌面客户端与桌宠"
    $Lnk.Save()
  }
}

Write-Host "✓ 已安装到 $ExePath" -ForegroundColor Green
Start-Process -FilePath $ExePath
Write-Host "✓ 已启动「小玉 · 传书」！点击窗口里的「在浏览器中一键登录」即可上线。" -ForegroundColor Green
