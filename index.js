const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Partials, PermissionsBitField, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  UserSelectMenuBuilder, ChannelSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  AttachmentBuilder, ChannelType
} = require('discord.js');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
// Bundle explicit fonts; do not depend on whatever fonts the hosting image happens to have.
try {
 GlobalFonts.registerFromPath(path.join(__dirname,'YovnArabic-Regular.ttf'),'YovnArabic');
 GlobalFonts.registerFromPath(path.join(__dirname,'YovnArabic-Bold.ttf'),'YovnArabic');
 GlobalFonts.registerFromPath(path.join(__dirname,'YovnLatin.ttf'),'YovnLatin');
} catch(e) { console.error('Rank font registration failed:',e); }

const TOKEN = process.env.DISCORD_TOKEN || process.env.TOKEN;
if (!TOKEN) { console.error('Missing DISCORD_TOKEN environment variable. Add DISCORD_TOKEN in your hosting panel.'); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const DB_FILE = path.join(__dirname, 'data.json');
const defaults = { users:{}, welcome:{}, rank:{}, warnings:{}, punishments:{}, privateRoles:{}, zajel:{blocked:{},pending:{},closed:{}}, settings:{prefix:cfg.prefix}, logs:{}, mutedText:{}, prison:{}, roleRestrictions:{}, voiceMutes:{}, chatCooldown:{}, voiceSessions:{}, antiRaid:{joins:[]}, messageCache:{} };
let db = loadDB();
db.welcome ??= {};db.rank ??= {};db.zajel ??= {blocked:{},pending:{},closed:{}};db.zajel.blocked ??= {};db.zajel.pending ??= {};db.zajel.closed ??= {};
function loadDB(){ try{return {...structuredClone(defaults),...JSON.parse(fs.readFileSync(DB_FILE,'utf8'))};}catch{return structuredClone(defaults);} }
function saveDB(){ fs.writeFileSync(DB_FILE, JSON.stringify(db,null,2)); }
const client = new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent,GatewayIntentBits.GuildVoiceStates,GatewayIntentBits.GuildModeration,GatewayIntentBits.GuildInvites],partials:[Partials.Message,Partials.Channel,Partials.GuildMember]});
const PURPLE = Number.parseInt(cfg.colors?.embed || '8628FF',16);
const embed = (title, description='') => new EmbedBuilder().setColor(PURPLE).setTitle(title).setDescription(description).setTimestamp();
const hasAnyRole = (m, ids=cfg.staffRoles) => m && ids.some(id=>m.roles.cache.has(id));
const isAdmin = m => !!m && (m.id===m.guild?.ownerId || (cfg.adminRoleIds||[]).some(id=>m.roles.cache.has(id))); // Only the server owner and configured Administrator role are privileged.
const canMod = m => isAdmin(m) || hasAnyRole(m);
const canVoiceMute = m => isAdmin(m) || hasAnyRole(m,cfg.voiceMuteRoles);
// Staff roles may moderate ordinary members only. Administrators retain their separate authority.
function canPunishTarget(actor,target){
 if(!actor||!target||target.user?.bot||target.id===target.guild?.ownerId)return false;
 if(isAdmin(actor))return true;
 if(!hasAnyRole(actor,cfg.staffRoles))return false;
 const protectedRoleIds=[...(cfg.staffRoles||[]),...(cfg.adminRoleIds||[])];
 if(target.roles.cache.some(r=>protectedRoleIds.includes(r.id)))return false;
 return target.roles.highest.position < actor.roles.highest.position;
}
const canUseMemberRoleCommands = m => isAdmin(m) || hasAnyRole(m,cfg.staffRoles);
const canPrivateRole = m => !!m && m.roles.cache.has(cfg.privateRoleCreatorRoleId);
const clean = s => String(s||'').replace(/@everyone|@here/g,'@\u200b$&').slice(0,1900);
const durationMs = input => { const re=/(\d+)\s*(s|sec|m|min|h|d|w|mo|y)/gi; let m,total=0,matched=''; while((m=re.exec(String(input)))!==null){matched+=m[0];const n=+m[1],u=m[2].toLowerCase();total+=n*({s:1000,sec:1000,m:60000,min:60000,h:3600000,d:86400000,w:604800000,mo:2592000000,y:31536000000}[u]||0);} return matched.replace(/\s/g,'').toLowerCase()===String(input).replace(/\s/g,'').toLowerCase() && total>0 ? total : 0; };
const fmt = ms => {let s=Math.max(0,Math.floor(ms/1000));const d=Math.floor(s/86400);s%=86400;const h=Math.floor(s/3600);s%=3600;const m=Math.floor(s/60);s%=60;return `${d?d+'d ':''}${h?h+'h ':''}${m?m+'m ':''}${s}s`;};
function reactOK(msg){return msg.react('✅').catch(()=>{});}
function parseTarget(msg,arg){return msg.mentions.members.first() || msg.guild.members.cache.get(String(arg||'').replace(/[<@!>]/g,'')) || null;}
const LOG_CHANNELS = { moderation:'logs-moderation', members:'logs-members', messages:'logs-messages', voice:'logs-voice', roles:'logs-roles', channels:'logs-channels', system:'system-logs' };
function detectLogCategory(title=''){
 const t=String(title).toLowerCase();
 if(/message|رسالة|مسح|حذف رسالة|تعديل رسالة/.test(t))return 'messages';
 if(/voice|صوت|server mute|سيرفر ميوت/.test(t))return 'voice';
 if(/role|رتبة|رول/.test(t))return 'roles';
 if(/channel|روم/.test(t))return 'channels';
 if(/ban|kick|timeout|mute|prison|anti.?link|فلتر|تحذير|عقوبة|مخالفة|باند|طرد|سجن|كتم/.test(t))return 'moderation';
 if(/member|welcome|anti-raid|raid|انضمام|عضو/.test(t))return 'members';
 return 'system';
}
async function getLogChannel(guild, category='system'){
 const names={...LOG_CHANNELS,...(cfg.logChannels||{})};
 const channelName=names[category]||names.system;
 let ch=guild.channels.cache.find(c=>c.name===channelName && c.type===ChannelType.GuildText);
 if(ch)return ch;
 let cat=guild.channels.cache.find(c=>c.name===(cfg.logCategoryName||'YOVN LOGS') && c.type===ChannelType.GuildCategory);
 if(!cat)cat=await guild.channels.create({name:cfg.logCategoryName||'YOVN LOGS',type:ChannelType.GuildCategory,permissionOverwrites:[{id:guild.roles.everyone.id,deny:[PermissionsBitField.Flags.ViewChannel]},...(cfg.staffRoles||[]).map(id=>({id,allow:[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.ReadMessageHistory]}))]}).catch(err=>{console.error('Log category creation failed:',err);return null;});
 return guild.channels.create({name:channelName,type:ChannelType.GuildText,parent:cat?.id}).catch(err=>{console.error(`Log channel creation failed (${channelName}):`,err);return null;});
}
async function ensureLogChannels(guild){for(const category of Object.keys(LOG_CHANNELS))await getLogChannel(guild,category);}
async function log(guild,title,desc,category=detectLogCategory(title)){const ch=await getLogChannel(guild,category);if(ch)await ch.send({embeds:[embed(title,desc)]}).catch(err=>console.error('Log send failed:',err));}
async function logAction(guild,title,{member,actor,reason='Not specified',duration,extra=[]}={}){
 const ch=await getLogChannel(guild,detectLogCategory(title));if(!ch)return;
 const e=new EmbedBuilder().setColor(PURPLE).setTitle(title).addFields(
  {name:'Member',value:member?.user?`${member} (${member.user.tag})`:member?.tag?`${member} (${member.tag})`:String(member||'Unknown'),inline:false},
  {name:'By',value:actor?.user?`${actor} (${actor.user.tag})`:actor?.tag?`${actor} (${actor.tag})`:String(actor||'Unknown'),inline:false},
  {name:'Time',value:`<t:${Math.floor(Date.now()/1000)}:F>`,inline:false},
  {name:'Reason',value:clean(reason)||'Not specified',inline:false},
  ...(duration?[{name:'Duration',value:String(duration),inline:true}]:[]),
  ...extra.map(([name,value])=>({name,value:String(value||'Unknown').slice(0,1024),inline:false}))
 ).setTimestamp();
 await ch.send({embeds:[e]}).catch(()=>{});
}
function setTimeoutSafe(fn,ms){const t=setTimeout(fn,Math.min(ms,2147480000));t.unref?.();return t;}
function scheduleAt(fn,end){const delay=end-Date.now();if(delay<=0)return fn();return setTimeoutSafe(()=>scheduleAt(fn,end),delay);}
async function getRoleById(guild,id,label){const role=await guild.roles.fetch(id).catch(()=>null);if(!role)throw new Error(`لم أجد رتبة ${label} بالآيدي ${id}.`);return role;}
async function restoreRoleRestriction(guild,memberId,type,automatic=true){
 const record=db.roleRestrictions?.[memberId];if(!record?.active?.[type])return;
 delete record.active[type];
 const member=await guild.members.fetch(memberId).catch(()=>null);
 if(member){
  const remaining=Object.values(record.active);
  if(remaining.length){const ids=remaining.map(x=>x.roleId).filter(id=>guild.roles.cache.has(id));await member.roles.set(ids,`Yovn: remaining active role restriction`).catch(e=>console.error('Restriction update failed:',e));}
  else {const ids=(record.originalRoles||[]).filter(id=>guild.roles.cache.has(id));await member.roles.set(ids,'Yovn: restore roles after restriction').catch(e=>console.error('Role restore failed:',e));delete db.roleRestrictions[memberId];}
  if(automatic)await logAction(guild,type==='prison'?'He is release a prisoner ➖':'He is remove a mute chat 🤐',{member,actor:'Yovn System',reason:'Punishment duration ended'});
 }
 saveDB();
}
async function applyRoleRestriction(guild,member,type,reason,ms,actor){
 const roleId=type==='prison'?(cfg.prisonRoleId||'1576370633606959346'):(cfg.textMuteRoleId||'1565052914391851109');
 const role=await getRoleById(guild,roleId,type==='prison'?'Prison':'Muted');
 if(!db.roleRestrictions)db.roleRestrictions={};
 let record=db.roleRestrictions[member.id];
 if(!record){record={originalRoles:member.roles.cache.filter(r=>r.id!==guild.id&&!r.managed).map(r=>r.id),active:{}};db.roleRestrictions[member.id]=record;}
 const end=Date.now()+ms;
 record.active[type]={roleId:role.id,end,reason,actorId:actor.id};
 await member.roles.set([...new Set(Object.values(record.active).map(x=>x.roleId))],reason);
 db.punishments[member.id]??=[];db.punishments[member.id].push({type,reason,end,actor:actor.id,created:Date.now()});saveDB();
 await logAction(guild,type==='prison'?'He is take a prison ➖':'He is take a mute chat 🤐',{member,actor,reason,duration:fmt(ms)});
 scheduleAt(()=>{if(db.roleRestrictions?.[member.id]?.active?.[type]?.end===end)restoreRoleRestriction(guild,member.id,type,true);},end);
}
async function applyPunishment(guild,member,type,reason,ms,actor){
 if(type==='prison'||type==='text mute')return applyRoleRestriction(guild,member,type==='prison'?'prison':'text',reason,ms,actor);
 const end=Date.now()+ms;db.punishments[member.id]??=[];db.punishments[member.id].push({type,reason,end,actor:actor.id,created:Date.now()});saveDB();
 if(type==='voice mute'){
  await member.voice.setMute(true,reason);
  db.voiceMutes[member.id]={end,reason,actorId:actor.id};saveDB();
  await logAction(guild,'He is take a server mute 🤐',{member,actor,reason,duration:fmt(ms)});
  scheduleAt(async()=>{if(db.voiceMutes?.[member.id]?.end!==end)return;const m=await guild.members.fetch(member.id).catch(()=>null);if(m)await m.voice.setMute(false,'Server mute duration ended').catch(()=>{});delete db.voiceMutes[member.id];saveDB();if(m)await logAction(guild,'He is remove a server mute',{member:m,actor:'Yovn System',reason:'Mute duration ended'});},end);
 } else if(type==='timeout'){
  await member.timeout(Math.min(ms,28*86400000),reason);
  await logAction(guild,'He is take timeout 🕓',{member,actor,reason,duration:fmt(ms)});
 }
}
const punishmentOptions={voice:[['قذف','45m'],['التشفير','10m'],['نشر','5d'],['السب أو الشتم','25m']],text:[['سب أو شتم','30m'],['قذف','3h'],['تشفير','15m'],['إزعاج الشات','20m'],['تكرار الرسائل','10m'],['نشر مخالف','1d']],prison:[['تخريب السيرفر','7d'],['قذف','3d'],['نشر متكرر','1d'],['إساءة للإدارة','2d'],['مخالفة القوانين','12h'],['تكرار المخالفات','5d']]};
async function startPunishMenu(msg,type,target,reason){const opts=punishmentOptions[type];const menu=new StringSelectMenuBuilder().setCustomId(`punish:${type}:${target.id}:${msg.author.id}:${encodeURIComponent(reason||'مخالفة')}`).setPlaceholder('اختر نوع المخالفة والمدة').addOptions(opts.map((o,i)=>({label:o[0],description:o[1],value:String(i)})));await msg.reply({embeds:[embed('اختيار العقوبة',`العضو: ${target}\nاختر سبب المخالفة والمدة لتنفيذ العقوبة.`)],components:[new ActionRowBuilder().addComponents(menu)]});}
async function createRankCard(member,u){
 const s=db.rank?.[member.guild.id]||{};
 const W=1280,H=400,c=createCanvas(W,H),x=c.getContext('2d');
 const rr=(ctx,px,py,pw,ph,r)=>{ctx.beginPath();ctx.roundRect(px,py,pw,ph,r);};
 const bg=x.createLinearGradient(0,0,W,H);bg.addColorStop(0,s.bg1||'#26394A');bg.addColorStop(1,s.bg2||'#1F3040');
 x.fillStyle=bg;x.fillRect(0,0,W,H);
 x.fillStyle='rgba(8,18,29,.22)';rr(x,18,18,W-36,H-36,12);x.fill();
 x.fillStyle='rgba(255,255,255,.035)';
 x.beginPath();x.moveTo(650,18);x.lineTo(960,18);x.lineTo(700,382);x.lineTo(430,382);x.closePath();x.fill();
 x.beginPath();x.moveTo(1030,18);x.lineTo(1255,18);x.lineTo(1255,185);x.lineTo(900,382);x.closePath();x.fill();
 const accent=s.accent||'#7B59C8';
 const ax=Number(s.avatarX??205),ay=Number(s.avatarY??200),as=Math.max(80,Math.min(260,Number(s.avatarSize??270))),ar=as/2;
 const avatarUrl=member.user.displayAvatarURL({extension:'png',forceStatic:true,size:512});
 try{const response=await fetch(avatarUrl);if(!response.ok)throw new Error(`Avatar HTTP ${response.status}`);const avatar=await loadImage(Buffer.from(await response.arrayBuffer()));x.save();x.beginPath();x.arc(ax,ay,ar,0,Math.PI*2);x.clip();const scale=Math.max(as/avatar.width,as/avatar.height);x.drawImage(avatar,ax-avatar.width*scale/2,ay-avatar.height*scale/2,avatar.width*scale,avatar.height*scale);x.restore();}
 catch(err){console.error('Rank avatar load failed:',err);x.fillStyle='#34495e';x.beginPath();x.arc(ax,ay,ar,0,Math.PI*2);x.fill();x.fillStyle='#fff';x.font='bold 76px YovnArabic, YovnLatin, sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText((member.user.username||'?')[0].toUpperCase(),ax,ay);}
 x.strokeStyle=accent;x.lineWidth=5;x.beginPath();x.arc(ax,ay,ar+3,0,Math.PI*2);x.stroke();
 const nameX=Number(s.nameX??400),nameY=Number(s.nameY??112),userX=Number(s.userX??400),userY=Number(s.userY??158);
 const displayName=String(member.displayName||member.user.globalName||member.user.username||'Member');
 x.textAlign='left';x.textBaseline='alphabetic';let nameSize=Math.max(20,Math.min(72,Number(s.nameSize??48)));x.font=`bold ${nameSize}px YovnArabic, YovnLatin, sans-serif`;
 while(x.measureText(displayName).width>690&&nameSize>24){nameSize-=2;x.font=`bold ${nameSize}px YovnArabic, YovnLatin, sans-serif`;}
 x.fillStyle='#F7FAFC';x.fillText(displayName,nameX,nameY);
 x.font=`${Math.max(16,Math.min(42,Number(s.userSize??28)))}px YovnArabic, YovnLatin, sans-serif`;x.fillStyle='#C8D7E5';x.fillText('@'+String(member.user.username||'unknown'),userX,userY);
 // Use the actual Yovn logo artwork cropped from the user's reference image.
 try {
  const logo=await loadImage(path.join(__dirname,'rank-logo.png'));
  x.save();x.beginPath();x.arc(1170,82,48,0,Math.PI*2);x.clip();x.drawImage(logo,1122,34,96,96);x.restore();
 } catch(logoError) {
  console.error('Yovn logo load failed:',logoError);
  x.fillStyle='#fff';x.font='bold 25px YovnLatin, sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText('Yovn',1170,82);
 }
 const chat=u.chat||{xp:0,level:0},voice={...(u.voice||{xp:0,level:0})};
 const voiceStarted=db.voiceSessions?.[member.id];if(voiceStarted){voice.xp=(Number(voice.xp)||0)+Math.floor((Date.now()-voiceStarted)/60000)*Number(cfg.xp.voicePerMinute||0);voice.level=Math.floor(Math.sqrt(voice.xp/100));}
 const xpOf=o=>Math.max(0,Number(o?.xp)||0),levelOf=o=>Math.max(0,Number.isFinite(Number(o?.level))?Number(o.level):Math.floor(Math.sqrt(xpOf(o)/100)));
 const rankFor=key=>{const entries=Object.entries(db.users||{}).sort((a,b)=>xpOf(b[1]?.[key])-xpOf(a[1]?.[key]));const index=entries.findIndex(([id])=>id===member.id);return index<0?entries.length+1:index+1;};
 const drawTrack=(y,color,obj,key)=>{const xp=xpOf(obj),level=levelOf(obj),lower=level*level*100,next=(level+1)*(level+1)*100,current=Math.max(0,xp-lower),needed=Math.max(100,next-lower),pct=Math.max(0,Math.min(1,current/needed));
  // No Text/Voice heading: keep LVL, XP total, progress and rank visible as requested.
  x.textAlign='left';x.textBaseline='alphabetic';
  x.font='bold 24px YovnArabic, YovnLatin, sans-serif';x.fillStyle=color;x.fillText(`LVL ${level}`,400,y-12);
  x.font='20px YovnArabic, YovnLatin, sans-serif';x.fillStyle='#D5DEE7';x.textAlign='right';x.fillText(`Total: ${xp.toLocaleString('en-US')} XP`,1190,y-28);
  x.fillStyle='rgba(12,20,29,.38)';rr(x,400,y,790,38,19);x.fill();if(pct>0){x.fillStyle=color;rr(x,400,y,Math.max(12,790*pct),38,19);x.fill();}
  x.font='bold 20px YovnArabic, YovnLatin, sans-serif';x.fillStyle='#FFFFFF';x.textAlign='center';x.textBaseline='middle';x.fillText(`${current.toLocaleString('en-US')} / ${needed.toLocaleString('en-US')}`,795,y+19);
  x.textAlign='left';x.textBaseline='alphabetic';x.font='16px YovnArabic, YovnLatin, sans-serif';x.fillStyle='rgba(230,237,244,.75)';x.fillText(`RANK #${rankFor(key)}`,400,y+58);
 };
 drawTrack(205,'#58B5E8',chat,'chat');drawTrack(320,'#F08B45',voice,'voice');
 return c.toBuffer('image/png');
}
async function sendPrivateRoleAnnouncement(guild,role,data){const ch=guild.channels.cache.get(cfg.privateRoleAnnouncementChannelId);if(!ch)return;const e=new EmbedBuilder().setColor(role.color||PURPLE).setTitle('💎 Private Role').setDescription(`**Role:** <@&${role.id}>\n**Role ID:** ${role.id}\n**Owner(s):** <@${data.ownerId}>\n**Point:** ${data.price||'-'}\n**Role Color:** #${role.hexColor}\n**Created:** <t:${Math.floor(data.created/1000)}:F>\n**Expires:** <t:${Math.floor(data.expires/1000)}:F>\n**Duration:** ${data.duration}` ).setFooter({text:'Yovn | Private Roles'}).setTimestamp();if(data.iconURL)e.setThumbnail(data.iconURL);await ch.send({embeds:[e]}).catch(()=>{});}


const paletteHex=['#E83223','#DF7D2E','#CCCC41','#75FB4C','#0000C7','#2F0358','#8719CA','#B2296F','#5CC8CA','#F8D848','#97342F','#7F807F','#111111','#FEFEFE','#7F31D9','#6D9B9E','#C36E32','#EE855B','#6E93E5','#C93042'];
async function ensurePaletteRoles(guild){await guild.roles.fetch();const roles=[];for(let n=1;n<=20;n++){let role=guild.roles.cache.find(r=>r.name===`لون ${n}`);if(!role)role=await guild.roles.create({name:`لون ${n}`,color:paletteHex[n-1],reason:'Yovn color panel'});roles.push(role);}return roles;}
async function refreshColorPanel(guild){
 const channel=await guild.channels.fetch(cfg.colorPanelChannelId||'1575406241524752394').catch(()=>null);if(!channel?.isTextBased())return;
 const roles=await ensurePaletteRoles(guild);const oldId=db.settings.palettePanelMessageId;if(oldId){const old=await channel.messages.fetch(oldId).catch(()=>null);if(old)await old.delete().catch(()=>{});}
 const menu=new StringSelectMenuBuilder().setCustomId('colors:choose').setPlaceholder('اختر اللون الذي تريده').addOptions(roles.map((r,i)=>({label:`لون ${i+1}`,value:r.id,description:`اختيار اللون رقم ${i+1}`})));
 const palettePath=path.join(__dirname,'palette.png');const files=fs.existsSync(palettePath)?[new AttachmentBuilder(palettePath,{name:'palette.png'})]:[];
 const e=embed('🎨 ألوان Yovn','اختر لونك من القائمة المنسدلة. عند اختيار لون جديد سيتم سحب لونك السابق تلقائيًا.');if(files.length)e.setImage('attachment://palette.png');
 const sent=await channel.send({embeds:[e],components:[new ActionRowBuilder().addComponents(menu)],files});db.settings.palettePanelMessageId=sent.id;saveDB();
}

function rankPanelRows(owner){
 const b=(action,label,emoji='↔️',style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(`rankctl:${owner}:${action}`).setLabel(label).setEmoji(emoji).setStyle(style);
 return [
  new ActionRowBuilder().addComponents(b('avatar:left','الصورة يسار','⬅️'),b('avatar:right','الصورة يمين','➡️'),b('avatar:up','الصورة فوق','⬆️'),b('avatar:down','الصورة تحت','⬇️'),b('avatar:plus','تكبير الصورة','➕')),
  new ActionRowBuilder().addComponents(b('avatar:minus','تصغير الصورة','➖'),b('name:left','الاسم يسار','⬅️'),b('name:right','الاسم يمين','➡️'),b('name:up','الاسم فوق','⬆️'),b('name:down','الاسم تحت','⬇️')),
  new ActionRowBuilder().addComponents(b('name:plus','تكبير الاسم','🔠'),b('name:minus','تصغير الاسم','🔡'),b('user:left','اليوزر يسار','⬅️'),b('user:right','اليوزر يمين','➡️'),b('user:up','اليوزر فوق','⬆️')),
  new ActionRowBuilder().addComponents(b('user:down','اليوزر تحت','⬇️'),b('user:plus','تكبير اليوزر','🔠'),b('user:minus','تصغير اليوزر','🔡'),b('reset','إرجاع الافتراضي','♻️',ButtonStyle.Danger),b('preview','معاينة الرانك','👁️',ButtonStyle.Primary))
 ];
}
async function sendRankPanel(msg){
 if(!isAdmin(msg.member))return msg.reply('لوحة تحكم الرانك للإدارة فقط.');
 const owner=msg.author.id,s=db.rank?.[msg.guild.id]||{};
 const sel=new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`rankxpuser:${owner}`).setPlaceholder('اختر عضوًا لتعديل XP').setMinValues(1).setMaxValues(1));
 return msg.reply({embeds:[embed('🎚️ لوحة تحكم الرانك',`**الصورة:** X ${s.avatarX??205} • Y ${s.avatarY??200} • الحجم ${s.avatarSize??260}\n**الاسم:** X ${s.nameX??400} • Y ${s.nameY??112} • الحجم ${s.nameSize??48}\n**اليوزر:** X ${s.userX??400} • Y ${s.userY??158} • الحجم ${s.userSize??28}\n\nحرّك العناصر بالأزرار، وكل ضغطة تحرّك 10 بكسل. اختر عضوًا من القائمة لتعديل XP.`)],components:[...rankPanelRows(owner),sel]});
}
function welcomeLayoutRows(owner){
 const b=(action,label,emoji='↔️',style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(`welcome:move:${owner}:${action}`).setLabel(label).setEmoji(emoji).setStyle(style);
 return [
  new ActionRowBuilder().addComponents(b('avatar:left','الصورة يسار','⬅️'),b('avatar:right','الصورة يمين','➡️'),b('avatar:up','الصورة فوق','⬆️'),b('avatar:down','الصورة تحت','⬇️'),b('avatar:plus','تكبير الصورة','➕')),
  new ActionRowBuilder().addComponents(b('avatar:minus','تصغير الصورة','➖'),b('username:left','اليوزر يسار','⬅️'),b('username:right','اليوزر يمين','➡️'),b('username:up','اليوزر فوق','⬆️'),b('username:down','اليوزر تحت','⬇️')),
  new ActionRowBuilder().addComponents(b('username:plus','تكبير اليوزر','🔠'),b('username:minus','تصغير اليوزر','🔡'),b('reset','إرجاع الافتراضي','♻️',ButtonStyle.Danger),b('done','إغلاق','✅',ButtonStyle.Success))
 ];
}
async function updateWelcomeLayout(i,owner){
 const w=db.welcome[i.guildId]||{};const txt=`**صورة العضو:** X ${w.avatarX??220} • Y ${w.avatarY??250} • الحجم ${w.avatarSize??150}\n**اليوزر:** X ${w.usernameX??820} • Y ${w.usernameY??260} • الحجم ${w.usernameSize??52}\n\nكل ضغطة تحرّك العنصر 10 بكسل، وتقدر تعاين النتيجة من لوحة الترحيب.`;
 return i.update({embeds:[embed('تحريك عناصر الترحيب',txt)],components:welcomeLayoutRows(owner)});
}
async function roleWizard(msg){if(!canPrivateRole(msg.member))return false;const ask=async(q)=>{await msg.reply({embeds:[embed('💎 إنشاء رول خاص',q)]});const col=msg.channel.createMessageCollector({filter:m=>m.author.id===msg.author.id,time:120000,max:1});return new Promise(resolve=>col.on('collect',resolve));};const nameMsg=await ask('أرسل اسم الرتبة.');if(!nameMsg)return;const name=nameMsg.content.slice(0,90);const colorMsg=await ask('أرسل لون HEX مثل `#8628FF`.');if(!colorMsg)return;const hex=colorMsg.content.trim().replace('#','');if(!/^[0-9a-fA-F]{6}$/.test(hex))return msg.reply('لون HEX غير صحيح. أعد المحاولة من البداية.');const iconMsg=await ask('أرسل صورة أو رابط صورة للأيقونة، أو `-` للتخطي.');if(!iconMsg)return;let iconURL=null;if(iconMsg.attachments.size)iconURL=iconMsg.attachments.first().url;else if(/^https?:\/\//i.test(iconMsg.content))iconURL=iconMsg.content.trim();const durMsg=await ask('أرسل المدة مثل `1h` أو `14d` أو `99y`.');if(!durMsg)return;const ms=durationMs(durMsg.content);if(ms<60000||ms>99*31536000000)return msg.reply('المدة غير صحيحة.');const priceMsg=await ask('أرسل سعر الرول أو `-` إذا غير معروض للبيع.');if(!priceMsg)return;const price=priceMsg.content.trim()==='-'?'-':Math.max(5,Math.min(60,parseInt(priceMsg.content,10)||5));const ownerMsg=await ask('منشن مالك الرول أو أرسل آيديه.');if(!ownerMsg)return;const owner=parseTarget(ownerMsg,ownerMsg.content);if(!owner)return msg.reply('لم أستطع العثور على العضو.');const role=await msg.guild.roles.create({name,color:parseInt(hex,16),reason:`Private role by ${msg.author.tag}`}).catch(()=>null);if(!role)return msg.reply('تعذر إنشاء الرتبة. تأكد من صلاحيات البوت وترتيب رتبته.');if(iconURL){try{await role.setIcon(iconURL);}catch{await msg.reply('تم إنشاء الرتبة لكن تعذر تعيين الأيقونة؛ تأكد من دعم السيرفر لأيقونات الرتب وصيغة الصورة.');}}await owner.roles.add(role).catch(()=>{});const data={ownerId:owner.id,created:Date.now(),expires:Date.now()+ms,duration:durMsg.content,price,iconURL};db.privateRoles[role.id]=data;saveDB();await sendPrivateRoleAnnouncement(msg.guild,role,data);await log(msg.guild,'إنشاء رول خاص',`الرول: ${role}\nالأونر: ${owner}\nالمنشئ: ${msg.author}`);await msg.reply({embeds:[embed('تم إنشاء الرول 💜',`**${role.name}**\nالمالك: ${owner}\nالمدة: ${durMsg.content}`)]});reactOK(msg);return true;}
async function expirePrivateRoles(){for(const [id,d] of Object.entries(db.privateRoles)){const guild=client.guilds.cache.get(cfg.guildId);if(!guild)continue;const role=guild.roles.cache.get(id);if(!role){delete db.privateRoles[id];continue;}if(!d.expiredAt&&Date.now()>=d.expires){for(const m of role.members.values())await m.roles.remove(role).catch(()=>{});d.expiredAt=Date.now();saveDB();await log(guild,'انتهاء مدة رول خاص',`الرول: ${role.name}\nبدأت مهلة التجديد 24 ساعة.`);}else if(d.expiredAt&&Date.now()>=d.expiredAt+86400000){await role.delete('انتهت مهلة تجديد الرول الخاص').catch(()=>{});delete db.privateRoles[id];saveDB();await log(guild,'حذف رول خاص منتهي',`تم حذف الرول ${id} بعد انتهاء مهلة التجديد.`);}}}
async function roleControl(msg){const owned=Object.entries(db.privateRoles).filter(([id,d])=>d.ownerId===msg.author.id && msg.guild.roles.cache.has(id));if(!owned.length)return;const menu=new StringSelectMenuBuilder().setCustomId(`myrolepick:${msg.author.id}`).setPlaceholder('اختر الرتبة الخاصة').addOptions(owned.slice(0,25).map(([id])=>({label:msg.guild.roles.cache.get(id).name.slice(0,100),value:id})));await msg.reply({embeds:[embed('💎 رولاتك الخاصة','اختر الرتبة التي تريد إدارتها.')],components:[new ActionRowBuilder().addComponents(menu)]});}
async function privateRolePanel(interaction,roleId){const role=interaction.guild.roles.cache.get(roleId),d=db.privateRoles[roleId];if(!role||!d||d.ownerId!==interaction.user.id)return;const menu=new StringSelectMenuBuilder().setCustomId(`myroleaction:${roleId}:${interaction.user.id}`).setPlaceholder('إدارة الرتبة').addOptions([{label:'تغيير الاسم',value:'name'},{label:'تغيير الأيقونة',value:'icon'},{label:'تغيير اللون',value:'color'},{label:'إعطاء الرتبة لعضو',value:'give'},{label:'سحب الرتبة من عضو',value:'take'},{label:'عرض الحاملين',value:'holders'},{label:'تغيير السعر',value:'price'},{label:'تغيير الأونر',value:'owner'},{label:'معلومات الرتبة',value:'info'}]);const e=embed('💎 إدارة الرتبة',`**${role.name}**\nاللون: #${role.hexColor}\nالمدة المتبقية: ${d.expiredAt?'بانتظار التجديد خلال 24 ساعة':fmt(d.expires-Date.now())}\nالسعر: ${d.price}`);await interaction.reply({embeds:[e],components:[new ActionRowBuilder().addComponents(menu)],ephemeral:true});}
async function openModal(interaction,id,title,label){const modal=new ModalBuilder().setCustomId(id).setTitle(title);modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('value').setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)));await interaction.showModal(modal);}
client.on('ready',async()=>{
 console.log(`Logged in as ${client.user.tag}`);setInterval(expirePrivateRoles,30000);setInterval(saveDB,30000);
 const g=client.guilds.cache.get(cfg.guildId);if(!g)return;await ensureLogChannels(g);await refreshColorPanel(g).catch(e=>console.error('Color panel:',e));
 setInterval(()=>refreshColorPanel(g).catch(e=>console.error('Color panel:',e)),600000);
 for(const [memberId,record] of Object.entries(db.roleRestrictions||{}))for(const [type,active] of Object.entries(record.active||{}))scheduleAt(()=>restoreRoleRestriction(g,memberId,type,true),active.end);
 for(const [memberId,active] of Object.entries(db.voiceMutes||{}))scheduleAt(async()=>{if(db.voiceMutes?.[memberId]?.end!==active.end)return;const m=await g.members.fetch(memberId).catch(()=>null);if(m)await m.voice.setMute(false,'Server mute duration ended').catch(()=>{});delete db.voiceMutes[memberId];saveDB();if(m)await logAction(g,'He is remove a server mute',{member:m,actor:'Yovn System',reason:'Mute duration ended'});},active.end);
});
client.on('messageCreate',async msg=>{if(!msg.guild||msg.author.bot)return;const content=msg.content||'';const prefix=db.settings.prefix||'!';const raw=content.startsWith(prefix)?content.slice(prefix.length).trim():content.trim();const parts=raw.split(/\s+/);const cmd=(parts.shift()||'').toLowerCase();const args=parts;const argText=args.join(' ');const isPrefixed=content.startsWith(prefix);
 // Anti-link: allow GIF providers/direct GIF files and Discord channel links.
 const isAllowedGifUrl = (value) => {
  try {
   const parsed = new URL(value);
   const host = parsed.hostname.toLowerCase();
   const path = decodeURIComponent(parsed.pathname).toLowerCase();
   return /\.gif$/i.test(path) ||
    (/(^|\.)tenor\.com$|(^|\.)giphy\.com$/i.test(host)) ||
    ((/(^|\.)discordapp\.com$|(^|\.)discordapp\.net$/i.test(host)) && /\.(gif)(\.|$)/i.test(path));
  } catch { return false; }
 };
 const isAllowedDiscordChannelUrl = (value) => {
  try {
   const parsed = new URL(value);
   return ['discord.com','www.discord.com','discordapp.com','www.discordapp.com'].includes(parsed.hostname.toLowerCase()) &&
    /^\/channels\/\d{17,20}\/\d{17,20}(?:\/\d{17,20})?\/?$/i.test(parsed.pathname);
  } catch { return false; }
 };
 if(msg.channel.id!==cfg.contentCreatorChannelId){
  const urls=[...content.matchAll(/https?:\/\/[^\s<>]+/gi)].map(x=>x[0].replace(/[),.!؟]+$/g,''));
  const bad=urls.filter(u=>!(cfg.antiLinkAllowGif&&isAllowedGifUrl(u))&&!isAllowedDiscordChannelUrl(u));
  if(bad.length){await msg.delete().catch(()=>{});await log(msg.guild,'Anti Link',`العضو: ${msg.author}\nالروم: ${msg.channel}\nتم حذف رابط مخالف.`);return;}
 }
 // Censorship filter (basic normalization; customize words in blocked-words.json).
 const blocked=JSON.parse(fs.existsSync('blocked-words.json')?fs.readFileSync('blocked-words.json','utf8'):'[]');const norm=content.toLowerCase().replace(/[\s._*\-ـ]/g,'').replace(/[0]/g,'o').replace(/[3]/g,'e').replace(/[4]/g,'a').replace(/[1]/g,'i');if(blocked.some(w=>norm.includes(String(w).toLowerCase().replace(/[\s._*\-ـ]/g,'')))){await msg.delete().catch(()=>{});await log(msg.guild,'فلتر الإساءة',`العضو: ${msg.author}\nالروم: ${msg.channel}\nتم حذف رسالة مخالفة.`);return;}
 // Chat XP
 const u=db.users[msg.author.id]??={chat:{xp:0,level:0},voice:{xp:0,level:0}};const last=db.chatCooldown[msg.author.id]||0;if(Date.now()-last>=cfg.xp.chatCooldownSeconds*1000){u.chat.xp+=Math.floor(Math.random()*(cfg.xp.chatMax-cfg.xp.chatMin+1))+cfg.xp.chatMin;u.chat.level=Math.floor(Math.sqrt(u.chat.xp/100));db.chatCooldown[msg.author.id]=Date.now();saveDB();}
 const member=msg.member;let success=false;
 if(['pablo'].includes(cmd)){
  if(!isAdmin(member))return;
  try{
   await msg.guild.roles.fetch();
   const botMember=msg.guild.members.me || await msg.guild.members.fetchMe();
   if(!botMember.permissions.has('ManageRoles'))throw new Error('البوت يحتاج صلاحية Manage Roles.');
   const palette=[
    '#E83223','#DF7D2E','#CCCC41','#75FB4C','#0000C7',
    '#2F0358','#8719CA','#B2296F','#5CC8CA','#F8D848',
    '#97342F','#7F807F','#111111','#FEFEFE','#7F31D9',
    '#6D9B9E','#C36E32','#EE855B','#6E93E5','#C93042'
   ];
   const result=[];
   for(let n=1;n<=palette.length;n++){
    const name=`لون ${n}`;
    let role=msg.guild.roles.cache.find(r=>r.name===name);
    if(role){
     if(role.managed)throw new Error(`الرتبة ${name} مُدارة ولا يمكن تعديلها.`);
     if(role.position>=botMember.roles.highest.position)throw new Error(`رتبة البوت أقل من رتبة ${name}. ارفع رتبة البوت فوقها.`);
     if(role.hexColor.toUpperCase()!==palette[n-1])await role.setColor(palette[n-1],`تحديث ألوان Yovn بواسطة ${msg.author.tag}`);
    }else{
     role=await msg.guild.roles.create({name,color:palette[n-1],reason:`إنشاء ألوان Yovn بواسطة ${msg.author.tag}`});
    }
    result.push(`<@&${role.id}>`);
   }
   const utilityRoles=[['Muted',cfg.textMuteRoleId||'1565052914391851109','#808080','رتبة الإسكات'],['Prison',cfg.prisonRoleId||'1576370633606959346','#111111','رتبة السجن']];
   const utilityResults=[];
   for(const [name,id,color,label] of utilityRoles){
    const role=await msg.guild.roles.fetch(id).catch(()=>null);
    if(!role)throw new Error(`لم أجد ${label} بالآيدي ${id}.`);
    if(role.managed)throw new Error(`رتبة ${name} مُدارة ولا يمكن تعديلها.`);
    if(role.position>=botMember.roles.highest.position)throw new Error(`رتبة البوت أقل من رتبة ${name}. ارفع رتبة البوت فوقها.`);
    if(role.hexColor.toUpperCase()!==color)await role.setColor(color,`تحديث ${name} بواسطة ${msg.author.tag}`);
    utilityResults.push(`**${label}:** <@&${role.id}>`);
   }
   const palettePath=path.join(__dirname,'palette.png');
   const files=fs.existsSync(palettePath)?[new AttachmentBuilder(palettePath,{name:'palette.png'})]:[];
   const description='تم تجهيز 20 رتبة ألوان وتحديث الموجود منها بدون تكرار.\n\n'+result.map((r,i)=>`**${i+1}.** ${r}`).join('\n')+'\n\n'+utilityResults.join('\n');
   const e=embed('🎨 ألوان Yovn',description);
   if(files.length)e.setImage('attachment://palette.png');
   await msg.channel.send({embeds:[e],files});
   await refreshColorPanel(msg.guild).catch(err=>console.error('Color panel refresh after pablo:',err));
   success=true;
  }catch(err){
   console.error('PABLO command error:',err);
   await msg.reply(`تعذر تنفيذ أمر الألوان: ${clean(err.message||'خطأ غير معروف')}\nتأكد أن للبوت صلاحية **Manage Roles** وأن رتبته أعلى من الرتب المطلوب تعديلها.`).catch(()=>{});
  }
 }
 else if(cmd==='welcome'){if(!isAdmin(member))return msg.reply('هذا الأمر للإدارة فقط.');return sendWelcomePanel(msg);}
 else if(cmd==='rankrank'){return sendRankPanel(msg);}
 else if(['rank','رانك'].includes(cmd)){
  let target=msg.mentions.members.first()||null;
  // If the command is sent as a reply, use the author of the replied-to message.
  if(!target&&msg.reference?.messageId){const replied=await msg.channel.messages.fetch(msg.reference.messageId).catch(()=>null);if(replied?.author?.id)target=await msg.guild.members.fetch(replied.author.id).catch(()=>null);}
  // Also accept a raw member ID after the command.
  if(!target&&args[0])target=await msg.guild.members.fetch(String(args[0]).replace(/[<@!>]/g,'')).catch(()=>null);
  target??=member;
  const targetData=db.users[target.id]??={chat:{xp:0,level:0},voice:{xp:0,level:0}};
  const buffer=await createRankCard(target,targetData);await msg.reply({files:[new AttachmentBuilder(buffer,{name:'rank.png'})]});return;
 } // Rank must never receive the success reaction.
 else if(cmd==='توب'){const rows=Object.entries(db.users).sort((a,b)=>b[1].chat.xp-a[1].chat.xp).slice(0,10);const voice=Object.entries(db.users).sort((a,b)=>b[1].voice.xp-a[1].voice.xp).slice(0,10);const lines=(arr)=>arr.map(([id,x],i)=>`${i+1}. <@${id}> — LVL ${x.chat.level||0} / ${x.chat.xp||0} XP`).join('\n')||'لا توجد بيانات';await msg.author.send({embeds:[embed('💬 Chat Top',lines(rows)),embed('🎙️ Voice Top',voice.map(([id,x],i)=>`${i+1}. <@${id}> — LVL ${x.voice.level||0} / ${x.voice.xp||0} XP`).join('\n')||'لا توجد بيانات')]}).then(()=>{success=true;}).catch(()=>{});}
 else if(['سجلي','تحذيراتي'].includes(cmd)){
  const target=parseTarget(msg,args[0])||msg.member;
  const viewingOther=target.id!==msg.author.id;
  // Everyone can view their own record; only staff/admin can inspect another member.
  if(viewingOther&&!canMod(member)){
   await msg.reply({embeds:[embed('⛔ غير مسموح','تقدر تشوف سجلك أنت فقط. الاطلاع على سجل عضو آخر متاح للإدارة والطاقم.')]});
   return;
  }
  const warns=db.warnings[target.id]||[];
  const punish=db.punishments[target.id]||[];
  if(cmd==='تحذيراتي'){
   const lines=warns.slice(-20).reverse().map((w,i)=>{
    const actor=w.actor?`<@${w.actor}>`:'غير مسجل (تحذير قديم)';
    const when=w.time?`<t:${Math.floor(w.time/1000)}:F>`:'وقت غير مسجل';
    return `**${warns.length-i}. ${clean(w.reason||'بدون سبب')}**\n**الفاعل:** ${actor}\n**التاريخ:** ${when}`;
   });
   const title=viewingOther?`⚠️ تحذيرات ${target.user.username}`:'⚠️ تحذيراتك';
   const e=embed(title,`**العضو:** ${target}\n**عدد التحذيرات:** ${warns.length}\n\n${lines.join('\n\n')||'ما عليه تحذيرات.'}`);
   await msg.reply({embeds:[e]});
  }else{
   const count=t=>punish.filter(p=>p.type===t).length;
   const title=viewingOther?`📋 سجل ${target.user.username}`:'📋 سجلك';
   await msg.reply({embeds:[embed(title,`**العضو:** ${target}\nالسجن: ${count('prison')}\nالميوت: ${count('voice mute')}\nالإسكات: ${count('text mute')}\nالباند: ${count('ban')}\nالتايم: ${count('timeout')}\nالكيك: ${count('kick')}\nالتحذيرات: ${warns.length}`)]});
  }
  success=true;
 }
 else if(['تحذير'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!reason)return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تحاسب إلا الأعضاء الأقل منك رتبة، والطاقم والإدارة محميون من عقوباتك.');db.warnings[target.id]??=[];db.warnings[target.id].push({reason,time:Date.now(),actor:msg.author.id});saveDB();await log(msg.guild,'تحذير',`العضو: ${target}\nالسبب: ${reason}\nالمنفذ: ${msg.author}`);await msg.reply({embeds:[embed('⚠️ تم تسجيل التحذير',`${target}\nالسبب: ${reason}`)]});success=true;}
 else if(['ميوت','اسكت','اسكات','سجن'].includes(cmd)){const target=parseTarget(msg,args[0]);if(!target||!canMod(member))return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تحاسب إلا الأعضاء الأقل منك رتبة، والطاقم والإدارة محميون من عقوباتك.');if(cmd==='ميوت'){if(!canVoiceMute(member))return;await startPunishMenu(msg,'voice',target,args.slice(1).join(' '));}else await startPunishMenu(msg,cmd==='سجن'?'prison':'text',target,args.slice(1).join(' '));success=true;}
 else if(['تكلم','فك-ميوت','فكميوت','unmute'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);if(!target)return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تفك عقوبة إلا عن عضو مسموح لك بإدارته.');const hadChatMute=!!db.roleRestrictions?.[target.id]?.active?.text;await restoreRoleRestriction(msg.guild,target.id,'text',false);const hadServerMute=target.voice.serverMute;await target.voice.setMute(false).catch(()=>{});if(hadChatMute)await logAction(msg.guild,'He is remove a mute chat 🤐',{member:target,actor:member,reason:'Manual unmute'});if(hadServerMute)await logAction(msg.guild,'He is remove a server mute',{member:target,actor:member,reason:'Manual server unmute'});success=true;}
 else if(['باند','بان','كسرة','ban'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!reason)return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تحاسب إلا الأعضاء الأقل منك رتبة، والطاقم والإدارة محميون من عقوباتك.');await target.ban({reason});db.punishments[target.id]??=[];db.punishments[target.id].push({type:'ban',reason,end:0,actor:msg.author.id,created:Date.now()});saveDB();await logAction(msg.guild,'He is take a ban',{member:target,actor:member,reason});success=true;}
 else if(['كيك','kick'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!reason)return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تحاسب إلا الأعضاء الأقل منك رتبة، والطاقم والإدارة محميون من عقوباتك.');await target.kick(reason);db.punishments[target.id]??=[];db.punishments[target.id].push({type:'kick',reason,end:0,actor:msg.author.id,created:Date.now()});saveDB();await logAction(msg.guild,'He is kick a member',{member:target,actor:member,reason});success=true;}
 else if(['unban','فك-باند'].includes(cmd)){if(!canMod(member))return;const id=(args[0]||'').replace(/[<@!>]/g,'');const reason=args.slice(1).join(' ')||'Unban';if(!/^\d{17,20}$/.test(id))return;const user=await client.users.fetch(id).catch(()=>null);if(!user)return;await msg.guild.members.unban(user,reason);await logAction(msg.guild,'He is remove a ban',{member:user.tag,actor:member,reason});success=true;}
 else if(['تايم','timeout'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const dur=args[1],reason=args.slice(2).join(' ');const ms=durationMs(dur);if(!target||!ms||!reason)return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تحاسب إلا الأعضاء الأقل منك رتبة، والطاقم والإدارة محميون من عقوباتك.');await applyPunishment(msg.guild,target,'timeout',reason,ms,msg.author);success=true;}
 else if(['افراج','عفو','unprison'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);if(!target)return;if(!canPunishTarget(member,target))return msg.reply('ما تقدر تفك عقوبة إلا عن عضو مسموح لك بإدارته.');await restoreRoleRestriction(msg.guild,target.id,'prison',false);await logAction(msg.guild,'He is release a prisoner ➖',{member:target,actor:member,reason:'Manual release'});success=true;}
 else if(['قفل','فتح'].includes(cmd)){if(!canMod(member)||msg.channel.id!==cfg.generalChatChannelId)return;await msg.channel.permissionOverwrites.edit(msg.guild.roles.everyone,{SendMessages:cmd==='فتح'?null:false});success=true;}
 else if(['سحب'].includes(cmd)){if(!member.roles.cache.has(cfg.pullRoleId))return;const target=parseTarget(msg,args[0]);if(!target||!member.voice.channel||!target.voice.channel)return;const from=target.voice.channel.name;await target.voice.setChannel(member.voice.channel);await logAction(msg.guild,'He is move a voice channel',{member:target,actor:member,reason:'Pulled by staff',extra:[['From',from],['To',member.voice.channel.name]]});success=true;}
 else if(['ودني'].includes(cmd)){if(!isAdmin(member))return;const target=parseTarget(msg,args[0]);if(!target?.voice.channel||!member.voice.channel)return;const from=member.voice.channel.name;await member.voice.setChannel(target.voice.channel);await logAction(msg.guild,'He is move a voice channel',{member,actor:member,reason:'Moved by administrator',extra:[['From',from],['To',target.voice.channel.name]]});success=true;}
 else if(['nick','نك'].includes(cmd)){if(!isAdmin(member))return;const target=parseTarget(msg,args[0]);const newName=args.slice(1).join(' ').trim();if(!target||!newName)return;const oldName=target.nickname||target.user.username;await target.setNickname(newName,`Changed by ${msg.author.tag}`);await logAction(msg.guild,'He is change a nickname',{member:target,actor:member,reason:'Nickname changed',extra:[['Previous name',oldName],['New name',newName]]});success=true;}
 else if(['مسح','clear'].includes(cmd)){if(!isAdmin(member))return;const n=Math.min(100,Math.max(1,parseInt(args[0],10)||100));const deleted=await msg.channel.bulkDelete(n,true);await msg.channel.send({embeds:[embed('تم المسح',`تم حذف ${deleted.size} رسالة.`)]}).then(m=>setTimeout(()=>m.delete().catch(()=>{}),5000));success=true;}
 else if(['اكتب','say'].includes(cmd)){if(!isAdmin(member))return;const text=argText;const files=[...msg.attachments.values()].map(a=>a.url);if(!text&&!files.length)return;await msg.delete().catch(()=>{});await msg.channel.send({content:clean(text)||undefined,files});success=true;}
 else if(['bc','برودكاست'].includes(cmd)){if(!isAdmin(member))return;const text=argText;if(!text)return;await msg.reply({embeds:[embed('بدأ البرودكاست','سيتم الإرسال تدريجياً، وقد لا تستقبل بعض الحسابات الرسائل الخاصة.')]});let ok=0,fail=0;const members=await msg.guild.members.fetch();for(const m of members.values()){if(m.user.bot)continue;try{await m.send({content:clean(text)});ok++;}catch{fail++;}await new Promise(r=>setTimeout(r,1100));}await msg.channel.send({embeds:[embed('انتهى البرودكاست',`نجح: ${ok}\nفشل: ${fail}`)]});success=true;}
 else if(['صور','pic','منشن','لايف','live','نوت'].includes(cmd)){
  const roleMap={صور:cfg.memberToggleRoles?.photos||'1565004090751193168',pic:cfg.memberToggleRoles?.photos||'1565004090751193168',منشن:cfg.memberToggleRoles?.mention||'1565003572746260782',لايف:cfg.memberToggleRoles?.live||'1565004435065933945',live:cfg.memberToggleRoles?.live||'1565004435065933945',نوت:cfg.memberToggleRoles?.note||'1565083742740029602'};
  if(cmd==='نوت'?!isAdmin(member):!canUseMemberRoleCommands(member))return;
  const targetId=msg.mentions.members.first()?.id||String(args[0]||'').replace(/[<@!>]/g,'');
  if(!/^\d{17,20}$/.test(targetId))return msg.reply(`الاستخدام: !${cmd} @العضو`);
  const [target,role,botMember]=await Promise.all([msg.guild.members.fetch(targetId).catch(()=>null),msg.guild.roles.fetch(roleMap[cmd]).catch(()=>null),msg.guild.members.fetchMe()]);
  if(!target)return msg.reply('ما قدرت ألقى العضو المطلوب.');
  if(!role)return msg.reply(`ما لقيت الرتبة المطلوبة. تأكد من وجود الرتبة بالآيدي ${roleMap[cmd]}.`);
  if(!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles))return msg.reply('البوت يحتاج صلاحية Manage Roles.');
  if(role.managed||role.position>=botMember.roles.highest.position)return msg.reply('رتبة البوت لازم تكون أعلى من الرتبة المطلوبة حتى يقدر يعطيها ويسحبها.');
  if(target.roles.highest.position>=botMember.roles.highest.position)return msg.reply('ما أقدر أعدل رتب هذا العضو؛ رتبته أعلى من رتبة البوت أو مساوية لها.');
  try{
   if(target.roles.cache.has(role.id))await target.roles.remove(role,'Yovn member role toggle');
   else await target.roles.add(role,'Yovn member role toggle');
   success=true;
  }catch(err){console.error(`Role toggle failed for ${cmd}:`,err);return msg.reply(`فشل تعديل الرتبة: ${clean(err.message||'تحقق من صلاحيات البوت وترتيب الرتب')}`);}
 }
 else if(['رول','role'].includes(cmd)){
  if(!isAdmin(member))return;
  const target=msg.mentions.members.first();const role=msg.mentions.roles.first();
  if(!target||!role)return msg.reply('الاستخدام: `!رول @العضو @الرول`');
  const botMember=msg.guild.members.me||await msg.guild.members.fetchMe();
  if(role.id===msg.guild.id||role.managed||role.position>=botMember.roles.highest.position||target.roles.highest.position>=botMember.roles.highest.position)return msg.reply('ما أقدر أعطي هذه الرتبة لهذا العضو بسبب ترتيب الرتب أو لأنها رتبة مُدارة.');
  await target.roles.add(role,`Role assigned by ${msg.author.tag}`);
  await msg.reply(`تم إعطاء ${role} إلى ${target}.`);success=true;
 }
 else if(['rollee','روولل'].includes(cmd)){success=!!(await roleWizard(msg));}
 else if(cmd==='myrole'){if(Object.values(db.privateRoles).some(d=>d.ownerId===msg.author.id)) {await roleControl(msg);success=true;}}
 else if(['زاجل','zajel'].includes(cmd)){const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('zajel:start').setLabel('أرسل زاجل').setEmoji('🕊️').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId('zajel:settings').setLabel('إعداداتي').setEmoji('⚙️').setStyle(ButtonStyle.Secondary));const description='أرسل رسالة لأي شخص بالسيرفر، توصله بالخاص من البوت باسمك أو بشكل مجهول 🤫\n\n**كيف تستخدمه؟**\n1️⃣ اضغط أرسل زاجل\n2️⃣ اختر الشخص، وحدد مجهول أو باسمك، واكتب رسالتك\n3️⃣ توصله رسالتك بالخاص ويقدر يرد عليك\n\n• إذا ما تبي يوصلك زاجل، افتح إعداداتي وأوقف الاستقبال.\n• تقدر تحظر أي مرسل مزعج حتى لو كان مجهول.';await msg.channel.send({embeds:[embed('🕊️ زاجل',description)],components:[row]});success=true;}
 else if(cmd==='تجديد'){if(!canPrivateRole(member))return;const role=msg.mentions.roles.first();const ms=durationMs(args.filter(a=>!a.startsWith('<@&')).join(''));if(!role||!ms||!db.privateRoles[role.id])return;const d=db.privateRoles[role.id];d.expires=Date.now()+ms;delete d.expiredAt;saveDB();success=true;}
 else if(cmd==='prefix'){if(!isAdmin(member))return;const p=args[0];if(!p||p.length>3)return;db.settings.prefix=p;saveDB();success=true;}
 else if(cmd==='لوق'){if(!isAdmin(member))return;await ensureLogChannels(msg.guild);const names={...LOG_CHANNELS,...(cfg.logChannels||{})};await msg.reply({embeds:[embed('قنوات اللوق',Object.entries(names).map(([k,v])=>`**${k}:** <#${msg.guild.channels.cache.find(c=>c.name===v)?.id||'0'}>`).join('\n'))]});success=true;}
 if(success)reactOK(msg);
});
client.on('interactionCreate',async i=>{try{
 if(i.isButton()&&i.customId.startsWith('rankctl:')){
  const rankParts=i.customId.split(':');const owner=rankParts[1],action=rankParts.slice(2).join(':');if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});
  const s=db.rank[i.guildId]??={};const step=10;const [item,dir]=action.split(':');
  if(action==='reset'){Object.assign(s,{avatarX:205,avatarY:200,avatarSize:260,nameX:400,nameY:112,nameSize:48,userX:400,userY:158,userSize:28});}
  else if(action==='preview'){const m=await i.guild.members.fetch(i.user.id);const u=db.users[m.id]??={chat:{xp:0,level:0},voice:{xp:0,level:0}};const buffer=await createRankCard(m,u);return i.reply({content:'معاينة بطاقة الرانك:',files:[new AttachmentBuilder(buffer,{name:'rank-preview.png'})],ephemeral:true});}
  else if(item==='avatar'){if(dir==='left')s.avatarX=Math.max(0,(s.avatarX??205)-step);if(dir==='right')s.avatarX=Math.min(1200,(s.avatarX??205)+step);if(dir==='up')s.avatarY=Math.max(0,(s.avatarY??200)-step);if(dir==='down')s.avatarY=Math.min(520,(s.avatarY??200)+step);if(dir==='plus')s.avatarSize=Math.min(260,(s.avatarSize??260)+10);if(dir==='minus')s.avatarSize=Math.max(70,(s.avatarSize??260)-10);}
  else if(item==='name'){if(dir==='left')s.nameX=Math.max(0,(s.nameX??400)-step);if(dir==='right')s.nameX=Math.min(1200,(s.nameX??400)+step);if(dir==='up')s.nameY=Math.max(20,(s.nameY??112)-step);if(dir==='down')s.nameY=Math.min(220,(s.nameY??112)+step);if(dir==='plus')s.nameSize=Math.min(72,(s.nameSize??48)+2);if(dir==='minus')s.nameSize=Math.max(20,(s.nameSize??48)-2);}
  else if(item==='user'){if(dir==='left')s.userX=Math.max(0,(s.userX??400)-step);if(dir==='right')s.userX=Math.min(1200,(s.userX??400)+step);if(dir==='up')s.userY=Math.max(20,(s.userY??158)-step);if(dir==='down')s.userY=Math.min(240,(s.userY??158)+step);if(dir==='plus')s.userSize=Math.min(48,(s.userSize??28)+2);if(dir==='minus')s.userSize=Math.max(16,(s.userSize??28)-2);}
  db.rank[i.guildId]=s;saveDB();const txt=`**الصورة:** X ${s.avatarX??205} • Y ${s.avatarY??200} • الحجم ${s.avatarSize??260}\n**الاسم:** X ${s.nameX??400} • Y ${s.nameY??112} • الحجم ${s.nameSize??48}\n**اليوزر:** X ${s.userX??400} • Y ${s.userY??158} • الحجم ${s.userSize??28}`;
  return i.update({embeds:[embed('🎚️ لوحة تحكم الرانك',txt)],components:rankPanelRows(owner).concat([new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`rankxpuser:${owner}`).setPlaceholder('اختر عضوًا لتعديل XP').setMinValues(1).setMaxValues(1))])});
 }
 else if(i.isUserSelectMenu()&&i.customId.startsWith('rankxpuser:')){
  const owner=i.customId.split(':')[1];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});
  const targetId=i.values[0];const modal=new ModalBuilder().setCustomId(`rankxpmodal:${owner}:${targetId}`).setTitle('تعديل نقاط الرانك');
  modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('track').setLabel('النوع: chat أو voice').setStyle(TextInputStyle.Short).setRequired(true).setValue('chat')),
   new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('operation').setLabel('العملية: add أو subtract أو set').setStyle(TextInputStyle.Short).setRequired(true).setValue('add')),
   new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('عدد XP (رقم فقط)').setStyle(TextInputStyle.Short).setRequired(true).setValue('100')));
  return i.showModal(modal);
 }
 else if(i.isModalSubmit()&&i.customId.startsWith('rankxpmodal:')){
  const [,owner,targetId]=i.customId.split(':');if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});
  const track=i.fields.getTextInputValue('track').trim().toLowerCase(),operation=i.fields.getTextInputValue('operation').trim().toLowerCase(),amount=Number(i.fields.getTextInputValue('amount'));
  if(!['chat','voice'].includes(track)||!['add','subtract','set'].includes(operation)||!Number.isSafeInteger(amount)||amount<0||amount>100000000)return i.reply({content:'القيم غير صحيحة. استخدم chat/voice و add/subtract/set ورقم XP موجب.',ephemeral:true});
  const target=await i.guild.members.fetch(targetId).catch(()=>null);if(!target)return i.reply({content:'ما لقيت العضو.',ephemeral:true});
  const u=db.users[targetId]??={chat:{xp:0,level:0},voice:{xp:0,level:0}};u[track]??={xp:0,level:0};const old=Math.max(0,Number(u[track].xp)||0);u[track].xp=operation==='set'?amount:operation==='add'?old+amount:Math.max(0,old-amount);u[track].level=Math.floor(Math.sqrt(u[track].xp/100));saveDB();
  return i.reply({content:`تم تحديث ${track.toUpperCase()} XP للعضو ${target}: ${old} ← ${u[track].xp} (LEVEL ${u[track].level}).`,ephemeral:true});
 }
 if(i.isChannelSelectMenu()&&i.customId.startsWith('welcome:channel:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]??={};w.channelId=i.values[0];db.welcome[i.guildId]=w;saveDB();return i.reply({content:`تم تحديد روم الترحيب: <#${w.channelId}>`,ephemeral:true});}
 else if(i.isButton()&&i.customId.startsWith('welcome:upload:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});await i.reply({content:'ارسل صورة الخلفية في هذا الروم خلال دقيقتين (PNG أو JPG أو WEBP).',ephemeral:true});const filter=m=>m.author.id===owner&&m.attachments.size>0;const collected=await i.channel.awaitMessages({filter,max:1,time:120000}).catch(()=>null);const m=collected?.first();if(!m)return i.followUp({content:'انتهى الوقت، ما وصلني ملف صورة.',ephemeral:true});const a=m.attachments.first();if(!/^image\/(png|jpeg|webp)$/i.test(a.contentType||'')||a.size>8*1024*1024)return i.followUp({content:'الصورة لازم تكون PNG أو JPG أو WEBP وأقل من 8MB.',ephemeral:true});try{const response=await fetch(a.url);if(!response.ok)throw new Error('download failed');const bytes=Buffer.from(await response.arrayBuffer());const ext=(a.name.match(/\.(png|jpe?g|webp)$/i)||[])[1]?.toLowerCase()||'png';const file=`welcome-${i.guildId}.${ext}`;fs.writeFileSync(path.join(__dirname,file),bytes);const w=db.welcome[i.guildId]??={};w.image=file;db.welcome[i.guildId]=w;saveDB();return i.followUp({content:'تم حفظ الخلفية. اضغط معاينة للتأكد من شكلها.',ephemeral:true});}catch(e){console.error('Welcome image upload failed:',e);return i.followUp({content:'تعذر حفظ الصورة.',ephemeral:true});}}
 else if(i.isButton()&&i.customId.startsWith('welcome:layout:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]||{};const txt=`**صورة العضو:** X ${w.avatarX??220} • Y ${w.avatarY??250} • الحجم ${w.avatarSize??150}\n**اليوزر:** X ${w.usernameX??820} • Y ${w.usernameY??260} • الحجم ${w.usernameSize??52}\n\nكل ضغطة تحرّك العنصر 10 بكسل.`;return i.reply({embeds:[embed('تحريك عناصر الترحيب',txt)],components:welcomeLayoutRows(owner),ephemeral:true});}
 else if(i.isButton()&&i.customId.startsWith('welcome:move:')){const welcomeParts=i.customId.split(':');const owner=welcomeParts[2],action=welcomeParts.slice(3).join(':');if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]??={};const step=10;const [item,dir]=action.split(':');if(action==='done')return i.update({content:'تم إغلاق أدوات التحريك. التغييرات محفوظة تلقائيًا.',embeds:[],components:[]});if(action==='reset'){Object.assign(w,{avatarX:220,avatarY:250,avatarSize:150,usernameX:820,usernameY:260,usernameSize:52});}else if(item==='avatar'){if(dir==='left')w.avatarX=Math.max(0,(w.avatarX??220)-step);if(dir==='right')w.avatarX=Math.min(1200,(w.avatarX??220)+step);if(dir==='up')w.avatarY=Math.max(0,(w.avatarY??250)-step);if(dir==='down')w.avatarY=Math.min(520,(w.avatarY??250)+step);if(dir==='plus')w.avatarSize=Math.min(450,(w.avatarSize??150)+10);if(dir==='minus')w.avatarSize=Math.max(40,(w.avatarSize??150)-10);}else if(item==='username'){if(dir==='left')w.usernameX=Math.max(0,(w.usernameX??820)-step);if(dir==='right')w.usernameX=Math.min(1200,(w.usernameX??820)+step);if(dir==='up')w.usernameY=Math.max(0,(w.usernameY??260)-step);if(dir==='down')w.usernameY=Math.min(520,(w.usernameY??260)+step);if(dir==='plus')w.usernameSize=Math.min(100,(w.usernameSize??52)+2);if(dir==='minus')w.usernameSize=Math.max(12,(w.usernameSize??52)-2);}saveDB();return updateWelcomeLayout(i,owner);}
 else if(i.isModalSubmit()&&i.customId.startsWith('welcome:layoutmodal:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]??={};for(const id of ['avatarX','avatarY','avatarSize','usernameX','usernameY']){const n=Number(i.fields.getTextInputValue(id));if(!Number.isFinite(n))return i.reply({content:'اكتب أرقامًا صحيحة فقط.',ephemeral:true});w[id]=Math.max(0,Math.min(id==='avatarSize'?450:1200,Math.round(n)));}db.welcome[i.guildId]=w;saveDB();return i.reply({content:'تم حفظ مقاسات ومواقع صورة العضو واليوزر.',ephemeral:true});}
 else if(i.isButton()&&i.customId.startsWith('welcome:text:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]||{};const modal=new ModalBuilder().setCustomId(`welcome:textmodal:${owner}`).setTitle('نص الترحيب');modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('النص (استخدم {user} و {server})').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300).setValue(w.text||'ياهلا {user} نورت {server}')));return i.showModal(modal);}
 else if(i.isModalSubmit()&&i.customId.startsWith('welcome:textmodal:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]??={};w.text=i.fields.getTextInputValue('text');db.welcome[i.guildId]=w;saveDB();return i.reply({content:'تم حفظ نص الترحيب.',ephemeral:true});}
 else if(i.isButton()&&i.customId.startsWith('welcome:preview:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});await i.deferReply({ephemeral:true});const m=await i.guild.members.fetch(i.user.id);const buffer=await createWelcomeCard(m);return i.editReply({content:'معاينة الترحيب الحالية:',files:[new AttachmentBuilder(buffer,{name:'welcome-preview.png'})]});}
 else if(i.isButton()&&i.customId.startsWith('welcome:save:')){const owner=i.customId.split(':')[2];if(i.user.id!==owner)return i.reply({content:'هذه اللوحة ليست لك.',ephemeral:true});const w=db.welcome[i.guildId]||{};if(!w.channelId)return i.reply({content:'حدد روم الترحيب أولاً.',ephemeral:true});if(!w.image&&!cfg.welcomeImage)return i.reply({content:'ارفع صورة الخلفية أولاً.',ephemeral:true});w.enabled=true;db.welcome[i.guildId]=w;saveDB();return i.reply({content:'تم حفظ وتفعيل الترحيب. سيُرسل تلقائيًا لكل عضو جديد.',ephemeral:true});}
 if(i.isStringSelectMenu()&&i.customId.startsWith('punish:')){const [,type,targetId,actorId]=i.customId.split(':');if(i.user.id!==actorId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const target=await i.guild.members.fetch(targetId).catch(()=>null);const actor=await i.guild.members.fetch(actorId).catch(()=>null);if(!target||!actor||!canPunishTarget(actor,target))return i.reply({content:'تم إلغاء العقوبة: لا تملك صلاحية محاسبة هذا العضو أو أن رتبته محمية.',ephemeral:true});const idx=Number(i.values[0]);const [reason,dur]=punishmentOptions[type][idx];const appliedType=type==='prison'?'prison':type==='text'?'text mute':'voice mute';await applyPunishment(i.guild,target,appliedType,reason,durationMs(dur),actor);await i.update({embeds:[embed('تم تنفيذ العقوبة',`${target}\n${reason}\nالمدة: ${dur}`)],components:[]});}
 else if(i.isStringSelectMenu()&&i.customId==='colors:choose'){
  const selected=await i.guild.roles.fetch(i.values[0]).catch(()=>null);if(!selected||!/^لون (?:[1-9]|1[0-9]|20)$/.test(selected.name))return i.reply({content:'اللون غير متاح حاليًا.',ephemeral:true});
  const colorRoles=i.guild.roles.cache.filter(r=>/^لون (?:[1-9]|1[0-9]|20)$/.test(r.name));const current=i.member.roles.cache.filter(r=>colorRoles.has(r.id)&&r.id!==selected.id);
  if(current.size)await i.member.roles.remove([...current.values()],'Switching Yovn color');if(!i.member.roles.cache.has(selected.id))await i.member.roles.add(selected,'Selected Yovn color');return i.reply({content:`تم اختيار ${selected} بنجاح.`,ephemeral:true});
 }
 else if(i.isStringSelectMenu()&&i.customId.startsWith('myrolepick:')){if(i.user.id!==i.customId.split(':')[1])return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});await privateRolePanel(i,i.values[0]);}
 else if(i.isStringSelectMenu()&&i.customId.startsWith('myroleaction:')){const [,rid,ownerId]=i.customId.split(':');if(i.user.id!==ownerId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const role=i.guild.roles.cache.get(rid),d=db.privateRoles[rid];if(!role||!d||d.ownerId!==i.user.id)return i.reply({content:'لا تملك هذه الرتبة.',ephemeral:true});const action=i.values[0];if(action==='holders'){return i.reply({content:role.members.map(m=>m.user.tag).join('\n').slice(0,1900)||'لا يوجد حاملون.',ephemeral:true});}if(action==='info'){return i.reply({embeds:[embed('معلومات الرتبة',`الاسم: ${role.name}\nالأونر: <@${d.ownerId}>\nالسعر: ${d.price}\nالانتهاء: <t:${Math.floor(d.expires/1000)}:F>\nالمدة: ${d.duration}`)],ephemeral:true});}if(['name','color','icon','price'].includes(action)){return openModal(i,`rolemodal:${rid}:${action}`,`تعديل ${action}`,{name:'الاسم الجديد',color:'HEX مثل #8628FF',icon:'رابط الصورة أو -',price:'السعر أو -'}[action]);}if(['give','take','owner'].includes(action)){const sel=new UserSelectMenuBuilder().setCustomId(`roleuser:${rid}:${action}:${ownerId}`).setPlaceholder('اختر عضواً').setMinValues(1).setMaxValues(1);return i.reply({components:[new ActionRowBuilder().addComponents(sel)],ephemeral:true});}}
 else if(i.isUserSelectMenu()&&i.customId.startsWith('roleuser:')){const [,rid,action,ownerId]=i.customId.split(':');if(i.user.id!==ownerId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const role=i.guild.roles.cache.get(rid),d=db.privateRoles[rid],member=await i.guild.members.fetch(i.values[0]);if(!role||!d||d.ownerId!==i.user.id)return i.reply({content:'غير مسموح.',ephemeral:true});if(action==='give')await member.roles.add(role);if(action==='take')await member.roles.remove(role);if(action==='owner'){d.ownerId=member.id;await member.roles.add(role);saveDB();}return i.reply({content:'تم تنفيذ العملية.',ephemeral:true});}
 else if(i.isModalSubmit()&&i.customId.startsWith('rolem​odal:')){} // compatibility guard
 else if(i.isButton()&&i.customId==='zajel:start'){const sel=new UserSelectMenuBuilder().setCustomId(`zajel:user:${i.user.id}`).setPlaceholder('اختر المستلم').setMinValues(1).setMaxValues(1);return i.reply({content:'اختر الشخص الذي تريد إرسال الزاجل إليه.',components:[new ActionRowBuilder().addComponents(sel)],ephemeral:true});}
 else if(i.isButton()&&i.customId==='zajel:settings'){const blocked=db.zajel.blocked[i.user.id]||[];const closed=!!db.zajel.closed[i.user.id];const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('zajel:toggle').setLabel(closed?'فتح الاستقبال':'قفل الاستقبال').setEmoji(closed?'📬':'🔕').setStyle(closed?ButtonStyle.Success:ButtonStyle.Danger),new ButtonBuilder().setCustomId('zajel:unblockall').setLabel('فك الحظر عن الكل').setEmoji('♻️').setStyle(ButtonStyle.Secondary).setDisabled(!blocked.length));return i.reply({embeds:[embed('⚙️ إعدادات زاجل',`**استقبال الزاجل:** ${closed?'مغلق 🔕':'مفتوح ✅'}\n**المحظورون:** ${blocked.length}`)],components:[row],ephemeral:true});}
 else if(i.isButton()&&i.customId==='zajel:toggle'){db.zajel.closed[i.user.id]=!db.zajel.closed[i.user.id];saveDB();const blocked=db.zajel.blocked[i.user.id]||[];const closed=!!db.zajel.closed[i.user.id];const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('zajel:toggle').setLabel(closed?'فتح الاستقبال':'قفل الاستقبال').setEmoji(closed?'📬':'🔕').setStyle(closed?ButtonStyle.Success:ButtonStyle.Danger),new ButtonBuilder().setCustomId('zajel:unblockall').setLabel('فك الحظر عن الكل').setEmoji('♻️').setStyle(ButtonStyle.Secondary).setDisabled(!blocked.length));return i.update({embeds:[embed('⚙️ إعدادات زاجل',`**استقبال الزاجل:** ${closed?'مغلق 🔕':'مفتوح ✅'}\n**المحظورون:** ${blocked.length}`)],components:[row]});}
 else if(i.isButton()&&i.customId==='zajel:unblockall'){db.zajel.blocked[i.user.id]=[];saveDB();const closed=!!db.zajel.closed[i.user.id];const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('zajel:toggle').setLabel(closed?'فتح الاستقبال':'قفل الاستقبال').setEmoji(closed?'📬':'🔕').setStyle(closed?ButtonStyle.Success:ButtonStyle.Danger),new ButtonBuilder().setCustomId('zajel:unblockall').setLabel('فك الحظر عن الكل').setEmoji('♻️').setStyle(ButtonStyle.Secondary).setDisabled(true));return i.update({embeds:[embed('⚙️ إعدادات زاجل',`**استقبال الزاجل:** ${closed?'مغلق 🔕':'مفتوح ✅'}\n**المحظورون:** 0`)],components:[row]});}
 else if(i.isUserSelectMenu()&&i.customId.startsWith('zajel:user:')){const senderId=i.customId.split(':')[2];if(i.user.id!==senderId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const targetId=i.values[0];if(targetId===senderId)return i.reply({content:'ما تقدر ترسل زاجل لنفسك.',ephemeral:true});if(db.zajel.closed?.[targetId])return i.reply({content:'هذا العضو قافل استقبال الزاجل حاليًا.',ephemeral:true});if((db.zajel.blocked[targetId]||[]).includes(senderId))return i.reply({content:'هذا العضو حاظرك من استقبال زاجلك.',ephemeral:true});const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`zajel:mode:${targetId}:named`).setLabel('باسمي').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId(`zajel:mode:${targetId}:anon`).setLabel('مجهول').setStyle(ButtonStyle.Secondary));return i.reply({content:'اختر طريقة ظهور اسمك.',components:[row],ephemeral:true});}
 else if(i.isButton()&&i.customId.startsWith('zajel:mode:')){const [, ,targetId,mode]=i.customId.split(':');const modal=new ModalBuilder().setCustomId(`zajel:send:${targetId}:${mode}`).setTitle('إرسال زاجل');modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('body').setLabel('اكتب رسالتك').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500)));return i.showModal(modal);}
 else if(i.isButton()&&i.customId.startsWith('zajel:reply:')){const senderId=i.customId.split(':')[2];const modal=new ModalBuilder().setCustomId(`zajel:replymodal:${senderId}`).setTitle('الرد على الزاجل');modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('body').setLabel('اكتب ردك').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500)));return i.showModal(modal);}
 else if(i.isButton()&&i.customId.startsWith('zajel:block:')){const senderId=i.customId.split(':')[2];db.zajel.blocked[i.user.id]??=[];if(!db.zajel.blocked[i.user.id].includes(senderId))db.zajel.blocked[i.user.id].push(senderId);saveDB();return i.reply({content:'تم حظر المرسل من إرسال زاجل لك.',ephemeral:true});}
 else if(i.isModalSubmit()&&i.customId.startsWith('zajel:send:')){
  const [, ,targetId,mode]=i.customId.split(':');
  const body=clean(i.fields.getTextInputValue('body'));
  await i.deferReply({ephemeral:true});
  try{
   if(db.zajel.closed?.[targetId])return i.editReply('الشخص مقفل استقبال الزاجل حاليًا.');
   if((db.zajel.blocked[targetId]||[]).includes(i.user.id))return i.editReply('هذا الشخص حظرك من استقبال زاجلك.');
   const target=await client.users.fetch(targetId);
   const anonymous=mode==='anon';
   const senderName=anonymous?'شخص مجهول':i.user.username;
   const senderAvatar=anonymous?i.user.defaultAvatarURL:i.user.displayAvatarURL({extension:'png',size:256});
   const card=new EmbedBuilder().setColor(anonymous?0x8B8B98:PURPLE)
    .setAuthor({name:senderName,iconURL:senderAvatar})
    .setTitle('وصلك زاجل 🕊️')
    .setDescription(`**رسالتك**\n\n> ${body.replace(/\n/g,'\n> ')}`)
    .setThumbnail(senderAvatar)
    .setFooter({text:`زاجل • من سيرفر ${i.guild?.name||'Yovn'}`})
    .setTimestamp();
   const row=new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`zajel:reply:${i.user.id}`).setLabel('رد').setEmoji('↩️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`zajel:block:${i.user.id}`).setLabel('حظر المرسل').setEmoji('🚫').setStyle(ButtonStyle.Secondary)
   );
   await target.send({embeds:[card],components:[row]});
   return i.editReply('تم إرسال الزاجل إلى الخاص بنجاح 🕊️');
  }catch(err){
   console.error('Zajel DM delivery failed:',{targetId,code:err?.code,message:err?.message});
   if(err?.code===50007||err?.rawError?.code===50007)return i.editReply('الشخص مقفل الخاص أو لا يستقبل رسائل البوت، ما قدرنا نوصل الزاجل.');
   if(err?.code===10013)return i.editReply('ما قدرنا نلقى حساب المستلم. جرّب تختاره من جديد.');
   return i.editReply('تعذر إرسال الزاجل للخاص. تأكد أن المستلم يسمح برسائل البوت وحاول مرة ثانية.');
  }
 }
 else if(i.isModalSubmit()&&i.customId.startsWith('zajel:replymodal:')){
  const senderId=i.customId.split(':')[2];
  const body=clean(i.fields.getTextInputValue('body'));
  await i.deferReply({ephemeral:true});
  try{
   const sender=await client.users.fetch(senderId);
   const card=new EmbedBuilder().setColor(PURPLE)
    .setAuthor({name:i.user.username,iconURL:i.user.displayAvatarURL({extension:'png',size:256})})
    .setTitle('وصلك رد على زاجلك ↩️')
    .setDescription(`**رسالتك**\n\n> ${body.replace(/\n/g,'\n> ')}`)
    .setThumbnail(i.user.displayAvatarURL({extension:'png',size:256}))
    .setFooter({text:`رد على زاجل • ${i.guild?.name||'Yovn'}`}).setTimestamp();
   await sender.send({embeds:[card]});
   return i.editReply('تم إرسال ردك لصاحب الزاجل.');
  }catch(err){
   console.error('Zajel reply DM failed:',{senderId,code:err?.code,message:err?.message});
   return i.editReply(err?.code===50007?'صاحب الزاجل مقفل الخاص، ما قدرنا نوصل له ردك.':'تعذر إرسال الرد إلى الخاص.');
  }
 }
 else if(i.isModalSubmit()&&i.customId.startsWith('rolemodal:')){const [,rid,action]=i.customId.split(':');const role=i.guild.roles.cache.get(rid),d=db.privateRoles[rid];if(!role||!d||d.ownerId!==i.user.id)return i.reply({content:'غير مسموح.',ephemeral:true});const v=i.fields.getTextInputValue('value').trim();if(action==='name')await role.setName(v);if(action==='color'&&/^#?[0-9a-fA-F]{6}$/.test(v))await role.setColor(parseInt(v.replace('#',''),16));if(action==='icon'&&v!=='-')await role.setIcon(v);if(action==='price')d.price=v==='-'?'-':Math.max(5,Math.min(60,parseInt(v,10)||5));saveDB();await i.reply({content:'تم التحديث.',ephemeral:true});}
 }catch(e){console.error('Interaction error',e);if(i.isRepliable()&&!i.replied&&!i.deferred)i.reply({content:'حدث خطأ أثناء تنفيذ العملية. تحقق من صلاحيات البوت.',ephemeral:true}).catch(()=>{});}});
client.on('voiceStateUpdate',async(oldS,newS)=>{
 const id=newS.id;if(oldS.channelId===newS.channelId)return;const member=newS.member||oldS.member;
 if(oldS.channelId){const start=db.voiceSessions[id];if(start){const mins=Math.floor((Date.now()-start)/60000);const u=db.users[id]??={chat:{xp:0,level:0},voice:{xp:0,level:0}};u.voice.xp+=mins*cfg.xp.voicePerMinute;u.voice.level=Math.floor(Math.sqrt(u.voice.xp/100));delete db.voiceSessions[id];saveDB();}
  if(!newS.channelId)await logAction(oldS.guild,'He is leave a voice channel',{member,actor:'Unknown',reason:'Left voice channel',extra:[['Channel',oldS.channel?.name||oldS.channelId]]});
 }
 if(newS.channelId){db.voiceSessions[id]=Date.now();if(!oldS.channelId)await logAction(newS.guild,'He is join a voice channel',{member,actor:'Unknown',reason:'Joined voice channel',extra:[['Channel',newS.channel?.name||newS.channelId]]});}
});
async function createWelcomeCard(member){
 const w=db.welcome?.[member.guild.id]||{};const imageName=w.image||cfg.welcomeImage||'welcome.png';const imagePath=path.join(__dirname,imageName);
 if(!fs.existsSync(imagePath))throw new Error(`Welcome template not found: ${imagePath}`);
 const template=await loadImage(imagePath),W=1200,H=520,canvas=createCanvas(W,H),ctx=canvas.getContext('2d');
 ctx.drawImage(template,0,0,W,H);
 const cx=Number(w.avatarX??220),cy=Number(w.avatarY??250),size=Number(w.avatarSize??150),r=size/2;
 const avatarUrl=member.user.displayAvatarURL({extension:'png',forceStatic:true,size:512});let avatar;
 try{const response=await fetch(avatarUrl);if(!response.ok)throw new Error(`Avatar HTTP ${response.status}`);avatar=await loadImage(Buffer.from(await response.arrayBuffer()));}catch(e){console.error('Welcome avatar load failed:',e);}
 ctx.save();ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.clip();if(avatar){const scale=Math.max(size/avatar.width,size/avatar.height);ctx.drawImage(avatar,cx-avatar.width*scale/2,cy-avatar.height*scale/2,avatar.width*scale,avatar.height*scale);}else{ctx.fillStyle='#29213c';ctx.fill();ctx.fillStyle='#fff';ctx.font='bold 60px YovnArabic, YovnLatin, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText((member.user.username||'?')[0].toUpperCase(),cx,cy);}ctx.restore();
 ctx.strokeStyle='#a78bfa';ctx.lineWidth=6;ctx.beginPath();ctx.arc(cx,cy,r+3,0,Math.PI*2);ctx.stroke();
 const username='@'+String(member.user.username||member.displayName||'member');ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#fff';ctx.shadowColor='rgba(0,0,0,.8)';ctx.shadowBlur=8;let fsiz=Number(w.usernameSize||52);ctx.font=`bold ${fsiz}px YovnArabic, YovnLatin, sans-serif`;while(ctx.measureText(username).width>520&&fsiz>20){fsiz-=2;ctx.font=`bold ${fsiz}px YovnArabic, YovnLatin, sans-serif`;}ctx.fillText(username,Number(w.usernameX??820),Number(w.usernameY??260),540);ctx.restore();
 const text=String(w.text||'ياهلا {user} نورت {server}').replaceAll('{user}',member.user.username).replaceAll('{mention}',`@${member.user.username}`).replaceAll('{server}',member.guild.name).replaceAll('{count}',String(member.guild.memberCount));ctx.save();ctx.fillStyle='#fff';ctx.font='bold 30px YovnArabic, YovnLatin, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.shadowColor='rgba(0,0,0,.8)';ctx.shadowBlur=7;ctx.fillText(text,600,450,1080);ctx.restore();
 return canvas.toBuffer('image/png');
}
async function sendWelcomePanel(msg){
 const owner=msg.author.id,w=db.welcome[msg.guild.id]||{};const row1=new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(`welcome:channel:${owner}`).setPlaceholder('حدد روم الترحيب').setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1));
 const row2=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`welcome:upload:${owner}`).setLabel('رفع صورة الترحيب').setEmoji('🖼️').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId(`welcome:layout:${owner}`).setLabel('تحريك وتكبير العناصر').setEmoji('🎚️').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId(`welcome:text:${owner}`).setLabel('تعديل الكلام').setEmoji('✏️').setStyle(ButtonStyle.Secondary));
 const row3=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`welcome:preview:${owner}`).setLabel('معاينة').setEmoji('👁️').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId(`welcome:save:${owner}`).setLabel('حفظ وتفعيل').setEmoji('💾').setStyle(ButtonStyle.Success));
 const e=embed('إعدادات الترحيب',`**الروم:** ${w.channelId?`<#${w.channelId}>`:'غير محدد'}
**الخلفية:** ${w.image?'تم رفعها':cfg.welcomeImage?'الصورة الافتراضية':'غير مرفوعة'}
**صورة العضو:** X ${w.avatarX??220} • Y ${w.avatarY??250} • الحجم ${w.avatarSize??150}
**اليوزر:** X ${w.usernameX??820} • Y ${w.usernameY??260} • الحجم ${w.usernameSize??52}
**النص:** ${w.text||'ياهلا {user} نورت {server}'}

استخدم الأزرار للتعديل، ثم المعاينة، وبعدها حفظ وتفعيل.`);
 return msg.reply({embeds:[e],components:[row1,row2,row3]});
}
client.on('guildMemberAdd',async member=>{
 try{
  const arr=db.antiRaid.joins.filter(t=>Date.now()-t<cfg.antiRaid.joinWindowSeconds*1000);arr.push(Date.now());db.antiRaid.joins=arr;saveDB();
  if(arr.length>=cfg.antiRaid.joinThreshold)await log(member.guild,'تنبيه Anti-Raid',`دخول ${arr.length} أعضاء خلال ${cfg.antiRaid.joinWindowSeconds} ثانية.`);
  const w=db.welcome?.[member.guild.id]||{};if(w.enabled&&w.channelId){const ch=await member.guild.channels.fetch(w.channelId).catch(()=>null);if(!ch||!ch.isTextBased())return;const card=await createWelcomeCard(member);const welcomeText=String(w.text||'ياهلا {user} نورت {server}').replaceAll('{user}',`<@${member.id}>`).replaceAll('{mention}',`<@${member.id}>`).replaceAll('{server}',member.guild.name).replaceAll('{count}',String(member.guild.memberCount));await ch.send({content:welcomeText,files:[new AttachmentBuilder(card,{name:'yovn-welcome.png'})],allowedMentions:{users:[member.id]}});return;}
  const ch=await member.guild.channels.fetch(cfg.welcomeChannelId).catch(()=>null);if(!ch||!ch.isTextBased())return;
  const content=`𝘔𝘦𝘮𝘣𝘦𝘳 : <@${member.id}>\n\n𝘉𝘺 : <@433015871032655901>\n\n𝘛𝘪𝘤𝘬𝘦𝘵 : https://discord.com/channels/1564995425331847341/1575407370639773746\n\n𝘚𝘶𝘨𝘨𝘦𝘴𝘵𝘪𝘰𝘯𝘴 : https://discord.com/channels/1564995425331847341/1575407590496804985\n\n𝘙𝘶𝘭𝘦𝘴 : https://discord.com/channels/1564995425331847341/1565000936043061448\n\n𝘕𝘦𝘸𝘴 : https://discord.com/channels/1564995425331847341/1575284606670741575`;
  const card=await createWelcomeCard(member);await ch.send({content,files:[new AttachmentBuilder(card,{name:'yovn-welcome.png'})],allowedMentions:{users:[member.id]}});
 }catch(err){console.error('guildMemberAdd handler failed:',err);}
});
client.on('channelDelete',ch=>{if(ch.guild)log(ch.guild,'حذف روم',`الاسم: ${ch.name}\nالآيدي: ${ch.id}\nالنوع: ${ch.type}`);});
client.on('channelCreate',ch=>{if(ch.guild)log(ch.guild,'إنشاء روم',`الاسم: ${ch.name}\nالآيدي: ${ch.id}`);});
client.on('channelUpdate',(a,b)=>{if(b.guild)log(b.guild,'تعديل روم',`الروم: ${b}\nالاسم السابق: ${a.name}\nالاسم الجديد: ${b.name}`);});
client.on('roleDelete',r=>log(r.guild,'حذف رتبة',`الرتبة: ${r.name}\nالآيدي: ${r.id}`));
client.on('roleCreate',r=>log(r.guild,'إنشاء رتبة',`الرتبة: ${r.name}\nالآيدي: ${r.id}`));
client.on('roleUpdate',(a,b)=>log(b.guild,'تعديل رتبة',`الرتبة: ${b.name}\nاللون: #${b.hexColor}`));
client.on('guildMemberUpdate',(a,b)=>{const added=b.roles.cache.filter(r=>!a.roles.cache.has(r.id));const removed=a.roles.cache.filter(r=>!b.roles.cache.has(r.id));const restrictionIds=new Set([cfg.prisonRoleId||'1576370633606959346',cfg.textMuteRoleId||'1565052914391851109']);const isRestrictionChange=[...added.keys(),...removed.keys()].some(id=>restrictionIds.has(id));if(!isRestrictionChange){for(const r of added.values())log(b.guild,'Role added',`${b}\n${r.name}`);for(const r of removed.values())log(b.guild,'Role removed',`${b}\n${r.name}`);} });
client.on('messageDelete',m=>{if(m.guild&&!m.author?.bot)logAction(m.guild,'A message has been deleted',{member:m.author?.tag||'Unknown',actor:'Unknown',reason:'Message deleted',extra:[['Channel',m.channel],['Message',clean(m.content||'Not available')]]});});
client.on('messageUpdate',(a,b)=>{if(b.guild&&!b.author?.bot&&a.content!==b.content)logAction(b.guild,'A message has been edited',{member:b.author?.tag||'Unknown',actor:'Unknown',reason:'Message edited',extra:[['Channel',b.channel],['Before',clean(a.content)],['After',clean(b.content)]]});});
// Ban and unban command logs are emitted with the actual executor and reason.
client.login(TOKEN);
