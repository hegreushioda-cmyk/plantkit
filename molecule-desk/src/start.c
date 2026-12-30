#define _UNICODE
#include <windows.h>
#include <wchar.h>
#include <shellapi.h>
#include <strsafe.h>

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR args, int show) {
    wchar_t root[32768], python[32768], command[32768];
    DWORD n = GetModuleFileNameW(NULL, root, ARRAYSIZE(root));
    if (!n || n>=ARRAYSIZE(root) || !wcsrchr(root,L'\\')) return 1;
    *wcsrchr(root, L'\\') = 0;
    if(FAILED(StringCchPrintfW(python,ARRAYSIZE(python),L"%ls\\runtime\\pythonw.exe",root))) return 2;
    #ifdef CLASSIC
    const wchar_t *mode = L" --classic";
    #else
    wchar_t mode[32768] = {0}, file[32768];
    int count;
    LPWSTR *argv = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!argv) return 2;
    if (count == 2) {
        DWORD size = GetFullPathNameW(argv[1], ARRAYSIZE(file), file, NULL);
        if (!size || size >= ARRAYSIZE(file) || wcschr(file,L'"') ||
            FAILED(StringCchPrintfW(mode,ARRAYSIZE(mode),L" --file \"%ls\"",file))) return 2;
    }
    LocalFree(argv);
    #endif
    if(FAILED(StringCchPrintfW(command,ARRAYSIZE(command),L"\"%ls\" -I -B -X utf8 -m desk%ls",python,mode)))return 2;
    STARTUPINFOW st = {0};
    PROCESS_INFORMATION pi = {0};
    st.cb = sizeof(st);
    if(!CreateProcessW(python, command, NULL, NULL, FALSE, 0, NULL, root, &st, &pi)){
        MessageBoxW(NULL,L"请先完整解压压缩包，保持 runtime 与启动程序在同一目录。",L"植研集 · 分子绘图", MB_ICONERROR);
        return 3;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}
