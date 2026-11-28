const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Partials, PermissionsBitField, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  AttachmentBuilder, ChannelType
} = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const TOKEN = process.env.DISCORD_TOKEN || process.env.TOKEN;
if (!TOKEN) { console.error('Missing DISCORD_TOKEN environment variable. Add DISCORD_TOKEN in your hosting panel.'); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const DB_FILE = path.join(__dirname, 'data.json');
const defaults = { users:{}, warnings:{}, punishments:{}, privateRoles:{}, zajel:{blocked:{},pending:{}}, settings:{prefix:cfg.prefix}, logs:{}, mutedText:{}, prison:{}, chatCooldown:{}, voiceSessions:{}, antiRaid:{joins:[]}, messageCache:{} };
let db = loadDB();
function loadDB(){ try{return {...structuredClone(defaults),...JSON.parse(fs.readFileSync(DB_FILE,'utf8'))};}catch{return structuredClone(defaults);} }
function saveDB(){ fs.writeFileSync(DB_FILE, JSON.stringify(db,null,2)); }
const client = new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent,GatewayIntentBits.GuildVoiceStates,GatewayIntentBits.GuildModeration,GatewayIntentBits.GuildInvites],partials:[Partials.Message,Partials.Channel,Partials.GuildMember]});
const PURPLE = Number.parseInt(cfg.colors?.embed || '8628FF',16);
const embed = (title, description='') => new EmbedBuilder().setColor(PURPLE).setTitle(title).setDescription(description).setTimestamp();
const hasAnyRole = (m, ids=cfg.staffRoles) => m && ids.some(id=>m.roles.cache.has(id));
const isAdmin = m => !!m && (m.permissions.has(PermissionsBitField.Flags.Administrator) || (cfg.adminRoleIds||[]).some(id=>m.roles.cache.has(id)));
const canMod = m => isAdmin(m) || hasAnyRole(m);
const canVoiceMute = m => isAdmin(m) || hasAnyRole(m,cfg.voiceMuteRoles);
const canPrivateRole = m => !!m && m.roles.cache.has(cfg.privateRoleCreatorRoleId);
const clean = s => String(s||'').replace(/@everyone|@here/g,'@\u200b$&').slice(0,1900);
const durationMs = input => { const re=/(\d+)\s*(s|sec|m|min|h|d|w|mo|y)/gi; let m,total=0,matched=''; while((m=re.exec(String(input)))!==null){matched+=m[0];const n=+m[1],u=m[2].toLowerCase();total+=n*({s:1000,sec:1000,m:60000,min:60000,h:3600000,d:86400000,w:604800000,mo:2592000000,y:31536000000}[u]||0);} return matched.replace(/\s/g,'').toLowerCase()===String(input).replace(/\s/g,'').toLowerCase() && total>0 ? total : 0; };
const fmt = ms => {let s=Math.max(0,Math.floor(ms/1000));const d=Math.floor(s/86400);s%=86400;const h=Math.floor(s/3600);s%=3600;const m=Math.floor(s/60);s%=60;return `${d?d+'d ':''}${h? h+'h ':''}${m?m+'m ':''}${s}s`;};
function reactOK(msg){return msg.react('✅').catch(()=>{});}
function parseTarget(msg,arg){return msg.mentions.members.first() || msg.guild.members.cache.get(String(arg||'').replace(/[<@!>]/g,'')) || null;}
async function getLogChannel(guild){let ch=guild.channels.cache.find(c=>c.name===cfg.logChannelName && c.type===ChannelType.GuildText);if(ch)return ch;let cat=guild.channels.cache.find(c=>c.name===cfg.logCategoryName && c.type===ChannelType.GuildCategory);if(!cat)cat=await guild.channels.create({name:cfg.logCategoryName,type:ChannelType.GuildCategory,permissionOverwrites:[{id:guild.roles.everyone.id,deny:[PermissionsBitField.Flags.ViewChannel]},...cfg.staffRoles.map(id=>({id,allow:[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.ReadMessageHistory]}))]}).catch(()=>null);return guild.channels.create({name:cfg.logChannelName,type:ChannelType.GuildText,parent:cat?.id}).catch(()=>null);}
async function log(guild,title,desc){const ch=await getLogChannel(guild);if(ch)ch.send({embeds:[embed(title,desc)]}).catch(()=>{});}
function setTimeoutSafe(fn,ms){const t=setTimeout(fn,Math.min(ms,2147480000));t.unref?.();return t;}
async function ensureRole(guild,name,color){let r=guild.roles.cache.find(x=>x.name===name);if(!r)r=await guild.roles.create({name,color,reason:'Yovn System managed role'});return r;}
async function applyPunishment(guild,member,type,reason,ms,actor){const end=Date.now()+ms;db.punishments[member.id]??=[];db.punishments[member.id].push({type,reason,end,actor:actor.id,created:Date.now()});saveDB();
 if(type==='voice mute'){await member.voice.setMute(true,reason);} else if(type==='timeout'){await member.timeout(Math.min(ms,28*86400000),reason);} else if(type==='text mute'){const role=await ensureRole(guild,'Muted','#808080');await member.roles.add(role,reason);} else if(type==='prison'){const role=await ensureRole(guild,'Prison','#111111');db.prison[member.id]=member.roles.cache.filter(r=>r.id!==guild.id && !r.managed).map(r=>r.id);saveDB();await member.roles.set([role.id],reason);} 
 await log(guild,`عقوبة: ${type}`,`العضو: ${member}\nالمنفذ: ${actor}\nالسبب: ${reason}\nالمدة: ${fmt(ms)}`);
 setTimeoutSafe(async()=>{try{const m=await guild.members.fetch(member.id);if(type==='voice mute')await m.voice.setMute(false,'انتهاء مدة الميوت');if(type==='text mute'){const r=guild.roles.cache.find(x=>x.name==='Muted');if(r)await m.roles.remove(r);}if(type==='prison'){const ids=(db.prison[member.id]||[]).filter(id=>guild.roles.cache.has(id));await m.roles.set(ids);delete db.prison[member.id];}saveDB();await log(guild,`انتهاء العقوبة: ${type}`,`العضو: ${m}\nانتهت العقوبة تلقائياً.`);}catch{}},ms);
}
const punishmentOptions={voice:[['قذف','45m'],['التشفير','10m'],['نشر','5d'],['السب أو الشتم','25m']],text:[['سب أو شتم','30m'],['قذف','1h'],['تشفير','15m'],['إزعاج الشات','20m'],['تكرار الرسائل','10m'],['نشر مخالف','1d']],prison:[['تخريب السيرفر','7d'],['قذف','3d'],['نشر متكرر','1d'],['إساءة للإدارة','2d'],['مخالفة القوانين','12h'],['تكرار المخالفات','5d']]};
async function startPunishMenu(msg,type,target,reason){const opts=punishmentOptions[type];const menu=new StringSelectMenuBuilder().setCustomId(`punish:${type}:${target.id}:${msg.author.id}:${encodeURIComponent(reason||'مخالفة')}`).setPlaceholder('اختر نوع المخالفة والمدة').addOptions(opts.map((o,i)=>({label:o[0],description:o[1],value:String(i)})));const sent=await msg.reply({embeds:[embed('اختيار العقوبة',`العضو: ${target}\nالسبب: ${clean(reason||'مخالفة')}\nاختر العقوبة لتنفيذها.`)],components:[new ActionRowBuilder().addComponents(menu)]});return sent;}
function createRankCard(member,u){const c=createCanvas(1000,360),x=c.getContext('2d');x.fillStyle='#111827';x.fillRect(0,0,1000,360);x.strokeStyle='#52627b';x.lineWidth=3;x.strokeRect(8,8,984,344);x.fillStyle='#1e293b';x.fillRect(30,30,940,300);x.fillStyle='#e5e7eb';x.font='bold 34px sans-serif';x.fillText(member.user.username,240,85);x.font='24px sans-serif';x.fillStyle='#aab5c5';x.fillText('@'+member.user.username,240,122);const chat=u.chat||{xp:0,level:0},voice=u.voice||{xp:0,level:0};const bar=(y,color,label,obj)=>{const need=(obj.level+1)*100,cur=obj.xp%need;x.fillStyle='#334155';x.fillRect(240,y,680,24);x.fillStyle=color;x.fillRect(240,y,680*Math.min(1,cur/need),24);x.fillStyle='#fff';x.font='bold 20px sans-serif';x.fillText(`${label} LVL ${obj.level}  ${obj.xp} XP  ${cur}/${need}`,240,y-14);};bar(190,'#3b82f6','CHAT',chat);bar(275,'#f59e0b','VOICE',voice);return c.toBuffer('image/png');}
async function sendPrivateRoleAnnouncement(guild,role,data){const ch=guild.channels.cache.get(cfg.privateRoleAnnouncementChannelId);if(!ch)return;const e=new EmbedBuilder().setColor(role.color||PURPLE).setTitle('💎 Private Role').setDescription(`**Role:** <@&${role.id}>\n**Role ID:** ${role.id}\n**Owner(s):** <@${data.ownerId}>\n**Point:** ${data.price||'-'}\n**Role Color:** #${role.hexColor}\n**Created:** <t:${Math.floor(data.created/1000)}:F>\n**Expires:** <t:${Math.floor(data.expires/1000)}:F>\n**Duration:** ${data.duration}` ).setFooter({text:'Yovn | Private Roles'}).setTimestamp();if(data.iconURL)e.setThumbnail(data.iconURL);await ch.send({embeds:[e]}).catch(()=>{});}
async function roleWizard(msg){if(!canPrivateRole(msg.member))return false;const ask=async(q)=>{await msg.reply({embeds:[embed('💎 إنشاء رول خاص',q)]});const col=msg.channel.createMessageCollector({filter:m=>m.author.id===msg.author.id,time:120000,max:1});return new Promise(resolve=>col.on('collect',resolve));};const nameMsg=await ask('أرسل اسم الرتبة.');if(!nameMsg)return;const name=nameMsg.content.slice(0,90);const colorMsg=await ask('أرسل لون HEX مثل `#8628FF`.');if(!colorMsg)return;const hex=colorMsg.content.trim().replace('#','');if(!/^[0-9a-fA-F]{6}$/.test(hex))return msg.reply('لون HEX غير صحيح. أعد المحاولة من البداية.');const iconMsg=await ask('أرسل صورة أو رابط صورة للأيقونة، أو `-` للتخطي.');if(!iconMsg)return;let iconURL=null;if(iconMsg.attachments.size)iconURL=iconMsg.attachments.first().url;else if(/^https?:\/\//i.test(iconMsg.content))iconURL=iconMsg.content.trim();const durMsg=await ask('أرسل المدة مثل `1h` أو `14d` أو `99y`.');if(!durMsg)return;const ms=durationMs(durMsg.content);if(ms<60000||ms>99*31536000000)return msg.reply('المدة غير صحيحة.');const priceMsg=await ask('أرسل سعر الرول أو `-` إذا غير معروض للبيع.');if(!priceMsg)return;const price=priceMsg.content.trim()==='-'?'-':Math.max(5,Math.min(60,parseInt(priceMsg.content,10)||5));const ownerMsg=await ask('منشن مالك الرول أو أرسل آيديه.');if(!ownerMsg)return;const owner=parseTarget(ownerMsg,ownerMsg.content);if(!owner)return msg.reply('لم أستطع العثور على العضو.');const role=await msg.guild.roles.create({name,color:parseInt(hex,16),reason:`Private role by ${msg.author.tag}`}).catch(()=>null);if(!role)return msg.reply('تعذر إنشاء الرتبة. تأكد من صلاحيات البوت وترتيب رتبته.');if(iconURL){try{await role.setIcon(iconURL);}catch{await msg.reply('تم إنشاء الرتبة لكن تعذر تعيين الأيقونة؛ تأكد من دعم السيرفر لأيقونات الرتب وصيغة الصورة.');}}await owner.roles.add(role).catch(()=>{});const data={ownerId:owner.id,created:Date.now(),expires:Date.now()+ms,duration:durMsg.content,price,iconURL};db.privateRoles[role.id]=data;saveDB();await sendPrivateRoleAnnouncement(msg.guild,role,data);await log(msg.guild,'إنشاء رول خاص',`الرول: ${role}\nالأونر: ${owner}\nالمنشئ: ${msg.author}`);await msg.reply({embeds:[embed('تم إنشاء الرول 💜',`**${role.name}**\nالمالك: ${owner}\nالمدة: ${durMsg.content}`)]});reactOK(msg);return true;}
async function expirePrivateRoles(){for(const [id,d] of Object.entries(db.privateRoles)){const guild=client.guilds.cache.get(cfg.guildId);if(!guild)continue;const role=guild.roles.cache.get(id);if(!role){delete db.privateRoles[id];continue;}if(!d.expiredAt&&Date.now()>=d.expires){for(const m of role.members.values())await m.roles.remove(role).catch(()=>{});d.expiredAt=Date.now();saveDB();await log(guild,'انتهاء مدة رول خاص',`الرول: ${role.name}\nبدأت مهلة التجديد 24 ساعة.`);}else if(d.expiredAt&&Date.now()>=d.expiredAt+86400000){await role.delete('انتهت مهلة تجديد الرول الخاص').catch(()=>{});delete db.privateRoles[id];saveDB();await log(guild,'حذف رول خاص منتهي',`تم حذف الرول ${id} بعد انتهاء مهلة التجديد.`);}}}
async function roleControl(msg){const owned=Object.entries(db.privateRoles).filter(([id,d])=>d.ownerId===msg.author.id && msg.guild.roles.cache.has(id));if(!owned.length)return;const menu=new StringSelectMenuBuilder().setCustomId(`myrolepick:${msg.author.id}`).setPlaceholder('اختر الرتبة الخاصة').addOptions(owned.slice(0,25).map(([id])=>({label:msg.guild.roles.cache.get(id).name.slice(0,100),value:id})));await msg.reply({embeds:[embed('💎 رولاتك الخاصة','اختر الرتبة التي تريد إدارتها.')],components:[new ActionRowBuilder().addComponents(menu)]});}
async function privateRolePanel(interaction,roleId){const role=interaction.guild.roles.cache.get(roleId),d=db.privateRoles[roleId];if(!role||!d||d.ownerId!==interaction.user.id)return;const menu=new StringSelectMenuBuilder().setCustomId(`myroleaction:${roleId}:${interaction.user.id}`).setPlaceholder('إدارة الرتبة').addOptions([{label:'تغيير الاسم',value:'name'},{label:'تغيير الأيقونة',value:'icon'},{label:'تغيير اللون',value:'color'},{label:'إعطاء الرتبة لعضو',value:'give'},{label:'سحب الرتبة من عضو',value:'take'},{label:'عرض الحاملين',value:'holders'},{label:'تغيير السعر',value:'price'},{label:'تغيير الأونر',value:'owner'},{label:'معلومات الرتبة',value:'info'}]);const e=embed('💎 إدارة الرتبة',`**${role.name}**\nاللون: #${role.hexColor}\nالمدة المتبقية: ${d.expiredAt?'بانتظار التجديد خلال 24 ساعة':fmt(d.expires-Date.now())}\nالسعر: ${d.price}`);await interaction.reply({embeds:[e],components:[new ActionRowBuilder().addComponents(menu)],ephemeral:true});}
async function openModal(interaction,id,title,label){const modal=new ModalBuilder().setCustomId(id).setTitle(title);modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('value').setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)));await interaction.showModal(modal);}
client.on('ready',async()=>{console.log(`Logged in as ${client.user.tag}`);setInterval(expirePrivateRoles,30000);setInterval(saveDB,30000);const g=client.guilds.cache.get(cfg.guildId);if(g){await getLogChannel(g);}});
client.on('messageCreate',async msg=>{if(!msg.guild||msg.author.bot)return;const content=msg.content||'';const prefix=db.settings.prefix||'!';const raw=content.startsWith(prefix)?content.slice(prefix.length).trim():content.trim();const parts=raw.split(/\s+/);const cmd=(parts.shift()||'').toLowerCase();const args=parts;const argText=args.join(' ');const isPrefixed=content.startsWith(prefix);
 // Anti-link, except creator channel and GIF links.
 if(msg.channel.id!==cfg.contentCreatorChannelId){const urls=[...content.matchAll(/https?:\/\/[^\s<>]+/gi)].map(x=>x[0]);const bad=urls.filter(u=>!(cfg.antiLinkAllowGif&&/\.(gif)(\?|$)/i.test(u)));if(bad.length){await msg.delete().catch(()=>{});await log(msg.guild,'Anti Link',`العضو: ${msg.author}\nالروم: ${msg.channel}\nتم حذف رابط مخالف.`);return;}}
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
   const utilityRoles=[['Muted','#808080','رتبة الإسكات'],['Prison','#111111','رتبة السجن']];
   const utilityResults=[];
   for(const [name,color,label] of utilityRoles){
    let role=msg.guild.roles.cache.find(r=>r.name===name);
    if(role){
     if(role.managed)throw new Error(`رتبة ${name} مُدارة ولا يمكن تعديلها.`);
     if(role.position>=botMember.roles.highest.position)throw new Error(`رتبة البوت أقل من رتبة ${name}. ارفع رتبة البوت فوقها.`);
     if(role.hexColor.toUpperCase()!==color)await role.setColor(color,`تحديث ${name} بواسطة ${msg.author.tag}`);
    }else{
     role=await msg.guild.roles.create({name,color,reason:`إنشاء ${label} بواسطة ${msg.author.tag}`});
    }
    utilityResults.push(`**${label}:** <@&${role.id}>`);
   }
   const palettePath=path.join(__dirname,'palette.png');
   const files=fs.existsSync(palettePath)?[new AttachmentBuilder(palettePath,{name:'palette.png'})]:[];
   const description='تم تجهيز 20 رتبة ألوان وتحديث الموجود منها بدون تكرار.\n\n'+result.map((r,i)=>`**${i+1}.** ${r}`).join('\n')+'\n\n'+utilityResults.join('\n');
   const e=embed('🎨 ألوان Yovn',description);
   if(files.length)e.setImage('attachment://palette.png');
   await msg.channel.send({embeds:[e],files});
   success=true;
  }catch(err){
   console.error('PABLO command error:',err);
   await msg.reply(`تعذر تنفيذ أمر الألوان: ${clean(err.message||'خطأ غير معروف')}\nتأكد أن للبوت صلاحية **Manage Roles** وأن رتبته أعلى من الرتب المطلوب تعديلها.`).catch(()=>{});
  }
 }
 else if(['rank','رانك'].includes(cmd)){const buffer=createRankCard(member,u);await msg.reply({files:[new AttachmentBuilder(buffer,{name:'rank.png'})]});success=true;}
 else if(cmd==='توب'){const rows=Object.entries(db.users).sort((a,b)=>b[1].chat.xp-a[1].chat.xp).slice(0,10);const voice=Object.entries(db.users).sort((a,b)=>b[1].voice.xp-a[1].voice.xp).slice(0,10);const lines=(arr)=>arr.map(([id,x],i)=>`${i+1}. <@${id}> — LVL ${x.chat.level||0} / ${x.chat.xp||0} XP`).join('\n')||'لا توجد بيانات';await msg.author.send({embeds:[embed('💬 Chat Top',lines(rows)),embed('🎙️ Voice Top',voice.map(([id,x],i)=>`${i+1}. <@${id}> — LVL ${x.voice.level||0} / ${x.voice.xp||0} XP`).join('\n')||'لا توجد بيانات')]}).then(()=>{success=true;}).catch(()=>{});}
 else if(['سجلي','تحذيراتي'].includes(cmd)){const warns=db.warnings[msg.author.id]||[];const punish=db.punishments[msg.author.id]||[];if(cmd==='تحذيراتي'){const e=embed('⚠️ تحذيراتك',warns.map((w,i)=>`**${i+1}.** ${w.reason}\nالتاريخ: <t:${Math.floor(w.time/1000)}:F>`).join('\n\n')||'ما عندك تحذيرات.');await msg.reply({embeds:[e]});}else{const count=t=>punish.filter(p=>p.type===t).length;await msg.reply({embeds:[embed('📋 سجلك',`السجن: ${count('prison')}\nالميوت: ${count('voice mute')}\nالإسكات: ${count('text mute')}\nالباند: ${count('ban')}\nالتايم: ${count('timeout')}\nالكيك: ${count('kick')}\nالتحذيرات: ${warns.length}`)]});}success=true;}
 else if(['تحذير'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!reason)return;db.warnings[target.id]??=[];db.warnings[target.id].push({reason,time:Date.now(),actor:msg.author.id});saveDB();await log(msg.guild,'تحذير',`العضو: ${target}\nالسبب: ${reason}\nالمنفذ: ${msg.author}`);await msg.reply({embeds:[embed('⚠️ تم تسجيل التحذير',`${target}\nالسبب: ${reason}`)]});success=true;}
 else if(['ميوت','اسكت','اسكات','سجن'].includes(cmd)){const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!canMod(member))return;if(cmd==='ميوت'&&!canVoiceMute(member))return;if(cmd==='ميوت')await startPunishMenu(msg,'voice',target,reason);else await startPunishMenu(msg,cmd==='سجن'?'prison':'text',target,reason);success=true;}
 else if(['تكلم','فك-ميوت','فكميوت'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);if(!target)return;const role=msg.guild.roles.cache.find(r=>r.name==='Muted');if(role)await target.roles.remove(role).catch(()=>{});await target.voice.setMute(false).catch(()=>{});await log(msg.guild,'فك ميوت',`العضو: ${target}\nالمنفذ: ${msg.author}`);success=true;}
 else if(['باند','بان','كسرة','ban'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!reason)return;await target.ban({reason});db.punishments[target.id]??=[];db.punishments[target.id].push({type:'ban',reason,end:0,actor:msg.author.id,created:Date.now()});saveDB();await log(msg.guild,'باند',`العضو: ${target.user.tag}\nالسبب: ${reason}\nالمنفذ: ${msg.author}`);success=true;}
 else if(['كيك','kick'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const reason=args.slice(1).join(' ');if(!target||!reason)return;await target.kick(reason);db.punishments[target.id]??=[];db.punishments[target.id].push({type:'kick',reason,end:0,actor:msg.author.id,created:Date.now()});saveDB();await log(msg.guild,'كيك',`العضو: ${target.user.tag}\nالسبب: ${reason}`);success=true;}
 else if(['تايم','timeout'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);const dur=args[1],reason=args.slice(2).join(' ');const ms=durationMs(dur);if(!target||!ms||!reason)return;await applyPunishment(msg.guild,target,'timeout',reason,ms,msg.author);success=true;}
 else if(['افراج','عفو','unprison'].includes(cmd)){if(!canMod(member))return;const target=parseTarget(msg,args[0]);if(!target)return;const ids=(db.prison[target.id]||[]).filter(id=>msg.guild.roles.cache.has(id));await target.roles.set(ids).catch(()=>{});delete db.prison[target.id];saveDB();success=true;}
 else if(['قفل','فتح'].includes(cmd)){if(!canMod(member)||msg.channel.id!==cfg.generalChatChannelId)return;await msg.channel.permissionOverwrites.edit(msg.guild.roles.everyone,{SendMessages:cmd==='فتح'?null:false});success=true;}
 else if(['سحب'].includes(cmd)){if(!member.roles.cache.has(cfg.pullRoleId))return;const target=parseTarget(msg,args[0]);if(!target||!member.voice.channel||!target.voice.channel)return;await target.voice.setChannel(member.voice.channel);success=true;}
 else if(['ودني'].includes(cmd)){if(!isAdmin(member))return;const target=parseTarget(msg,args[0]);if(!target?.voice.channel||!member.voice.channel)return;await member.voice.setChannel(target.voice.channel);success=true;}
 else if(['مسح','clear'].includes(cmd)){if(!isAdmin(member))return;const n=Math.min(100,Math.max(1,parseInt(args[0],10)||100));const deleted=await msg.channel.bulkDelete(n,true);await msg.channel.send({embeds:[embed('تم المسح',`تم حذف ${deleted.size} رسالة.`)]}).then(m=>setTimeout(()=>m.delete().catch(()=>{}),5000));success=true;}
 else if(['اكتب','say'].includes(cmd)){if(!isAdmin(member))return;const text=argText;const files=[...msg.attachments.values()].map(a=>a.url);if(!text&&!files.length)return;await msg.delete().catch(()=>{});await msg.channel.send({content:clean(text)||undefined,files});success=true;}
 else if(['bc','برودكاست'].includes(cmd)){if(!isAdmin(member))return;const text=argText;if(!text)return;await msg.reply({embeds:[embed('بدأ البرودكاست','سيتم الإرسال تدريجياً، وقد لا تستقبل بعض الحسابات الرسائل الخاصة.')]});let ok=0,fail=0;const members=await msg.guild.members.fetch();for(const m of members.values()){if(m.user.bot)continue;try{await m.send({content:clean(text)});ok++;}catch{fail++;}await new Promise(r=>setTimeout(r,1100));}await msg.channel.send({embeds:[embed('انتهى البرودكاست',`نجح: ${ok}\nفشل: ${fail}`)]});success=true;}
 else if(['رول','role'].includes(cmd)){success=!!(await roleWizard(msg));}
 else if(cmd==='myrole'){if(Object.values(db.privateRoles).some(d=>d.ownerId===msg.author.id)) {await roleControl(msg);success=true;}}
 else if(['زاجل','zajel'].includes(cmd)){const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('zajel:start').setLabel('أرسل زاجل').setEmoji('🕊️').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId('zajel:settings').setLabel('إعداداتي').setEmoji('⚙️').setStyle(ButtonStyle.Secondary));await msg.channel.send({embeds:[embed('🕊️ زاجل','أرسل رسالة لعضو في السيرفر بالخاص، باسمك أو بشكل مجهول. استخدم الزر للبدء.')],components:[row]});success=true;}
 else if(cmd==='تجديد'){if(!canPrivateRole(member))return;const role=msg.mentions.roles.first();const ms=durationMs(args.filter(a=>!a.startsWith('<@&')).join(''));if(!role||!ms||!db.privateRoles[role.id])return;const d=db.privateRoles[role.id];d.expires=Date.now()+ms;delete d.expiredAt;saveDB();success=true;}
 else if(cmd==='prefix'){if(!isAdmin(member))return;const p=args[0];if(!p||p.length>3)return;db.settings.prefix=p;saveDB();success=true;}
 else if(cmd==='لوق'){if(!isAdmin(member))return;const ch=await getLogChannel(msg.guild);await msg.reply(`قناة اللوق: ${ch||'تعذر الإنشاء'}`);success=true;}
 if(success)reactOK(msg);
});
client.on('interactionCreate',async i=>{try{
 if(i.isStringSelectMenu()&&i.customId.startsWith('punish:')){const [,type,targetId,actorId,encoded]=i.customId.split(':');if(i.user.id!==actorId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const idx=Number(i.values[0]);const [reason,dur]=punishmentOptions[type][idx];const member=await i.guild.members.fetch(targetId);await applyPunishment(i.guild,member,type,reason,durationMs(dur),await i.guild.members.fetch(actorId));await i.update({embeds:[embed('تم تنفيذ العقوبة',`${member}\n${reason}\nالمدة: ${dur}`)],components:[]});}
 else if(i.isStringSelectMenu()&&i.customId.startsWith('myrolepick:')){if(i.user.id!==i.customId.split(':')[1])return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});await privateRolePanel(i,i.values[0]);}
 else if(i.isStringSelectMenu()&&i.customId.startsWith('myroleaction:')){const [,rid,ownerId]=i.customId.split(':');if(i.user.id!==ownerId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const role=i.guild.roles.cache.get(rid),d=db.privateRoles[rid];if(!role||!d||d.ownerId!==i.user.id)return i.reply({content:'لا تملك هذه الرتبة.',ephemeral:true});const action=i.values[0];if(action==='holders'){return i.reply({content:role.members.map(m=>m.user.tag).join('\n').slice(0,1900)||'لا يوجد حاملون.',ephemeral:true});}if(action==='info'){return i.reply({embeds:[embed('معلومات الرتبة',`الاسم: ${role.name}\nالأونر: <@${d.ownerId}>\nالسعر: ${d.price}\nالانتهاء: <t:${Math.floor(d.expires/1000)}:F>\nالمدة: ${d.duration}`)],ephemeral:true});}if(['name','color','icon','price'].includes(action)){return openModal(i,`rolemodal:${rid}:${action}`,`تعديل ${action}`,{name:'الاسم الجديد',color:'HEX مثل #8628FF',icon:'رابط الصورة أو -',price:'السعر أو -'}[action]);}if(['give','take','owner'].includes(action)){const sel=new UserSelectMenuBuilder().setCustomId(`roleuser:${rid}:${action}:${ownerId}`).setPlaceholder('اختر عضواً').setMinValues(1).setMaxValues(1);return i.reply({components:[new ActionRowBuilder().addComponents(sel)],ephemeral:true});}}
 else if(i.isUserSelectMenu()&&i.customId.startsWith('roleuser:')){const [,rid,action,ownerId]=i.customId.split(':');if(i.user.id!==ownerId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const role=i.guild.roles.cache.get(rid),d=db.privateRoles[rid],member=await i.guild.members.fetch(i.values[0]);if(!role||!d||d.ownerId!==i.user.id)return i.reply({content:'غير مسموح.',ephemeral:true});if(action==='give')await member.roles.add(role);if(action==='take')await member.roles.remove(role);if(action==='owner'){d.ownerId=member.id;await member.roles.add(role);saveDB();}return i.reply({content:'تم تنفيذ العملية.',ephemeral:true});}
 else if(i.isModalSubmit()&&i.customId.startsWith('rolem​odal:')){} // compatibility guard
 else if(i.isButton()&&i.customId==='zajel:start'){const sel=new UserSelectMenuBuilder().setCustomId(`zajel:user:${i.user.id}`).setPlaceholder('اختر المستلم').setMinValues(1).setMaxValues(1);return i.reply({content:'اختر الشخص الذي تريد إرسال الزاجل إليه.',components:[new ActionRowBuilder().addComponents(sel)],ephemeral:true});}
 else if(i.isButton()&&i.customId==='zajel:settings'){const blocked=db.zajel.blocked[i.user.id]||[];return i.reply({embeds:[embed('إعدادات زاجل',`عدد الأشخاص المحظورين لديك: ${blocked.length}`)],ephemeral:true});}
 else if(i.isUserSelectMenu()&&i.customId.startsWith('zajel:user:')){const senderId=i.customId.split(':')[2];if(i.user.id!==senderId)return i.reply({content:'هذه القائمة ليست لك.',ephemeral:true});const targetId=i.values[0];if(targetId===senderId)return i.reply({content:'ما تقدر ترسل زاجل لنفسك.',ephemeral:true});if((db.zajel.blocked[targetId]||[]).includes(senderId))return i.reply({content:'هذا العضو حاظرك من استقبال زاجلك.',ephemeral:true});const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`zajel:mode:${targetId}:named`).setLabel('باسمي').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId(`zajel:mode:${targetId}:anon`).setLabel('مجهول').setStyle(ButtonStyle.Secondary));return i.reply({content:'اختر طريقة ظهور اسمك.',components:[row],ephemeral:true});}
 else if(i.isButton()&&i.customId.startsWith('zajel:mode:')){const [, ,targetId,mode]=i.customId.split(':');const modal=new ModalBuilder().setCustomId(`zajel:send:${targetId}:${mode}`).setTitle('إرسال زاجل');modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('body').setLabel('اكتب رسالتك').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500)));return i.showModal(modal);}
 else if(i.isButton()&&i.customId.startsWith('zajel:reply:')){const senderId=i.customId.split(':')[2];const modal=new ModalBuilder().setCustomId(`zajel:replymodal:${senderId}`).setTitle('الرد على الزاجل');modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('body').setLabel('اكتب ردك').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500)));return i.showModal(modal);}
 else if(i.isButton()&&i.customId.startsWith('zajel:block:')){const senderId=i.customId.split(':')[2];db.zajel.blocked[i.user.id]??=[];if(!db.zajel.blocked[i.user.id].includes(senderId))db.zajel.blocked[i.user.id].push(senderId);saveDB();return i.reply({content:'تم حظر المرسل من إرسال زاجل لك.',ephemeral:true});}
 else if(i.isModalSubmit()&&i.customId.startsWith('zajel:send:')){const [, ,targetId,mode]=i.customId.split(':');const body=i.fields.getTextInputValue('body');const target=await client.users.fetch(targetId);const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`zajel:reply:${i.user.id}`).setLabel('رد').setEmoji('↩️').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId(`zajel:block:${i.user.id}`).setLabel('حظر المرسل').setStyle(ButtonStyle.Secondary));const senderLabel=mode==='anon'?'شخص مجهول':`من ${i.user.tag}`;await target.send({embeds:[embed('🕊️ وصلك زاجل',`**${senderLabel}**\n\n${clean(body)}`)],components:[row]});return i.reply({content:'تم إرسال الزاجل بنجاح.',ephemeral:true});}
 else if(i.isModalSubmit()&&i.customId.startsWith('zajel:replymodal:')){const senderId=i.customId.split(':')[2];const sender=await client.users.fetch(senderId);await sender.send({embeds:[embed('🕊️ وصلك رد على زاجلك',`**الرد:**\n${clean(i.fields.getTextInputValue('body'))}`)]});return i.reply({content:'تم إرسال ردك.',ephemeral:true});}
 else if(i.isModalSubmit()&&i.customId.startsWith('rolemodal:')){const [,rid,action]=i.customId.split(':');const role=i.guild.roles.cache.get(rid),d=db.privateRoles[rid];if(!role||!d||d.ownerId!==i.user.id)return i.reply({content:'غير مسموح.',ephemeral:true});const v=i.fields.getTextInputValue('value').trim();if(action==='name')await role.setName(v);if(action==='color'&&/^#?[0-9a-fA-F]{6}$/.test(v))await role.setColor(parseInt(v.replace('#',''),16));if(action==='icon'&&v!=='-')await role.setIcon(v);if(action==='price')d.price=v==='-'?'-':Math.max(5,Math.min(60,parseInt(v,10)||5));saveDB();await i.reply({content:'تم التحديث.',ephemeral:true});}
 }catch(e){console.error('Interaction error',e);if(i.isRepliable()&&!i.replied&&!i.deferred)i.reply({content:'حدث خطأ أثناء تنفيذ العملية. تحقق من صلاحيات البوت.',ephemeral:true}).catch(()=>{});}});
