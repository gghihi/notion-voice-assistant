# 設定「辦公室自動打勾」金鑰（給使用者本人在上線後執行一次）
# 做的事：產生 32 bytes 隨機金鑰 → 用 stdin 交給 wrangler secret put OFFICE_DONE_KEY（金鑰不進命令列參數、不顯示）
# → 上傳成功後才存到 D:\軟體\Claude\網頁派工設定\Notion打勾金鑰.txt（UTF-8 無 BOM、無換行）。
# 執行方式（在 PowerShell 貼上一行）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File "D:\軟體\Claude\claude\Notion 語音 AI 助手計畫\worker\scripts\set-office-done-key.ps1"
# 前提：已經在這台電腦執行過 npx wrangler login（登入 Cloudflare）。
param(
  [string]$KeyFile = 'D:\軟體\Claude\網頁派工設定\Notion打勾金鑰.txt'
)
$ErrorActionPreference = 'Stop'

# worker 資料夾＝這支腳本的上一層（裡面有 wrangler.toml）
$worker = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $worker 'wrangler.toml'))) {
  Write-Host '找不到 worker 資料夾（wrangler.toml），請確認腳本位置沒有搬動。'
  exit 1
}

# 已經有金鑰檔就停下來：重跑會換掉線上金鑰，舊的打勾設定會失效
if (Test-Path -LiteralPath $KeyFile) {
  Write-Host '金鑰檔已經存在，為了不把線上的金鑰換掉，這次不執行。'
  Write-Host '如果確定要換新金鑰，請先把那個金鑰檔改名或移走，再重新執行。'
  exit 1
}

# 產生 32 bytes 隨機金鑰，轉成 64 個小寫十六進位字元（只含 0-9 a-f，URL 與標頭都安全）
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$hex = New-Object System.Text.StringBuilder
foreach ($b in $bytes) { [void]$hex.Append($b.ToString('x2')) }
$keyText = $hex.ToString()

# 不加 BOM、不加換行：上傳的內容和存檔的內容必須一模一樣
$utf8 = New-Object System.Text.UTF8Encoding($false)
$keyBytes = $utf8.GetBytes($keyText)

# 用 Process 直接寫入 stdin（PowerShell 的管線會多加換行，所以不用管線）
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = 'cmd.exe'
$psi.Arguments = '/c npx wrangler secret put OFFICE_DONE_KEY'
$psi.WorkingDirectory = $worker
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true

$proc = [System.Diagnostics.Process]::Start($psi)
$proc.StandardInput.BaseStream.Write($keyBytes, 0, $keyBytes.Length)
$proc.StandardInput.BaseStream.Flush()
$proc.StandardInput.Close()
$errTask = $proc.StandardError.ReadToEndAsync()
[void]$proc.StandardOutput.ReadToEnd()
$errText = $errTask.Result
$proc.WaitForExit()

if ($proc.ExitCode -ne 0) {
  # 上傳失敗：不存金鑰檔。錯誤輸出是 wrangler 的訊息，不含金鑰
  Write-Host ('上傳到 Cloudflare 失敗（代碼 ' + $proc.ExitCode + '），金鑰檔沒有存。')
  if ($errText) { Write-Host $errText.Trim() }
  Write-Host '請先確認 npx wrangler login 是否已登入，再重新執行。'
  exit 1
}

# 上傳成功後才存檔
try {
  $dir = Split-Path -Parent $KeyFile
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  [System.IO.File]::WriteAllBytes($KeyFile, $keyBytes)
  $back = [System.IO.File]::ReadAllBytes($KeyFile)
  if ($back.Length -ne $keyBytes.Length) { throw '存檔後長度不一致' }
} catch {
  Write-Host '金鑰已經上傳到 Cloudflare，但存檔失敗。請重新執行這支腳本（會產生新金鑰並覆蓋線上的金鑰）。'
  exit 1
}

Write-Host '完成：金鑰已上傳到 Cloudflare，並存到金鑰檔。金鑰內容沒有顯示在畫面上。'
exit 0
