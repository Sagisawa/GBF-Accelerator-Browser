; Custom NSIS hooks for GBF Accelerator Browser (included via electron-builder `nsis.include`).
; Purpose: Detect unwritable installation directories (e.g. Program Files under non-admin per-user mode)
; BEFORE extraction starts, show a clear localized explanation, and return to the directory page.
; Never runs for uninstallers, silent installs, elevated admin installs, or in-app updates (`--updated`).

!ifndef BUILD_UNINSTALLER
  !ifdef allowToChangeInstallationDirectory
    !include "nsDialogs.nsh"

    !macro customPageAfterChangeDir
      Var _GbfDirCheckDialog
      Var _GbfDirCheckBlocked

      PageEx custom
        Caption " "
        PageCallbacks GbfCheckInstallDirCreate
      PageExEnd

      Function GbfCheckInstallDirCreate
        StrCpy $_GbfDirCheckBlocked 0

        ; Skip during silent installs, in-app updates (`--updated`), or elevated admin installs.
        ${If} ${Silent}
        ${OrIf} ${isUpdated}
        ${OrIf} ${UAC_IsAdmin}
          Abort
        ${EndIf}

        Push $0
        Push $1
        Push $2
        Push $3
        Push $4
        Push $5
        Push $6
        Push $7
        Push $8

        ; Normalize $INSTDIR into $0, mirroring assistedInstaller.nsh `instFilesPre`.
        StrCpy $0 $INSTDIR
        ${If} $0 == ""
          Goto gbf_dir_check_done
        ${EndIf}

        ; Strip trailing backslashes while preserving drive root (e.g. "D:\").
        gbf_strip_trailing:
          StrLen $2 $0
          IntCmp $2 3 gbf_strip_done gbf_strip_done 0
          StrCpy $2 $0 1 -1
          StrCmp $2 "\" 0 gbf_strip_done
          StrCpy $0 $0 -1
          Goto gbf_strip_trailing
        gbf_strip_done:

        ; Normalize bare drive letter ("D:" -> "D:\").
        StrLen $2 $0
        ${If} $2 == 2
          StrCpy $2 $0 1 1
          ${If} $2 == ":"
            StrCpy $0 "$0\"
          ${EndIf}
        ${EndIf}

        ; Append \${APP_FILENAME} if not already present (matches `instFilesPre`).
        ${StrContains} $2 "${APP_FILENAME}" $0
        ${If} $2 == ""
          StrCpy $2 $0 1 -1
          ${If} $2 == "\"
            StrCpy $0 "$0${APP_FILENAME}"
          ${Else}
            StrCpy $0 "$0\${APP_FILENAME}"
          ${EndIf}
        ${EndIf}

        ; Walk up to the nearest existing directory without creating $INSTDIR prematurely.
        ; $3 = 0 -> exact target dir exists (probe file creation/write/delete inside it).
        ; $3 = 1 -> target dir does not exist yet (probe subdir creation/removal in nearest ancestor).
        ; Note: distinguishing these avoids false positives on C:\ where Authenticated Users
        ; have Create Directories (AD) without root Create Files (WD).
        StrCpy $1 $0
        StrCpy $3 0
        StrCpy $4 0

        gbf_find_existing:
          IntOp $4 $4 + 1
          ${If} $4 > 64
            Goto gbf_dir_check_done
          ${EndIf}

          System::Call 'kernel32::GetFileAttributesW(w r1)i.r2'
          ${If} $2 != -1
            IntOp $2 $2 & 0x10 ; FILE_ATTRIBUTE_DIRECTORY
            ${If} $2 != 0
              Goto gbf_found_existing
            ${Else}
              ; Existing component is a file rather than a directory; defer to NSIS/OS handling.
              Goto gbf_dir_check_done
            ${EndIf}
          ${EndIf}

          StrCpy $3 1
          ${StdUtils.GetParentPath} $2 "$1"
          ${If} $2 == ""
            Goto gbf_dir_check_done
          ${EndIf}

          StrLen $6 $2
          ${If} $6 == 2
            StrCpy $6 $2 1 1
            ${If} $6 == ":"
              StrCpy $2 "$2\"
            ${EndIf}
          ${EndIf}

          ${If} $2 == $1
            Goto gbf_dir_check_done
          ${EndIf}
          StrCpy $1 $2
          Goto gbf_find_existing

        gbf_found_existing:
          System::Call 'kernel32::GetCurrentProcessId()i.r4'
          System::Call 'kernel32::GetTickCount()i.r6'

          StrCpy $2 $1 1 -1
          ${If} $3 == 0
            ${If} $2 == "\"
              StrCpy $5 "$1.gbf-perm-check-$4-$6.tmp"
            ${Else}
              StrCpy $5 "$1\.gbf-perm-check-$4-$6.tmp"
            ${EndIf}
            ; GENERIC_WRITE | DELETE (0x40010000), SHARE_ALL (7), CREATE_NEW (1),
            ; FILE_FLAG_DELETE_ON_CLOSE | FILE_ATTRIBUTE_NORMAL (0x04000080).
            System::Call 'kernel32::CreateFileW(w r5, i 0x40010000, i 7, p 0, i 1, i 0x04000080, p 0)p .r6 ?e'
            Pop $7
            ${If} $6 != -1
              System::Call 'kernel32::CloseHandle(p r6)'
              Goto gbf_dir_check_done
            ${EndIf}
          ${Else}
            ${If} $2 == "\"
              StrCpy $5 "$1.gbf-perm-check-$4-$6"
            ${Else}
              StrCpy $5 "$1\.gbf-perm-check-$4-$6"
            ${EndIf}
            System::Call 'kernel32::CreateDirectoryW(w r5, p 0)i .r6 ?e'
            Pop $7
            ${If} $6 != 0
              System::Call 'kernel32::RemoveDirectoryW(w r5)'
              Goto gbf_dir_check_done
            ${EndIf}
          ${EndIf}

          ; Only block on explicit permission / read-only errors so unrelated issues
          ; (e.g. ERROR_FILE_EXISTS or ERROR_DISK_FULL) fall through to standard NSIS errors.
          ${If} $7 == 19 ; ERROR_WRITE_PROTECT
            StrCpy $_GbfDirCheckBlocked 1
            ${Switch} $LANGUAGE
              ${Case} 2052 ; SimpChinese
                StrCpy $8 "无法写入所选安装目录：$\r$\n$0$\r$\n$\r$\n该位置所在介质处于写保护（只读）状态。$\r$\n请改选其他可写目录，或解除写保护后再试。"
                ${Break}
              ${Case} 1028 ; TradChinese (TW)
              ${Case} 3076 ; Chinese (HK)
              ${Case} 5124 ; Chinese (MO)
                StrCpy $8 "無法寫入所選安裝目錄：$\r$\n$0$\r$\n$\r$\n該位置所在媒體處於寫入保護（唯讀）狀態。$\r$\n請改選其他可寫目錄，或解除寫入保護後再試。"
                ${Break}
              ${Case} 1041 ; Japanese
                StrCpy $8 "選択されたインストール先フォルダに書き込めません：$\r$\n$0$\r$\n$\r$\nこのドライブまたはメディアは書き込み禁止（読み取り専用）です。$\r$\n別の書き込み可能なフォルダを選択するか、書き込み保護を解除してからやり直してください。"
                ${Break}
              ${Default}
                StrCpy $8 "Cannot write to the selected installation folder:$\r$\n$0$\r$\n$\r$\nThe target media is write-protected (read-only).$\r$\nPlease choose another writable folder, or disable write protection and try again."
                ${Break}
            ${EndSwitch}
            MessageBox MB_OK|MB_ICONEXCLAMATION "$8"
          ${ElseIf} $7 == 5    ; ERROR_ACCESS_DENIED
          ${OrIf} $7 == 65     ; ERROR_NETWORK_ACCESS_DENIED
          ${OrIf} $7 == 1314   ; ERROR_PRIVILEGE_NOT_HELD
            StrCpy $_GbfDirCheckBlocked 1
            ${Switch} $LANGUAGE
              ${Case} 2052 ; SimpChinese
                StrCpy $8 "无法写入所选安装目录：$\r$\n$0$\r$\n$\r$\n当前以普通用户权限运行，没有该目录的写入权限。$\r$\n请改选其他可写目录（例如默认位置或非 Program Files 目录），或返回上一步选择“为使用这台电脑的任何人安装 (所有用户)”以管理员权限安装。"
                ${Break}
              ${Case} 1028 ; TradChinese (TW)
              ${Case} 3076 ; Chinese (HK)
              ${Case} 5124 ; Chinese (MO)
                StrCpy $8 "無法寫入所選安裝目錄：$\r$\n$0$\r$\n$\r$\n目前以一般使用者權限執行，沒有該目錄的寫入權限。$\r$\n請改選其他可寫目錄（例如預設位置或非 Program Files 目錄），或返回上一步選擇「為使用這台電腦的任何人安裝 (所有使用者)」以管理員權限安裝。"
                ${Break}
              ${Case} 1041 ; Japanese
                StrCpy $8 "選択されたインストール先フォルダに書き込めません：$\r$\n$0$\r$\n$\r$\n現在のユーザー権限ではこのフォルダへの書き込み権限がありません。$\r$\n別の書き込み可能なフォルダ（例：既定の場所や Program Files 以外のフォルダ）を選択するか、前の画面に戻って「このコンピューターを使用しているすべてのユーザー用にインストールする」を選択し管理者権限でインストールしてください。"
                ${Break}
              ${Default}
                StrCpy $8 "Cannot write to the selected installation folder:$\r$\n$0$\r$\n$\r$\nThe installer is running without administrator privileges and does not have write permission for this folder.$\r$\nPlease choose another writable folder (e.g. the default location or a folder outside Program Files), or go back and select $\"Anyone who uses this computer (all users)$\" to install as administrator."
                ${Break}
            ${EndSwitch}
            MessageBox MB_OK|MB_ICONEXCLAMATION "$8"
          ${EndIf}

        gbf_dir_check_done:
          Pop $8
          Pop $7
          Pop $6
          Pop $5
          Pop $4
          Pop $3
          Pop $2
          Pop $1
          Pop $0

          ; When allowed, Abort skips this hidden custom page and proceeds straight to instfiles.
          ; When blocked, create an empty nsDialogs page and post WM_NOTIFY_OUTER_NEXT (-1)
          ; so the wizard returns immediately to MUI_PAGE_DIRECTORY without starting extraction.
          ${If} $_GbfDirCheckBlocked == 0
            Abort
          ${EndIf}

          nsDialogs::Create 1018
          Pop $_GbfDirCheckDialog
          ${If} $_GbfDirCheckDialog == error
            Quit
          ${EndIf}
          System::Call 'user32::PostMessageW(p $HWNDPARENT, i 0x408, p -1, p 0)'
          nsDialogs::Show
      FunctionEnd
    !macroend
  !endif
!endif
