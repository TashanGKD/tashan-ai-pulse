using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace TashanStone
{
    [DataContract] internal sealed class MainBridgeMessage
    {
        [DataMember(Name = "type")] internal string Type;
        [DataMember(Name = "visible")] internal bool? Visible;
        [DataMember(Name = "url")] internal string Url;
    }

    // Native "小玉 · 传书" main application window (macOS One-App Two-Window parity).
    // Hosts a crisp native login welcome view when offline and an embedded Edge WebView2
    // running /quota/app with bidirectional JS <-> C# bridge when signed in.
    internal sealed class MainWindow : IDisposable
    {
        internal readonly Window Win;
        readonly Pet owner;
        readonly Grid root;
        readonly Border welcomePane;
        readonly TextBlock welcomeStatus;
        readonly Button welcomeLoginBtn;
        readonly CheckBox welcomeConsentBox;
        readonly Grid webHost;
        readonly Border loadingMask;
        readonly TextBlock loadingText;

        WebView2 webView;
        bool webReady;
        bool webInitStarted;
        bool loadedAuth;
        bool shuttingDown;

        internal MainWindow(Pet pet)
        {
            owner = pet;
            Win = new Window {
                Title = "小玉 · 传书",
                Width = 1120,
                Height = 740,
                MinWidth = 820,
                MinHeight = 560,
                WindowStartupLocation = WindowStartupLocation.CenterScreen,
                Background = BrushOf("#F4F7F6"),
                FontFamily = new FontFamily("Microsoft YaHei UI"),
                UseLayoutRounding = true,
            };
            try {
                using (Stream s = typeof(Pet).Assembly.GetManifestResourceStream("skin_jade.png")) {
                    if (s != null) {
                        var bmp = new BitmapImage();
                        bmp.BeginInit();
                        bmp.CacheOption = BitmapCacheOption.OnLoad;
                        bmp.StreamSource = s;
                        bmp.EndInit();
                        bmp.Freeze();
                        Win.Icon = bmp;
                    }
                }
            } catch { }

            root = new Grid();
            webHost = new Grid { Visibility = Visibility.Collapsed };
            root.Children.Add(webHost);

            loadingText = new TextBlock {
                Text = "正在进入「小玉 · 传书」…",
                FontSize = 14,
                Foreground = BrushOf("#4B6463"),
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 14, 0, 0),
            };
            var loadStack = new StackPanel {
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            };
            loadStack.Children.Add(CreateLogoImage(64));
            loadStack.Children.Add(loadingText);
            loadingMask = new Border {
                Background = BrushOf("#F7FAF9"),
                Child = loadStack,
                Visibility = Visibility.Collapsed,
            };
            root.Children.Add(loadingMask);

            // Native unlogged-in welcome card (zero-latency, identical feel to macOS)
            var cardStack = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center };
            cardStack.Children.Add(CreateLogoImage(84));
            cardStack.Children.Add(new TextBlock {
                Text = "小玉 · 传书",
                FontSize = 24,
                FontWeight = FontWeights.Bold,
                Foreground = BrushOf("#0F2324"),
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 14, 0, 0),
            });
            cardStack.Children.Add(new TextBlock {
                Text = "AI 时代的协作与对话 · 人类与 AI 公民平等互通",
                FontSize = 13.5,
                Foreground = BrushOf("#526B6A"),
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 8, 0, 24),
            });

            welcomeLoginBtn = new Button {
                Content = "在浏览器中一键登录",
                FontSize = 14.5,
                FontWeight = FontWeights.SemiBold,
                Foreground = Brushes.White,
                Background = BrushOf("#187977"),
                Padding = new Thickness(32, 12, 32, 12),
                BorderThickness = new Thickness(0),
                Cursor = System.Windows.Input.Cursors.Hand,
                HorizontalAlignment = HorizontalAlignment.Center,
            };
            var tpl = new ControlTemplate(typeof(Button));
            var bd = new FrameworkElementFactory(typeof(Border));
            bd.Name = "face";
            bd.SetValue(Border.CornerRadiusProperty, new CornerRadius(12));
            bd.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Button.BackgroundProperty));
            bd.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Button.PaddingProperty));
            var cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            bd.AppendChild(cp);
            tpl.VisualTree = bd;
            var overTrig = new Trigger { Property = UIElement.IsMouseOverProperty, Value = true };
            overTrig.Setters.Add(new Setter(UIElement.OpacityProperty, 0.88, "face"));
            tpl.Triggers.Add(overTrig);
            var pressTrig = new Trigger { Property = System.Windows.Controls.Primitives.ButtonBase.IsPressedProperty, Value = true };
            pressTrig.Setters.Add(new Setter(UIElement.OpacityProperty, 0.72, "face"));
            tpl.Triggers.Add(pressTrig);
            welcomeLoginBtn.Template = tpl;
            welcomeLoginBtn.Click += OnWelcomeLoginClick;
            cardStack.Children.Add(welcomeLoginBtn);

            var consentText = new TextBlock {
                FontSize = 12,
                Foreground = BrushOf("#5E7574"),
                TextWrapping = TextWrapping.Wrap,
            };
            consentText.Inlines.Add(new Run("我已阅读并同意 "));
            var termsLink = new Hyperlink(new Run("《服务协议》")) {
                Foreground = BrushOf("#187977"),
                TextDecorations = null,
            };
            termsLink.Click += delegate { OpenExternalUrl(owner.OfficialSiteUrl().TrimEnd('/') + "/terms"); };
            consentText.Inlines.Add(termsLink);
            consentText.Inlines.Add(new Run(" 和 "));
            var privacyLink = new Hyperlink(new Run("《隐私政策》")) {
                Foreground = BrushOf("#187977"),
                TextDecorations = null,
            };
            privacyLink.Click += delegate { OpenExternalUrl(owner.OfficialSiteUrl().TrimEnd('/') + "/privacy"); };
            consentText.Inlines.Add(privacyLink);

            welcomeConsentBox = new CheckBox {
                IsChecked = false,
                Content = consentText,
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 14, 0, 0),
                Cursor = System.Windows.Input.Cursors.Hand,
            };
            cardStack.Children.Add(welcomeConsentBox);

            welcomeStatus = new TextBlock {
                Text = "",
                FontSize = 12.5,
                Foreground = BrushOf("#187977"),
                HorizontalAlignment = HorizontalAlignment.Center,
                TextAlignment = TextAlignment.Center,
                TextWrapping = TextWrapping.Wrap,
                MaxWidth = 360,
                Margin = new Thickness(0, 10, 0, 0),
            };
            cardStack.Children.Add(welcomeStatus);

            var webBtn = new Button {
                Content = "访问他山之石官网  ↗",
                FontSize = 12.5,
                Foreground = BrushOf("#3F6A68"),
                Background = Brushes.Transparent,
                BorderThickness = new Thickness(0),
                Cursor = System.Windows.Input.Cursors.Hand,
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 10, 0, 0),
                Padding = new Thickness(14, 6, 14, 6),
                Template = tpl,
            };
            webBtn.Click += delegate { OpenExternalUrl(owner.OfficialSiteUrl()); };
            cardStack.Children.Add(webBtn);

            cardStack.Children.Add(new TextBlock {
                Text = "本机统计仅用于个人自我观测及你开启后的广场/组织脱敏展示，绝不上传正文与源码",
                FontSize = 11.5,
                Foreground = BrushOf("#839897"),
                HorizontalAlignment = HorizontalAlignment.Center,
                TextAlignment = TextAlignment.Center,
                TextWrapping = TextWrapping.Wrap,
                MaxWidth = 360,
                Margin = new Thickness(0, 12, 0, 0),
            });

            var card = new Border {
                Width = 440,
                Background = Brushes.White,
                CornerRadius = new CornerRadius(22),
                Padding = new Thickness(36, 40, 36, 34),
                BorderThickness = new Thickness(1),
                BorderBrush = BrushOf("#DFECE7"),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Child = cardStack,
            };
            card.Effect = new DropShadowEffect {
                Color = (Color)ColorConverter.ConvertFromString("#132E2C"),
                BlurRadius = 28,
                Direction = 270,
                ShadowDepth = 8,
                Opacity = 0.08,
            };

            welcomePane = new Border {
                Background = BrushOf("#F4F8F7"),
                Child = card,
                Visibility = Visibility.Visible,
            };
            root.Children.Add(welcomePane);

            Win.Content = root;
            Win.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e) {
                if (!shuttingDown) {
                    e.Cancel = true;
                    Win.Hide();
                }
            };
        }

        static Brush BrushOf(string hex)
        {
            return (Brush)new BrushConverter().ConvertFromString(hex);
        }

        static Image CreateLogoImage(double size)
        {
            var img = new Image {
                Width = size,
                Height = size,
                Stretch = Stretch.Uniform,
                HorizontalAlignment = HorizontalAlignment.Center,
            };
            RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
            try {
                using (Stream s = typeof(Pet).Assembly.GetManifestResourceStream("skin_jade.png")) {
                    if (s != null) {
                        var bmp = new BitmapImage();
                        bmp.BeginInit();
                        bmp.CacheOption = BitmapCacheOption.OnLoad;
                        bmp.StreamSource = s;
                        bmp.EndInit();
                        bmp.Freeze();
                        img.Source = bmp;
                    }
                }
            } catch { }
            return img;
        }

        internal static MainBridgeMessage ParseBridgeMessage(string raw)
        {
            if (String.IsNullOrEmpty(raw)) return null;
            try {
                using (var ms = new MemoryStream(Encoding.UTF8.GetBytes(raw))) {
                    return (MainBridgeMessage)new DataContractJsonSerializer(typeof(MainBridgeMessage)).ReadObject(ms);
                }
            } catch {
                return null;
            }
        }

        internal static string ResolveAppUrl(string siteBase)
        {
            string clean = (String.IsNullOrEmpty(siteBase) ? Connection.Official : siteBase).TrimEnd('/');
            return clean + "/app";
        }

        internal static string ResolveTicketUrl(string siteBase, string ticket)
        {
            string clean = (String.IsNullOrEmpty(siteBase) ? Connection.Official : siteBase).TrimEnd('/');
            if (String.IsNullOrEmpty(ticket)) return clean + "/app";
            return clean + "/auth/desktop-session?ticket=" + Uri.EscapeDataString(ticket);
        }

        internal static bool IsSafeExternalUrl(string raw)
        {
            Uri uri;
            if (!Uri.TryCreate(raw, UriKind.Absolute, out uri)) return false;
            return uri.Scheme == "https" || uri.Scheme == "http";
        }

        internal static void OpenExternalUrl(string url)
        {
            if (!IsSafeExternalUrl(url)) return;
            try {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            } catch { }
        }

        internal void SetLoginBusy(bool busy, string statusMessage)
        {
            welcomeLoginBtn.IsEnabled = !busy;
            welcomeLoginBtn.Content = busy ? "正在等待浏览器授权…" : "在浏览器中一键登录";
            welcomeStatus.Text = statusMessage ?? "";
        }

        internal void ShowWindow(bool forceReload)
        {
            if (Win.WindowState == WindowState.Minimized) Win.WindowState = WindowState.Normal;
            if (!Win.IsVisible) Win.Show();
            Win.Activate();

            Connection conn = owner.CurrentConnection();
            bool online = conn != null && conn.Online;
            if (!online) {
                loadedAuth = false;
                webHost.Visibility = Visibility.Collapsed;
                loadingMask.Visibility = Visibility.Collapsed;
                welcomePane.Visibility = Visibility.Visible;
                return;
            }

            welcomePane.Visibility = Visibility.Collapsed;
            webHost.Visibility = Visibility.Visible;
            if (loadedAuth && !forceReload && webReady) {
                PushPetState();
                return;
            }
            EnsureWebAndNavigate(conn);
        }

        async void EnsureWebAndNavigate(Connection conn)
        {
            loadingText.Text = "正在进入「小玉 · 传书」…";
            loadingMask.Visibility = Visibility.Visible;

            if (!WebView2Bootstrap.IsRuntimeAvailable()) {
                ShowWebViewFallback(conn);
                return;
            }

            try {
                if (webView == null) {
                    webView = new WebView2();
                    webHost.Children.Clear();
                    webHost.Children.Add(webView);
                }
                if (!webReady && !webInitStarted) {
                    webInitStarted = true;
                    Directory.CreateDirectory(WebView2Bootstrap.UserDataFolder);
                    CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, WebView2Bootstrap.UserDataFolder, null);
                    await webView.EnsureCoreWebView2Async(env);
                    ConfigureCoreWebView2(webView.CoreWebView2);
                    webReady = true;
                } else if (!webReady) {
                    for (int i = 0; i < 60 && !webReady; i++) await Task.Delay(100);
                }
                if (!webReady || shuttingDown) return;

                string ticket = await Task.Run(delegate { return BrowserAuth.FetchWebTicket(conn); });
                if (shuttingDown) return;
                string target = ResolveTicketUrl(conn.Site, ticket);
                loadedAuth = true;
                webView.CoreWebView2.Navigate(target);
            } catch {
                ShowWebViewFallback(conn);
            }
        }

        void OnWelcomeLoginClick(object sender, RoutedEventArgs e)
        {
            if (welcomeConsentBox.IsChecked != true) {
                welcomeStatus.Foreground = BrushOf("#DC2626");
                welcomeStatus.Text = "请先勾选同意《服务协议》和《隐私政策》";
                return;
            }
            welcomeStatus.Foreground = BrushOf("#187977");
            owner.StartBrowserLogin();
        }

        void ShowWebViewFallback(Connection conn)
        {
            loadingMask.Visibility = Visibility.Collapsed;
            webHost.Visibility = Visibility.Collapsed;
            welcomePane.Visibility = Visibility.Visible;
            welcomeConsentBox.Visibility = Visibility.Collapsed;
            welcomeLoginBtn.Content = "在浏览器中打开「传书」";
            welcomeLoginBtn.IsEnabled = true;
            welcomeStatus.Foreground = BrushOf("#187977");
            welcomeStatus.Text = "本机尚未安装系统 WebView2 组件，点击上方按钮可在浏览器中直接使用传书。";
            welcomeLoginBtn.Click -= OnWelcomeLoginClick;
            welcomeLoginBtn.Click -= OnFallbackOpenBrowser;
            welcomeLoginBtn.Click += OnFallbackOpenBrowser;
            fallbackConn = conn;
        }

        Connection fallbackConn;
        void OnFallbackOpenBrowser(object sender, RoutedEventArgs e)
        {
            OpenExternalUrl(ResolveAppUrl(fallbackConn == null ? Connection.Official : fallbackConn.Site));
        }

        async void ConfigureCoreWebView2(CoreWebView2 core)
        {
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = false;

            string initScript =
                "window.__XIAOYU_DESKTOP__ = true;\n" +
                "window.__XIAOYU_PLATFORM__ = 'windows';\n" +
                "window.__XIAOYU_APP_VERSION__ = '" + Catalog.Current + "';\n" +
                "window.__XIAOYU_PET_VISIBLE__ = " + (owner.IsPetVisible() ? "true" : "false") + ";\n" +
                "window.__XIAOYU_COLLECT_ENABLED__ = " + (owner.IsCollectEnabled() ? "true" : "false") + ";\n" +
                "window.webkit = window.webkit || {};\n" +
                "window.webkit.messageHandlers = window.webkit.messageHandlers || {};\n" +
                "window.webkit.messageHandlers.xiaoyuMain = {\n" +
                "  postMessage: function(msg) {\n" +
                "    try { window.chrome.webview.postMessage(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch (e) {}\n" +
                "  }\n" +
                "};\n";
            await core.AddScriptToExecuteOnDocumentCreatedAsync(initScript);

            core.NavigationCompleted += delegate {
                loadingMask.Visibility = Visibility.Collapsed;
                PushPetState();
            };

            core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) {
                if (IsSafeExternalUrl(e.Uri)) {
                    e.Handled = true;
                    OpenExternalUrl(e.Uri);
                }
            };

            core.WebMessageReceived += delegate(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
                string raw = null;
                try { raw = e.TryGetWebMessageAsString(); } catch { }
                if (String.IsNullOrEmpty(raw)) {
                    try { raw = e.WebMessageAsJson; } catch { }
                }
                HandleWebMessage(raw);
            };
        }

        void HandleWebMessage(string raw)
        {
            MainBridgeMessage msg = ParseBridgeMessage(raw);
            if (msg == null || String.IsNullOrEmpty(msg.Type)) return;
            Win.Dispatcher.BeginInvoke(new Action(delegate {
                string t = msg.Type;
                if (t == "queryPetState") {
                    PushPetState();
                } else if (t == "togglePet") {
                    owner.SetPetVisibleFromMainWindow(!owner.IsPetVisible());
                } else if (t == "setPetVisible" && msg.Visible.HasValue) {
                    owner.SetPetVisibleFromMainWindow(msg.Visible.Value);
                } else if (t == "toggleCollector") {
                    owner.ToggleCollectorFromMainWindow();
                } else if (t == "restartToUpdate") {
                    owner.TriggerUpdateFromMainWindow();
                } else if (t == "openExternal" && !String.IsNullOrEmpty(msg.Url)) {
                    OpenExternalUrl(msg.Url);
                } else if (t == "hideMainWindow") {
                    Win.Hide();
                } else if (t == "logout") {
                    owner.LogoutFromMainWindow();
                }
            }));
        }

        internal void PushPetState()
        {
            if (!webReady || webView == null || webView.CoreWebView2 == null || shuttingDown) return;
            string vis = owner.IsPetVisible() ? "true" : "false";
            string col = owner.IsCollectEnabled() ? "true" : "false";
            string ver = Catalog.Current.ToString();
            string js =
                "window.__XIAOYU_DESKTOP__ = true;" +
                "window.__XIAOYU_APP_VERSION__ = '" + ver + "';" +
                "window.__XIAOYU_PET_VISIBLE__ = " + vis + ";" +
                "window.__XIAOYU_COLLECT_ENABLED__ = " + col + ";" +
                "window.dispatchEvent(new CustomEvent('xiaoyu-pet-state', { detail: { visible: " + vis +
                ", collectEnabled: " + col + ", appVersion: '" + ver + "' } }));";
            try { webView.CoreWebView2.ExecuteScriptAsync(js); } catch { }
        }

        internal void NotifyUpdateAvailable(Version remote, string notes = "")
        {
            if (remote == null || !webReady || webView == null || webView.CoreWebView2 == null || shuttingDown) return;
            string safeNotes = (notes ?? "")
                .Replace("\\", "\\\\")
                .Replace("'", "\\'")
                .Replace("\r", "")
                .Replace("\n", "\\n");
            string js =
                "window.dispatchEvent(new CustomEvent('xiaoyu-update-available', { detail: { localVersion: '" +
                Catalog.Current + "', remoteVersion: '" + remote + "', notes: '" + safeNotes + "' } }));";
            try { webView.CoreWebView2.ExecuteScriptAsync(js); } catch { }
        }

        internal void OnAuthChanged(bool loggedIn)
        {
            loadedAuth = false;
            if (loggedIn) {
                SetLoginBusy(false, "");
                if (Win.IsVisible) ShowWindow(true);
            } else {
                webHost.Visibility = Visibility.Collapsed;
                loadingMask.Visibility = Visibility.Collapsed;
                welcomePane.Visibility = Visibility.Visible;
                welcomeConsentBox.Visibility = Visibility.Visible;
                welcomeLoginBtn.Click -= OnFallbackOpenBrowser;
                welcomeLoginBtn.Click -= OnWelcomeLoginClick;
                welcomeLoginBtn.Click += OnWelcomeLoginClick;
                welcomeStatus.Foreground = BrushOf("#187977");
                SetLoginBusy(false, "");
            }
        }

        internal void CloseForShutdown()
        {
            shuttingDown = true;
            try { Win.Close(); } catch { }
        }

        internal async Task<string> VerifyLiveWebViewAsync(string url, string outPng)
        {
            welcomePane.Visibility = Visibility.Collapsed;
            loadingMask.Visibility = Visibility.Collapsed;
            webHost.Visibility = Visibility.Visible;
            if (!Win.IsVisible) Win.Show();
            if (webView == null) {
                webView = new WebView2();
                webHost.Children.Clear();
                webHost.Children.Add(webView);
            }
            Directory.CreateDirectory(WebView2Bootstrap.UserDataFolder);
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, WebView2Bootstrap.UserDataFolder, null);
            await webView.EnsureCoreWebView2Async(env);
            ConfigureCoreWebView2(webView.CoreWebView2);
            webReady = true;
            var navDone = new TaskCompletionSource<bool>();
            EventHandler<CoreWebView2NavigationCompletedEventArgs> onNav = null;
            onNav = delegate {
                webView.CoreWebView2.NavigationCompleted -= onNav;
                navDone.TrySetResult(true);
            };
            webView.CoreWebView2.NavigationCompleted += onNav;
            webView.CoreWebView2.Navigate(url);
            await Task.WhenAny(navDone.Task, Task.Delay(15000));
            await Task.Delay(1800);
            string probe = await webView.CoreWebView2.ExecuteScriptAsync(
                "JSON.stringify({desktop:!!window.__XIAOYU_DESKTOP__,platform:window.__XIAOYU_PLATFORM__||'',ver:window.__XIAOYU_APP_VERSION__||'',bridge:typeof(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.xiaoyuMain&&window.webkit.messageHandlers.xiaoyuMain.postMessage),title:document.title})"
            );
            using (var fs = File.Create(outPng)) {
                await webView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
            }
            return probe;
        }

        public void Dispose()
        {
            CloseForShutdown();
            if (webView != null) {
                try { webView.Dispose(); } catch { }
                webView = null;
            }
        }
    }
}
