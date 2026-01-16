# ========================================
# Build Auto Accept CDP Extension
# ========================================

Write-Host "🔨 Building Auto Accept CDP Extension..." -ForegroundColor Cyan

$ErrorActionPreference = "Stop"

# Change to script directory
Set-Location $PSScriptRoot

# Step 1: Install dependencies
Write-Host "`n📦 Installing dependencies..." -ForegroundColor Yellow
npm install

if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ npm install failed!" -ForegroundColor Red
    exit 1
}

# Step 2: Compile TypeScript
Write-Host "`n⚡ Compiling TypeScript..." -ForegroundColor Yellow
npm run compile

if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ TypeScript compilation failed!" -ForegroundColor Red
    exit 1
}

# Step 3: Package VSIX
Write-Host "`n📦 Packaging VSIX..." -ForegroundColor Yellow
npx @vscode/vsce package --no-dependencies

if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ VSIX packaging failed!" -ForegroundColor Red
    exit 1
}

# Find generated VSIX file
$vsixFile = Get-ChildItem -Path $PSScriptRoot -Filter "*.vsix" | Sort-Object LastWriteTime -Descending | Select-Object -First 1

if ($vsixFile) {
    Write-Host "`n✅ Build successful!" -ForegroundColor Green
    Write-Host "📄 VSIX file: $($vsixFile.FullName)" -ForegroundColor Cyan
    Write-Host "`n🚀 To install:" -ForegroundColor Yellow
    Write-Host "   1. Open VS Code / Antigravity" -ForegroundColor White
    Write-Host "   2. Ctrl+Shift+P → 'Extensions: Install from VSIX...'" -ForegroundColor White
    Write-Host "   3. Select: $($vsixFile.Name)" -ForegroundColor White
} else {
    Write-Host "⚠️ VSIX file not found after build" -ForegroundColor Yellow
}
