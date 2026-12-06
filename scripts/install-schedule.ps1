# 夜梟：在這台電腦設定「每週自動更新測速資料」的排程
#
# 換電腦時：先 clone repo（或只下載這個 scripts 資料夾），確認 git 已登入 GitHub、裝好 uv，
# 然後在 PowerShell 執行：  .\scripts\install-schedule.ps1
# 想移除：                  .\scripts\install-schedule.ps1 -Remove
#
# 排程：每週日 12:00；那時電腦沒開，下次開機登入後會補跑。
param(
    [switch]$Remove,
    [string]$Day = "Sunday",
    [string]$At = "12:00"
)
$ErrorActionPreference = "Stop"
$TaskName = "NightOwl 更新測速資料"

if ($Remove) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "已移除排程：$TaskName"
    return
}

# 把更新腳本複製到固定位置，排程就不依賴 repo 放在哪裡
$Home_ = Join-Path $env:LOCALAPPDATA "NightOwl"
New-Item -ItemType Directory -Force $Home_ | Out-Null
$Script = Join-Path $Home_ "update-local.ps1"
Copy-Item (Join-Path $PSScriptRoot "update-local.ps1") $Script -Force

# 檢查需要的工具
foreach ($t in "git", "uv") {
    if (-not (Get-Command $t -ErrorAction SilentlyContinue)) { Write-Warning "找不到 $t，排程執行時會失敗，請先安裝" }
}

$Shell = (Get-Command pwsh -ErrorAction SilentlyContinue).Source
if (-not $Shell) { $Shell = (Get-Command powershell).Source }

$Action = New-ScheduledTaskAction -Execute $Shell -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Script`""
$Trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $Day -At $At
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
# 用目前登入的使用者身分執行（git 才拿得到 GitHub 登入資訊）
$Principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null
Write-Host "已設定排程：每週 $Day $At 執行（錯過會在下次開機補跑）"
Write-Host "更新腳本：$Script"
Write-Host "執行紀錄：$(Join-Path $Home_ 'update.log')"
Write-Host ""
Write-Host "想現在先跑一次測試：Start-ScheduledTask -TaskName '$TaskName'"