client.on('voiceStateUpdate',(oldS,newS)=>{const id=newS.id;if(oldS.channelId===newS.channelId)return;if(oldS.channelId){const start=db.voiceSessions[id];if(start){const mins=Math.floor((Date.now()-start)/60000);const u=db.users[id]??={chat:{xp:0,level:0},voice:{xp:0,level:0}};u.voice.xp+=mins*cfg.xp.voicePerMinute;u.voice.level=Math.floor(Math.sqrt(u.voice.xp/100));delete db.voiceSessions[id];saveDB();}}if(newS.channelId)db.voiceSessions[id]=Date.now();});
async function createWelcomeCard(member){
 const templatePath=path.join(__dirname,cfg.welcomeImage||'welcome.png');
 if(!fs.existsSync(templatePath))throw new Error(`Welcome template not found: ${templatePath}`);
 const template=await loadImage(templatePath);
 const canvas=createCanvas(template.width,template.height);
 const ctx=canvas.getContext('2d');
 // Put the member avatar inside the empty circular opening, then draw the original artwork over it.
 const avatarUrl=member.user.displayAvatarURL({extension:'png',size:512});
 const avatarResponse=await fetch(avatarUrl);
 if(!avatarResponse.ok)throw new Error(`Could not fetch avatar: ${avatarResponse.status}`);
 const avatar=await loadImage(Buffer.from(await avatarResponse.arrayBuffer()));
 const cx=350,cy=352,r=202;
 ctx.save();
 ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.closePath();ctx.clip();
 const scale=Math.max((r*2)/avatar.width,(r*2)/avatar.height);
 const aw=avatar.width*scale,ah=avatar.height*scale;
 ctx.drawImage(avatar,cx-aw/2,cy-ah/2,aw,ah);
 ctx.restore();
 ctx.drawImage(template,0,0,template.width,template.height);
 // Place the member name on the clear right-hand area without changing the artwork.
 const name='@'+(member.user.globalName||member.user.username);
 let fontSize=76;
 ctx.textAlign='center';ctx.textBaseline='middle';
 do{ctx.font=`bold ${fontSize}px sans-serif`;if(ctx.measureText(name).width<=650)break;fontSize-=3;}while(fontSize>30);
 ctx.shadowColor='#8B35FF';ctx.shadowBlur=22;ctx.fillStyle='#FFFFFF';
 ctx.fillText(name,1010,365,670);
 ctx.shadowBlur=0;
 return canvas.toBuffer('image/png');
}
client.on('guildMemberAdd',async member=>{
 const arr=db.antiRaid.joins.filter(t=>Date.now()-t<cfg.antiRaid.joinWindowSeconds*1000);
 arr.push(Date.now());db.antiRaid.joins=arr;saveDB();
 if(arr.length>=cfg.antiRaid.joinThreshold)await log(member.guild,'تنبيه Anti-Raid',`دخول ${arr.length} أعضاء خلال ${cfg.antiRaid.joinWindowSeconds} ثانية.`);
 const ch=member.guild.channels.cache.get(cfg.welcomeChannelId);
 if(!ch)return;
 const content=`𝘔𝘦𝘮𝘣𝘦𝘳 : ${member}\n\n𝘉𝘺 : <@433015871032655901>\n\n𝘛𝘪𝘤𝘬𝘦𝘵 : https://discord.com/channels/1564995425331847341/1575407370639773746\n\n𝘚𝘶𝘨𝘨𝘦𝘴𝘵𝘪𝘰𝘯𝘴 : https://discord.com/channels/1564995425331847341/1575407590496804985\n\n𝘙𝘶𝘭𝘦𝘴 : https://discord.com/channels/1564995425331847341/1565000936043061448\n\n𝘕𝘦𝘸𝘴 : https://discord.com/channels/1564995425331847341/1575284606670741575`;
 try{
  const card=await createWelcomeCard(member);
  await ch.send({content,files:[new AttachmentBuilder(card,{name:'welcome.png'})]});
 }catch(err){
  console.error('Welcome card error:',err);
  // Keep the welcome message working even if the image cannot be rendered.
  await ch.send({content});
 }
});
client.on('channelDelete',ch=>{if(ch.guild)log(ch.guild,'حذف روم',`الاسم: ${ch.name}\nالآيدي: ${ch.id}\nالنوع: ${ch.type}`);});
client.on('channelCreate',ch=>{if(ch.guild)log(ch.guild,'إنشاء روم',`الاسم: ${ch.name}\nالآيدي: ${ch.id}`);});
client.on('channelUpdate',(a,b)=>{if(b.guild)log(b.guild,'تعديل روم',`الروم: ${b}\nالاسم السابق: ${a.name}\nالاسم الجديد: ${b.name}`);});
client.on('roleDelete',r=>log(r.guild,'حذف رتبة',`الرتبة: ${r.name}\nالآيدي: ${r.id}`));
client.on('roleCreate',r=>log(r.guild,'إنشاء رتبة',`الرتبة: ${r.name}\nالآيدي: ${r.id}`));
client.on('roleUpdate',(a,b)=>log(b.guild,'تعديل رتبة',`الرتبة: ${b.name}\nاللون: #${b.hexColor}`));
client.on('guildMemberUpdate',(a,b)=>{const added=b.roles.cache.filter(r=>!a.roles.cache.has(r.id));const removed=a.roles.cache.filter(r=>!b.roles.cache.has(r.id));for(const r of added.values())log(b.guild,'إعطاء رتبة',`${b}\n${r.name}`);for(const r of removed.values())log(b.guild,'سحب رتبة',`${b}\n${r.name}`);if(a.nickname!==b.nickname)log(b.guild,'تغيير اسم',`${b}\n${a.nickname||a.user.username} ← ${b.nickname||b.user.username}`);});
client.on('messageDelete',m=>{if(m.guild&&!m.author?.bot)log(m.guild,'حذف رسالة',`العضو: ${m.author||'غير معروف'}\nالروم: ${m.channel}\nالمحتوى: ${clean(m.content||'غير متوفر')}`);});
client.on('messageUpdate',(a,b)=>{if(b.guild&&!b.author?.bot&&a.content!==b.content)log(b.guild,'تعديل رسالة',`العضو: ${b.author}\nالروم: ${b.channel}\nقبل: ${clean(a.content)}\nبعد: ${clean(b.content)}`);});
client.on('guildBanAdd',(ban)=>log(ban.guild,'حظر عضو',`${ban.user.tag}`));
client.on('guildBanRemove',(ban)=>log(ban.guild,'فك حظر',`${ban.user.tag}`));
client.login(TOKEN);
