@echo off
echo ===================================================
echo  DocuForensic AI - 1-Click Cloud Deploy (GitHub/Render)
echo ===================================================
git add .
git commit -m "Production release: SQLite WAL, scrypt auth, Neural MLP & Render blueprint"
git push origin main
echo.
echo Done! Open https://dashboard.render.com and connect this repo to deploy 24/7!
pause
