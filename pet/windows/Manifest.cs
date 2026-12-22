using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization;

namespace TashanStone
{
    [DataContract] internal sealed class Skin
    {
        [DataMember] public string id;
        [DataMember(Name="short")] public string caption;
        [DataMember] public string name;
        [DataMember] public string label;
        [DataMember] public string color;
        [DataMember] public string pose_prefix;
    }

    [DataContract] internal sealed class Thresholds
    {
        [DataMember] public int quota_pct;
        [DataMember] public int idle_seconds;
        [DataMember] public int collab_members;
        [DataMember] public int collab_period_minutes;
        [DataMember] public int cache_ratio;
    }

    [DataContract] internal sealed class Manifest
    {
        [DataMember] public int version;
        [DataMember] public string product;
        [DataMember] public string default_name;
        [DataMember] public int nickname_limit;
        [DataMember] public int refresh_seconds;
        [DataMember] public Skin[] skins;
        [DataMember] public Thresholds thresholds;
        [DataMember] public Dictionary<string,string> poses;
        [DataMember] public Dictionary<string,string> motion;
        [DataMember] public Dictionary<string,int> frame_counts;
        [DataMember] public Dictionary<string,int> frame_delays;

        // Embedded from pet/manifest.json at build time so the portable exe is standalone.
        public static readonly Manifest Current = Load();
        static Manifest Load()
        {
            using (var source=typeof(Manifest).Assembly.GetManifestResourceStream("manifest.json"))
            using (var buffer=new MemoryStream()) {
                source.CopyTo(buffer);
                var m=Cloud.Read<Manifest>(buffer.ToArray());
                if (m.version!=1 || m.skins.Length<7 || m.skins[0].id!="auto" ||
                    m.thresholds.collab_period_minutes<=0 || m.refresh_seconds<1 ||
                    m.nickname_limit<1 || String.IsNullOrWhiteSpace(m.default_name))
                    throw new InvalidDataException("Invalid pet manifest");
                return m;
            }
        }
        public string Pose(Snapshot data, int minute)
        {
            var member = data==null ? null : data.member;
            if (member==null) return "thinking";
            if (data.quota!=null && data.quota.five_hour_remaining_pct<thresholds.quota_pct) return "sweat";
            if (member.last_seen_sec_ago>thresholds.idle_seconds) return "sleep";
            if (data.team!=null && data.team.active_members_20m>=thresholds.collab_members &&
                minute%thresholds.collab_period_minutes==0) return "collab";
            if (member.today_cache>Math.Max(member.today_input,1)*(double)thresholds.cache_ratio) return "reading";
            return member.today_calls>0 ? "working" : "thinking";
        }
    }
}
