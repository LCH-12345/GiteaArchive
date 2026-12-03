; GiteaArchive 安装包脚本（Inno Setup 6）。
; DiskSpanning=yes：Setup.exe 只带安装逻辑，体积大的文件切成 Setup-*.bin 分片，
; 主程序因此很小；分发时把 Setup.exe 与同名 .bin 一起拷给对方即可。
; 升级：直接替换 {app} 目录里改动的 dll 也能生效，不必重装。

#define AppName "GiteaArchive"
#define AppVersion "1.3.3"
#define AppPublisher "DESAY SV"
#define AppExe "GiteaArchive.exe"

[Setup]
AppId={{7C4D2A0E-9C1B-4B7A-9E4D-2F6A1B8C3D50}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
; 安装路径选择：让用户能看到并修改安装目录（默认 {autopf}\GiteaArchive）
DisableDirPage=no
OutputDir=..\release\installer
OutputBaseFilename=GiteaArchive-Setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=no
DiskSpanning=yes
DiskSliceSize=52428800
DiskClusterSize=4096
WizardStyle=modern
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#AppExe}
SetupIconFile=..\assets\giteaarchive.ico
VersionInfoVersion={#AppVersion}
VersionInfoDescription={#AppName} Setup

[Languages]
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式:"; Flags: unchecked

[Files]
Source: "..\release\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "启动 {#AppName}"; Flags: nowait postinstall skipifsilent
