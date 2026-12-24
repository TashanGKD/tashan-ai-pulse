using System;
using System.IO;
using System.Net;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;

namespace TashanStone
{
    // Deserialize only the fields displayed in this window. No session cookies.
    [DataContract] internal sealed class Preferences
    {
        [DataMember(EmitDefaultValue=false)] public string name;
        [DataMember(EmitDefaultValue=false)] public string skin;
        [DataMember(EmitDefaultValue=false)] public bool? visible;
        [DataMember(EmitDefaultValue=false)] public string updated_at;
    }
    [DataContract] internal sealed class Member
    {
        [DataMember] public string username;
        [DataMember] public long today_calls;
        [DataMember] public long today_input;
        [DataMember] public long today_output;
        [DataMember] public long today_cache;
        [DataMember] public int today_human_min;
        [DataMember] public int today_ai_min;
        [DataMember] public int today_ai_only_min;
        [DataMember] public int today_human_turns;
        [DataMember] public int last_seen_sec_ago;
        [DataMember] public string top_model;
        [DataMember] public string presence;
    }
    [DataContract] internal sealed class Teammate
    {
        [DataMember] public string display_name;
        [DataMember] public string kind;
        [DataMember] public string status_text;
        [DataMember] public string presence;
        [DataMember] public bool is_online;
        [DataMember] public long today_tokens;
    }
    [DataContract] internal sealed class PresenceUpdate
    {
        [DataMember] public string presence;
    }
    [DataContract] internal sealed class Team
    {
        [DataMember] public int total_members;
        [DataMember] public long today_total_tokens;
        [DataMember] public Teammate[] active_list;
        [DataMember] public int active_members_20m;
    }
    [DataContract] internal sealed class Quota
    {
        [DataMember] public double? five_hour_remaining_pct;
    }
    [DataContract] internal sealed class Message
    {
        [DataMember] public string id;
        [DataMember] public string from_name;
        [DataMember] public string from_account_id;
        [DataMember] public string to_account_id;
        [DataMember] public string from_member_type;
        [DataMember] public string title;
        [DataMember] public string body;
        [DataMember] public string ref_url;
        [DataMember] public string created_at;
        public string Sender { get { return String.IsNullOrEmpty(from_name) ? from_account_id ?? "伙伴" : from_name; } }
        public string CopyText()
        {
            return (String.IsNullOrEmpty(title) ? "" : "# "+title+"\n")+"发件人："+Sender+"\n"+
                (String.IsNullOrEmpty(ref_url) ? "" : "关联链接："+ref_url+"\n")+"\n"+body;
        }
    }
    [DataContract] internal sealed class Inbox
    {
        [DataMember] public int unread_count;
        [DataMember] public Message latest;
        [DataMember] public Message[] items;
    }
    [DataContract] internal sealed class ReadReceipt
    {
        [DataMember] public string id;
    }
    [DataContract] internal sealed class Snapshot
    {
        // A signed-in personal account need not belong to any team.
        internal bool LocalCache { get; set; }
        internal bool Connected { get { return member != null && !LocalCache; } }
        [DataMember] public Member member;
        [DataMember] public Team team;
        [DataMember] public Quota quota;
        [DataMember] public Preferences pet_prefs;
        [DataMember] public Inbox inbox;
        [DataMember] public bool ok;
    }
    [DataContract] internal sealed class LocalDay
    {
        [DataMember] public int version;
        [DataMember] public string date;
        [DataMember] public Member member;
    }
    internal static class Cloud
    {
        static Cloud()
        {
            // A standalone .NET Framework executable otherwise inherits legacy
            // TLS defaults from the compiler's target runtime.
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        }
        internal static readonly string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".tashan-quota");
        static DataContractJsonSerializer Codec(Type t)
        {
            return new DataContractJsonSerializer(t,new DataContractJsonSerializerSettings{
                UseSimpleDictionaryFormat=true,MaxItemsInObjectGraph=2000000
            });
        }
        public static T Read<T>(byte[] bytes)
        {
            using (var s=new MemoryStream(bytes,false)) return (T)Codec(typeof(T)).ReadObject(s);
        }
        internal static byte[] Encode<T>(T obj)
        {
            using (var s=new MemoryStream()) {
                Codec(typeof(T)).WriteObject(s,obj);
                return s.ToArray();
            }
        }
        internal static byte[] Bounded(Stream s, int max)
        {
            using (var m=new MemoryStream()){
                var buf=new byte[8192]; int n;
                while ((n=s.Read(buf,0,buf.Length))>0){
                    if (n+m.Length>max) throw new InvalidDataException();
                    m.Write(buf,0,n);
                }
                return m.ToArray();
            }
        }
        internal static Snapshot Request(Connection connection, Preferences patch, string readId=null)
        {
            if(!connection.Online) throw new InvalidOperationException();
            if(patch!=null && readId!=null) throw new ArgumentException();
            bool getting=patch==null && readId==null;
            string uri=connection.Site+(getting ? "api/pet-summary" : readId!=null ? "api/messages/read" : "api/my/pet-prefs");
            var req=(HttpWebRequest)WebRequest.Create(uri);
            req.AllowAutoRedirect=false;
            req.Method=getting?"GET":"POST";
            req.Timeout=8000; req.ReadWriteTimeout=8000;
            req.Accept="application/json"; req.UserAgent=Catalog.UserAgent;
            req.Headers[HttpRequestHeader.Authorization]="Bearer "+connection.Token;
            req.Headers[HttpRequestHeader.CacheControl]="no-cache";
            if(!getting) {
                req.ContentType="application/json; charset=utf-8";
                var bytes=readId==null ? Encode(patch) : Encode(new ReadReceipt { id=readId });
                req.ContentLength=bytes.Length;
                using (var s=req.GetRequestStream()) s.Write(bytes,0,bytes.Length);
            }
            using (var res=(HttpWebResponse)req.GetResponse()) {
                if(res.StatusCode!=HttpStatusCode.OK || !res.ContentType.StartsWith("application/json",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                using(var s=res.GetResponseStream()){
                    Snapshot sum=Read<Snapshot>(Bounded(s,2*1024*1024));
                    if(sum==null || (readId==null && sum.pet_prefs==null) ||
                        (getting ? sum.member==null : !sum.ok))
                        throw new InvalidDataException();
                    return sum;
                }
            }
        }

        internal static void SetPresence(Connection connection, string presence)
        {
            if(!connection.Online || String.IsNullOrEmpty(presence)) return;
            var req=(HttpWebRequest)WebRequest.Create(connection.Site+"api/my/set-presence");
            req.AllowAutoRedirect=false;
            req.Method="POST";
            req.Timeout=8000; req.ReadWriteTimeout=8000;
            req.Accept="application/json"; req.UserAgent="TashanPet-Windows/1.2";
            req.Headers[HttpRequestHeader.Authorization]="Bearer "+connection.Token;
            req.ContentType="application/json; charset=utf-8";
            var bytes=Encode(new PresenceUpdate { presence=presence });
            req.ContentLength=bytes.Length;
            using (var s=req.GetRequestStream()) s.Write(bytes,0,bytes.Length);
            using (var res=(HttpWebResponse)req.GetResponse()) {
                if(res.StatusCode!=HttpStatusCode.OK) throw new InvalidDataException();
            }
        }

        // The agent owns all aggregation. No raw scan cache or conversation files here.
        internal static Snapshot Offline()
        {
            return ReadDay(Path.Combine(Home,"today_summary.json"),DateTime.UtcNow);
        }
        internal static Snapshot ReadDay(string path, DateTime utc)
        {
            if (!File.Exists(path)) return null;
            LocalDay day;
            using (var s=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
                day=Read<LocalDay>(Bounded(s,16384));
            string today=utc.AddHours(8).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            if (day==null || day.version!=1 || day.date!=today || day.member==null) return null;
            return new Snapshot { member=day.member, LocalCache=true };
        }
    }
}
