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
        readonly DispatcherTimer poke = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        readonly DispatcherTimer animation = new DispatcherTimer(DispatcherPriority.Background);
        readonly Dictionary<string, BitmapImage> art = new Dictionary<string, BitmapImage>();
        readonly Dictionary<string, SpriteMotion> motions = new Dictionary<string, SpriteMotion>();
        readonly Queue<string> motionOrder = new Queue<string>();
        readonly Dictionary<string, Button> swatches = new Dictionary<string, Button>();
        static readonly string[] responses = { "yay", "like", "received", "collab", "roam", "stretch" };
        static readonly string[] phrases = { "好耶！", "给你点赞", "收到啦", "一起探索", "出去走走", "伸个懒腰" };
        readonly Random random = new Random();
        readonly Image stone;
        Forms.NotifyIcon tray;
        Drawing.Icon icon;
        Connection connection;
        Snapshot snapshot;
        Preferences prefs = new Preferences { name = Config.default_name, skin = "auto", visible = true };
        string selection, originalName, originalSkin, cloudVersion, status = "正在连接小玉";
        bool listening, busy, closing, refreshAgain, editing, anchored;
        bool roaming, jumping, dragging;
        int roamDirection = -1;
        int revision;
        readonly string preferencesPath;
        Preferences pending;
        Message letter;
        string pendingRead;
        string spriteKey;
        SpriteMotion motion;
        int motionFrame;
        internal T Find<T>(string name) where T : class { return (T)Win.FindName(name); }
        void Text(string name, string value) { Find<TextBlock>(name).Text = value; }
        static Stream Resource(string name) { return typeof(Pet).Assembly.GetManifestResourceStream(name); }
        Skin SelectedSkin() { return Array.Find(Config.skins, skin => skin.id == prefs.skin); }
        internal string MotionId(string pose)
        {
            Skin skin = SelectedSkin();
            return skin != null && skin.pose_prefix != null && Config.motion.ContainsKey(pose)
                ? skin.pose_prefix + Config.motion[pose] : null;
        }
        internal int MotionFrameCount { get { return motion == null ? 0 : motion.Frames.Count; } }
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

        internal Pet() : this(Connection.Load, Cloud.Offline, Bridge.Port, Path.Combine(Cloud.Home,"pet_local.json")) {}
        internal Pet(Func<Connection> loadConfig, Func<Snapshot> readCache, int controlPort=Bridge.Port, string localFile=null)
        {
            bridge = new Bridge(controlPort);
            load = loadConfig;
            fallback = readCache;
            preferencesPath = localFile;
            using (var s = Resource("Pet.xaml")) Win = (Window)XamlReader.Load(s);
            LoadLocalPreferences();
            Find<TextBox>("Nick").MaxLength = Config.nickname_limit;
            Text("PetName",prefs.name);
            stone = Find<Image>("Stone");
            Button auto = Find<Button>("AutoSkin");
            swatches["auto"] = auto;
            auto.Click += delegate { Select("auto"); };
            foreach (var item in Config.skins) {
                string skin = item.id;
                if (skin == "auto") continue;
                var box = new StackPanel { Orientation = Orientation.Horizontal };
                box.Children.Add(new Image { Source = Sprite("skin_" + skin), Width = 37, Height = 35 });
                var names = new StackPanel { Margin = new Thickness(4,0,0,0), VerticalAlignment = VerticalAlignment.Center };
                names.Children.Add(new TextBlock { Text = item.caption, FontSize = 11 });
                if (item.pose_prefix != null) names.Children.Add(new TextBlock { Text = item.name, FontSize = 10 });
                box.Children.Add(names);
                var b = new Button { ToolTip=item.label, Tag=item.color, Content = box, Padding = new Thickness(1,3,1,3), Margin = new Thickness(3) };
                b.Click += delegate { Select(skin); };
                swatches[skin] = b;
                Find<UniformGrid>(item.pose_prefix == null ? "Swatches" : "Characters").Children.Add(b);
            }
            Find<Button>("Fold").Click += delegate { Panel(false,false); };
            Find<Button>("Refresh").Click += delegate { if (shopping) RefreshShop(true); else Sync(null); };
            Find<Button>("PresenceBtn").Click += delegate { ShowPresenceMenu(); };
            Find<Button>("Settings").Click += delegate { Panel(!editing,true); };
            Find<Button>("Open").Click += delegate { Open(); };
            BindShop();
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
            poke.Tick += delegate { StopAction(); };
            animation.Tick += delegate {
                if (motion != null && Win.IsVisible && SystemParameters.ClientAreaAnimation) {
                    motionFrame = (motionFrame + 1) % motion.Frames.Count;
                    stone.Source = motion.Frames[motionFrame];
                }
                StepMotion();
            };
            Pose();
            Win.Closed += delegate { if (!closing) Application.Current.Shutdown(); };
            Win.SizeChanged += delegate(object sender, SizeChangedEventArgs e) {
                if (anchored && e.HeightChanged) {
                    Win.Top += e.PreviousSize.Height - e.NewSize.Height;
                    Clamp();
                }
            };
        }

        internal void Start()
        {
            Win.Left = SystemParameters.WorkArea.Right - Win.Width - 26;
            Win.Top = SystemParameters.WorkArea.Bottom - 190;
            Win.Show();
            StepMotion();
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
            StartShop();
            Sync(null, connection);
        }
        static bool IsKnownSkin(string skin)
        {
            return skin != null && Array.Exists(Config.skins, item => item.id == skin);
        }
        void LoadLocalPreferences()
        {
            if (!File.Exists(preferencesPath)) return;
            try {
                Preferences saved;
                using (var source=File.OpenRead(preferencesPath))
                    saved=Cloud.Read<Preferences>(Cloud.Bounded(source,8192));
                if (saved == null || !IsKnownSkin(saved.skin)) return;
                if (!String.IsNullOrWhiteSpace(saved.name) && saved.name.Length <= Config.nickname_limit)
                    prefs.name = saved.name;
                prefs.skin = saved.skin;
            } catch (Exception) { return; }
        }
        bool SaveLocalPreferences()
        {
            if (preferencesPath == null) return true;
            string temporary = preferencesPath + "." + Guid.NewGuid().ToString("N");
            try {
                Directory.CreateDirectory(Path.GetDirectoryName(preferencesPath));
                File.WriteAllBytes(temporary,Cloud.Encode(new Preferences { name=prefs.name, skin=prefs.skin }));
                if (File.Exists(preferencesPath)) File.Replace(temporary,preferencesPath,null);
                else File.Move(temporary,preferencesPath);
                return true;
            } catch (IOException) { return false; }
              catch (UnauthorizedAccessException) { return false; }
            finally {
                try { if (File.Exists(temporary)) File.Delete(temporary); }
                catch (IOException) {}
                catch (UnauthorizedAccessException) {}
            }
        }
        internal bool PersistChoice(string name, string skin)
        {
            prefs.name = name;
            prefs.skin = skin;
            Text("PetName",name);
            StopAction();
            return SaveLocalPreferences();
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
            int clicks = 0;
            Point pointer = new Point();
            element.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e) {
                clicks = e.ClickCount;
                dragging = false;
                pointer = e.GetPosition(Win);
                element.CaptureMouse(); e.Handled = true;
            };
            element.MouseMove += delegate(object sender, MouseEventArgs e) {
                if (!element.IsMouseCaptured || e.LeftButton != MouseButtonState.Pressed) return;
                var screen = Forms.Cursor.Position;
                var source = PresentationSource.FromVisual(Win);
                if (source == null || source.CompositionTarget == null) return;
                Point cursor = source.CompositionTarget.TransformFromDevice.Transform(new Point(screen.X,screen.Y));
                double nextLeft = cursor.X - pointer.X, nextTop = cursor.Y - pointer.Y;
                if (!dragging) {
                    if (Math.Abs(nextLeft - Win.Left) < SystemParameters.MinimumHorizontalDragDistance &&
                        Math.Abs(nextTop - Win.Top) < SystemParameters.MinimumVerticalDragDistance) return;
                    clicks = 0;
                    dragging = true;
                    poke.Stop();
                    FinishMovement();
                    if (MotionId("drag") != null) {
                        ToolTipService.SetIsEnabled(stone,false);
                        ShowSprite(MotionId("drag"),"pose_sweat");
                        Text("Badge","抓稳啦～");
                    }
                }
                Win.Left = nextLeft;
                Win.Top = nextTop;
                Clamp();
                e.Handled = true;
            };
            element.LostMouseCapture += delegate {
                if (dragging) {
                    dragging = false;
                    clicks = 0;
                    ToolTipService.SetIsEnabled(stone,true);
                    StopAction();
                }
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
            FinishMovement();
            var area = SystemParameters.WorkArea;
            Win.Left = area.Right - Win.Width - 12;
            Win.Top = area.Bottom - Win.ActualHeight - 12;
            Clamp();
        }
        Rect WorkArea()
        {
            var src = PresentationSource.FromVisual(Win);
            if (src == null || src.CompositionTarget == null) return SystemParameters.WorkArea;
            var screen = Forms.Screen.FromHandle(new System.Windows.Interop.WindowInteropHelper(Win).Handle);
            var b = screen.WorkingArea;
            var t = src.CompositionTarget.TransformFromDevice;
            return new Rect(t.Transform(new Point(b.Left,b.Top)),t.Transform(new Point(b.Right,b.Bottom)));
        }
        void Clamp()
        {
            if (!Win.IsVisible) return;
            Rect area = WorkArea();
            Win.Left = Math.Max(area.Left, Math.Min(area.Right - Win.Width, Win.Left));
            Win.Top = Math.Max(area.Top, Math.Min(area.Bottom - Win.ActualHeight, Win.Top));
        }
        void Float()
        {
            var transform = Find<TranslateTransform>("Wiggle");
            if (motion != null) {
                transform.BeginAnimation(TranslateTransform.YProperty,null);
                return;
            }
            var wave = new DoubleAnimation(1.6,-2.4,TimeSpan.FromSeconds(1.55)) {
                AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            };
            Timeline.SetDesiredFrameRate(wave,20);
            transform.BeginAnimation(TranslateTransform.YProperty,Win.IsVisible && SystemParameters.ClientAreaAnimation ? wave : null);
        }
        void Play()
        {
            poke.Stop();
            FinishMovement();
            int choice = random.Next(motion == null ? 4 : responses.Length);
            string action = responses[choice];
            ShowSprite(MotionId(action), "pose_" + action);
            Text("Badge",phrases[choice]);
            int holdMs = 2000;
            if (motion != null && SystemParameters.ClientAreaAnimation) {
                if (action == "roam") { StartRoam(); holdMs = 2200; }
                else if (Config.motion[action] == "jump") { StartJump(); holdMs = 1100; }
                else holdMs = (int)motion.Delay.TotalMilliseconds * motion.Frames.Count;
            } else if (motion == null && SystemParameters.ClientAreaAnimation) {
                var jump = new DoubleAnimation(0,-8,TimeSpan.FromMilliseconds(170)) {
                    AutoReverse = true, FillBehavior = FillBehavior.Stop,
                    EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }
                };
                Find<TranslateTransform>("Wiggle").BeginAnimation(TranslateTransform.YProperty,jump);
            }
            poke.Interval = TimeSpan.FromMilliseconds(holdMs);
            poke.Start();
        }
        void StopAction()
        {
            poke.Stop();
            FinishMovement();
            Float();
            Pose();
        }
        void FinishMovement()
        {
            if (roaming) {
                double currentLeft = Win.Left;
                Win.BeginAnimation(Window.LeftProperty,null);
                Win.Left = currentLeft;
                Clamp();
                roaming = false;
            }
            if (jumping) {
                Find<Grid>("StoneGroup").Height = 114;
                var wiggle = Find<TranslateTransform>("Wiggle");
                var squash = Find<ScaleTransform>("Squash");
                var shadow = Find<ScaleTransform>("ShadowScale");
                wiggle.BeginAnimation(TranslateTransform.YProperty,null); wiggle.Y = 0;
                squash.BeginAnimation(ScaleTransform.ScaleXProperty,null); squash.ScaleX = 1;
                squash.BeginAnimation(ScaleTransform.ScaleYProperty,null); squash.ScaleY = 1;
                Find<System.Windows.Shapes.Ellipse>("Shadow").BeginAnimation(UIElement.OpacityProperty,null);
                shadow.BeginAnimation(ScaleTransform.ScaleXProperty,null); shadow.ScaleX = 1;
                shadow.BeginAnimation(ScaleTransform.ScaleYProperty,null); shadow.ScaleY = 1;
                jumping = false;
            }
        }
        void StartRoam()
        {
            Rect area = WorkArea();
            double maxStride = Math.Max(0,(area.Width - Win.Width) * 0.42);
            double stride = Math.Min(230,maxStride);
            if (stride < 30) return;
            double current = Win.Left;
            double minimum = area.Left + 8;
            double maximum = area.Right - Win.Width - 8;
            double target = Math.Max(minimum,Math.Min(maximum,current + roamDirection * stride));
            if (Math.Abs(target - current) < 30) {
                roamDirection = -roamDirection;
                target = Math.Max(minimum,Math.Min(maximum,current + roamDirection * stride));
            }
            if (Math.Abs(target - current) < 30) return;
            roaming = true;
            var walk = new DoubleAnimation(current,target,TimeSpan.FromMilliseconds(2000)) {
                AccelerationRatio = 0.16, DecelerationRatio = 0.22, FillBehavior = FillBehavior.HoldEnd
            };
            Timeline.SetDesiredFrameRate(walk,60);
            Win.BeginAnimation(Window.LeftProperty,walk,HandoffBehavior.SnapshotAndReplace);
        }
        static DoubleAnimationUsingKeyFrames JumpCurve(params double[] values)
        {
            int[] times = {0,130,250,540,760,850,925,1040};
            var curve = new DoubleAnimationUsingKeyFrames();
            for (int index=0; index<times.Length; index++) {
                curve.KeyFrames.Add(new EasingDoubleKeyFrame(values[index],
                    KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(times[index])),
                    new SineEase { EasingMode = index==3 ? EasingMode.EaseOut : index==4 ? EasingMode.EaseIn : EasingMode.EaseInOut }));
            }
            return curve;
        }
        void StartJump()
        {
            jumping = true;
            Find<Grid>("StoneGroup").Height = 164;
            var wiggle = Find<TranslateTransform>("Wiggle");
            var squash = Find<ScaleTransform>("Squash");
            var shadow = Find<ScaleTransform>("ShadowScale");
            wiggle.BeginAnimation(TranslateTransform.YProperty,JumpCurve(0,2,-19,-55,-30,0,-5,0));
            squash.BeginAnimation(ScaleTransform.ScaleXProperty,JumpCurve(1,1.055,.96,1,1,1.06,.98,1));
            squash.BeginAnimation(ScaleTransform.ScaleYProperty,JumpCurve(1,.90,1.07,1,.99,.89,1.04,1));
            var shade = JumpCurve(1,.86,.8,.52,.62,.95,.78,1);
            shadow.BeginAnimation(ScaleTransform.ScaleXProperty,shade);
            shadow.BeginAnimation(ScaleTransform.ScaleYProperty,shade);
            Find<System.Windows.Shapes.Ellipse>("Shadow").BeginAnimation(UIElement.OpacityProperty,JumpCurve(1,1,.85,.28,.62,1,1,1));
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
            if (poke.IsEnabled) StopAction();
            editing = open && settings;
            shopping = open && store && !editing;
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
            if (name != originalName || selection != originalSkin) {
                var patch = new Preferences {
                    name = name == originalName ? null : name,
                    skin = selection == originalSkin ? null : selection
                };
                bool cached = PersistChoice(name,selection);
                if (!cached) Text("Footer","本机未能保存，请检查用户目录权限。");
                Sync(patch);
                if (!cached) return;
            }
            Panel(false,false);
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
            if (poke.IsEnabled || dragging) return;
            var m = snapshot == null ? null : snapshot.member;
            string code = Config.Pose(snapshot, DateTime.UtcNow.Minute);
            string label = m == null ? "未连接" : Config.poses[code];
            Skin skin = SelectedSkin();
            bool fixedSkin = skin != null && prefs.skin != "auto" && swatches.ContainsKey(prefs.skin ?? "");
            ShowSprite(MotionId(code), fixedSkin ? "skin_" + prefs.skin : "pose_" + code);
            if (letter != null) {
                label = "✉ " + snapshot.inbox.unread_count + " 封 · " + letter.Sender;
            }
            Text("Badge", m != null && snapshot.LocalCache ? "本机统计" : label);
        }
        void ShowSprite(string motionId, string staticId)
        {
            string key = motionId ?? staticId;
            if (spriteKey == key) return;
            spriteKey = key;
            if (motionId == null) motion = null;
            else if (!motions.TryGetValue(motionId, out motion)) {
                string action = motionId.Substring(SelectedSkin().pose_prefix.Length);
                using (Stream stream = Resource(motionId + ".png")) {
                    motion = SpriteMotion.Load(stream, 240, 320, Config.frame_counts[action], Config.frame_delays[action]);
                }
                motions[motionId] = motion;
                motionOrder.Enqueue(motionId);
                if (motionOrder.Count > 4) motions.Remove(motionOrder.Dequeue());
            }
            motionFrame = motionId != null && motionId.EndsWith("_jump",StringComparison.Ordinal) ? motion.Frames.Count/2-1 : 0;
            stone.Source = motion == null ? (ImageSource)Sprite(staticId) : motion.Frames[motionFrame];
            StepMotion();
            Float();
        }
        void StepMotion()
        {
            animation.Stop();
            if (motion == null || spriteKey.EndsWith("_jump",StringComparison.Ordinal) || !Win.IsVisible || !SystemParameters.ClientAreaAnimation) return;
            animation.Interval = motion.Delay;
            animation.Start();
        }
        void RenderInbox(Inbox inbox)
        {
            var next = inbox != null && inbox.unread_count > 0 ? inbox.latest : null;
            bool changed = next != null && (letter == null || next.id != letter.id);
            letter = next;
            Find<Border>("InboxCard").Visibility = letter == null ? Visibility.Collapsed : Visibility.Visible;
            Text("Unread",letter == null ? "" : inbox.unread_count + " 封未读");
            Text("Sender",letter == null ? "" : "✉  来自 " + (letter.from_member_type=="agent" ? "AI · " : "") + letter.Sender);
            Text("Subject",letter == null ? "" : letter.title ?? "");
            Text("Letter",letter == null ? "" : letter.body ?? "");
            Find<TextBlock>("Subject").Visibility = letter==null || String.IsNullOrEmpty(letter.title) ? Visibility.Collapsed : Visibility.Visible;
            Find<Button>("ReadLetter").IsEnabled = letter != null && !String.IsNullOrEmpty(letter.id);
            if (changed) {
                Find<ScrollViewer>("MonitorScroll").ScrollToTop();
                Find<ScrollViewer>("LetterScroll").ScrollToTop();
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
            Find<System.Windows.Shapes.Ellipse>("Led").Fill = ColorOf(online ? "#229B72" : "#D59648");
            status = message;
            if (!shopping) Text("Footer",status);
            Pose();
        }

        void Visible(bool show)
        {
            if (Win.IsVisible == show) return;
            if (show) { Win.Show(); Clamp(); StepMotion(); }
            else { Panel(false,false); Win.Hide(); animation.Stop(); }
            Float();
        }
        void ShowFromMenu(bool show)
        {
            Visible(show);
            Sync(new Preferences { visible = show });
        }
        internal void Wake()
        {
            if (!Win.IsVisible) ShowFromMenu(true);
            ResetPosition();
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
            if (!IsKnownSkin(next.skin)) next.skin = "auto";
            bool changed = next.skin != prefs.skin || next.name != prefs.name;
            prefs = next;
            if (changed) SaveLocalPreferences();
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
                            else message = "请先接入小玉，再刷新桌宠";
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
                } while ((refreshAgain || pendingRead!=null || pending!=null) && !closing);
            } finally { busy = false; }
        }

        void Open()
        {
            try {
                Process.Start(new ProcessStartInfo(connection == null ? Connection.Official : connection.Site)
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
            tray = new Forms.NotifyIcon { Icon = icon, Text = Config.product + " · 双击唤回", ContextMenuStrip = trayMenu, Visible = true };
            tray.DoubleClick += delegate { Wake(); };
            Action<string,Action> add = delegate(string label, Action run) {
                var item = new MenuItem { Header = label };
                item.Click += delegate { run(); };
                menu.Items.Add(item);
                trayMenu.Items.Add(label,null,delegate { run(); });
            };
            add("小玉面板", delegate { if (!Win.IsVisible) ShowFromMenu(true); Panel(true,false); });
            add("插件商店", delegate { if (!Win.IsVisible) ShowFromMenu(true); Panel(true,false,true); });
            add("打开小玉网页版",Open);
            add("桌宠设置", delegate { if (!Win.IsVisible) ShowFromMenu(true); Panel(true,true); });
            add("刷新用量", delegate { Sync(null); });
            add("回到右下角",Wake);
            add("显示桌宠",delegate { ShowFromMenu(true); });
            add("隐藏桌宠",delegate { ShowFromMenu(false); });
            add("彻底退出",delegate { Application.Current.Shutdown(); });
            Win.ContextMenu = menu;
        }
        public void Dispose()
        {
            closing = true;
            shopTimer.Stop();
            timer.Stop(); poke.Stop(); animation.Stop(); bridge.Dispose();
            if (tray != null) {
                tray.Visible = false;
                tray.ContextMenuStrip.Dispose();
                tray.Dispose();
            }
            if (icon != null) icon.Dispose();
        }
    }
}
