using System.Runtime.InteropServices;

namespace DepotDesk.Desktop;

/// <summary>
/// 暴露给网页的原生能力：文件/文件夹选择框与界面语言。
/// 浏览器里的 &lt;input type="file"&gt; 拿不到真实路径，只有桌面壳能提供；
/// 网页侧切换语言后调用 <see cref="SetLanguage"/>，桌面壳的 MessageBox、托盘菜单也跟着变。
/// </summary>
[ComVisible(true)]
[ClassInterface(ClassInterfaceType.AutoDual)]
public sealed class DepotHost
{
    /// <summary>当前原生界面语言：zh-CN / en-US / es-ES。</summary>
    public static string Language { get; private set; } = "zh-CN";

    /// <summary>语言变化时触发，桌面壳据此刷新托盘菜单与后续弹框文案。</summary>
    public static event Action? LanguageChanged;

    /// <summary>网页侧传入当前 locale（与原网页同一套变量），未知值回落到 zh-CN。</summary>
    public void SetLanguage(string? lang)
    {
        var next = Normalize(lang);
        if (string.Equals(next, Language, StringComparison.Ordinal)) return;
        Language = next;
        LanguageChanged?.Invoke();
    }

    internal static string Normalize(string? lang)
    {
        if (!string.IsNullOrWhiteSpace(lang))
        {
            if (lang.StartsWith("en", StringComparison.OrdinalIgnoreCase)) return "en-US";
            if (lang.StartsWith("es", StringComparison.OrdinalIgnoreCase)) return "es-ES";
        }
        return "zh-CN";
    }

    /// <summary>按当前语言取一条原生文案；网页侧只有 zh-CN / en-US / es-ES 三种。</summary>
    internal static string Pick(string zh, string en, string es) => Language switch
    {
        "en-US" => en,
        "es-ES" => es,
        _ => zh
    };

    /// <summary>多选文件，返回完整路径数组；取消时返回空数组。</summary>
    public string[] PickFiles()
    {
        using var dialog = new OpenFileDialog
        {
            Title = Pick("选择要上传的文件", "Choose files to upload", "Elegir archivos para subir"),
            CheckFileExists = true,
            Multiselect = true,
            RestoreDirectory = true
        };
        return dialog.ShowDialog() == DialogResult.OK ? dialog.FileNames : Array.Empty<string>();
    }

    /// <summary>选择工作区根目录；取消时返回空字符串。</summary>
    public string PickFolder()
    {
        using var dialog = new FolderBrowserDialog
        {
            Description = Pick(
                "选择工作区根目录（下载落点 = 该目录 + 仓库路径）",
                "Choose the workspace root (downloads land at this folder + the repository path)",
                "Elegir la raíz del espacio de trabajo (las descargas van a esta carpeta + la ruta del repositorio)"),
            UseDescriptionForTitle = true,
            ShowNewFolderButton = true
        };
        return dialog.ShowDialog() == DialogResult.OK ? dialog.SelectedPath : string.Empty;
    }
}
