# 夜梟：在本機更新測速資料並推上 GitHub
#
# 為什麼要在本機跑：基隆、新竹市、新竹縣、高雄、屏東、臺東、澎湖的政府網站
# 擋國外主機，GitHub Actions 抓不到；台灣的電腦抓得到。
#
# 用法：
#   手動：在 PowerShell 執行  .\scripts\update-local.ps1
#   排程：執行 .\scripts\install-schedule.ps1 設定每週自動跑
#
# 它在獨立的資料夾（%LOCALAPPDATA%\NightOwl\updater）另外 clone 一份 repo 來跑，
# 不會動到你平常開發用的資料夾。
# 需要：git（已登入 GitHub，可以 push）、uv
$ErrorActionPreference = "Stop"

$Repo = "https://github.com/h73467-cpu/speedcam.git"
$Home_ = Join-Path $env:LOCALAPPDATA "NightOwl"
$Work = Join-Path $Home_ "updater"
$Log = Join-Path $Home_ "update.log"
New-Item -ItemType Directory -Force $Home_ | Out-Null

function Write-Log($msg) {
    $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
    Write-Host $line
    Add-Content -Path $Log -Value $line -Encoding UTF8
}

function Find-Tool($name, $extra) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    foreach ($p in $extra) { if (Test-Path $p) { return $p } }
    throw "找不到 $name，請先安裝"
}

function Invoke-Git {
    & $script:Git @args
    if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') 失敗" }
}

try {
    $script:Git = Find-Tool "git" @("$env:ProgramFiles\Git\cmd\git.exe")
    $Uv = Find-Tool "uv" @("$env:USERPROFILE\scoop\shims\uv.exe", "$env:USERPROFILE\.local\bin\uv.exe", "$env:USERPROFILE\.cargo\bin\uv.exe")
    # 排程環境的主控台預設是 Big5，不設定的話 Python 的中文輸出會變亂碼
    try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
    $OutputEncoding = [System.Text.Encoding]::UTF8
    $env:PYTHONIOENCODING = "utf-8"
    $env:PYTHONUNBUFFERED = "1"

    Write-Log "開始更新"
    if (-not (Test-Path (Join-Path $Work ".git"))) {
        Write-Log "第一次執行，clone repo 到 $Work"
        Invoke-Git clone --quiet $Repo $Work
    }
    Set-Location $Work

    # 最多試兩次：推上去時如果雲端剛好也更新了，就重新拉最新版再跑一次
    for ($try = 1; $try -le 2; $try++) {
        Invoke-Git fetch --quiet origin main
        Invoke-Git reset --quiet --hard origin/main   # 這個資料夾只給更新用，直接對齊雲端

        $out = & $Uv run scripts/build_data.py 2>&1 | Out-String
        $code = $LASTEXITCODE
        $out.TrimEnd() -split "`r?`n" | ForEach-Object { Write-Log "  $_" }
        if ($code -ne 0) { throw "build_data.py 失敗（代碼 $code）" }

        & $script:Git diff --quiet -- data
        if ($LASTEXITCODE -eq 0) { Write-Log "資料沒有變動"; break }

        Invoke-Git add data
        Invoke-Git -c user.name="nightowl-local" -c user.email="nightowl-local@users.noreply.github.com" commit --quiet -m "本機更新測速資料 $(Get-Date -Format 'yyyy-MM-dd')"
        & $script:Git push --quiet origin HEAD:main
        if ($LASTEXITCODE -eq 0) { Write-Log "已推上 GitHub"; break }
        if ($try -eq 2) { throw "push 失敗" }
        Write-Log "push 被拒（雲端剛好有新版），重試"
    }
    Write-Log "完成"
}
catch {
    Write-Log "錯誤：$_"
    exit 1
}
