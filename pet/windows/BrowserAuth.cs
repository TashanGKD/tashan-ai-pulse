using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace TashanStone
{
    [DataContract] internal sealed class DesktopExchangeRequest
    {
        [DataMember(Name = "code")] internal string Code;
        [DataMember(Name = "code_verifier")] internal string Verifier;
    }

    [DataContract] internal sealed class DesktopExchangeResponse
    {
        [DataMember(Name = "ok")] internal bool Ok;
        [DataMember(Name = "base_url")] internal string BaseUrl;
        [DataMember(Name = "token")] internal string Token;
        [DataMember(Name = "account_id")] internal string AccountId;
        [DataMember(Name = "display_name")] internal string DisplayName;
        [DataMember(Name = "yu_number")] internal string YuNumber;
        [DataMember(Name = "device_name")] internal string DeviceName;
    }

    [DataContract] internal sealed class SavedPetConfig
    {
        [DataMember(Name = "base_url")] internal string BaseUrl;
        [DataMember(Name = "token")] internal string Token;
        [DataMember(Name = "account_id")] internal string AccountId;
        [DataMember(Name = "display_name")] internal string DisplayName;
        [DataMember(Name = "yu_number")] internal string YuNumber;
        [DataMember(Name = "device_name")] internal string DeviceName;
        [DataMember(Name = "collect_enabled")] internal bool CollectEnabled;
    }

    [DataContract] internal sealed class WebTicketResponse
    {
        [DataMember(Name = "ok")] internal bool Ok;
        [DataMember(Name = "ticket")] internal string Ticket;
    }

    internal static class BrowserAuth
    {
        static string RandomUrlSafe(int byteCount)
        {
            byte[] buf = new byte[byteCount];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(buf);
            return Convert.ToBase64String(buf).Replace('+', '-').Replace('/', '_').TrimEnd('=');
        }

        static string PkceChallenge(string verifier)
        {
            using (var sha = SHA256.Create()) {
                byte[] hash = sha.ComputeHash(Encoding.ASCII.GetBytes(verifier));
                return Convert.ToBase64String(hash).Replace('+', '-').Replace('/', '_').TrimEnd('=');
            }
        }

        static string QueryValue(string query, string key)
        {
            if (String.IsNullOrEmpty(query)) return "";
            string trimmed = query.StartsWith("?", StringComparison.Ordinal) ? query.Substring(1) : query;
            foreach (string part in trimmed.Split('&')) {
                int eq = part.IndexOf('=');
                if (eq <= 0) continue;
                if (String.Equals(Uri.UnescapeDataString(part.Substring(0, eq)), key, StringComparison.Ordinal))
                    return Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' '));
            }
            return "";
        }

        internal static Task<string> LoginAsync(string siteBase)
        {
            return Task.Run(delegate {
                string cleanBase = (String.IsNullOrEmpty(siteBase) ? Connection.Official : siteBase).TrimEnd('/');
                string verifier = RandomUrlSafe(40);
                string challenge = PkceChallenge(verifier);
                string state = RandomUrlSafe(18);
                var listener = new TcpListener(IPAddress.Loopback, 0);
                listener.Start();
                int port = ((IPEndPoint)listener.LocalEndpoint).Port;
                string authUrl = cleanBase + "/auth/desktop?port=" + port
                    + "&state=" + Uri.EscapeDataString(state)
                    + "&challenge=" + Uri.EscapeDataString(challenge)
                    + "&platform=win32";
                try {
                    Process.Start(new ProcessStartInfo(authUrl) { UseShellExecute = true });
                    DateTime deadline = DateTime.UtcNow.AddMinutes(3);
                    string code = null;
                    while (DateTime.UtcNow < deadline && String.IsNullOrEmpty(code)) {
                        if (!listener.Pending()) {
                            Thread.Sleep(80);
                            continue;
                        }
                        using (TcpClient client = listener.AcceptTcpClient())
                        using (NetworkStream ns = client.GetStream()) {
                            client.ReceiveTimeout = 3000;
                            byte[] buf = new byte[4096];
                            int read = ns.Read(buf, 0, buf.Length);
                            if (read <= 0) continue;
                            string text = Encoding.UTF8.GetString(buf, 0, read);
                            int eol = text.IndexOf("\r\n", StringComparison.Ordinal);
                            string first = eol > 0 ? text.Substring(0, eol) : text;
                            string[] parts = first.Split(' ');
                            string rawPath = parts.Length >= 2 ? parts[1] : "/";
                            int qIdx = rawPath.IndexOf('?');
                            string route = qIdx >= 0 ? rawPath.Substring(0, qIdx) : rawPath;
                            string qs = qIdx >= 0 ? rawPath.Substring(qIdx) : "";
                            string gotState = QueryValue(qs, "state");
                            string gotCode = QueryValue(qs, "code");
                            bool ok = route == "/callback" && !String.IsNullOrEmpty(gotCode) && gotState == state;
                            string html = ok
                                ? "<!doctype html><meta charset=\"utf-8\"><title>小玉登录成功</title>"
                                  + "<body style=\"font-family:'Microsoft YaHei UI',sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#F3F8F8;margin:0;color:#0F172A\">"
                                  + "<div style=\"background:#fff;padding:28px 32px;border-radius:18px;box-shadow:0 12px 32px rgba(15,23,42,.08);text-align:center\">"
                                  + "<h2 style=\"color:#187977;margin:0 0 8px\">✓ 已成功登录「小玉」</h2>"
                                  + "<p style=\"color:#64748B;margin:0;font-size:14px\">本机小玉已同步上线，可以关闭此页面了。</p></div></body>"
                                : "<!doctype html><meta charset=\"utf-8\"><h3>授权参数无效，请回到小玉重试。</h3>";
                            byte[] bodyBytes = Encoding.UTF8.GetBytes(html);
                            string hdr = "HTTP/1.1 " + (ok ? "200 OK" : "400 Bad Request")
                                + "\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + bodyBytes.Length
                                + "\r\nConnection: close\r\n\r\n";
                            byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr);
                            ns.Write(hdrBytes, 0, hdrBytes.Length);
                            ns.Write(bodyBytes, 0, bodyBytes.Length);
                            if (ok) code = gotCode;
                        }
                    }
                    if (String.IsNullOrEmpty(code)) return "登录超时，请重新点击浏览器登录";

                    var reqObj = new DesktopExchangeRequest { Code = code, Verifier = verifier };
                    byte[] payload;
                    using (var ms = new MemoryStream()) {
                        new DataContractJsonSerializer(typeof(DesktopExchangeRequest)).WriteObject(ms, reqObj);
                        payload = ms.ToArray();
                    }
                    var req = (HttpWebRequest)WebRequest.Create(cleanBase + "/api/desktop-auth/exchange");
                    req.Method = "POST";
                    req.ContentType = "application/json";
                    req.Timeout = 15000;
                    using (var s = req.GetRequestStream()) s.Write(payload, 0, payload.Length);
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    using (var rs = resp.GetResponseStream()) {
                        var ex = (DesktopExchangeResponse)new DataContractJsonSerializer(typeof(DesktopExchangeResponse)).ReadObject(rs);
                        if (ex == null || String.IsNullOrEmpty(ex.Token)) return "换取本机凭证失败";
                        Directory.CreateDirectory(Cloud.Home);
                        string cfgFile = Path.Combine(Cloud.Home, "pet_config.json");
                        string tmpFile = Path.Combine(Cloud.Home, "pet_config.tmp");
                        bool keepCollect = File.Exists(cfgFile) ? IsCollectEnabled() : true;
                        var saved = new SavedPetConfig {
                            BaseUrl = cleanBase,
                            Token = ex.Token,
                            AccountId = ex.AccountId ?? "",
                            DisplayName = ex.DisplayName ?? "",
                            YuNumber = ex.YuNumber ?? "",
                            DeviceName = String.IsNullOrEmpty(ex.DeviceName) ? "我的 Windows" : ex.DeviceName,
                            CollectEnabled = keepCollect,
                        };
                        using (var fs = File.Create(tmpFile)) {
                            new DataContractJsonSerializer(typeof(SavedPetConfig)).WriteObject(fs, saved);
                        }
                        if (File.Exists(cfgFile)) File.Delete(cfgFile);
                        File.Move(tmpFile, cfgFile);
                        return null;
                    }
                } catch (Exception) {
                    return "浏览器授权未完成，请重试";
                } finally {
                    try { listener.Stop(); } catch { }
                }
            });
        }

        internal static string FetchWebTicket(Connection conn)
        {
            if (conn == null || !conn.Online || String.IsNullOrEmpty(conn.Token)) return null;
            try {
                string url = conn.Site.TrimEnd('/') + "/api/desktop-auth/web-ticket";
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.ContentType = "application/json";
                req.Headers[HttpRequestHeader.Authorization] = "Bearer " + conn.Token;
                req.Timeout = 8000;
                req.ReadWriteTimeout = 8000;
                byte[] empty = Encoding.UTF8.GetBytes("{}");
                using (var s = req.GetRequestStream()) s.Write(empty, 0, empty.Length);
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var rs = resp.GetResponseStream()) {
                    var parsed = (WebTicketResponse)new DataContractJsonSerializer(typeof(WebTicketResponse)).ReadObject(rs);
                    if (parsed != null && !String.IsNullOrEmpty(parsed.Ticket)) return parsed.Ticket;
                }
            } catch { }
            return null;
        }

        internal static bool IsCollectEnabled()
        {
            try {
                string cfgFile = Path.Combine(Cloud.Home, "pet_config.json");
                if (!File.Exists(cfgFile)) return true;
                using (var fs = File.OpenRead(cfgFile)) {
                    var saved = (SavedPetConfig)new DataContractJsonSerializer(typeof(SavedPetConfig)).ReadObject(fs);
                    if (saved != null) return saved.CollectEnabled;
                }
            } catch { }
            return true;
        }

        internal static bool SetCollectEnabled(bool enabled)
        {
            try {
                string cfgFile = Path.Combine(Cloud.Home, "pet_config.json");
                if (!File.Exists(cfgFile)) return enabled;
                SavedPetConfig saved;
                using (var fs = File.OpenRead(cfgFile)) {
                    saved = (SavedPetConfig)new DataContractJsonSerializer(typeof(SavedPetConfig)).ReadObject(fs);
                }
                if (saved == null) return enabled;
                saved.CollectEnabled = enabled;
                string tmp = cfgFile + ".tmp";
                using (var fs = File.Create(tmp)) {
                    new DataContractJsonSerializer(typeof(SavedPetConfig)).WriteObject(fs, saved);
                }
                if (File.Exists(cfgFile)) File.Delete(cfgFile);
                File.Move(tmp, cfgFile);
                return enabled;
            } catch {
                return enabled;
            }
        }

        internal static void ClearSavedConfig()
        {
            try {
                string cfgFile = Path.Combine(Cloud.Home, "pet_config.json");
                if (File.Exists(cfgFile)) File.Delete(cfgFile);
            } catch { }
        }

        static int collectorBusy;
        internal static void RunCollectorInBackground(Connection conn)
        {
            if (conn == null || !conn.Online || !IsCollectEnabled()) return;
            if (Interlocked.CompareExchange(ref collectorBusy, 1, 0) != 0) return;
            ThreadPool.QueueUserWorkItem(delegate {
                try {
                    Directory.CreateDirectory(Cloud.Home);
                    string script = Path.Combine(Cloud.Home, "agent.py");
                    if (!File.Exists(script)) {
                        try {
                            using (var wc = new WebClient()) {
                                wc.Encoding = Encoding.UTF8;
                                wc.DownloadFile(conn.Site + "agent.py", script + ".tmp");
                                if (File.Exists(script)) File.Delete(script);
                                File.Move(script + ".tmp", script);
                            }
                        } catch { return; }
                    }
                    string py = FindPython();
                    if (String.IsNullOrEmpty(py)) return;
                    var psi = new ProcessStartInfo {
                        FileName = py,
                        Arguments = "\"" + script + "\" --server \"" + conn.Site + "api/ingest\" --token \"" + conn.Token + "\" --fetch-quota",
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        WindowStyle = ProcessWindowStyle.Hidden,
                    };
                    using (var p = Process.Start(psi)) {
                        if (p != null) p.WaitForExit(45000);
                    }
                } catch {
                } finally {
                    Interlocked.Exchange(ref collectorBusy, 0);
                }
            });
        }

        static string FindPython()
        {
            string[] candidates = { "pythonw.exe", "python.exe", "py.exe" };
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';')) {
                if (String.IsNullOrEmpty(dir)) continue;
                foreach (string c in candidates) {
                    try {
                        string full = Path.Combine(dir.Trim(), c);
                        if (File.Exists(full)) return full;
                    } catch { }
                }
            }
            return null;
        }
    }
}
