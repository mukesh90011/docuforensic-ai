Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\\Users\\User\\.antigravity-ide\\fake documtent"
WshShell.Run "cmd /c node server.js", 0, False
MsgBox "DocuForensic AI Server is now running silently 24/7 on http://localhost:8000", 64, "DocuForensic AI"
