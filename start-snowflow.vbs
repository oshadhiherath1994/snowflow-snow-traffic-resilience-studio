' SnowFlow SD Tool - auto-start the local server at Windows login (hidden window).
On Error Resume Next
Set sh = CreateObject("WScript.Shell")
q = Chr(34)
sh.CurrentDirectory = "c:\Users\oshih\OneDrive - nagaokaut.ac.jp\Nakayama Lab\Results in Engineering Journal\Paper 6 [System Dynamics Paper]\snow-traffic-sd-tool-2"
sh.Environment("Process").Item("PORT") = "5174"
sh.Run q & "C:\Program Files\nodejs\node.exe" & q & " " & q & "c:\Users\oshih\OneDrive - nagaokaut.ac.jp\Nakayama Lab\Results in Engineering Journal\Paper 6 [System Dynamics Paper]\snow-traffic-sd-tool-2\server\index.mjs" & q, 0, False
