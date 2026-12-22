using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.Serialization;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;

namespace TashanStone
{
    // The owner reads a delegated view. Never request or store an agent token.
    [DataContract] internal sealed class CitizenMailbox
    {
        [DataContract] internal sealed class Contact
        {
            [DataMember] public string account_id, name, kind, yu_number, owner_type, owner_id, owner_yu_number;
            public override string ToString() { return yu_number+"  ·  "+name; }
        }
        [DataContract] internal sealed class View
        {
            [DataMember] public string citizen_id, yu_number, owner_type;
        }
        [DataMember] public bool ok;
        [DataMember] public int unread_count;
        [DataMember] public string my_account_id, my_yu_number;
        [DataMember] public View viewing_as_citizen;
        [DataMember] public Contact[] members;
        [DataMember] public Message[] messages;

        static bool Personal(Contact c,string owner,string number)
        {
            return c!=null && c.kind=="agent" && c.owner_type=="human" && c.owner_id==owner &&
                c.owner_yu_number==number && Regex.IsMatch(c.yu_number??"", @"\A[0-9]{7}\z") &&
                c.yu_number.StartsWith(number,StringComparison.Ordinal) && c.account_id=="ai_"+c.yu_number;
        }

        internal Contact[] Owned(string owner)
        {
            if (!ok || viewing_as_citizen!=null || String.IsNullOrEmpty(owner) || my_account_id!=owner ||
                !Regex.IsMatch(my_yu_number??"", @"\A[0-9]{5}\z") || members==null)
                throw new InvalidDataException();
            return members.Where(c=>Personal(c,owner,my_yu_number)).OrderBy(c=>c.yu_number).ToArray();
        }

        internal Inbox Preview(string owner,Contact chosen)
        {
            var v=viewing_as_citizen;
            if (!ok || v==null || chosen==null || v.owner_type!="human" || my_account_id!=chosen.account_id ||
                v.citizen_id!=my_account_id || v.yu_number!=my_yu_number || my_yu_number!=chosen.yu_number ||
                members==null || messages==null || unread_count<0 || messages.Length!=Math.Min(1,unread_count))
                throw new InvalidDataException();
            var self=members.SingleOrDefault(c=>c.account_id==my_account_id);
            var human=members.SingleOrDefault(c=>c.account_id==owner);
            var m=messages.FirstOrDefault();
            if (human==null || human.kind!="human" || human.yu_number!=chosen.owner_yu_number ||
                !Personal(self,owner,human.yu_number) || (m!=null && (m.to_account_id!=my_account_id || String.IsNullOrEmpty(m.id))) ||
                (m==null && unread_count>0)) throw new InvalidDataException();
            return new Inbox { unread_count=unread_count,latest=m };
        }

        internal static CitizenMailbox Fetch(Connection c,string citizen=null)
        {
            if (c.Site!=Connection.Official || !c.Online ||
                (citizen!=null && !Regex.IsMatch(citizen,@"\Aai_[0-9]{7}\z"))) throw new InvalidDataException();
            string suffix=citizen==null ? "" : "&as_citizen="+citizen;
            var req=(HttpWebRequest)WebRequest.Create(c.Site+"api/messages?box=inbox&limit=1&unread=1"+suffix);
            req.AllowAutoRedirect=false;
            req.Timeout=req.ReadWriteTimeout=8000;
            req.UserAgent=Catalog.UserAgent;
            req.Accept="application/json";
            req.Headers[HttpRequestHeader.Authorization]="Bearer "+c.Token;
            req.Headers[HttpRequestHeader.CacheControl]="no-store";
            using (var res=(HttpWebResponse)req.GetResponse())
            using (var stream=res.GetResponseStream()) {
                if (res.StatusCode!=HttpStatusCode.OK || !res.ContentType.StartsWith("application/json",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                return Cloud.Read<CitizenMailbox>(Cloud.Bounded(stream,2*1024*1024));
            }
        }

        internal static bool IsDriveFile(string url)
        {
            return url!=null && Regex.IsMatch(url,@"\Ahttps://[a-zA-Z0-9-]{1,63}\.feishu\.cn/file/[a-zA-Z0-9]{12,128}\z");
        }
    }

    internal sealed partial class Pet
    {
        int citizenRevision;
        string citizenOwner;
        bool listingCitizens;

        void BindCitizens()
        {
            var card=Find<Expander>("CitizenCard");
            card.Expanded+=delegate { RefreshCitizen(); };
            card.Collapsed+=delegate { ClearCitizens(); };
            Find<ComboBox>("CitizenChoice").SelectionChanged+=delegate { if (!listingCitizens) RefreshCitizen(); };
            Find<Button>("DriveFile").Click+=delegate {
                if (letter==null || !CitizenMailbox.IsDriveFile(letter.ref_url)) return;
                try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(letter.ref_url) { UseShellExecute=true }); }
                catch { Text("Footer","请复制原文后用浏览器打开飞书链接"); }
            };
        }

        void ClearCitizens()
        {
            citizenRevision++;
            listingCitizens=true;
            try { Find<ComboBox>("CitizenChoice").ItemsSource=null; }
            finally { listingCitizens=false; }
            ShowCitizen(null,"");
        }

        internal void ShowCitizen(Inbox page,string state)
        {
            // Keep the personal copy/read buttons bound to the original letter.
            var m=page==null ? null : page.latest;
            Text("CitizenStatus",page==null ? state : page.unread_count+" 封未读  ·  只读预览");
            Text("CitizenText",m==null ? "" : m.Sender+"  ·  "+m.title+"\n"+m.body);
            Find<ScrollViewer>("CitizenScroll").Visibility=m==null ? Visibility.Collapsed : Visibility.Visible;
        }

        void SetCitizenOwner(string who)
        {
            var card=Find<Expander>("CitizenCard");
            if (who!=citizenOwner) {
                citizenOwner=who;
                card.IsExpanded=false;
                ClearCitizens();
            }
            card.Visibility=String.IsNullOrEmpty(who) ? Visibility.Collapsed : Visibility.Visible;
            if (card.IsExpanded) RefreshCitizen();
        }

        async void RefreshCitizen()
        {
            var card=Find<Expander>("CitizenCard");
            if (!card.IsExpanded || closing || String.IsNullOrEmpty(citizenOwner)) return;
            int ticket=++citizenRevision;
            var session=connection;
            string owner=citizenOwner;
            var picker=Find<ComboBox>("CitizenChoice");
            try {
                if (picker.ItemsSource==null) {
                    ShowCitizen(null,"正在核对我的 AI…");
                    var options=await Task.Run(()=>CitizenMailbox.Fetch(session).Owned(owner));
                    if (closing || ticket!=citizenRevision) return;
                    listingCitizens=true;
                    try {
                        picker.ItemsSource=options;
                        if (options.Length==1) picker.SelectedIndex=0;
                    } finally { listingCitizens=false; }
                }
                var chosen=picker.SelectedItem as CitizenMailbox.Contact;
                if (chosen==null) {
                    ShowCitizen(null,picker.Items.Count==0 ? "暂无个人 AI" : "按七位玉号选择收件箱");
                    return;
                }
                ShowCitizen(null,"正在读取未读传书…");
                var page=await Task.Run(()=>CitizenMailbox.Fetch(session,chosen.account_id).Preview(owner,chosen));
                if (!closing && ticket==citizenRevision) ShowCitizen(page,null);
            } catch (Exception) {
                if (closing || ticket!=citizenRevision) return;
                ClearCitizens();
                ShowCitizen(null,"暂时无法核实信箱，请刷新");
            }
        }
    }
}
