using System;
using System.Reflection;
using System.Threading;
using System.Windows;
using Microsoft.Win32;

[assembly: AssemblyTitle("他山之石 · 小玉")]
[assembly: AssemblyProduct("小玉")]

namespace TashanStone
{
    internal static class Program
    {
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string Value = "TashanPet";
        static string Command { get { return "\"" + Assembly.GetExecutingAssembly().Location + "\" --autostart"; } }

        internal static bool AutoStart()
        {
            using (var k = Registry.CurrentUser.OpenSubKey(RunKey))
                return k != null && String.Equals(k.GetValue(Value) as string, Command, StringComparison.OrdinalIgnoreCase);
        }
        internal static void AutoStart(bool enable)
        {
            if (AutoStart() == enable) return;
            using (var k = Registry.CurrentUser.CreateSubKey(RunKey)){
                if (enable) k.SetValue(Value, Command, RegistryValueKind.String);
                else k.DeleteValue(Value, false);
            }
        }
        [STAThread]
        static void Main(string[] args)
        {
            try {
                WebView2Bootstrap.Install();
                bool first;
                bool autostart = Array.IndexOf(args, "--autostart") >= 0;
                using (var single = new Mutex(true, @"Local\TashanAI.Pet.Windows", out first))
                using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\TashanAI.Pet.Wake")){
                    // An updated copy waits until the previous window and bridge have closed.
                    if (!first && Array.IndexOf(args, "--after-update") >= 0) {
                        try { first = single.WaitOne(TimeSpan.FromSeconds(15)); }
                        catch (AbandonedMutexException) { first = true; }
                    }
                    if (!first) {
                        if (!autostart) wake.Set();
                        return;
                    }
                    var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
                    using (var pet = new Pet()){
                        var wait = ThreadPool.RegisterWaitForSingleObject(wake, delegate {
                            app.Dispatcher.BeginInvoke(new Action(pet.Wake));
                        }, null, Timeout.Infinite, false);
                        try {
                            pet.Start(autostart);
                            app.Run();
                        } finally { wait.Unregister(null); }
                    }
                }
            } catch (Exception ex) {
                MessageBox.Show("桌宠启动失败。请检查 .NET Framework 和仓库版本。\n" +
                    ex.GetBaseException().GetType().Name, "他山之石 · 小玉", MessageBoxButton.OK, MessageBoxImage.Warning);
            }
        }
    }
}
