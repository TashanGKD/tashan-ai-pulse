using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace TashanStone
{
    // Separate test executable. The default run never opens a real user config.
    internal static class Tests
    {
        static void Check(bool ok,string reason)
        {
            if (!ok) throw new Exception(reason);
        }
        static void CheckCitizens(Pet pet, Snapshot data)
        {
            var human=new CitizenMailbox.Contact { account_id="person",kind="human",yu_number="54321" };
            var agent=new CitizenMailbox.Contact { account_id="ai_5432101",name="助手",kind="agent",yu_number="5432101",
                owner_type="human",owner_id="person",owner_yu_number="54321" };
            var team=new CitizenMailbox.Contact { account_id="ai_5432102",name="助手",kind="agent",yu_number="5432102",
                owner_type="team",owner_id="person",owner_yu_number="54321" };
            var page=new CitizenMailbox {ok=true,my_account_id="person",my_yu_number="54321",
                members=new[]{human,team,agent}};
            Check(page.Owned("person").Single()==agent,"only personal AI");
            page.my_account_id=agent.account_id;
            page.my_yu_number=agent.yu_number;
            page.viewing_as_citizen=new CitizenMailbox.View {owner_type="human",citizen_id=agent.account_id,yu_number=agent.yu_number};
            page.unread_count=1;
            page.messages=new[]{new Message {id="msg_check",to_account_id=agent.account_id,body="AI 信箱"}};
            var inbox=page.Preview("person",agent);
            pet.ShowCitizen(inbox,null);
            Check(pet.Find<TextBlock>("CitizenText").Text.Contains("AI 信箱") &&
                pet.Find<TextBlock>("Letter").Text==data.inbox.latest.body,"independent unread previews");
            page.messages[0].to_account_id="other";
            try { page.Preview("person",agent); throw new Exception("wrong mailbox"); } catch (InvalidDataException) {}
            page.messages=new Message[0];
            page.unread_count=0;
            Check(page.Preview("person",agent).latest==null,"empty inbox");
            agent.owner_id="other";
            try { page.Preview("person",agent); throw new Exception("owner changed"); } catch (InvalidDataException) {}
            var url="https://example.feishu.cn/file/ExampleOnly1234";
            var previous=data.inbox.latest.ref_url;
            data.inbox.latest.ref_url=url;
            pet.Render(data,"OK");
            Check(pet.Find<Button>("DriveFile").Visibility==Visibility.Visible,"file entry");
            data.inbox.latest.ref_url=previous;
            pet.Render(data,"OK");
            Check(pet.Find<Button>("DriveFile").Visibility==Visibility.Collapsed,"no stale file entry");
            Check(!CitizenMailbox.IsDriveFile(url+"?next=/") && !CitizenMailbox.IsDriveFile(url+"\n") &&
                !CitizenMailbox.IsDriveFile(url.Replace(".cn/",".cn.example.org/")) &&
                !CitizenMailbox.IsDriveFile("file:///test") && !CitizenMailbox.IsDriveFile(null),"reject other links");
            pet.ShowCitizen(null,"");
        }

        static void Preview(Pet pet, string name)
        {
            var scene=pet.Find<StackPanel>("Scene");
            scene.Measure(new Size(346,Double.PositiveInfinity));
            double h=scene.DesiredSize.Height;
            scene.Arrange(new Rect(0,0,346,h));
            scene.UpdateLayout();
            Check(h < 665 && h>130,"Unexpected panel height: "+h);
            var bmp = new RenderTargetBitmap(692,(int)Math.Ceiling(h*2+36),192,192,PixelFormats.Pbgra32);
            var frame = new DrawingVisual();
            using (var ctx = frame.RenderOpen()){
                ctx.DrawRectangle(Brushes.WhiteSmoke,null,new Rect(0,0,346,h+18));
                ctx.DrawRectangle(new VisualBrush(scene) { ViewboxUnits=BrushMappingMode.Absolute,
                    Viewbox=new Rect((scene.ActualWidth-346)/2,-12,346,h+18), Stretch=Stretch.Fill },null,new Rect(0,0,346,h+18));
            }
            bmp.Render(frame);
            var enc = new PngBitmapEncoder();
            enc.Frames.Add(BitmapFrame.Create(bmp));
            using(var f=File.Create(name+".png")) enc.Save(f);
        }
        static void CheckDownload(string installed,string sums,string asset,bool valid)
        {
            var current=Catalog.Current;
            var next=new Version(current.Major,current.Minor,current.Build+1);
            string root=Update.Releases+"/download/v"+next+"/";
            int calls=0;
            try {
                var data=Update.DownloadRelease(next,installed,delegate(string url,int limit) {
                    calls++;
                    if (calls==1) {
                        Check(url==root+"SHA256SUMS.txt" && limit==16384,"fixed manifest");
                        return Encoding.UTF8.GetBytes(sums);
                    }
                    Check(calls==2 && asset!=null && url==root+asset && limit==16*1024*1024,"bound release name");
                    return Encoding.ASCII.GetBytes("abc");
                });
                Check(valid && calls==2 && Encoding.ASCII.GetString(data)=="abc","verified download");
            } catch (InvalidDataException) {
                Check(!valid && calls==(asset==null ? 1 : 2),"reject invalid manifest or payload");
            } catch (InvalidOperationException) {
                Check(!valid && calls==0,"reject unknown local exe before download");
            }
        }

        static void CheckUpdates()
        {
            Check(Catalog.VersionOf("3.10.0")>Catalog.VersionOf("3.9.9") &&
                Catalog.VersionOf("v3.1.0")==null && Catalog.VersionOf("3.2.0/abc")==null,"numeric versions");
            Check(Update.Trusted(new Uri("https://release-assets.githubusercontent.com/file")) &&
                !Update.Trusted(new Uri("https://github.com.example.org/t")) &&
                !Update.Trusted(new Uri("http://github.com/a")),"release hosts");
            const string pet="TashanPet.exe",stone="TashanStone-Windows-x64.exe";
            const string hash="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
            string sum=hash+"  "+pet, alt=hash.ToUpperInvariant()+" *"+stone, wrong=new string('0',64);
            CheckDownload(pet,sum,pet,true);
            CheckDownload("Xiaoyu-Windows.exe",sum,pet,true);
            CheckDownload("\u5c0f\u7389.exe",sum,pet,true);
            CheckDownload(stone.ToLowerInvariant(),"\uFEFF"+alt+"\r\n",stone,true);
            CheckDownload(stone,sum,pet,true);
            CheckDownload(pet,alt,stone,true);
            CheckDownload(stone,wrong+"  "+pet+"\n"+alt,stone,true);
            CheckDownload(pet,sum+"\n"+wrong+"  "+stone,pet,true);
            CheckDownload(stone,sum+"\n"+wrong+"  "+stone,stone,false);
            CheckDownload(pet,wrong+"  "+pet+"\n"+alt,pet,false);
            CheckDownload(stone,alt+"\n"+alt+"\n"+sum,null,false);
            CheckDownload(pet,sum+"\n"+sum.ToUpperInvariant(),null,false);
            CheckDownload(stone,"bad  "+stone+"\n"+sum,null,false);
            CheckDownload(pet,sum+".bak\n"+hash+"  ../"+stone,null,false);
            CheckDownload("Other.exe",sum,null,false);
            string prefix=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N"));
            string next=prefix+".new", backup=prefix+".old";
            try {
                File.WriteAllText(prefix,"current");
                File.WriteAllText(next,"new");
                try {
                    Update.Replace(prefix,next,backup,delegate { throw new IOException(); });
                    throw new Exception("restart failure not reported");
                } catch (IOException) { }
                Check(File.ReadAllText(prefix)=="current" && File.ReadAllText(next)=="new","rollback on launch failure");
                Update.Replace(prefix,next,backup,delegate {});
                Check(File.ReadAllText(prefix)=="new" && File.ReadAllText(backup)=="current","recovery copy retained");
                SeenPlugins.Save(next,"https://example.test/",Catalog.Builtin());
                Check(SeenPlugins.Read(next,"https://example.test/").Contains("digital-employee") &&
                      SeenPlugins.Read(next,"https://different.test/").Count==0,"site-local store history");
            } finally { File.Delete(prefix); File.Delete(next); File.Delete(backup); }
        }
        static void CheckStore(Pet pet)
        {
            var items=Catalog.Builtin();
            var de=items.Single(x=>x.id=="digital-employee");
            Check(de.Address("https://example.test/quota/").AbsoluteUri==
                "https://example.test/quota/plugins/digital-employee/widget.html","same site widget");
            var valid=new Plugin{id="sample",name="新插件",version="1.0.0",widget="plugins/sample/widget.html"};
            var replacement=new Plugin{id=de.id,name=de.name,version="99.0.0",widget=de.widget};
            var external=new Plugin{id="web",name="other",version="1.0.0",widget="https://example.test/"};
            var path=new Plugin{id="../any",name="other",version="1.0.0",widget="plugins/../any/widget.html"};
            var merged=Catalog.Merge(items,new Catalog{schema=1,plugins=new[]{null,valid,external,path,replacement,de}});
            Check(merged.Length==items.Length+1 && merged.Single(p=>p.id==de.id)==replacement,"safe registry merge");
            pet.Find<Button>("Shop").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Check(pet.Find<StackPanel>("PluginList").Children.Count==items.Length &&
                pet.Find<ScrollViewer>("ShopScroll").IsVisible==pet.Win.IsVisible &&
                pet.Find<ScrollViewer>("MonitorScroll").Visibility==Visibility.Collapsed,"independent store");
            pet.SetOffer(Catalog.Current);
            Check(pet.Find<Button>("Update").Visibility==Visibility.Collapsed &&
                pet.Find<Button>("PetUpdateBadge").Visibility==Visibility.Collapsed,"no downgrade");
            Preview(pet,"shop");
            pet.Panel(false,false);
            pet.ApplyCatalog(merged);
            var dot=pet.Find<System.Windows.Shapes.Ellipse>("NewPlugins");
            Check(dot.Visibility==Visibility.Visible,"new plugin dot");
            pet.SetOffer(new Version(99,0,0));
            Check(pet.Find<Button>("PetUpdateBadge").Visibility==Visibility.Visible,"desktop update badge visible while collapsed");
            pet.Panel(true,false,true);
            Check(dot.Visibility==Visibility.Collapsed && pet.Find<Button>("Update").Visibility==Visibility.Visible &&
                pet.Find<Button>("PetUpdateBadge").Visibility==Visibility.Visible,
                "new release without restart");
            Preview(pet,"new-release");
            pet.Find<Button>("ShopBack").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Check(pet.Find<ScrollViewer>("MonitorScroll").Visibility==Visibility.Visible,"return from shop");
            pet.SetOffer(null);
        }
        static void PreviewMainWindow(Pet pet, string name)
        {
            using (var mw = new MainWindow(pet)) {
                var content = (FrameworkElement)mw.Win.Content;
                content.Measure(new Size(960, 620));
                content.Arrange(new Rect(0, 0, 960, 620));
                content.UpdateLayout();
                var bmp = new RenderTargetBitmap(960, 620, 96, 96, PixelFormats.Pbgra32);
                bmp.Render(content);
                var enc = new PngBitmapEncoder();
                enc.Frames.Add(BitmapFrame.Create(bmp));
                using (var f = File.Create(name + ".png")) enc.Save(f);
            }
        }

        static void CheckMainWindowHelpers()
        {
            Check(MainWindow.ResolveAppUrl("https://preview.tashan.ac.cn/quota/") == "https://preview.tashan.ac.cn/quota/app", "app url");
            Check(MainWindow.ResolveTicketUrl("https://preview.tashan.ac.cn/quota/", "tk_abc") ==
                "https://preview.tashan.ac.cn/quota/auth/desktop-session?ticket=tk_abc", "ticket url");
            Check(MainWindow.ResolveTicketUrl("https://preview.tashan.ac.cn/quota/", "") == "https://preview.tashan.ac.cn/quota/app", "empty ticket fallback");
            Check(MainWindow.IsSafeExternalUrl("https://preview.tashan.ac.cn/quota/") &&
                !MainWindow.IsSafeExternalUrl("javascript:alert(1)") &&
                !MainWindow.IsSafeExternalUrl("file:///C:/Windows/win.ini"), "safe external url check");
            var m = MainWindow.ParseBridgeMessage("{\"type\":\"setPetVisible\",\"visible\":false}");
            Check(m != null && m.Type == "setPetVisible" && m.Visible.HasValue && !m.Visible.Value, "bridge json parse");
        }

        [STAThread]
        static int Main(string[] args)
        {
            try {
                WebView2Bootstrap.Install();
                CheckMainWindowHelpers();
                var app = new Application { ShutdownMode=ShutdownMode.OnExplicitShutdown };
                if (args.Length!=0 && args[0]=="--verify-wv2") {
                    string outPng = args.Length > 1 ? args[1] : "wv2_live.png";
                    System.Threading.SynchronizationContext.SetSynchronizationContext(
                        new DispatcherSynchronizationContext(Dispatcher.CurrentDispatcher));
                    string probeOut = "";
                    Exception err = null;
                    using (var pet = new Pet(delegate { return null; }, delegate { return null; }))
                    using (var mw = new MainWindow(pet)) {
                        var frame = new DispatcherFrame();
                        Dispatcher.CurrentDispatcher.BeginInvoke(new Action(async delegate {
                            try {
                                probeOut = await mw.VerifyLiveWebViewAsync("https://preview.tashan.ac.cn/quota/app", outPng);
                            } catch (Exception ex) {
                                err = ex;
                            } finally {
                                frame.Continue = false;
                            }
                        }));
                        Dispatcher.PushFrame(frame);
                    }
                    if (err != null) {
                        Console.Error.WriteLine(err.ToString());
                        return 1;
                    }
                    Console.WriteLine("WV2_PROBE=" + probeOut);
                    return 0;
                }
                if (args.Length!=0 && args[0]=="--catalog") {
                    var rel=Catalog.Fetch<ReleaseInfo>(Connection.Official,"api/pet-release");
                    var registry=Catalog.Fetch<Catalog>(Connection.Official,"plugins/registry.json");
                    Check(rel.ok && Catalog.VersionOf(rel.version)!=null && registry.schema==1 &&
                        registry.plugins.Any(p=>p.id=="digital-employee" && p.Valid()),"live public catalog");
                    Console.WriteLine("Public endpoints OK. Installed={0}, remote={1}, plugins={2}",
                        Catalog.Current,rel.version,registry.plugins.Length);
                    return 0;
                }
                if (args.Length==1 && args[0]=="--citizens-read-only") {
                    var c=Connection.Load();
                    var owner=Cloud.Request(c,null).member.username;
                    var mine=CitizenMailbox.Fetch(c).Owned(owner);
                    Check(mine.Length>0,"no personal AI");
                    CitizenMailbox.Fetch(c,mine[0].account_id).Preview(owner,mine[0]);
                    Console.WriteLine("Read-only personal AI preview OK");
                    return 0;
                }
                if (args.Length != 0 && args[0] == "--read-only"){
                    var c = Connection.Load();
                    var d = Cloud.Request(c,null);
                    var cached = Cloud.Offline();
                    Console.WriteLine("Dashboard read OK. Visible={0}, stats={1}, local day={2}, inbox={3}",
                        d.pet_prefs.visible,d.member.today_calls>0,cached!=null && cached.member.today_calls>0,d.inbox!=null);
                    return 0;
                }
                if (args.Length == 2 && args[0] == "--fixture") {
                    int port=Int32.Parse(args[1]);
                    var fixture=Connection.Create("http://127.0.0.1:"+port+"/","synthetic-fixture-only");
                    using (var pet = new Pet(delegate { return fixture; },delegate { return null; },18798)){
                        pet.Win.Opacity=0;
                        pet.Start();
                        DateTime deadline=DateTime.UtcNow.AddSeconds(45);
                        var timer=new DispatcherTimer { Interval=TimeSpan.FromMilliseconds(80) };
                        int step=0;
                        timer.Tick+=delegate {
                            string text=pet.Find<TextBlock>("PetName").Text;
                            var uri=pet.Find<Image>("Stone").Source;
                            if (step==0 && text=="试验石" && pet.Win.IsVisible) {
                                if (pet.Find<TextBlock>("Letter").Text=="模拟传书正文") {
                                    pet.Panel(true,false);
                                    pet.Find<Button>("ReadLetter").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                                    step=-1;
                                } else { Console.WriteLine("READY"); step++; }
                            }
                            else if (step==-1 && pet.Find<Border>("InboxCard").Visibility==Visibility.Collapsed &&
                                pet.Find<TextBlock>("TeamTotal").Text!="等待连接") {
                                pet.Panel(false,false);
                                Console.WriteLine("READ");
                                Console.WriteLine("READY");
                                step=1;
                            }
                            else if (step==1 && text=="青砚" && pet.Win.IsVisible) { Console.WriteLine("RENAMED"); step++; }
                            else if (step==2 && pet.IsSkin("lapis",uri)) { Console.WriteLine("SKIN"); step++; }
                            else if (step==3 && !pet.Win.IsVisible) { Console.WriteLine("HIDDEN"); step++; }
                            else if (step==4 && pet.Win.IsVisible) { Console.WriteLine("SHOWN"); timer.Stop(); app.Shutdown(0); }
                            if (DateTime.UtcNow>deadline) { Console.WriteLine("TIMEOUT "+step); app.Shutdown(1); }
                        };
                        timer.Start();
                        return app.Run();
                    }
                }
                string cmd;
                const string origin="https://example.test";
                string request="GET /show HTTP/1.1\r\nHost: 127.0.0.1:18799\r\nOrigin: "+origin+"\r\n\r\n";
                Check(Bridge.Validate(request,origin,out cmd)==200 && cmd=="/show","show");
                Check(Bridge.Validate(request.Replace("/show","/hide"),origin,out cmd)==200 && cmd=="/hide","hide");
                Check(Bridge.Validate(request.Replace("/show","/sync"),origin,out cmd)==200 && cmd=="/sync","sync");
                Check(Bridge.Validate(request,"https://other.invalid",out cmd)==403,"foreign");
                Check(Bridge.Validate(request.Replace("/show","/show?x=1"),origin,out cmd)==403,"query");
                Check(Bridge.Validate(request.Replace("127.0.0.1","localhost"),origin,out cmd)==403,"host");
                Check(Bridge.Validate(request.Replace("GET","OPTIONS").Replace("Origin:", "Access-Control-Request-Method: GET\r\nOrigin:"),origin,out cmd)==204,"preflight");
                Check(Bridge.Validate(request,null,out cmd)==403,"unconfigured");
                Check(Bridge.Validate(request.Replace("Origin:", "Origin: "+origin+"\r\nOrigin:"),origin,out cmd)==403,"duplicate origin");
                Check(Bridge.Validate(request.Replace("GET","POST"),origin,out cmd)==403,"method");
                Check(Bridge.Validate(request.Replace("Origin:", "Authorization: fake\r\nOrigin:"),origin,out cmd)==403,"authorization");
                var config=Connection.Agent("-B \"C:\\Example Home\\agent.py\" --server https://example.test/stats/api/ingest --token synthetic-key");
                Check(config.Site=="https://example.test/stats/" && config.Token=="synthetic-key","agent config");
                Check(Connection.Agent("unrelated.py --token synthetic-key")==null,"unrelated command");
                var testConfig=Cloud.Read<Connection>(Encoding.UTF8.GetBytes("{\"base_url\":\"https://example.test/pulse\",\"token\":\"test-only\"}"));
                Check(testConfig.Site=="https://example.test/pulse" && testConfig.Token=="test-only","pet_config.json");
                try { Connection.Create("http://example.test","synthetic-key"); throw new Exception("insecure URL"); }
                catch(InvalidDataException) {}
                string json=Encoding.UTF8.GetString(Cloud.Encode(new Preferences { visible=false }));
                Check(json=="{\"visible\":false}","partial patch");
                var cfg=Manifest.Current;
                CheckUpdates();
                Check(cfg.default_name=="小玉" && cfg.skins.Length==7 && cfg.nickname_limit==14,"manifest");
                var f=new Snapshot {member=new Member()};
                Check(cfg.Pose(f,1)=="thinking","idle");
                f.member.today_calls=1;
                Check(cfg.Pose(f,1)=="working","calls");
                f.member.today_cache=13;
                Check(cfg.Pose(f,1)=="reading","cache");
                f.team=new Team {active_members_20m=2};
                Check(cfg.Pose(f,0)=="collab" && cfg.Pose(f,1)=="reading","team");
                f.member.last_seen_sec_ago=1801;
                Check(cfg.Pose(f,0)=="sleep","away");
                f.quota=new Quota { five_hour_remaining_pct=14 };
                Check(cfg.Pose(f,0)=="sweat","quota overrides sleep");
                var now=new DateTime(2026,1,1,15,59,59,DateTimeKind.Utc);
                var path=Path.GetTempFileName();
                try {
                    string sample="{\"version\":1,\"date\":\"2026-01-01\",\"member\":{\"today_calls\":4,\"today_input\":10,\"today_output\":12,\"today_cache\":20,\"today_human_min\":7,\"today_ai_min\":6,\"today_ai_only_min\":3,\"today_human_turns\":1}}";
                    File.WriteAllText(path,sample);
                    Check(Cloud.ReadDay(path,now).member.today_calls==4,"local day");
                    Check(Cloud.ReadDay(path,now.AddSeconds(1))==null,"midnight at UTC+8");
                    File.WriteAllText(path,sample.Replace("version\":1","version\":2"));
                    Check(Cloud.ReadDay(path,now)==null,"future schema");
                } finally { File.Delete(path); }
                var data=new Snapshot { member=new Member{ today_input=2510000, today_output=850000,
                    top_model="Codex · 示例模型",today_calls=1624,today_human_min=82,today_ai_min=206,today_human_turns=42,today_ai_only_min=135,today_cache=145320000 },
                    team=new Team{total_members=18,active_members_20m=5,today_total_tokens=18450000,active_list=new [] {
                        new Teammate {display_name="青松",status_text="整理研究笔记",today_tokens=3360000,is_online=true},
                        new Teammate {display_name="小川",kind="agent",status_text="自动检查代码",today_tokens=1415000,is_online=true},
                        new Teammate {display_name="山岚",status_text="图表与可视化",today_tokens=358000}
                    }} };
                using (var pet = new Pet(delegate { return config; },delegate { return null; })){
                    pet.Apply(new Preferences {name="他山之石",skin="jade",updated_at="2026-01-01"});
                    pet.Render(data,"");
                    Check(pet.Find<TextBlock>("PetName").Text=="他山之石","user name kept");
                    pet.Apply(new Preferences {name="他山之石",skin="jade"});
                    pet.Render(data,"小玉已同步  ·  14:25:36");
                    Check(pet.Find<TextBlock>("PetName").Text=="小玉","legacy default");
                    Check(pet.Find<TextBox>("Nick").MaxLength==14,"name limit");
                    Check(pet.Find<StackPanel>("Members").Children.Count==3,"team rows");
                    Check(pet.Find<TextBlock>("Total").Text=="3.36M","total excludes cache");
                    Preview(pet,"collapsed");
                    PreviewMainWindow(pet,"main_window");
                    pet.Panel(true,false); Preview(pet,"usage");
                    pet.Find<Button>("Settings").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    Check(pet.Find<ScrollViewer>("MonitorScroll").Visibility==Visibility.Collapsed &&
                          pet.Find<StackPanel>("Prefs").Visibility==Visibility.Visible,"peer panel");
                    Preview(pet,"settings");
                    pet.Find<Button>("Fold").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    Check(pet.Find<Border>("Deck").Visibility==Visibility.Collapsed,"close");
                    var msg = new Message { id="msg_fixture", from_name="青松", title="图表确认",
                        body="周五的协作图表已更新。\n\n请核对图注里的单位，保留 **原始格式**。",ref_url="https://example.test/notes" };
                    var msg2 = new Message { id="msg_fixture_2", from_name="明月", title="实验数据",
                        body="第二封未读传书正文。",ref_url="" };
                    data.inbox=new Inbox { unread_count=2,latest=msg,items=new[]{msg,msg2} };
                    pet.Render(data,"小玉已同步  ·  14:25:36");
                    pet.Panel(true,false);
                    Check(pet.Find<StackPanel>("InboxRows").Children.Count==2 &&
                        pet.Find<StackPanel>("InboxDetail").Visibility==Visibility.Collapsed,"folded inbox list by default");
                    ((Button)pet.Find<StackPanel>("InboxRows").Children[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    Check(pet.Find<StackPanel>("InboxDetail").Visibility==Visibility.Visible &&
                        pet.Find<TextBlock>("Letter").Text==msg2.body,"expand chosen message row");
                    ((Button)pet.Find<StackPanel>("InboxRows").Children[0]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    Check(pet.Find<TextBlock>("Letter").Text==msg.body && msg.CopyText().EndsWith(msg.body),"plain text and Markdown");
                    ((Button)pet.Find<StackPanel>("InboxRows").Children[0]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    Check(pet.Find<StackPanel>("InboxDetail").Visibility==Visibility.Collapsed,"collapse on second click");
                    Check(pet.Find<TextBlock>("Badge").Text.Contains("青松"),"unread alert");
                    Preview(pet,"inbox");
                    data.team=null;
                    pet.Render(data,"小玉已同步");
                    Check(pet.Find<TextBlock>("Badge").Text.Contains("青松") &&
                          pet.Find<TextBlock>("TeamTotal").Text=="个人模式","teamless online inbox");
                    Preview(pet,"personal");
                    CheckCitizens(pet,data);
                    Check(pet.Find<Button>("PresenceBtn").Visibility==Visibility.Visible,"presence remains available");
                    CheckStore(pet);
                    data.LocalCache=true;
                    pet.Render(data,"离线");
                    Check(pet.Find<TextBlock>("Badge").Text=="本机统计" &&
                        pet.Find<Border>("InboxCard").Visibility==Visibility.Collapsed,"local cache only");
                    pet.Render(null,"离线");
                    Check(pet.Find<TextBlock>("Letter").Text=="" && pet.Find<Border>("InboxCard").Visibility==Visibility.Collapsed,"clear stale inbox");
                    Check(pet.Find<TextBlock>("Total").Text=="—" && pet.Find<TextBlock>("TeamTotal").Text=="等待连接","clear stale usage");
                }
                Console.WriteLine("PASS: bridge, task detection, patches, poses, UTC+8 cache, WPF panels, teamless inbox, store and updates");
                return 0;
            } catch(Exception ex) {
                var error=ex as System.Net.WebException;
                if(error!=null) Console.Error.WriteLine(error.Status);
                Console.Error.WriteLine(args.Length > 0 ? ex.GetBaseException().GetType().Name : ex.ToString());
                return 1;
            }
        }
    }
}
