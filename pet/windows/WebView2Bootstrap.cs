using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace TashanStone
{
    // Extracts embedded GZip-compressed Microsoft.Web.WebView2 assemblies + native loader
    // into %LOCALAPPDATA%\Xiaoyu\runtime\<version>\<arch>\ so TashanPet.exe stays a single file.
    internal static class WebView2Bootstrap
    {
        const string RuntimeTag = "wv2-1.0.2903.40";
        static readonly object SyncLock = new object();
        static bool installed;
        static string runtimeDir;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr LoadLibrary(string lpFileName);

        internal static string UserDataFolder
        {
            get
            {
                string root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (String.IsNullOrEmpty(root)) root = Cloud.Home;
                return Path.Combine(root, "Xiaoyu", "WebView2Data");
            }
        }

        internal static void Install()
        {
            lock (SyncLock) {
                if (installed) return;
                installed = true;
                try {
                    string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    if (String.IsNullOrEmpty(local)) local = Cloud.Home;
                    string arch = Environment.Is64BitProcess ? "x64" : "x86";
                    runtimeDir = Path.Combine(local, "Xiaoyu", "runtime", RuntimeTag, arch);
                    Directory.CreateDirectory(runtimeDir);

                    ExtractGz("Microsoft.Web.WebView2.Core.dll.gz", Path.Combine(runtimeDir, "Microsoft.Web.WebView2.Core.dll"));
                    ExtractGz("Microsoft.Web.WebView2.Wpf.dll.gz", Path.Combine(runtimeDir, "Microsoft.Web.WebView2.Wpf.dll"));
                    string loaderPath = Path.Combine(runtimeDir, "WebView2Loader.dll");
                    ExtractGz("WebView2Loader_" + arch + ".dll.gz", loaderPath);
                    if (File.Exists(loaderPath)) LoadLibrary(loaderPath);
                } catch {
                    // Fail gracefully: MainWindow will fall back to browser open if WebView2 cannot load.
                }
                AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;
            }
        }

        static Assembly OnAssemblyResolve(object sender, ResolveEventArgs args)
        {
            try {
                if (String.IsNullOrEmpty(runtimeDir)) return null;
                string simpleName = new AssemblyName(args.Name).Name;
                if (!String.Equals(simpleName, "Microsoft.Web.WebView2.Core", StringComparison.OrdinalIgnoreCase) &&
                    !String.Equals(simpleName, "Microsoft.Web.WebView2.Wpf", StringComparison.OrdinalIgnoreCase)) {
                    return null;
                }
                string candidate = Path.Combine(runtimeDir, simpleName + ".dll");
                if (File.Exists(candidate)) return Assembly.LoadFrom(candidate);
            } catch { }
            return null;
        }

        static void ExtractGz(string resourceName, string targetPath)
        {
            if (File.Exists(targetPath) && new FileInfo(targetPath).Length > 4096) return;
            using (Stream res = typeof(WebView2Bootstrap).Assembly.GetManifestResourceStream(resourceName)) {
                if (res == null) return;
                string tmp = targetPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try {
                    using (var gz = new GZipStream(res, CompressionMode.Decompress))
                    using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                        gz.CopyTo(fs);
                    }
                    if (!File.Exists(targetPath)) {
                        File.Move(tmp, targetPath);
                    }
                } catch {
                    // Concurrent start may have already extracted it.
                } finally {
                    try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                }
            }
        }

        internal static bool IsRuntimeAvailable()
        {
            const string clientGuid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
            string[] subKeys = {
                @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\" + clientGuid,
                @"SOFTWARE\Microsoft\EdgeUpdate\Clients\" + clientGuid,
            };
            RegistryKey[] hives = { Registry.LocalMachine, Registry.CurrentUser };
            foreach (RegistryKey hive in hives) {
                foreach (string sub in subKeys) {
                    try {
                        using (RegistryKey k = hive.OpenSubKey(sub)) {
                            if (k == null) continue;
                            string pv = k.GetValue("pv") as string;
                            if (!String.IsNullOrEmpty(pv) && pv != "0.0.0.0") return true;
                        }
                    } catch { }
                }
            }
            return false;
        }
    }
}
