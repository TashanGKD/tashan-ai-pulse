using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.Serialization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace TashanStone
{
    [DataContract] internal sealed class ReleaseInfo
    {
        [DataMember] public bool ok;
        [DataMember] public string version;
        [DataMember] public string notes;
    }

    internal static class Update
    {
        // Do not accept commands, file paths or download origins from pet-release.
        internal const string Releases="https://github.com/TashanGKD/tashan-ai-pulse/releases";
        const string Pet="TashanPet.exe";
        const string Stone="TashanStone-Windows-x64.exe";
        const string XiaoyuEn="Xiaoyu-Windows.exe";
        const string XiaoyuZh="\u5c0f\u7389.exe";

        static string PackageName(string name)
        {
            if (String.Equals(name,Pet,StringComparison.OrdinalIgnoreCase)) return Pet;
            if (String.Equals(name,Stone,StringComparison.OrdinalIgnoreCase)) return Stone;
            if (String.Equals(name,XiaoyuEn,StringComparison.OrdinalIgnoreCase)) return Pet;
            if (String.Equals(name,XiaoyuZh,StringComparison.OrdinalIgnoreCase)) return Pet;
            throw new InvalidOperationException("Unsupported Windows pet filename.");
        }

        internal static bool Trusted(Uri uri)
        {
            if (uri==null || !uri.IsAbsoluteUri || uri.Scheme!="https" || !uri.IsDefaultPort ||
                uri.UserInfo.Length!=0 || uri.Fragment.Length!=0) return false;
            return uri.Host=="github.com" || uri.Host=="release-assets.githubusercontent.com" ||
                   uri.Host=="objects.githubusercontent.com";
        }

        static byte[] Asset(string url, int limit)
        {
            Uri target=new Uri(url);
            for (int i=0;i<4 && Trusted(target);i++) {
                var request=(HttpWebRequest)WebRequest.Create(target);
                request.AllowAutoRedirect=false;
                request.Timeout=request.ReadWriteTimeout=20000;
                request.UserAgent=Catalog.UserAgent;
                using (var res=(HttpWebResponse)request.GetResponse()) {
                    if ((int)res.StatusCode>=300 && (int)res.StatusCode<400) {
                        target=new Uri(target,res.Headers[HttpResponseHeader.Location]);
                        continue;
                    }
                    if (res.StatusCode!=HttpStatusCode.OK || res.ContentLength>limit)
                        throw new InvalidDataException();
                    using (var s=res.GetResponseStream()) return Cloud.Bounded(s,limit);
                }
            }
            throw new InvalidDataException();
        }

        static string Checksum(string sums,string name)
        {
            var lines=Regex.Matches(sums,@"^([^ \t\r\n]+)[ \t]+\*?"+Regex.Escape(name)+@"[ \t]*\r?$",
                RegexOptions.Multiline|RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
            if (lines.Count==0) return null;
            if (lines.Count!=1 || !Regex.IsMatch(lines[0].Groups[1].Value,@"\A[0-9A-Fa-f]{64}\z"))
                throw new InvalidDataException("Invalid or duplicate checksum.");
            return lines[0].Groups[1].Value;
        }

        internal static byte[] Download(Version version)
        {
            return DownloadRelease(version,Path.GetFileName(Assembly.GetExecutingAssembly().Location),Asset);
        }

        internal static byte[] DownloadRelease(Version version,string runningName,Func<string,int,byte[]> fetch)
        {
            if (version==null || version<=Catalog.Current) throw new InvalidDataException();
            string name=PackageName(runningName);
            string root=Releases+"/download/v"+version.ToString(3)+"/";
            string sums=Encoding.UTF8.GetString(fetch(root+"SHA256SUMS.txt",16384)).TrimStart('\uFEFF');
            // Some releases publish only one name. Never retry a failed verification with the other hash.
            string expected=Checksum(sums,name);
            if (expected==null) {
                name=name==Pet ? Stone : Pet;
                expected=Checksum(sums,name);
            }
            if (expected==null) throw new InvalidDataException("Missing Windows checksum.");
            byte[] data=fetch(root+name,16*1024*1024);
            using (var hash=SHA256.Create()) {
                string actual=BitConverter.ToString(hash.ComputeHash(data)).Replace("-","");
                if (data.Length==0 || !String.Equals(actual,expected,StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Windows checksum mismatch.");
            }
            return data;
        }

        internal static void Install(byte[] data,Version version)
        {
            string target=Assembly.GetExecutingAssembly().Location;
            PackageName(Path.GetFileName(target));
            if (version==null || version<=Catalog.Current) throw new InvalidOperationException();
            string stamp=Guid.NewGuid().ToString("N");
            string stage=target+"."+stamp+".tmp";
            string backup=target+"."+Catalog.Current+"."+stamp+".bak";
            using (var f=new FileStream(stage,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                f.Write(data,0,data.Length);
                f.Flush(true);
            }
            try {
                var assembly=AssemblyName.GetAssemblyName(stage);
                if (assembly.Name!="TashanPet" || assembly.Version.ToString(3)!=version.ToString(3))
                    throw new InvalidDataException();
                Replace(target,stage,backup,delegate {
                    using (var child=Process.Start(new ProcessStartInfo(target,"--after-update")
                        {UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(target)})) {
                        if (child==null) throw new InvalidOperationException();
                    }
                });
            } finally {
                // Only our newly generated temporary download can be left here.
                if (File.Exists(stage)) File.Delete(stage);
            }
        }

        internal static void Replace(string target,string stage,string backup,Action launch)
        {
            // Rename within one directory. Never overwrite an existing recovery copy.
            File.Move(target,backup);
            bool installed=false;
            try {
                File.Move(stage,target);
                installed=true;
                launch();
            } catch {
                if (installed) File.Move(target,stage);
                File.Move(backup,target);
                throw;
            }
        }
    }
}
