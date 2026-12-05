@echo off
chcp 65001 >nul
setlocal
title Fleet Doctrine
pushd "%~dp0"
where node >nul 2>&1
if errorlevel 1 (echo Node.js 20.19 이상 20.x, 22.13 이상 22.x 또는 24 이상과 npm이 필요합니다. & goto failed)
where npm >nul 2>&1
if errorlevel 1 (echo npm을 찾을 수 없습니다. & goto failed)
node -e "const v=process.versions.node.split('.').map(Number);if(!((v[0]===20&&v[1]>=19)||(v[0]===22&&v[1]>=13)||v[0]>=24))process.exit(1)"
if errorlevel 1 (echo Node.js 20.19 이상 20.x, 22.13 이상 22.x 또는 24 이상이 필요합니다. & goto failed)
if not exist "node_modules\vite\bin\vite.js" (echo 의존성이 없습니다. 이 폴더에서 npm ci를 실행하세요. & goto failed)
if not exist "generated\ship-assets\manifest.json" (echo 생성된 함선 에셋이 없습니다. 이 폴더에서 npm run build:assets를 실행하세요. & goto failed)
if not exist "ai-native\bridge\fleet-ai-v3.mjs" (echo 정식 적 AI 모듈이 없습니다. README의 AI 빌드 안내를 확인하세요. & goto failed)
if not exist "ai-native\bridge\fleet-ai-v3.wasm" (echo 정식 적 AI WebAssembly가 없습니다. README의 AI 빌드 안내를 확인하세요. & goto failed)
node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(8001,'127.0.0.1',()=>s.close());"
if errorlevel 1 (echo 8001 포트를 사용할 수 없습니다. 기존 서버를 확인하세요. & goto failed)
echo 개발 서버를 시작합니다. 게임 중 이 창을 열어 두세요.
echo http://127.0.0.1:8001/web/
start "" /b node -e "setTimeout(()=>require('child_process').spawn('rundll32.exe',['url.dll,FileProtocolHandler','http://127.0.0.1:8001/web/'],{detached:true,stdio:'ignore'}).unref(),2000)"
call npm run dev
if errorlevel 1 (echo 서버를 시작하지 못했습니다. & goto failed)
popd
exit /b 0
:failed
pause
popd
exit /b 1
