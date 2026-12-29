# 小玉（传书桌面客户端）· Windows 一键安装脚本
$ErrorActionPreference = "Stop"

$BaseUrl = if ($env:XIAOYU_URL) { $env:XIAOYU_URL.TrimEnd("/") } else { "https://preview.tashan.ac.cn/quota" }
$ExeUrl = "$BaseUrl/downloads/Xiaoyu-Windows.exe"
$InstallDir = Join-Path $env:LOCALAPPDATA "Xiaoyu"
$ExePath = Join-Path $InstallDir "小玉.exe"

Write-Host "=== 正在安装「小玉」Windows 客户端 ===" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

# 温和关闭旧实例
Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $ExePath -or $_.ProcessName -in @("TashanPet", "小玉", "Xiaoyu-Windows") } | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

Invoke-WebRequest -Uri $ExeUrl -OutFile $ExePath -UseBasicParsing

# 创建桌面与开始菜单快捷方式（自带小玉经典图标）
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
Write-Host "✓ 已启动「小玉」！请点击窗口里的「在浏览器中登录」一键上线。" -ForegroundColor Green
