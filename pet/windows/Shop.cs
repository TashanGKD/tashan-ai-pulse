using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace TashanStone
{
    internal sealed partial class Pet
    {
        readonly DispatcherTimer shopTimer=new DispatcherTimer();
        readonly Plugin[] bundled=Catalog.Builtin();
        Plugin[] plugins;
        HashSet<string> seen=new HashSet<string>();
        bool shopping, fetching, installing;
        string catalogSite, seenFile, shopStatus="内置插件 · 点击卡片打开独立微窗";
        string ShopSite { get { return connection==null ? Connection.Official : connection.Site; } }
        DateTime nextRelease;
        Version offered;
        string offeredNotes = "";

        void BindShop()
        {
            plugins=bundled;
            Text("LocalVersion","小玉 v"+Catalog.Current);
            Find<Button>("Shop").Click+=delegate { Panel(!shopping,false,true); };
            Find<Button>("ShopBack").Click+=delegate { Panel(true,false); };
            Find<Button>("WebStore").Click+=delegate { Open(); };
            Find<Button>("Update").Click+=delegate { InstallUpdate(); };
            Find<Button>("PetUpdateBadge").Click+=delegate {
                if (!shopping) Panel(true,false,true);
                else InstallUpdate();
            };
            Find<Button>("CheckUpdate").Click+=delegate { RefreshShop(true); };
        }
        void StartShop()
        {
            seenFile=Path.Combine(Cloud.Home,"pet_plugins_seen.json");
            ResetShop();
            shopTimer.Interval=TimeSpan.FromMilliseconds(2500);
            shopTimer.Tick+=delegate {
                shopTimer.Interval=TimeSpan.FromMinutes(5);
                RefreshShop(false);
            };
            shopTimer.Start();
        }
        void ResetShop()
        {
            catalogSite=ShopSite;
            seen=SeenPlugins.Read(seenFile,catalogSite);
            plugins=bundled;
            nextRelease=DateTime.MinValue;
            SetOffer(null);
            SetStatus("内置插件 · 点击卡片打开独立微窗");
            DrawShop();
        }

        void SetStatus(string text)
        {
            shopStatus=text;
            if (shopping) Text("Footer",text);
        }
        internal void SetOffer(Version version, string notes = "")
        {
            offered=version!=null && version>Catalog.Current ? version : null;
            offeredNotes=offered!=null ? (notes ?? "") : "";
            var button=Find<Button>("Update");
            var badge=Find<Button>("PetUpdateBadge");
            var vis=offered==null ? Visibility.Collapsed : Visibility.Visible;
            button.Visibility=vis;
            badge.Visibility=vis;
            UpdateTrayOffer(offered);
            if (offered!=null) {
                button.Content="发现新版 v"+offered+"  ·  立即更新并重启 →";
                badge.ToolTip="发现小玉 v"+offered+"，点击更新";
                if (mainWindow!=null) mainWindow.NotifyUpdateAvailable(offered, offeredNotes);
            }
        }

        async void RefreshShop(bool manual)
        {
            if (closing || fetching || installing) return;
            fetching=true;
            string site=catalogSite;
            bool check=manual || DateTime.UtcNow>=nextRelease;
            var checkButton=Find<Button>("CheckUpdate");
            checkButton.IsEnabled=false;
            if (manual) SetStatus("正在检查插件与小玉版本…");
            try {
                Plugin[] latest=null;
                Version version=null;
                string relNotes="";
                await Task.Run(delegate {
                    try {
                        latest=Catalog.Merge(bundled,Catalog.Fetch<Catalog>(site,"plugins/registry.json"));
                    } catch (Exception) { } // Preserve the last good list on failure.
                    if (check) {
                        try {
                            var info=Catalog.Fetch<ReleaseInfo>(site,"api/pet-release");
                            if (info!=null && info.ok) {
                                version=Catalog.VersionOf(info.version);
                                relNotes=info.notes ?? "";
                            }
                        } catch (Exception) { }
                    }
                });
                if (closing || site!=catalogSite) return;
                if (version!=null) {
                    nextRelease=DateTime.UtcNow.AddMinutes(15);
                    SetOffer(version, relNotes);
                }
                if (latest!=null) ApplyCatalog(latest);
                SetStatus((latest!=null ? "插件已同步" : "插件同步失败，保留原列表")+
                    (check && version==null ? " · 版本检查失败" : offered!=null ? " · 可更新至 v"+offered :
                     version!=null ? " · 小玉已是最新版本" : " · "+DateTime.Now.ToString("HH:mm")));
            } finally { fetching=false; checkButton.IsEnabled=true; }
        }

        void ShowShop()
        {
            Find<ScrollViewer>("ShopScroll").ScrollToTop();
            DrawShop();
        }

        internal void ApplyCatalog(Plugin[] next)
        {
            plugins=next;
            DrawShop();
        }
        void DrawShop()
        {
            bool hasNew=seen.Count>0 && plugins.Any(p=>!seen.Contains(p.id));
            Find<System.Windows.Shapes.Ellipse>("NewPlugins").Visibility=
                !shopping && hasNew ? Visibility.Visible : Visibility.Collapsed;
            if (!shopping) return;
            Text("PluginCount",plugins.Length+" 款插件");
            var list=Find<StackPanel>("PluginList");
            list.Children.Clear();
            foreach (var item in plugins) {
                Plugin p=item;
                bool fresh=seen.Count>0 && !seen.Contains(p.id);
                var row=new Grid { Width=241 };
                row.ColumnDefinitions.Add(new ColumnDefinition {Width=new GridLength(40)});
                row.ColumnDefinitions.Add(new ColumnDefinition());
                row.ColumnDefinitions.Add(new ColumnDefinition {Width=new GridLength(16)});
                string glyph="\uE74C", ink="#176752", wash="#D9EFE4";
                if (p.id=="classical-radio") { glyph="\uE8D6"; ink="#8E5923"; wash="#F8E8D1"; }
                else if (p.id=="tashancli") { glyph="\uE756"; ink="#216199"; wash="#DDECFB"; }
                else if (p.id=="digital-employee") glyph="\uE821";
                var iconBox=new Border { Background=ColorOf(wash), CornerRadius=new CornerRadius(10),
                    Width=33, Height=33, HorizontalAlignment=HorizontalAlignment.Left,
                    Child=new TextBlock {Text=glyph, FontFamily=new FontFamily("Segoe MDL2 Assets"),
                        FontSize=17, Foreground=ColorOf(ink), HorizontalAlignment=HorizontalAlignment.Center,
                        VerticalAlignment=VerticalAlignment.Center} };
                row.Children.Add(iconBox);
                var labels=new StackPanel {VerticalAlignment=VerticalAlignment.Center};
                Grid.SetColumn(labels,1);
                var title=new DockPanel();
                var ver=new TextBlock {Text=fresh ? "NEW" : "v"+p.version, FontSize=10,
                    Foreground=ColorOf(fresh ? "#1375DB" : "#617A75"), Margin=new Thickness(4,2,0,0)};
                DockPanel.SetDock(ver,Dock.Right);
                title.Children.Add(ver);
                title.Children.Add(new TextBlock {Text=p.name, FontWeight=FontWeights.DemiBold,
                    FontSize=13, Foreground=ColorOf("#153834"),TextTrimming=TextTrimming.CharacterEllipsis});
                labels.Children.Add(title);
                labels.Children.Add(new TextBlock {Text=p.tagline, FontSize=11, Foreground=ColorOf("#4B6864"),
                    Margin=new Thickness(0,4,0,0),TextWrapping=TextWrapping.Wrap,LineHeight=16,
                    MaxHeight=32,TextTrimming=TextTrimming.CharacterEllipsis});
                row.Children.Add(labels);
                var arrow=new TextBlock{Text="↗", FontSize=15, HorizontalAlignment=HorizontalAlignment.Right,
                    Foreground=ColorOf("#427A6E"), VerticalAlignment=VerticalAlignment.Center};
                Grid.SetColumn(arrow,2);
                row.Children.Add(arrow);
                var b=new Button{Content=row, Background=ColorOf("#F1F7F5"), ToolTip=p.name+" · 打开独立微窗",
                    Margin=new Thickness(0,0,0,8),Padding=new Thickness(6,10,6,10)};
                System.Windows.Automation.AutomationProperties.SetName(b,p.name);
                b.Click+=delegate {
                    try { Catalog.OpenWidget(p.Address(ShopSite)); }
                    catch (Exception) { SetStatus("微窗未打开，请通过网页版访问插件。"); }
                };
                list.Children.Add(b);
            }
            if (plugins.Any(p=>!seen.Contains(p.id))) {
                seen=new HashSet<string>(plugins.Select(p=>p.id));
                if (seenFile!=null) {
                    try { SeenPlugins.Save(seenFile,catalogSite,plugins); }
                    catch (Exception) { SetStatus("本次未能保存插件查看记录"); }
                }
            }
        }

        internal async void TriggerUpdateFromMainWindow()
        {
            if (closing || installing) return;
            if (offered==null) {
                string site=ShopSite;
                Version latest=null;
                string relNotes="";
                await Task.Run(delegate {
                    try {
                        var info=Catalog.Fetch<ReleaseInfo>(site,"api/pet-release");
                        if (info!=null && info.ok) {
                            latest=Catalog.VersionOf(info.version);
                            relNotes=info.notes ?? "";
                        }
                    } catch (Exception) { }
                });
                if (closing) return;
                if (latest!=null) SetOffer(latest, relNotes);
            }
            if (offered!=null) {
                InstallUpdate();
            } else {
                MessageBox.Show("当前已是最新版本（v"+Catalog.Current+"）。","小玉更新",MessageBoxButton.OK,MessageBoxImage.Information);
            }
        }

        async void InstallUpdate()
        {
            if (offered==null || installing || fetching || closing) return;
            installing=true;
            Version requested=offered;
            var button=Find<Button>("Update");
            button.IsEnabled=false;
            button.Content="正在下载并核验 v"+requested+"…";
            try {
                var bytes=await Task.Run(()=>Update.Download(requested));
                if (closing || offered!=requested) return;
                Update.Install(bytes,requested);
                if (mainWindow!=null) mainWindow.CloseForShutdown();
                Application.Current.Shutdown();
            } catch (Exception) {
                if (closing) return;
                var reply=MessageBox.Show(Win,"未能获取并核验 v"+requested+
                    " 的 Windows 安装包，当前版本已保留。\n是否打开官方发布页查看？",
                    "小玉更新",MessageBoxButton.YesNo,MessageBoxImage.Information,MessageBoxResult.No);
                if (reply==MessageBoxResult.Yes) {
                    try { System.Diagnostics.Process.Start(Update.Releases); }
                    catch (Exception) { SetStatus("请通过 GitHub Releases 查看 Windows 版本"); }
                }
            } finally {
                installing=false;
                button.IsEnabled=true;
                SetOffer(offered, offeredNotes);
            }
        }
    }
}
