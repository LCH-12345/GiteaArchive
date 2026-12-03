using DepotDesk.Server;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace DepotDesk.Desktop;

/// <summary>桌面壳：一个 WebView2 窗口 + 本地代理；可最小化到系统托盘。</summary>
public sealed class MainForm : Form
{
    private readonly AppServer _server;
    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
    private readonly NotifyIcon _tray;
    private readonly ToolStripMenuItem _trayOpen;
    private readonly ToolStripMenuItem _trayExit;
    private bool _exiting;

    public MainForm(AppServer server)
    {
        _server = server;
        Text = "GiteaArchive";
        MinimumSize = new Size(1100, 680);
        /* 高 DPI 下固定 1440×900 会超出工作区；文件管理器默认最大化最省心。 */
        WindowState = FormWindowState.Maximized;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = ColorTranslator.FromHtml("#F4F6F9");
        try
        {
            _webView.DefaultBackgroundColor = ColorTranslator.FromHtml("#F4F6F9");
        }
        catch
        {
            // 旧版 WebView2 没有该属性时忽略。
        }
        Controls.Add(_webView);
        (_tray, _trayOpen, _trayExit) = CreateTrayIcon();
        DepotHost.LanguageChanged += ApplyLanguage;
        Load += async (_, _) => await InitializeWebViewAsync();
        FormClosing += OnFormClosing;
        FormClosed += (_, _) =>
        {
            DepotHost.LanguageChanged -= ApplyLanguage;
            try { _tray.Visible = false; _tray.Dispose(); } catch { }
            try { _webView.Dispose(); } catch { }
        };
    }

    private (NotifyIcon Tray, ToolStripMenuItem Open, ToolStripMenuItem Exit) CreateTrayIcon()
    {
        var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
        var menu = new ContextMenuStrip();
        var open = new ToolStripMenuItem(DepotHost.Pick("打开主窗口", "Open main window", "Abrir ventana principal"));
        open.Click += (_, _) => RestoreFromTray();
        var exit = new ToolStripMenuItem(DepotHost.Pick("退出 GiteaArchive", "Quit GiteaArchive", "Salir de GiteaArchive"));
        exit.Click += (_, _) => ExitApp();
        menu.Items.Add(open);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(exit);
        var tray = new NotifyIcon
        {
            Icon = icon,
            Text = "GiteaArchive",
            Visible = true,
            ContextMenuStrip = menu
        };
        tray.DoubleClick += (_, _) => RestoreFromTray();
        return (tray, open, exit);
    }

    /// <summary>网页切换语言后调用：刷新托盘菜单，后续 MessageBox 用新语言。</summary>
    private void ApplyLanguage()
    {
        try
        {
            _trayOpen.Text = DepotHost.Pick("打开主窗口", "Open main window", "Abrir ventana principal");
            _trayExit.Text = DepotHost.Pick("退出 GiteaArchive", "Quit GiteaArchive", "Salir de GiteaArchive");
        }
        catch
        {
            // 托盘已释放（退出过程中）时忽略。
        }
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(null, WebAssets.UserDataFolder());
            await _webView.EnsureCoreWebView2Async(environment);

            var settings = _webView.CoreWebView2.Settings;
            settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("DEPOTDESK_DEVTOOLS") == "1";
            settings.AreDefaultContextMenusEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            _webView.CoreWebView2.NewWindowRequested += (_, args) => args.Handled = true;
            _webView.CoreWebView2.AddHostObjectToScript("depot", new DepotHost());

            /* 上传只允许通过原生文件选择框，不接受拖入文件。 */
            _webView.AllowExternalDrop = false;

            _webView.CoreWebView2.Navigate(_server.Url + "/");
        }
        catch (Exception ex)
        {
            ShowStartupFailure(ex);
        }
    }

    private void RestoreFromTray()
    {
        Show();
        ShowInTaskbar = true;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Maximized;
        Activate();
        BringToFront();
    }

    private void HideToTray()
    {
        Hide();
        ShowInTaskbar = false;
        _tray.ShowBalloonTip(2500, "GiteaArchive", DepotHost.Pick(
            "已缩小到系统托盘，双击图标可恢复窗口。",
            "Minimized to the system tray. Double-click the icon to restore the window.",
            "Minimizado a la bandeja del sistema. Haz doble clic en el icono para restaurar la ventana."), ToolTipIcon.Info);
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (_exiting) return;
        /* 点关闭按钮：询问退出还是缩到托盘；系统关机等场合直接放行。 */
        if (e.CloseReason != CloseReason.UserClosing) return;
        e.Cancel = true;
        var answer = MessageBox.Show(
            this,
            DepotHost.Pick(
                "要退出 GiteaArchive，还是缩小到系统托盘继续运行？\r\n\r\n" +
                "「是」退出软件\r\n「否」缩小到系统托盘\r\n「取消」返回窗口",
                "Quit GiteaArchive, or keep it running in the system tray?\r\n\r\n" +
                "Yes — quit the app\r\nNo — minimize to the system tray\r\nCancel — return to the window",
                "¿Salir de GiteaArchive o mantenerlo en la bandeja del sistema?\r\n\r\n" +
                "Sí — salir de la aplicación\r\nNo — minimizar a la bandeja\r\nCancelar — volver a la ventana"),
            "GiteaArchive",
            MessageBoxButtons.YesNoCancel,
            MessageBoxIcon.Question,
            MessageBoxDefaultButton.Button2);
        if (answer == DialogResult.Yes) ExitApp();
        else if (answer == DialogResult.No) HideToTray();
    }

    private void ExitApp()
    {
        _exiting = true;
        try { _tray.Visible = false; } catch { }
        Close();
    }

    private void ShowStartupFailure(Exception ex)
    {
        Controls.Remove(_webView);
        try { _webView.Dispose(); } catch { }

        var panel = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(32),
            ColumnCount = 1,
            RowCount = 2
        };
        panel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));

        var title = new Label
        {
            AutoSize = true,
            MaximumSize = new Size(760, 0),
            Font = new Font("Segoe UI", 13F, FontStyle.Bold),
            Text = DepotHost.Pick(
                "无法启动内置浏览器（WebView2 Runtime 不可用）",
                "Cannot start the built-in browser (WebView2 Runtime unavailable)",
                "No se pudo iniciar el navegador integrado (WebView2 Runtime no disponible)")
        };
        var detail = new TextBox
        {
            Multiline = true,
            ReadOnly = true,
            Dock = DockStyle.Fill,
            ScrollBars = ScrollBars.Vertical,
            Text = DepotHost.Pick(
                       "GiteaArchive 需要 Microsoft Edge WebView2 Runtime。\r\n" +
                       "请安装 WebView2 Runtime 后重新打开，或在浏览器访问下面的本地地址继续使用：\r\n\r\n",
                       "GiteaArchive requires Microsoft Edge WebView2 Runtime.\r\n" +
                       "Install WebView2 Runtime and reopen the app, or use the local address below in a browser:\r\n\r\n",
                       "GiteaArchive requiere Microsoft Edge WebView2 Runtime.\r\n" +
                       "Instala WebView2 Runtime y vuelve a abrir la app, o usa en un navegador la dirección local de abajo:\r\n\r\n") +
                   _server.Url + "/\r\n\r\n" + ex
        };
        panel.Controls.Add(title, 0, 0);
        panel.Controls.Add(detail, 0, 1);
        Controls.Add(panel);
    }
}
