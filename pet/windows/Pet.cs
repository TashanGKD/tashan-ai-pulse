using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace TashanStone
{
    internal sealed partial class Pet : IDisposable
    {
        internal readonly Window Win;
        static readonly Manifest Config = Manifest.Current;
        readonly Bridge bridge;
        readonly Func<Connection> load;
        readonly Func<Snapshot> fallback;
        readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(Config.refresh_seconds) };
        readonly DispatcherTimer collectorTimer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(5) };
        readonly DispatcherTimer poke = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        readonly Dictionary<string, BitmapImage> art = new Dictionary<string, BitmapImage>();
        readonly Dictionary<string, Button> swatches = new Dictionary<string, Button>();
        static readonly string[] responses = { "yay", "like", "received", "collab" };
        static readonly string[] phrases = { "好耶！", "给你点赞", "收到啦", "一起探索" };
        readonly Random random = new Random();
        readonly Image stone;
        Forms.NotifyIcon tray;
        Forms.ToolStripMenuItem trayUpdateItem;
        Forms.ToolStripMenuItem trayPetToggle;
        Forms.ToolStripMenuItem trayCollectToggle;
        Drawing.Icon icon;
        MainWindow mainWindow;
        Connection connection;
        Snapshot snapshot;
        Preferences prefs = new Preferences { name = Config.default_name, skin = "auto", visible = true };
        string selection, originalName, originalSkin, cloudVersion, status = "正在连接小玉";
        bool listening, busy, closing, refreshAgain, editing, anchored;
        int revision;
        Preferences pending;
        Message letter;
        string pendingRead;
        internal T Find<T>(string name) where T : class { return (T)Win.FindName(name); }
        void Text(string name, string value) { Find<TextBlock>(name).Text = value; }
        static Stream Resource(string name) { return typeof(Pet).Assembly.GetManifestResourceStream(name); }
        internal bool IsSkin(string name, ImageSource image) { return image == Sprite("skin_" + name); }
        BitmapImage Sprite(string id)
        {
            BitmapImage bitmap;
            if (art.TryGetValue(id, out bitmap)) return bitmap;
            using (Stream s = Resource(id + ".png")){
                bitmap = new BitmapImage();
                bitmap.BeginInit();
                bitmap.CacheOption = BitmapCacheOption.OnLoad;
                bitmap.StreamSource = s;
                bitmap.EndInit();
                bitmap.Freeze();
            }
            art[id] = bitmap;
            return bitmap;
        }

        internal Pet() : this(Connection.Load, Cloud.Offline) {}
        internal Pet(Func<Connection> loadConfig, Func<Snapshot> readCache, int controlPort=Bridge.Port)
        {
            bridge = new Bridge(controlPort);
            load = loadConfig;
            fallback = readCache;
            using (var s = Resource("Pet.xaml")) Win = (Window)XamlReader.Load(s);
            Find<TextBox>("Nick").MaxLength = Config.nickname_limit;
            Text("PetName",Config.default_name);
            stone = Find<Image>("Stone");
            stone.Source = Sprite("pose_thinking");
            Find<Image>("PanelLogo").Source = Sprite("pose_working");
            Button auto = Find<Button>("AutoSkin");
            swatches["auto"] = auto;
            auto.Click += delegate { Select("auto"); };
            foreach (var item in Config.skins) {
                string skin = item.id;
                if (skin == "auto") continue;
                var box = new StackPanel { Orientation = Orientation.Horizontal };
                box.Children.Add(new Image { Source = Sprite("skin_" + skin), Width = 37, Height = 35 });
                box.Children.Add(new TextBlock { Text = item.caption, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(4,0,0,0) });
                var b = new Button { ToolTip=item.label, Tag=item.color, Content = box, Padding = new Thickness(1,3,1,3), Margin = new Thickness(3) };
                b.Click += delegate { Select(skin); };
                swatches[skin] = b;
                Find<UniformGrid>("Swatches").Children.Add(b);
            }
            Find<Button>("Fold").Click += delegate { Panel(false,false); };
            Find<Button>("Refresh").Click += delegate { if (shopping) RefreshShop(true); else Sync(null); };
            Find<Button>("PresenceBtn").Click += delegate { ShowPresenceMenu(); };
            Find<Button>("Settings").Click += delegate { Panel(!editing,true); };
            Find<Button>("Open").Click += delegate { Open(); };
            Find<Button>("BrowserLoginBtn").Click += delegate { StartBrowserLogin(); };
            BindShop();
            BindCitizens();
            Find<Button>("CopyLetter").Click += delegate {
                if (letter == null) return;
                try {
                    Clipboard.SetText(letter.CopyText());
                    Text("Footer","已复制到剪贴板");
                } catch (ExternalException) { Text("Footer","剪贴板繁忙，请稍后再试"); }
            };
            Find<Button>("ReadLetter").Click += delegate {
                if (letter == null || String.IsNullOrEmpty(letter.id)) return;
                Find<Button>("ReadLetter").IsEnabled = false;
                pendingRead = letter.id;
                revision++;
                Sync(null);
            };
            Find<Button>("Back").Click += delegate { Panel(false,false); };
            Find<Button>("Save").Click += delegate { Save(); };
            Drag(Find<FrameworkElement>("Handle"), null);
            Drag(stone, delegate(int n) { if (n == 2) Toggle(); else Play(); });
            Drag(Find<Border>("Capsule"), delegate { Toggle(); });
            Win.KeyDown += delegate(object sender, KeyEventArgs e) {
                if (e.Key == Key.Escape) Panel(false,false);
            };
            timer.Tick += delegate { Sync(null); };
            collectorTimer.Tick += delegate { BrowserAuth.RunCollectorInBackground(connection); };
            poke.Tick += delegate { poke.Stop(); Float(); Pose(); };
            Win.Closed += delegate { if (!closing) Application.Current.Shutdown(); };
            Win.SizeChanged += delegate(object sender, SizeChangedEventArgs e) {
                if (anchored && e.HeightChanged) {
                    Win.Top += e.PreviousSize.Height - e.NewSize.Height;
                    Clamp();
                }
            };
        }

        internal void Start(bool autostart = false)
        {
            Win.Left = SystemParameters.WorkArea.Right - Win.Width - 26;
            Win.Top = SystemParameters.WorkArea.Bottom - 190;
            Win.Show();
            ResetPosition();
            anchored = true;
            SetupMenus();
            Float();
            // The allowlist comes from local configuration, before the first HTTP request.
            connection = LoadConnection();
            listening = bridge.Start(delegate(string cmd) {
                Win.Dispatcher.BeginInvoke(new Action(delegate { Control(cmd); }));
            });
            timer.Start();
            collectorTimer.Start();
            StartShop();
            Sync(null, connection);
            if (connection != null && connection.Online) {
                BrowserAuth.RunCollectorInBackground(connection);
            }
            if (!autostart) {
                ShowMainWindow(false);
            }
        }

        internal Connection CurrentConnection() { return connection; }
        internal string OfficialSiteUrl() { return connection == null ? Connection.Official : connection.Site; }
        internal bool IsPetVisible() { return Win.IsVisible; }
        internal bool IsCollectEnabled() { return BrowserAuth.IsCollectEnabled(); }

        internal void ShowMainWindow(bool forceReload)
        {
            if (closing) return;
            if (mainWindow == null) mainWindow = new MainWindow(this);
            mainWindow.ShowWindow(forceReload);
        }

        internal void SetPetVisibleFromMainWindow(bool show)
        {
            ShowFromMenu(show);
        }

        internal void ToggleCollectorFromMainWindow()
        {
            bool next = !BrowserAuth.IsCollectEnabled();
            BrowserAuth.SetCollectEnabled(next);
            UpdateTrayCollectLabel();
            if (next && connection != null && connection.Online) {
                BrowserAuth.RunCollectorInBackground(connection);
            }
            if (mainWindow != null) mainWindow.PushPetState();
        }

        void UpdateTrayCollectLabel()
        {
            if (trayCollectToggle != null) {
                bool on = BrowserAuth.IsCollectEnabled();
                trayCollectToggle.Text = on ? "本机成长采集：已开启（点击暂停）" : "本机成长采集：已暂停（点击开启）";
            }
        }

        internal void UpdateTrayOffer(Version version)
        {
            if (trayUpdateItem == null) return;
            if (version != null) {
                trayUpdateItem.Text = "⬆ 更新小玉至 v" + version;
                trayUpdateItem.Visible = true;
            } else {
                trayUpdateItem.Visible = false;
            }
        }

        internal void LogoutFromMainWindow()
        {
            BrowserAuth.ClearSavedConfig();
            connection = LoadConnection();
            if (mainWindow != null) mainWindow.OnAuthChanged(false);
            Sync(null, connection);
        }

        internal async void StartBrowserLogin()
        {
            var btn = Find<Button>("BrowserLoginBtn");
            btn.IsEnabled = false;
            Text("Footer", "已打开浏览器，请在页面点「确认授权登录」…");
            if (mainWindow != null) mainWindow.SetLoginBusy(true, "已打开浏览器，请完成登录后点「确认授权登录」…");
            string err = await BrowserAuth.LoginAsync(connection == null ? Connection.Official : connection.Site);
            btn.IsEnabled = true;
            if (String.IsNullOrEmpty(err)) {
                connection = LoadConnection();
                BrowserAuth.RunCollectorInBackground(connection);
                Text("Footer", "✓ 登录成功，正在同步小玉…");
                if (mainWindow != null) {
                    mainWindow.OnAuthChanged(true);
                    mainWindow.ShowWindow(true);
                }
                Sync(null, connection);
            } else {
                Text("Footer", err);
                if (mainWindow != null) mainWindow.SetLoginBusy(false, err);
            }
        }

        internal Connection LoadConnection()
        {
            Connection target = null;
            try { target = load(); }
            catch (Exception) { /* Missing, unreadable or invalid config: fail closed. */ }
            bridge.AllowedOrigin = target != null && target.Online ? target.Origin : null;
            return target;
        }

        void Drag(FrameworkElement element, Action<int> click)
        {
            Point down = new Point();
            int clicks = 0;
            element.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e) {
                down = e.GetPosition(Win); clicks = e.ClickCount;
                element.CaptureMouse(); e.Handled = true;
            };
            element.MouseMove += delegate(object sender, MouseEventArgs e) {
                if (!element.IsMouseCaptured || e.LeftButton != MouseButtonState.Pressed) return;
                Vector d = e.GetPosition(Win) - down;
                if (Math.Abs(d.X) < SystemParameters.MinimumHorizontalDragDistance &&
                    Math.Abs(d.Y) < SystemParameters.MinimumVerticalDragDistance) return;
                clicks = 0;
                element.ReleaseMouseCapture();
                try { Win.DragMove(); } catch (InvalidOperationException) {}
                Clamp();
            };
            element.MouseLeftButtonUp += delegate {
                if (!element.IsMouseCaptured) return;
                element.ReleaseMouseCapture();
                if (clicks > 0 && click != null) click(clicks);
                clicks = 0;
            };
        }

        void ResetPosition()
        {
            var area = SystemParameters.WorkArea;
            Win.Left = area.Right - Win.Width - 12;
            Win.Top = area.Bottom - Win.ActualHeight - 12;
            Clamp();
        }
        void Clamp()
        {
            if (!Win.IsVisible) return;
            var src = PresentationSource.FromVisual(Win);
            if (src == null) return;
            var screen = Forms.Screen.FromHandle(new System.Windows.Interop.WindowInteropHelper(Win).Handle);
            var b = screen.WorkingArea;
            var t = src.CompositionTarget.TransformFromDevice;
            Point left = t.Transform(new Point(b.Left,b.Top)), right = t.Transform(new Point(b.Right,b.Bottom));
            Win.Left = Math.Max(left.X, Math.Min(right.X - Win.Width, Win.Left));
            Win.Top = Math.Max(left.Y, Math.Min(right.Y - Win.ActualHeight, Win.Top));
        }
        void Float()
        {
            var transform = (TranslateTransform)stone.RenderTransform;
            var wave = new DoubleAnimation(1.6,-2.4,TimeSpan.FromSeconds(1.55)) {
                AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            };
            Timeline.SetDesiredFrameRate(wave,20);
            transform.BeginAnimation(TranslateTransform.YProperty,Win.IsVisible && SystemParameters.ClientAreaAnimation ? wave : null);
        }
        void Play()
        {
            int i = random.Next(responses.Length);
            stone.Source = Sprite("pose_" + responses[i]);
            Text("Badge",phrases[i]);
            if (SystemParameters.ClientAreaAnimation){
                var jump = new DoubleAnimation(0,-8,TimeSpan.FromMilliseconds(170)) {
                    AutoReverse = true, FillBehavior = FillBehavior.Stop,
                    EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }
                };
                ((TranslateTransform)stone.RenderTransform).BeginAnimation(TranslateTransform.YProperty,jump);
            }
            poke.Stop(); poke.Start();
        }

        static Brush ColorOf(string color) { return (Brush)new BrushConverter().ConvertFromString(color); }
        void Select(string skin)
        {
            selection = swatches.ContainsKey(skin ?? "") ? skin : "auto";
            foreach (var pair in swatches){
                bool active = pair.Key == selection;
                pair.Value.Background = ColorOf(active ? "#D8F1E6" : "#F2F6F5");
                pair.Value.BorderThickness = new Thickness(1);
                pair.Value.BorderBrush = active ? ColorOf(pair.Value.Tag as string ?? "#40947D") : Brushes.Transparent;
            }
        }
        void Toggle() { Panel(editing || shopping || Find<Border>("Deck").Visibility != Visibility.Visible, false); }
        internal void Panel(bool open, bool settings, bool store=false)
        {
            editing = open && settings;
            shopping = open && store && !editing;
            if (!open || editing || shopping) Find<Expander>("CitizenCard").IsExpanded=false;
            Find<Border>("Deck").Visibility = open ? Visibility.Visible : Visibility.Collapsed;
            Find<ScrollViewer>("MonitorScroll").Visibility = editing || shopping ? Visibility.Collapsed : Visibility.Visible;
            if (open && !editing && !shopping) Find<ScrollViewer>("MonitorScroll").ScrollToTop();
            Find<ScrollViewer>("ShopScroll").Visibility = shopping ? Visibility.Visible : Visibility.Collapsed;
            Find<Button>("ShopBack").Visibility = shopping ? Visibility.Visible : Visibility.Collapsed;
            Find<Button>("Shop").Background = shopping ? ColorOf("#CFE9DE") : Brushes.Transparent;
            Find<StackPanel>("Prefs").Visibility = editing ? Visibility.Visible : Visibility.Collapsed;
            Find<Button>("Refresh").Visibility = editing ? Visibility.Collapsed : Visibility.Visible;
            Find<Button>("PresenceBtn").Visibility = editing || shopping ? Visibility.Collapsed : Visibility.Visible;
            Find<Button>("Settings").Background = editing ? ColorOf("#CFE9DE") : Brushes.Transparent;
            Text("Heading", editing ? "桌宠设置" : shopping ? "插件商店" : Config.product);
            Text("Chevron", open ? "\uE70D" : "\uE70E");
            Text("Footer", shopping ? shopStatus : status);
            if (shopping) ShowShop();
            if (editing) {
                originalName = prefs.name ?? Config.default_name;
                Find<TextBox>("Nick").Text = originalName;
                Select(prefs.skin);
                originalSkin = selection;
                var box = Find<CheckBox>("Startup");
                try { box.IsChecked = Program.AutoStart(); }
                catch { box.IsEnabled = false; }
                if (Win.IsVisible) Win.Activate();
            }
            if (open) {
                var content = Find<StackPanel>("Scene");
                double scale = Math.Min(1,SystemParameters.WorkArea.Height/700.0);
                content.LayoutTransform = new ScaleTransform(scale,scale);
            }
        }

        void Save()
        {
            string name = Find<TextBox>("Nick").Text.Trim();
            if (name.Length == 0) name = Config.default_name;
            if (name.Length > Config.nickname_limit || Array.Exists(name.ToCharArray(), Char.IsControl)) {
                Text("Footer","昵称最多 " + Config.nickname_limit + " 个字，请去掉换行。"); return;
            }
            for (int i=0; i<name.Length; i++) {
                if (Char.IsSurrogatePair(name,i)) i++;
                else if (Char.IsSurrogate(name,i)) { Text("Footer","昵称含不完整字符。"); return; }
            }
            var auto = Find<CheckBox>("Startup");
            try { if (auto.IsEnabled) Program.AutoStart(auto.IsChecked == true); }
            catch { Text("Footer","无法更改自启动，请检查系统权限。"); return; }
            Panel(false,false);
            if (name != originalName || selection != originalSkin)
                Sync(new Preferences {
                    name = name == originalName ? null : name,
                    skin = selection == originalSkin ? null : selection
                });
        }

        static string Amount(long n)
        {
            double value = n; int i = 0;
            while (value >= 999.995 && i < 4) { value /= 1000; i++; }
            return value.ToString("0.##",CultureInfo.InvariantCulture) + new [] {"","K","M","B","T"}[i];
        }
        static string Duration(int minutes)
        {
            if (minutes<60) return minutes+" 分钟";
            return minutes/60+" 小时"+(minutes%60==0 ? "" : " "+minutes%60+" 分");
        }
        void Pose()
        {
            if (poke.IsEnabled) return;
            var m = snapshot == null ? null : snapshot.member;
            string code = Config.Pose(snapshot, DateTime.UtcNow.Minute);
            string label = m == null ? "未连接" : Config.poses[code];
            bool fixedSkin = prefs.skin != "auto" && swatches.ContainsKey(prefs.skin ?? "");
            stone.Source = Sprite(fixedSkin ? "skin_" + prefs.skin : "pose_" + code);
            if (letter != null) {
                label = "✉ " + snapshot.inbox.unread_count + " 封 · " + letter.Sender;
            }
            Text("Badge", m != null && snapshot.LocalCache ? "本机统计" : label);
        }
        string expandedInboxId;
        void SelectInboxMessage(Message m, bool expand)
        {
            letter = m;
            expandedInboxId = expand && m != null ? m.id : null;
            Find<Button>("DriveFile").Visibility = letter!=null && CitizenMailbox.IsDriveFile(letter.ref_url)
                ? Visibility.Visible : Visibility.Collapsed;
            Text("Subject",letter == null ? "" : letter.title ?? "");
            Text("Letter",letter == null ? "" : letter.body ?? "");
            Find<TextBlock>("Subject").Visibility = letter==null || String.IsNullOrEmpty(letter.title) ? Visibility.Collapsed : Visibility.Visible;
            Find<Button>("ReadLetter").IsEnabled = letter != null && !String.IsNullOrEmpty(letter.id);
            Find<StackPanel>("InboxDetail").Visibility = expand && letter != null ? Visibility.Visible : Visibility.Collapsed;
            if (expand) Find<ScrollViewer>("LetterScroll").ScrollToTop();
        }
        void RenderInbox(Inbox inbox)
        {
            Message[] list = null;
            if (inbox != null && inbox.unread_count > 0) {
                if (inbox.items != null && inbox.items.Length > 0) list = inbox.items;
                else if (inbox.latest != null) list = new[] { inbox.latest };
            }
            var rows = Find<StackPanel>("InboxRows");
            rows.Children.Clear();
            if (list == null || list.Length == 0) {
                Find<Border>("InboxCard").Visibility = Visibility.Collapsed;
                Text("Unread", "");
                Text("Sender", "");
                SelectInboxMessage(null, false);
                return;
            }
            Find<Border>("InboxCard").Visibility = Visibility.Visible;
            Text("Unread", inbox.unread_count + " 封未读");
            Text("Sender", "✉  小玉传书（点条目展开）");
            Message active = null;
            if (!String.IsNullOrEmpty(expandedInboxId)) {
                foreach (var it in list) if (it != null && it.id == expandedInboxId) { active = it; break; }
            }
            bool isExpanded = active != null;
            SelectInboxMessage(active ?? list[0], isExpanded);
            foreach (var item in list) {
                if (item == null) continue;
                Message captured = item;
                bool open = isExpanded && captured.id == expandedInboxId;
                string hhmm = (captured.created_at != null && captured.created_at.Length >= 16) ? captured.created_at.Substring(11, 5) : "";
                string preview = ((String.IsNullOrEmpty(captured.title) ? "" : captured.title + " · ") + (captured.body ?? "")).Replace("\r", " ").Replace("\n", " ").Trim();
                var grid = new Grid { Width = 248 };
                grid.ColumnDefinitions.Add(new ColumnDefinition());
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                var stack = new StackPanel();
                stack.Children.Add(new TextBlock {
                    Text = (captured.from_member_type == "agent" ? "AI · " : "") + captured.Sender,
                    FontSize = 11, FontWeight = FontWeights.SemiBold, Foreground = ColorOf("#1C5A50"),
                    TextTrimming = TextTrimming.CharacterEllipsis
                });
                stack.Children.Add(new TextBlock {
                    Text = String.IsNullOrEmpty(preview) ? "(无正文)" : preview,
                    FontSize = 11, Foreground = ColorOf("#3E5B57"),
                    TextTrimming = TextTrimming.CharacterEllipsis
                });
                grid.Children.Add(stack);
                var right = new TextBlock {
                    Text = (String.IsNullOrEmpty(hhmm) ? "" : hhmm + " ") + (open ? "▾" : "▸"),
                    FontSize = 10, Foreground = ColorOf("#537670"), VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(6, 0, 0, 0)
                };
                Grid.SetColumn(right, 1);
                grid.Children.Add(right);
                var rowBtn = new Button {
                    Content = grid,
                    Background = ColorOf(open ? "#FFFFFF" : "#F5FBF9"),
                    BorderBrush = ColorOf(open ? "#8EC6B8" : "#D6EAE3"),
                    BorderThickness = new Thickness(1),
                    Padding = new Thickness(7, 5, 7, 5),
                    Margin = new Thickness(0, 0, 0, 4),
                    HorizontalContentAlignment = HorizontalAlignment.Stretch
                };
                rowBtn.Click += delegate {
                    bool nextOpen = !(expandedInboxId == captured.id);
                    expandedInboxId = nextOpen ? captured.id : null;
                    RenderInbox(inbox);
                };
                rows.Children.Add(rowBtn);
            }
        }
        static string PresenceColor(string p, bool online)
        {
            if (p == "focus") return "#3B82F6";
            if (p == "away") return "#F59E0B";
            if (p == "dnd") return "#EF4444";
            if (p == "invisible") return "#94A3B8";
            return online ? "#22C55E" : "#BCCFC9";
        }
        static string PresenceLabel(string p)
        {
            if (p == "focus") return "专注中";
            if (p == "away") return "休息中";
            if (p == "dnd") return "免打扰";
            if (p == "invisible") return "隐身";
            return "在线";
        }
        void UpdatePresenceBtn(string p)
        {
            var btn = Find<Button>("PresenceBtn");
            btn.Content = "● " + PresenceLabel(p) + " ▾";
            btn.Foreground = ColorOf(PresenceColor(p, true));
        }
        void ShowPresenceMenu()
        {
            var btn = Find<Button>("PresenceBtn");
            var cm = new ContextMenu();
            var items = new[] {
                new[] { "online", "●  在线" },
                new[] { "focus", "●  专注中" },
                new[] { "away", "●  休息中" },
                new[] { "dnd", "●  免打扰" },
                new[] { "invisible", "○  隐身" },
            };
            foreach (var it in items) {
                string key = it[0];
                var mi = new MenuItem { Header = it[1] };
                mi.Click += delegate {
                    UpdatePresenceBtn(key);
                    var conn = LoadConnection();
                    System.Threading.ThreadPool.QueueUserWorkItem(delegate {
                        try { if (conn != null) Cloud.SetPresence(conn, key); } catch { }
                        Win.Dispatcher.BeginInvoke(new Action(delegate { Sync(null); }));
                    });
                };
                cm.Items.Add(mi);
            }
            cm.PlacementTarget = btn;
            cm.Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom;
            cm.IsOpen = true;
        }

        void RenderTeam(Team team, Member member)
        {
            if (member != null && !String.IsNullOrEmpty(member.presence)) UpdatePresenceBtn(member.presence);
            var list = Find<StackPanel>("Members");
            list.Children.Clear();
            string model = member == null ? null : member.top_model;
            Text("Model", model ?? "");
            Find<TextBlock>("Model").ToolTip = model;
            bool personal = team == null && snapshot != null && snapshot.Connected;
            Text("Team",personal ? "个人空间" : team == null ? "团队动态" : "团队在线  "+team.active_members_20m+" / "+team.total_members);
            Text("TeamTotal", personal ? "个人模式" : team == null ? "等待连接" : "全队今日  "+Amount(team.today_total_tokens));
            if (team != null && team.active_list != null) {
                foreach (var person in team.active_list) {
                    if (person==null) continue;
                    if (list.Children.Count>=6) break;
                    var row = new DockPanel { Margin=new Thickness(0,3,2,3) };
                    var dot=new System.Windows.Shapes.Ellipse { Width=6, Height=6, Margin=new Thickness(0,0,7,0),
                        Fill=ColorOf(PresenceColor(person.presence, person.is_online)) };
                    row.Children.Add(dot);
                    var count=new TextBlock { Text=Amount(person.today_tokens), FontFamily=new FontFamily("Consolas"),
                        VerticalAlignment=VerticalAlignment.Center, Margin=new Thickness(7,0,0,0) };
                    DockPanel.SetDock(count,Dock.Right);
                    row.Children.Add(count);
                    string title = (person.kind=="agent" ? "AI · " : "") + person.display_name;
                    row.Children.Add(new TextBlock { Text=title, MaxWidth=110, TextTrimming=TextTrimming.CharacterEllipsis,
                        FontWeight=FontWeights.SemiBold, ToolTip=title, Margin=new Thickness(0,0,7,0) });
                    row.Children.Add(new TextBlock { Text=person.status_text, ToolTip=person.status_text,
                        TextTrimming=TextTrimming.CharacterEllipsis, Foreground=ColorOf("#536F6B"), FontSize=11,
                        VerticalAlignment=VerticalAlignment.Center });
                    list.Children.Add(row);
                }
            }
            if (list.Children.Count==0)
                list.Children.Add(new TextBlock { Text=personal ? "未加入团队，也可使用传书和插件。" : team==null ? "离线时仅显示本机用量" : "暂无团队动态",
                    FontSize=11, Foreground=ColorOf("#536F6B"), Margin=new Thickness(0,3,0,3) });
        }
        internal void Render(Snapshot data, string message)
        {
            snapshot = data;
            var m = data == null ? null : data.member;
            var team = data == null ? null : data.team;
            Text("PetName",String.IsNullOrWhiteSpace(prefs.name) ? Config.default_name : prefs.name);
            Text("Total",m == null ? "—" : Amount(m.today_input+m.today_output));
            Text("Calls",m == null ? "等待小玉数据" : m.today_calls.ToString("N0")+" 次调用");
            Text("Input",m == null ? "—" : Amount(m.today_input));
            Text("Output",m == null ? "—" : Amount(m.today_output));
            Text("Cache",m == null ? "—" : Amount(m.today_cache));
            Text("Human",m == null ? "—" : Duration(m.today_human_min)+"  ·  "+m.today_human_turns+" 轮");
            Text("Agent",m == null ? "—" : Duration(m.today_ai_min)+"  ·  自主 "+Duration(m.today_ai_only_min));
            RenderTeam(team,m);
            bool online=data!=null && data.Connected;
            RenderInbox(online ? data.inbox : null);
            SetCitizenOwner(online && connection!=null && connection.Site==Connection.Official ? m.username : null);
            Find<System.Windows.Shapes.Ellipse>("Led").Fill = ColorOf(online ? "#229B72" : "#D59648");
            status = message;
            if (!shopping) Text("Footer",status);
            Pose();
        }

        void Visible(bool show)
        {
            if (Win.IsVisible != show) {
                if (show) { Win.Show(); Clamp(); }
                else { Panel(false,false); Win.Hide(); }
                Float();
            }
            if (trayPetToggle != null) {
                trayPetToggle.Text = show ? "隐藏小玉桌宠" : "显示小玉桌宠";
            }
            if (mainWindow != null) mainWindow.PushPetState();
        }
        void ShowFromMenu(bool show)
        {
            Visible(show);
            Sync(new Preferences { visible = show });
        }
        internal void Wake()
        {
            ShowMainWindow(false);
        }
        internal void Control(string cmd)
        {
            if (closing) return;
            // The dashboard has already written the change. Do not echo it.
            revision++;
            if (cmd == "/show" || cmd == "/hide") {
                Visible(cmd == "/show");
            }
            Sync(null);
        }
        internal void Apply(Preferences next)
        {
            string version = (next.updated_at ?? "") + "|" + next.visible;
            // Older servers synthesize the legacy name when no preferences exist.
            if (String.IsNullOrEmpty(next.name) || (next.name=="他山之石" && String.IsNullOrEmpty(next.updated_at)))
                next.name = Config.default_name;
            prefs = next;
            if (version != cloudVersion && next.visible.HasValue) Visible(next.visible.Value);
            cloudVersion = version;
        }

        // Only one request in flight. Combine rapid local changes and ignore a
        // snapshot if a newer show/hide or local write arrived meanwhile.
        async void Sync(Preferences patch, Connection initial=null)
        {
            if (closing) return;
            if (patch != null) {
                revision++;
                if (pending == null) pending = new Preferences();
                if (patch.visible.HasValue) pending.visible = patch.visible;
                if (patch.name != null) pending.name = patch.name;
                if (patch.skin != null) pending.skin = patch.skin;
            }
            refreshAgain = true;
            if (busy) return;
            busy = true;
            try {
                do {
                    refreshAgain = false;
                    Preferences write = pending; pending = null;
                    string readId = write==null ? pendingRead : null;
                    if (readId!=null) pendingRead = null;
                    int ticket = revision;
                    Snapshot data = null;
                    Connection target = null;
                    string message = null;
                    await Task.Run(delegate {
                        try {
                            target = initial ?? LoadConnection();
                            initial = null;
                            if (target == null) throw new InvalidDataException();
                            if (target.Online) data = Cloud.Request(target,write,readId);
                            else message = "未登录 · 点击「在浏览器中一键登录」连接传书";
                        } catch (WebException ex) {
                            using (var response = ex.Response as HttpWebResponse) {
                                message = response != null && (int)response.StatusCode == 401 ?
                                    "令牌失效，请检查接入配置" : "暂时无法连接小玉";
                            }
                        } catch (Exception) { message = "请检查本机接入配置或小玉版本"; }
                        if (data == null) {
                            try { data = fallback(); } catch (Exception) {}
                        }
                    });
                    if (closing) return;
                    if (ticket != revision) continue;
                    connection = target;
                    if (ShopSite != catalogSite) ResetShop();
                    if (message == null) {
                        if (readId!=null) {
                            refreshAgain = true;
                            continue;
                        }
                        Apply(data.pet_prefs);
                        if (write != null) {
                            data = snapshot;
                            refreshAgain = true;
                        }
                        message = "小玉已同步  ·  " + DateTime.Now.ToString("HH:mm:ss");
                        if (!listening) message += "  ·  端口占用，定时刷新";
                    } else {
                        if (write != null) message = "未写入云端 · " + message;
                        if (readId != null) message = "未确认已读 · " + message;
                        if (data != null) message += " · 本机缓存";
                    }
                    Render(data, message);
                    bool loggedIn = connection != null && connection.Online;
                    Find<Border>("LoginCard").Visibility = loggedIn ? Visibility.Collapsed : Visibility.Visible;
                    if (!loggedIn) {
                        var pbtn = Find<Button>("PresenceBtn");
                        pbtn.Content = "● 未登录";
                        pbtn.Foreground = ColorOf("#94A3B8");
                    }
                } while ((refreshAgain || pendingRead!=null || pending!=null) && !closing);
            } finally { busy = false; }
        }

        void Open()
        {
            ShowMainWindow(false);
        }

        void OpenInBrowser()
        {
            try {
                Process.Start(new ProcessStartInfo(MainWindow.ResolveAppUrl(connection == null ? Connection.Official : connection.Site))
                    { UseShellExecute = true });
            } catch { Text("Footer","请用默认浏览器打开小玉。"); }
        }

        [DllImport("user32.dll")]
        static extern bool DestroyIcon(IntPtr handle);
        void SetupMenus()
        {
            using (var stream = Resource("skin_jade.png"))
            using (var image = new Drawing.Bitmap(stream))
            using (var small = new Drawing.Bitmap(image,32,32)){
                IntPtr h = small.GetHicon();
                try { icon = (Drawing.Icon)Drawing.Icon.FromHandle(h).Clone(); }
                finally { DestroyIcon(h); }
            }
            var menu = new ContextMenu();
            var trayMenu = new Forms.ContextMenuStrip();
            tray = new Forms.NotifyIcon { Icon = icon, Text = Config.product + " · 点击打开传书", ContextMenuStrip = trayMenu, Visible = true };
            tray.MouseClick += delegate(object s, Forms.MouseEventArgs e) {
                if (e.Button == Forms.MouseButtons.Left) Wake();
            };
            tray.DoubleClick += delegate { Wake(); };
            Action<string,Action> add = delegate(string label, Action run) {
                var item = new MenuItem { Header = label };
                item.Click += delegate { run(); };
                menu.Items.Add(item);
                trayMenu.Items.Add(label,null,delegate { run(); });
            };
            trayUpdateItem = new Forms.ToolStripMenuItem("发现新版小玉 · 点击更新", null, delegate { TriggerUpdateFromMainWindow(); });
            trayUpdateItem.Visible = false;
            trayUpdateItem.ForeColor = Drawing.Color.FromArgb(24, 121, 119);
            trayUpdateItem.Font = new Drawing.Font(trayUpdateItem.Font, Drawing.FontStyle.Bold);
            trayMenu.Items.Add(trayUpdateItem);

            var openMainTray = new Forms.ToolStripMenuItem("打开「小玉 · 传书」", null, delegate { Open(); });
            openMainTray.Font = new Drawing.Font(openMainTray.Font, Drawing.FontStyle.Bold);
            trayMenu.Items.Add(openMainTray);
            var openMainPet = new MenuItem { Header = "打开「小玉 · 传书」" };
            openMainPet.Click += delegate { Open(); };
            menu.Items.Add(openMainPet);

            trayPetToggle = new Forms.ToolStripMenuItem(Win.IsVisible ? "隐藏小玉桌宠" : "显示小玉桌宠", null, delegate { ShowFromMenu(!Win.IsVisible); });
            trayMenu.Items.Add(trayPetToggle);
            var petToggleCtx = new MenuItem { Header = "隐藏小玉桌宠" };
            petToggleCtx.Click += delegate { ShowFromMenu(false); };
            menu.Items.Add(petToggleCtx);

            trayCollectToggle = new Forms.ToolStripMenuItem("", null, delegate { ToggleCollectorFromMainWindow(); });
            UpdateTrayCollectLabel();
            trayMenu.Items.Add(trayCollectToggle);

            trayMenu.Items.Add(new Forms.ToolStripSeparator());
            add("小玉面板", delegate { if (!Win.IsVisible) ShowFromMenu(true); Panel(true,false); });
            add("插件商店", delegate { if (!Win.IsVisible) ShowFromMenu(true); Panel(true,false,true); });
            add("桌宠设置", delegate { if (!Win.IsVisible) ShowFromMenu(true); Panel(true,true); });
            add("在浏览器中打开传书", OpenInBrowser);
            add("浏览器登录 / 切换账号", delegate { ShowMainWindow(false); StartBrowserLogin(); });
            add("立即同步成长数据", delegate { BrowserAuth.RunCollectorInBackground(connection); Sync(null); });
            add("小玉回到右下角", delegate { if (!Win.IsVisible) ShowFromMenu(true); ResetPosition(); });
            trayMenu.Items.Add(new Forms.ToolStripSeparator());
            add("彻底退出", delegate {
                if (mainWindow != null) mainWindow.CloseForShutdown();
                Application.Current.Shutdown();
            });
            Win.ContextMenu = menu;
        }
        public void Dispose()
        {
            closing = true;
            shopTimer.Stop();
            collectorTimer.Stop();
            timer.Stop(); poke.Stop(); bridge.Dispose();
            if (mainWindow != null) {
                mainWindow.Dispose();
                mainWindow = null;
            }
            if (tray != null) {
                tray.Visible = false;
                tray.ContextMenuStrip.Dispose();
                tray.Dispose();
            }
            if (icon != null) icon.Dispose();
        }
    }
}
