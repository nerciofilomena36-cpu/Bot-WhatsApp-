import v8 from 'node:v8';
// FAST SHOP 24H — Bot WhatsApp
import express from 'express';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, Browsers, makeCacheableSignalKeyStore, normalizeMessageContent } from '@whiskeysockets/baileys';
// Guarda mensagens recentes (para reenviar quando o WhatsApp pede de novo) e info dos grupos
const msgCache = new Map();
const grpCache = new Map();
const guardaMsg = (m) => { if (!m?.key?.id || !m.message) return; msgCache.set(m.key.id, m.message); if (msgCache.size > 800) msgCache.delete(msgCache.keys().next().value); };
import { useSupabaseAuthState, gravarTudo } from './auth.js';
import { rpc, configOk } from './db.js';
import { xmlTasker } from './tasker.js';
import { responder, ehHumanoPedido } from './logic.js';

const PORT = process.env.PORT || 3000;
const PAINEL_SENHA = process.env.PAINEL_SENHA || '';
const log = pino({ level: 'silent' });

// Números do bot (o 1º é o principal; os avisos de pedidos saem por ele). Editável no Render: BOT_NUMEROS
const NUMEROS = (process.env.BOT_NUMEROS || '258848033355,258842286799').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean)
  .map((n) => (n.length === 9 ? '258' + n : n));
// Tabela de preços fixa do 2º número (842286799)
const TABELA_2 = "*📶 PACOTES DIÁRIOS – 24 HORAS*\n🔹️ *400MB - 10MT*\n🔹*512 MB — 12MT*\n🔹*850 MB — 20 MT*\n🔹*1 GB — 23 MT*\n🔹*1,2 GB — 28 MT 🆕*\n🔹*1,6 GB — 38 MT 🆕*\n🔹*2 GB — 46 MT*\n🔹*2,5 GB — 60 MT 🆕*\n🔹*3 GB —69  MT*\n🔹*4 GB — 92 MT*\n🔹*5 GB — 115 MT*\n🔹*10 GB — 230 MT 🆕*\n\n━━━━━━━━━━━━━━\n\n*📅 PACOTES SEMANAIS – VALIDADE: 7 DIAS*\n\n🌐 *1,7 GB — 50MT*\n🌐 *2,9 GB — 85 MT*\n🌐 *3,4 GB — 105 MT*\n🌐 *5,2 GB — 155 MT*\n🌐*7,1 GB — 195 MT*\n\n━━━━━━━━━━━━━━\n\n*📆 PACOTES MENSAIS – VALIDADE: 30 DIAS*\n🔸️  *2,8GB - 95 MT*\n🔸️ *3, 2GB - 120MT*\n🔸 *4 GB — 140MT*\n🔸*5 GB — 154 MT*\n🔸*10 GB — 280 MT*\n🔸*15 GB — 395 MT*\n\n*⚠️ NOTA IMPORTANTE:*\n*❌ Para ativar os pacotes mensais, a linha não pode ter Txuna.*";
const TABELAS = [null, TABELA_2];
// Formas de pagamento próprias do 2º número
const PAGAMENTO_2 = "💳 *FORMAS DE PAGAMENTO* 🇲🇿\n\n📱 *M-Pesa: 852562445*\n👤 *MAURICIO JORGE MUHOLOVE*\n\n📲 *e-Mola: 876028401*\n👤 *MAURICIO JORGE MUHOLOVE*\n\n🏦 *BIM:* *1248240524*\n👤 *MAURICIO JORGE MUHOLOVE*";
const PAGAMENTOS = [null, PAGAMENTO_2];
// Pagamento mostrado NOS GRUPOS ativados do número principal (848033355)
const PAGAMENTO_GRUPO_1 = "📩 COMO FAZER O PEDIDO\n\n1️⃣ Envie o texto da transferência\n2️⃣ Informe o número da Vodacom que irá receber o pacote.\n\n💳 PAGAMENTOS\n\n📱 M-Pesa - 848033355\n👤 Nercio \n\n📱 e-Mola - 869875020\n👤 Nercio Filomena \n\n\n⚠️ IMPORTANTE\n\n• Para saldo envia o valor no mpesa.\n• Envie apenas valores que constam na tabela\n• Transferências SIMO não são aceites";
const PAGAMENTOS_GRUPO = [PAGAMENTO_GRUPO_1, null];
// Tabela própria de um grupo específico, pelo código do link de convite (chat.whatsapp.com/CODIGO)
const TABELAS_POR_LINK = {
  FGCCPaw34WPDkvGkLjyccm: "*🌐 TABELA DE NET/ SALDO 📱*\n*Promo=100GB = 2480MT*\n\n- 🛜10GB🌐 = 250MT\n\n\n- 🛜5GB🌐 = 130MT\n\n2GB=55\n\n- ☎️50📱 = 45MT\n\n\n- ☎️100📱 = 90MT\n\n- ☎️500📱= 420MT\n\n\n- ☎️1000📱 = 815MT\n\n- Acima de 3k-810\n\n*Tá duro mano*\n\n\n\n✅Confiança é tudo!",
};
const tabelaPorGrupo = new Map(); // jid do grupo -> tabela
async function resolveLinks(s) {
  for (const [cod, tab] of Object.entries(TABELAS_POR_LINK)) {
    if ([...tabelaPorGrupo.values()].includes(tab)) continue;
    try { const g = await s.groupGetInviteInfo(cod); if (g?.id) { tabelaPorGrupo.set(g.id, tab); console.log('tabela do grupo', g.subject, g.id); } }
    catch (e) { console.error('link', cod, e.message); }
  }
}

// ---------- Comprovativos M-Pesa / e-Mola → megas automáticos ----------
export function lerComprovativo(t) {
  const T = String(t || '').toUpperCase();
  if (!/\b(MT|MZN)\b|\dMT/.test(T) || !/(CONFIRMAD|TRANSFERI|ENVIASTE|PAGASTE|TRANSAC|TRANSACTION|ID)/.test(T)) return null;
  const forte = T.match(/(?:CONFIRMADO|ID DA TRANSAC[AÃ]O|ID DE TRANSAC[AÃ]O|TRANSACTION ID|REF(?:ER[EÊ]NCIA)?)\s*[:.]?\s*([A-Z0-9][A-Z0-9.]{6,24}[A-Z0-9])/);
  if (forte && /[A-Z]/.test(forte[1]) && /\d/.test(forte[1])) return forte[1];
  const toks = (T.match(/\b[A-Z0-9][A-Z0-9.]{6,24}[A-Z0-9]\b/g) || []).filter((w) => /[A-Z]/.test(w) && /\d/.test(w) && !/^\d+(\.\d+)*MT$/.test(w) && !/^(MZN|MT)/.test(w));
  return toks.sort((a, b) => b.length - a.length)[0] || null;
}
export function numerosMsg(t) {
  const sem = String(t || '').replace(/(para|to|p\/)\s*:?\s*(\+?258)?\s*8[2-7][\d ]{7,10}/gi, ' ');
  return [...sem.matchAll(/(?:\+?258)?\s*(8[45]\d{7})(?!\d)/g)].map((x) => x[1]);
}
// ---------- Fila do Tasker (MEGAS 24 SMS): números capturados dos grupos → SMS pelo Tasker ----------
// Uma fila separada por número do bot (?de=848033355). Sem ?de= usa a fila 'geral' (antiga).
let filas = {}; // de -> { fila: [{ n, t }], enviados: [n] }
const deFila = (x) => numMZ(x) || 'geral';
const F = (x) => { const d = deFila(x); return (filas[d] ||= { fila: [], enviados: [] }); };
rpc('bot_auth_get', { p_keys: ['tasker-filas', 'tasker-fila', 'tasker-enviados'] }).then((r) => {
  if (r?.['tasker-filas']) filas = JSON.parse(r['tasker-filas']);
  else filas = { geral: { fila: JSON.parse(r?.['tasker-fila'] || '[]'), enviados: JSON.parse(r?.['tasker-enviados'] || '[]') } };
}).catch(() => {});
// Nomes (pushName do WhatsApp) por número, para o Tasker pôr no SMS
let nomesTasker = {};
rpc('bot_auth_get', { p_keys: ['tasker-nomes'] }).then((r) => { nomesTasker = JSON.parse(r?.['tasker-nomes'] || '{}'); }).catch(() => {});
let tNomes = null;
function nomeAdd(x, nome) {
  const n = numMZ(String(x || '').split('@')[0].split(':')[0]);
  const limpo = String(nome || '').normalize('NFC').replace(/[^\p{L}\s'-]/gu, ' ').trim().split(/\s+/)[0] || '';
  if (!n || limpo.length < 2 || nomesTasker[n] === limpo) return;
  nomesTasker[n] = limpo.charAt(0).toUpperCase() + limpo.slice(1).toLowerCase();
  clearTimeout(tNomes); tNomes = setTimeout(() => rpc('bot_auth_set', { p_data: { 'tasker-nomes': JSON.stringify(nomesTasker) } }).catch(() => {}), 30_000);
}
let chaveTasker = process.env.TASKER_CHAVE || '';
// Telefones autorizados a usar a app Net Fast SMS (o dono aprova cada um)
let aparelhos = {};
rpc('bot_auth_get', { p_keys: ['app-aparelhos'] }).then((r) => { aparelhos = JSON.parse(r?.['app-aparelhos'] || '{}'); }).catch(() => {});
const guardaAparelhos = () => rpc('bot_auth_set', { p_data: { 'app-aparelhos': JSON.stringify(aparelhos) } }).catch(() => {});
const codAparelho = (id) => String(id || '').replace(/[^a-z0-9]/gi, '').slice(0, 6).toUpperCase();
rpc('bot_auth_get', { p_keys: ['tasker-chave'] }).then((r) => { if (r?.['tasker-chave']) chaveTasker = r['tasker-chave']; }).catch(() => {});
const novaChave = () => Array.from({ length: 20 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 56)]).join('');
const guardaFila = () => rpc('bot_auth_set', { p_data: { 'tasker-filas': JSON.stringify(filas) } }).catch(() => {});
const numMZ = (x) => { const d = String(x || '').replace(/\D/g, '').replace(/^258(?=\d{9}$)/, ''); return /^8[2-7]\d{7}$/.test(d) ? d : null; };
function filaAdd(nums, de) {
  let novos = 0; const Q = F(de);
  for (const x of nums) {
    const n = numMZ(x);
    if (n && !Q.fila.some((y) => y.n === n) && !Q.enviados.includes(n)) { Q.fila.push({ n, t: Date.now() }); novos++; }
  }
  if (novos) guardaFila();
  return novos;
}
// Números (não @lid) dos membros de um grupo
const membrosNum = (g) => (g.participants || []).map((p) => [p.phoneNumber, p.id, p.jid].find((x) => String(x || '').endsWith('@s.whatsapp.net'))).filter(Boolean).map((x) => x.split('@')[0].split(':')[0]);
const novaSessao = (num, i, extra) => ({
  id: extra ? `x${num}:` : i === 0 ? '' : `s${i + 1}:`, // prefixo das chaves no Supabase ('' = sessão antiga, continua ligada)
  nome: i === 0 ? 'Número principal' : `Número ${i + 1}`,
  extra: !!extra, // adicionado pelo painel
  padrao: num,
  pagamento: PAGAMENTOS[i] || null,
  pagamentoGrupo: PAGAMENTOS_GRUPO[i] || null, // pagamento próprio (null = do Supabase)
  tabela: TABELAS[i] || null, // tabela de preços própria deste número (null = tabela do site)
  sock: null,
  pedirCodigo: null,
  grupos: new Set(), antilink: new Set(), antilinkOff: new Set(), avisos: {},
  textos: {}, // textos mudados pelo dono no WhatsApp (!tabela / !pagamento)
  st: { estado: 'A iniciar', qr: null, codigo: null, numero: null, erro: null, enviados: 0, respostas: 0 },
});
const SESSOES = NUMEROS.map((num, i) => novaSessao(num, i, false));
// Números adicionados no painel (guardados no Supabase)
const guardaExtras = () => rpc('bot_auth_set', { p_data: { 'cfg-numeros-extra': JSON.stringify(SESSOES.filter((x) => x.extra).map((x) => x.padrao)) } });
const pausa = new Map(); // sessão+jid -> até quando o bot fica calado (suporte humano / dono respondeu)
const ultimaResp = new Map(); // anti-spam
// Grupos: o bot só responde nos grupos ATIVADOS. Para ativar, o dono escreve !ativarbot dentro do grupo
// (com o WhatsApp desse número). Para desligar: !desativarbot. Fica guardado no Supabase.
const GRUPOS_ENV = (process.env.BOT_GRUPOS || '').split(',').map((x) => x.trim()).filter((x) => x.endsWith('@g.us'));
async function carregaGrupos(S) {
  try { const r = await rpc('bot_auth_get', { p_keys: [S.id + 'cfg-grupos'] }); S.grupos = new Set(JSON.parse(r?.[S.id + 'cfg-grupos'] || '[]')); }
  catch { S.grupos = S.grupos || new Set(); }
}
async function carregaTextos(S) {
  try { const r = await rpc('bot_auth_get', { p_keys: [S.id + 'cfg-textos'] }); S.textos = JSON.parse(r?.[S.id + 'cfg-textos'] || '{}'); }
  catch { S.textos = S.textos || {}; }
}
const guardaTextos = (S) => rpc('bot_auth_set', { p_data: { [S.id + 'cfg-textos']: JSON.stringify(S.textos) } });
const guardaGrupos = (S) => rpc('bot_auth_set', { p_data: { [S.id + 'cfg-grupos']: JSON.stringify([...S.grupos]) } });
// Anti-link: AUTOMÁTICO em todos os grupos (onde o bot é admin), exceto os desligados com !antilink off; apaga links, vídeos e stickers de quem não é admin; 3 avisos → remove
async function carregaAntilink(S) {
  try { const r = await rpc('bot_auth_get', { p_keys: [S.id + 'cfg-antilink', S.id + 'cfg-antilink-off', S.id + 'cfg-avisos'] }); S.antilink = new Set(JSON.parse(r?.[S.id + 'cfg-antilink'] || '[]')); S.antilinkOff = new Set(JSON.parse(r?.[S.id + 'cfg-antilink-off'] || '[]')); S.avisos = JSON.parse(r?.[S.id + 'cfg-avisos'] || '{}') || {}; }
  catch { S.antilink = S.antilink || new Set(); S.antilinkOff = S.antilinkOff || new Set(); S.avisos = S.avisos || {}; }
}
const guardaAntilink = (S) => rpc('bot_auth_set', { p_data: { [S.id + 'cfg-antilink']: JSON.stringify([...S.antilink]), [S.id + 'cfg-antilink-off']: JSON.stringify([...S.antilinkOff]) } });
const guardaAvisos = (S) => rpc('bot_auth_set', { p_data: { [S.id + 'cfg-avisos']: JSON.stringify(S.avisos) } });
const metaCache = new Map();
async function metaGrupo(s, jid, fresco) {
  const c = metaCache.get(jid);
  if (!fresco && c && Date.now() - c.t < 5 * 60_000) return c.m;
  const m = await s.groupMetadata(jid); metaCache.set(jid, { t: Date.now(), m }); return m;
}
const RE_LINK = /(https?:\/\/|www\.|chat\.whatsapp\.com|wa\.me\/|\b[a-z0-9-]{2,}\.(com|net|org|info|xyz|link|site|online|shop|store|app|io|me|ly|co|mz|br|pt|tk|ml|ga|gl|gg|tv|top|club|vip|bit)\b(\/|\s|$))/i;
const avisadoSemAdmin = new Set();
async function antilink(S, s, m, msg, jid) {
  const tipos = Object.keys(msg || {});
  const texto = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || msg.documentMessage?.caption || '';
  const proibido = tipos.some((t) => ['stickerMessage', 'videoMessage', 'ptvMessage', 'lottieStickerMessage'].includes(t)) || !!msg.extendedTextMessage?.matchedText || RE_LINK.test(texto);
  if (!proibido) return false;
  const so = (x) => String(x || '').split(':')[0].split('@')[0];
  const autorIds = [m.key.participant, m.key.participantPn, m.key.participantAlt, m.participant].filter(Boolean).map(so);
  const meus = [s.user?.id, s.user?.lid].filter(Boolean).map(so);
  let meta; try { meta = await metaGrupo(s, jid); } catch (e) { console.error('antilink meta', e.message); return false; }
  const idsP = (p) => [p.id, p.phoneNumber, p.lid, p.jid].filter(Boolean).map(so);
  const autor = (meta.participants || []).find((p) => idsP(p).some((x) => autorIds.includes(x)));
  if (autor?.admin) return false; // admins podem
  const eu = (meta.participants || []).find((p) => idsP(p).some((x) => meus.includes(x)));
  if (!eu?.admin) {
    if (S.antilink.has(jid) && !avisadoSemAdmin.has(S.id + jid)) { avisadoSemAdmin.add(S.id + jid); await avisarDono(S, `⚠️ Anti-link ligado no grupo "${meta.subject || jid}", mas este número NÃO é admin lá. Torna-o admin para eu poder apagar e remover.`); }
    metaCache.delete(jid); return false;
  }
  const alvo = m.key.participant || autor?.id;
  await s.sendMessage(jid, { delete: m.key }).catch((e) => console.error('antilink apagar', e.message));
  const G = (S.avisos[jid] = S.avisos[jid] || {}); const k = so(alvo);
  G[k] = (G[k] || 0) + 1;
  const n = G[k];
  const mid = () => 'BOT' + Date.now().toString(16).toUpperCase();
  if (n >= 3) {
    await s.sendMessage(jid, { text: `🚫 @${k} atingiu 3 avisos e foi removido do grupo.\nNão é permitido enviar links, vídeos ou stickers.`, mentions: [alvo] }, { messageId: mid() }).catch(() => {});
    await s.groupParticipantsUpdate(jid, [alvo], 'remove').catch((e) => console.error('antilink remover', e.message));
    delete G[k]; metaCache.delete(jid);
  } else {
    await s.sendMessage(jid, { text: `⚠️ @${k}, não é permitido enviar links, vídeos ou stickers neste grupo.\nAviso ${n} de 3. Ao 3º aviso serás removido.`, mentions: [alvo] }, { messageId: mid() }).catch(() => {});
  }
  await guardaAvisos(S).catch(() => {});
  console.log('antilink', S.padrao, jid, k.slice(-6), n);
  return true;
}

async function iniciar(S) {
  const st = S.st;
  if (!configOk()) { st.estado = 'Falta configurar SUPABASE_URL, SUPABASE_ANON_KEY e BOT_SECRET'; return; }
  if (S.sock) { try { S.sock.end(undefined); } catch {} S.sock = null; }
  const { state, saveCreds, reset } = await useSupabaseAuthState(S.id);
  await carregaGrupos(S);
  await carregaTextos(S);
  await carregaAntilink(S);
  if (!versaoWA) try { versaoWA = (await fetchLatestBaileysVersion()).version; } catch {}
  const version = versaoWA;
  const s = makeWASocket({ auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, log) }, logger: log, version, getMessage: async (k) => msgCache.get(k.id), cachedGroupMetadata: async (jid) => grpCache.get(jid), browser: Browsers.ubuntu('Chrome'), markOnlineOnConnect: false, syncFullHistory: false });
  // Correção Baileys #2858: o WhatsApp manda estados como <status> e, sem ack, segura as mensagens e corta a ligação (500 ack) a cada ~50 min
  let nStatusAck = 0;
  s.ws.on('CB:status', (node) => {
    try {
      const a = node.attrs || {};
      const attrs = { id: a.id, to: a.from, class: 'status' };
      if (a.type) attrs.type = a.type;
      if (a.participant) attrs.participant = a.participant;
      if (a.recipient) attrs.recipient = a.recipient;
      s.sendNode({ tag: 'ack', attrs }).catch(() => {});
      if (nStatusAck++ === 0) console.log('status ack ativo', S?.padrao || '');
    } catch (e) { console.log('status ack erro', e.message); }
  });
  S.sock = s;
  st.estado = 'A ligar';

  s.ev.on('creds.update', () => saveCreds().catch((e) => (st.erro = e.message)));
  s.ev.on('groups.update', (L) => { for (const g of L) grpCache.delete(g.id); });
  s.ev.on('group-participants.update', async (u) => {
    grpCache.delete(u.id); metaCache.delete(u.id);
    try {
      if (u.action !== 'add' || !u.participants?.length) return;
      const T = S.textos[u.id] || {};
      if (T.boasvindasOff) return;
      const so = (x) => String(x || '').split(':')[0].split('@')[0];
      const meus = [s.user?.id, s.user?.lid].filter(Boolean).map(so);
      const quem = u.participants.map((p) => (typeof p === 'string' ? p : (p.id || p.phoneNumber || ''))).filter(Boolean).filter((p) => !meus.includes(so(p)));
      if (!quem.length) return;
      const meta = await metaGrupo(s, u.id, true);
      const eu = (meta.participants || []).find((p) => [p.id, p.phoneNumber, p.lid].filter(Boolean).map(so).some((x) => meus.includes(x)));
      if (!eu?.admin && !S.grupos.has(u.id)) return; // só em grupos onde o bot é admin ou está ativado
      const nomes = quem.map((p) => '@' + so(p)).join(' ');
      const base = T.boasvindas || '👋 Bem-vindo(a) @membro ao grupo *@grupo*!\n\nAqui vendemos megas Vodacom 24h. Escreve *tabela* para ver os preços.\n\n⚠️ Não é permitido enviar links, vídeos ou stickers.';
      const text = base.replace(/@membro/gi, nomes).replace(/@grupo/gi, meta.subject || 'grupo');
      await s.sendMessage(u.id, { text, mentions: quem }, { messageId: 'BOT' + Date.now().toString(16).toUpperCase() });
      console.log('boas-vindas', S.padrao, u.id, quem.length);
    } catch (e) { console.error('boas-vindas', e.message); }
  });
  const lerContactos = (L) => { for (const c of L || []) { const nome = c.notify || c.name || c.verifiedName; if (nome) for (const x of [c.phoneNumber, c.id, c.jid]) if (String(x || '').endsWith('@s.whatsapp.net')) nomeAdd(x, nome); } };
  s.ev.on('contacts.upsert', lerContactos);
  s.ev.on('contacts.update', lerContactos);
  s.ev.on('connection.update', async (u) => {
    if (S.sock !== s) return;
    if (u.qr) {
      st.qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 300 });
      st.estado = 'Aguarda ligação';
      if (S.pedirCodigo && !s.authState.creds.registered) {
        try { st.codigo = await s.requestPairingCode(S.pedirCodigo); } catch (e) { st.erro = e.message; }
        S.pedirCodigo = null;
      }
    }
    if (u.connection === 'open') {
      st.estado = 'Conectado'; st.qr = null; st.codigo = null; st.erro = null; S.falhas = 0; S.desde = Date.now();
      st.numero = (s.user?.id || '').split(':')[0].split('@')[0];
      console.log('WhatsApp conectado', st.numero);
      const lerGrupos = () => s.groupFetchAllParticipating().then((r) => { for (const g of Object.values(r)) grpCache.set(g.id, g); S.listaGrupos = Object.values(r).map((g) => ({ id: g.id, subject: g.subject })).sort((a, b) => String(a.subject).localeCompare(String(b.subject))); }).catch(() => {});
      setTimeout(() => { lerGrupos(); resolveLinks(s); }, 3000); clearInterval(S.tGrupos); S.tGrupos = setInterval(lerGrupos, 10 * 60_000);
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      console.log('WhatsApp caiu', S.padrao, code, String(u.lastDisconnect?.error?.message || '').slice(0, 80));
      if (code === 440) { st.estado = 'Outra ligação abriu — volto a tentar em 1 min'; setTimeout(() => { if (S.sock === s && !aSair) iniciar(S).catch((e) => (st.erro = e.message)); }, 60000); return; }
      if (code === DisconnectReason.loggedOut) {
        st.estado = 'Sessão terminada — liga de novo'; st.numero = null;
        await reset().catch(() => {});
        if (!S.pedirCodigo) { S.sock = null; return; } // espera por "Gerar código"
      } else st.estado = 'A religar';
      // espera cada vez mais entre tentativas (4s, 8s, 16s… até 60s): menos memória gasta em quedas seguidas
      S.falhas = (S.falhas || 0) + 1; S.desde = Date.now();
      const ms = Math.min(60000, 4000 * 2 ** Math.min(4, S.falhas - 1));
      setTimeout(() => { if (S.sock === s && !aSair) religar(S); }, ms);
    }
  });

  const vistosIds = new Set();
  s.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const m of messages) {
      // O dono a escrever no grupo pelo telemóvel às vezes chega com fromMe=false (endereço @lid). Corrige aqui.
      try {
        const meus0 = [s.user?.id, s.user?.lid].filter(Boolean).map((x) => String(x).split(':')[0].split('@')[0]);
        const part0 = [m.key?.participant, m.key?.participantPn, m.key?.participantAlt, m.participant].filter(Boolean).map((x) => String(x).split(':')[0].split('@')[0]);
        if (m.key && !m.key.fromMe && (m.key.remoteJid || '').endsWith('@g.us') && part0.some((x) => meus0.includes(x))) { m.key.fromMe = true; m.key.donoCorrigido = true; }
      } catch {}
      try {
        const jx = m.key?.remoteJid || '';
        if (jx.endsWith('@g.us') && !m.key?.fromMe && type !== 'notify') console.log('grupo ignorado', type, S.padrao, jx, 'de=' + String(m.key?.participantPn || m.key?.participant || '').split('@')[0].split(':')[0].slice(-6), 'eu=' + [s.user?.id, s.user?.lid].filter(Boolean).map((x) => String(x).split(':')[0].split('@')[0].slice(-6)).join('/'), m.message ? Object.keys(m.message).join(',') : 'SEM-CONTEUDO');
      } catch {}
      if (m.key?.id) { if (vistosIds.has(m.key.id)) continue; }
      const recente = Number(m.messageTimestamp || 0) * 1000 > Date.now() - 10 * 60 * 1000;
      if (type !== 'notify' && !m.key?.fromMe && !recente) continue; // 'append' antigo ignora; recente (atrasado na religação) responde
      if (type !== 'notify' && !m.key?.fromMe && recente) console.log('append recente aceite', S.padrao, m.key?.remoteJid || '');
      if (m.key?.id) { vistosIds.add(m.key.id); if (vistosIds.size > 2000) vistosIds.delete(vistosIds.values().next().value); }
      try {
        const jid = m.key.remoteJid || '';
        if (!m.message && m.messageStubType === 2 && !jid.endsWith('@broadcast')) console.log('nao decifrou', S.padrao, jid, m.messageStubParameters?.[0] || '');
        if (jid.endsWith('@g.us') && (m.key.fromMe || S.grupos.has(jid))) console.log('grupo msg', type, m.message ? Object.keys(m.message).join(',') : 'SEM-CONTEUDO stub=' + m.messageStubType, S.padrao, jid, m.key.fromMe ? 'dono' : 'cliente', S.grupos.has(jid) ? 'ativo' : 'inativo', 'de=' + String(m.key.participantPn || m.key.participant || '').split('@')[0].split(':')[0].slice(-6) + ' eu=' + [s.user?.id, s.user?.lid].filter(Boolean).map((x) => String(x).split(':')[0].split('@')[0].slice(-6)).join('/') + (m.key.donoCorrigido ? ' corrigido' : '') + (m.key.id?.startsWith('BOT') ? ' bot' : ''));
        if (!m.message || jid === 'status@broadcast' || jid.endsWith('@newsletter')) continue;
        guardaMsg(m);
        if (!m.key.fromMe && m.pushName) nomeAdd(jid.endsWith('@g.us') ? (m.key.participantPn || m.key.participant) : (m.key.senderPn || jid), m.pushName);
        const grupo = jid.endsWith('@g.us');
        const msg = normalizeMessageContent(m.message) || m.message;
        if (m.key.fromMe && !m.key.id?.startsWith('BOT')) {
          const bruto = (msg.conversation || msg.extendedTextMessage?.text || '').trim();
          const cmd = bruto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
          const meusIds = [s.user?.id, s.user?.lid].filter(Boolean).map((x) => x.split(':')[0].split('@')[0]);
          const proprio = !grupo && meusIds.includes(jid.split('@')[0].split(':')[0]);
          // Conversa contigo mesmo: responde no teu número normal (não no @lid), para aparecer no celular
          const destino = proprio ? (s.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net') : jid;
          const env = async (text) => { try { const r = await s.sendMessage(destino, { text }, { messageId: 'BOT' + Date.now().toString(16).toUpperCase() }); guardaMsg(r); console.log('cmd ok', S.padrao, destino); return r; } catch (e) { console.error('cmd erro', S.padrao, jid, e.message); } };
          if (bruto.startsWith('!') || bruto.startsWith('.')) console.log('cmd dono', S.padrao, jid, JSON.stringify(bruto.slice(0, 25)));
          else if (!bruto) console.log('dono sem texto', S.padrao, jid, Object.keys(m.message || {}).join(','));
          if (grupo && (cmd === 'ativarbot' || cmd === 'desativarbot')) {
            if (cmd === 'ativarbot') S.grupos.add(jid); else S.grupos.delete(jid);
            await guardaGrupos(S).catch((e) => console.error('grupos', e.message));
            console.log('grupo', cmd, jid);
            await env(cmd === 'ativarbot' ? '✅ Bot ativado neste grupo.' : '⛔ Bot desativado neste grupo.');
            continue;
          }
          if (grupo && ['fechar', 'fechargrupo', 'abrir', 'abrirgrupo'].includes(cmd)) {
            const fechar = cmd.startsWith('fechar');
            try { await s.groupSettingUpdate(jid, fechar ? 'announcement' : 'not_announcement'); await env(fechar ? '🔒 Grupo fechado. Só os admins podem enviar mensagens.' : '🔓 Grupo aberto. Todos podem enviar mensagens.'); }
            catch (e) { await env('⚠️ Não consegui. Este número tem de ser admin do grupo.'); console.error('abrir/fechar', e.message); }
            continue;
          }
          const mbv = bruto.match(/^!\s*boas\s*-?\s*vindas\b\s*([\s\S]*)$/i);
          if (grupo && mbv) {
            const v = mbv[1].trim(); S.textos[jid] = S.textos[jid] || {}; const T = S.textos[jid];
            if (!v) { await env('Para mudar a mensagem de boas-vindas escreve !boasvindas e por baixo o texto.\nUsa @membro para o nome e @grupo para o nome do grupo.\n\n!boasvindas off → desliga neste grupo\n!boasvindas on → liga\n!boasvindas apagar → volta ao texto original'); continue; }
            if (/^off$/i.test(v)) T.boasvindasOff = true;
            else if (/^on$/i.test(v)) delete T.boasvindasOff;
            else if (/^apagar$/i.test(v)) delete T.boasvindas;
            else { T.boasvindas = v; delete T.boasvindasOff; }
            await guardaTextos(S).catch((e) => console.error('textos', e.message));
            await env(/^off$/i.test(v) ? '⛔ Boas-vindas desligadas neste grupo.' : /^on$/i.test(v) ? '✅ Boas-vindas ligadas neste grupo.' : /^apagar$/i.test(v) ? '🗑️ Voltou ao texto original de boas-vindas.' : '✅ Nova mensagem de boas-vindas guardada neste grupo.');
            continue;
          }
          if (grupo && ['antilink', 'antilinkon', 'antilinkoff', 'desativarantilink', 'zeraravisos'].includes(cmd)) {
            if (cmd === 'zeraravisos') { delete S.avisos[jid]; await guardaAvisos(S).catch(() => {}); await env('🧹 Avisos deste grupo apagados.'); continue; }
            const liga = cmd === 'antilink' || cmd === 'antilinkon';
            if (liga) { S.antilink.add(jid); S.antilinkOff.delete(jid); } else { S.antilink.delete(jid); S.antilinkOff.add(jid); }
            await guardaAntilink(S).catch((e) => console.error('antilink', e.message));
            metaCache.delete(jid); avisadoSemAdmin.delete(S.id + jid);
            let extra = '';
            if (liga) { try { const meta = await metaGrupo(s, jid, true); const so = (x) => String(x || '').split(':')[0].split('@')[0]; const meus = [s.user?.id, s.user?.lid].filter(Boolean).map(so); const eu = (meta.participants || []).find((p) => [p.id, p.phoneNumber, p.lid].filter(Boolean).map(so).some((x) => meus.includes(x))); if (!eu?.admin) extra = '\n\n⚠️ Este número ainda não é admin do grupo. Torna-o admin para funcionar.'; } catch {} }
            await env(liga ? '🛡️ Anti-link ligado neste grupo.\nLinks, vídeos e stickers de quem não é admin são apagados. Ao 3º aviso o membro é removido.' + extra : '⛔ Anti-link desligado neste grupo.');
            continue;
          }
          // ---- Telefones da app SMS: .aparelhos .aprovar CODIGO .bloquear CODIGO ----
          const mAp = bruto.match(/^\.\s*(aparelhos|aprovar|bloquear)\b\s*([a-z0-9]*)/i);
          if (proprio && mAp) {
            const c = mAp[1].toLowerCase(); const cod = mAp[2].toUpperCase();
            if (c !== 'aparelhos') {
              const id = Object.keys(aparelhos).find((k) => aparelhos[k].cod === cod);
              if (!id) { await env('Não encontrei o código ' + (cod || '(vazio)') + '. Usa .aparelhos para ver a lista.'); continue; }
              aparelhos[id].ok = c === 'aprovar'; await guardaAparelhos();
              await env(c === 'aprovar' ? `✅ Telefone ${cod} (${aparelhos[id].mod}) aprovado. Já pode usar a app.` : `⛔ Telefone ${cod} bloqueado.`);
            } else {
              const L = Object.values(aparelhos);
              await env('📱 Telefones da app SMS\n\n' + (L.map((a) => `${a.ok ? '✅' : '⛔'} ${a.cod} · ${a.mod}`).join('\n') || '(nenhum)') + '\n\n.aprovar CODIGO → deixa usar\n.bloquear CODIGO → corta o acesso');
            }
            continue;
          }
          // ---- Fila do Tasker (MEGAS 24 SMS): .limpar .grupos .capturar .enviar .numero .status ----
          if (proprio && /^\.\s*(limpar|grupos|capturar|enviar|numeros?|status|idgrupo|chave)\b/i.test(bruto)) {
            const c = bruto.slice(1).trim().split(/\s+/)[0].toLowerCase();
            const deQ = numMZ(S.padrao); const Q = F(deQ);
            const resto = bruto.slice(1).trim().slice(c.length).trim();
            const todos = async () => Object.values(await s.groupFetchAllParticipating()).sort((a, b) => String(a.subject).localeCompare(String(b.subject)));
            try {
              if (c === 'limpar') { Q.fila = []; Q.enviados = []; await guardaFila(); await env('🧹 Fila deste número (' + deQ + ') limpa: 0 pendentes, 0 enviados.\n\nConfirma a mensagem no Tasker antes de capturar/enviar de novo.'); }
              else if (c === 'grupos') {
                const G = await todos();
                await env(`👥 Grupos deste número (${G.length})\n\n` + (G.map((g, i) => `${i + 1}. ${g.subject || '(sem nome)'} · ${(g.participants || []).length} membros${g.announce ? ' · 🔒 só admins' : ''}\n${g.id}`).join('\n\n') || '(nenhum)') + '\n\n.capturar → todos\n.capturar 3 ou .capturar ID@g.us → só um grupo');
              }
              else if (c === 'chave') {
                if (/nova/i.test(resto)) { chaveTasker = novaChave(); await rpc('bot_auth_set', { p_data: { 'tasker-chave': chaveTasker } }).catch(() => {}); await env('🔐 Chave nova do Tasker:\n' + chaveTasker + '\n\nA antiga deixou de funcionar. No Tasker muda a variável %CHAVE para esta.'); }
                else await env('🔐 Chave do Tasker:\n' + (chaveTasker || '(nenhuma — a fila está aberta)') + '\n\n.chave nova → cria outra e bloqueia a antiga');
              }
              else if (c === 'idgrupo') {
                const codigos = [...resto.matchAll(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,})/g)].map((x) => x[1]);
                if (!codigos.length) { await env('Manda assim:\n.idgrupo https://chat.whatsapp.com/XXXX\n(podes pôr vários links, um por linha)'); continue; }
                const out = [];
                for (const k of codigos.slice(0, 20)) {
                  try { const g = await s.groupGetInviteInfo(k); out.push(`✅ ${g.subject || '(sem nome)'} · ${g.size || (g.participants || []).length || '?'} membros\n${g.id}`); }
                  catch (e) { out.push(`❌ ${k}: link inválido ou expirado`); }
                  await new Promise((r) => setTimeout(r, 1500));
                }
                await env('🔎 ID dos grupos\n\n' + out.join('\n\n'));
              }
              else if (c === 'capturar') {
                let G = await todos();
                if (resto) { const k = /^\d+$/.test(resto) ? G[Number(resto) - 1] : G.find((g) => g.id === resto); G = k ? [k] : []; }
                if (!G.length) { await env('Não encontrei esse grupo. Usa .grupos para ver a lista.'); continue; }
                const meus = [s.user?.id, s.user?.lid].filter(Boolean).map((x) => x.split(':')[0].split('@')[0]);
                let vistos = 0, semNum = 0; const nums = [];
                for (const g of G) { vistos += (g.participants || []).length; const L = membrosNum(g).filter((n) => !meus.includes(n)); semNum += (g.participants || []).length - L.length; nums.push(...L); }
                const novos = filaAdd(nums, deQ);
                await env(`📥 Captura feita em ${G.length} grupo(s)\n\nMembros: ${vistos}\nNovos na fila deste número: ${novos}\nPendentes: ${Q.fila.length}` + (semNum ? `\n(${semNum} sem número visível ou repetidos/estrangeiros ignorados)` : ''));
              }
              else if (c === 'enviar') {
                const novos = filaAdd(resto.split(/[\s,;]+/), deQ);
                await env(novos ? `✅ ${novos} número(s) na fila de ${deQ}. Pendentes: ${Q.fila.length}` : 'Escreve assim:\n.enviar\n258841234567\n258851234567\n\n(números novos; os repetidos ou já enviados são ignorados)');
              }
              else if (c.startsWith('numero')) {
                await env(`📋 Números pendentes de ${deQ} (${Q.fila.length})\n\n` + (Q.fila.slice(0, 500).map((x) => '258' + x.n).join('\n') || '(nenhum)') + (Q.fila.length > 500 ? `\n… e mais ${Q.fila.length - 500}` : ''));
              }
              else if (c === 'status') await env(`📊 Estado do envio (${deQ})\n\n✅ Enviados: ${Q.enviados.length}\n⏳ Pendentes: ${Q.fila.length}\n\nNo Tasker o link tem de ter &de=${deQ}`);
            } catch (e) { await env('Erro: ' + e.message); }
            continue;
          }
          // Comandos do dono para mudar textos SEM mexer no código:
          //   no grupo -> muda só nesse grupo;  na conversa contigo mesmo -> muda o privado deste número
          const mm = bruto.match(/^!\s*(tabela|pagamento|menu|obrigado)\b\s*([\s\S]*)$/i);
          if ((grupo || proprio) && mm) {
            const campo = mm[1].toLowerCase(); const valor = mm[2].trim();
            const alvo = grupo ? jid : 'privado';
            const onde = grupo ? 'neste grupo' : 'no privado deste número';
            if (!valor) { await env(`Para mudar, escreve !${campo} e por baixo o texto novo.\nPara voltar ao original: !${campo} apagar`); continue; }
            S.textos[alvo] = S.textos[alvo] || {};
            if (/^apagar$/i.test(valor)) delete S.textos[alvo][campo]; else S.textos[alvo][campo] = valor;
            await guardaTextos(S).catch((e) => console.error('textos', e.message));
            await env(/^apagar$/i.test(valor) ? `🗑️ ${campo} personalizado apagado ${onde}.` : `✅ Nova ${campo} guardada ${onde}. Já está a funcionar.`);
            continue;
          }
          const mg = bruto.match(/^!\s*gatilho\s+([^\n]+?)\s*(?:\n([\s\S]*))?$/i);
          if ((grupo || proprio) && mg) {
            const alvo = grupo ? jid : 'privado';
            let palavra = mg[1].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[!?.,;:]+$/g, '').trim();
            let resp = (mg[2] || '').trim();
            S.textos[alvo] = S.textos[alvo] || {}; const G = (S.textos[alvo].gatilhos = S.textos[alvo].gatilhos || {});
            if (/ apagar$/.test(palavra) && !resp) { palavra = palavra.replace(/ apagar$/, ''); delete G[palavra]; await guardaTextos(S).catch(() => {}); await env(`🗑️ Gatilho "${palavra}" apagado.`); continue; }
            if (!resp) { await env('Escreve assim:\n!gatilho palavra\nresposta do bot\n\nPara apagar: !gatilho palavra apagar'); continue; }
            G[palavra] = resp; await guardaTextos(S).catch((e) => console.error('textos', e.message));
            await env(`✅ Gatilho criado: quando escreverem "${palavra}", o bot responde.`); continue;
          }
          if ((grupo || proprio) && cmd === 'listar') {
            const T = S.textos[grupo ? jid : 'privado'] || {};
            await env('📋 Personalizado aqui:\n' + (['tabela', 'pagamento', 'menu', 'obrigado'].filter((k) => T[k]).map((k) => '• ' + k).join('\n') || '• (nenhum texto)') + '\n\nGatilhos: ' + (Object.keys(T.gatilhos || {}).join(', ') || '(nenhum)'));
            continue;
          }
          if ((grupo || proprio) && cmd === 'comandos') {
            await env('⚙️ Comandos do dono\n\n!tabela + texto → muda a tabela\n!pagamento + texto → muda o pagamento\n!menu + texto → muda a resposta ao oi/olá\n!obrigado + texto → muda a resposta ao obrigado\n(!tabela apagar, !pagamento apagar… volta ao original)\n\n!gatilho palavra + resposta (linha de baixo) → cria palavra nova\n!gatilho palavra apagar → apaga\n!listar → mostra o que mudaste\n!ativarbot / !desativarbot → liga/desliga o bot no grupo\nAnti-link automático em todos os grupos onde o número é admin (3 avisos = removido)\n!antilink off → desliga só nesse grupo · !antilink → volta a ligar\n!zerar avisos → limpa os avisos do grupo\n!fechar / !abrir → fecha (só admins falam) ou abre o grupo\n!boasvindas + texto → muda as boas-vindas (@membro, @grupo)\n!boasvindas off / on → desliga ou liga\n\n📤 SMS pelo Tasker (na conversa contigo mesmo)\n.grupos → lista os grupos\n.capturar → números de todos os grupos\n.capturar 3 → só o grupo 3 (ou ID@g.us)\n.enviar + números (um por linha)\n.numero → ver números na fila\n.status → enviados e pendentes\n.limpar → limpa tudo (usa antes de novo envio)\n.idgrupo + link → ID @g.us, nome e membros\n.aparelhos → telefones da app SMS\n.aprovar CODIGO / .bloquear CODIGO\n.chave → ver a chave do Tasker\n.chave nova → bloqueia a antiga\n\nNo grupo muda só esse grupo. Na conversa contigo mesmo muda o privado.');
            continue;
          }
        }
        if (grupo && !m.key.fromMe && !S.antilinkOff?.has(jid) && (type === 'notify' || recente)) { if (await antilink(S, s, m, msg, jid).catch((e) => { console.error('antilink', e.message); return false; })) continue; }
        if (type !== 'notify' && !recente) continue;
        if (grupo && !S.grupos.has(jid) && !GRUPOS_ENV.includes(jid)) continue;
        const texto = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || '';
        if (m.key.id?.startsWith('BOT')) continue; // mensagens do próprio bot
        if (m.key.fromMe) {
          // Privado: se tu (dono) responderes à mão, o bot fica calado 2 h com essa pessoa
          if (!grupo) { pausa.set(S.id + jid, Date.now() + 2 * 3600_000); continue; }
        }
        if (!texto.trim()) continue;
        const sempre = /FS24-\d{8}-[A-Z0-9]{4}/i.test(texto) || /^\s*[1-5]\s*$/.test(texto);
        if (!grupo && (pausa.get(S.id + jid) || 0) > Date.now() && !sempre) continue;
        const quem = S.id + (grupo ? (m.key.participant || jid) : jid);
        if (Date.now() - (ultimaResp.get(quem) || 0) < 1500) continue;
        const ctx = msg.extendedTextMessage?.contextInfo || msg.imageMessage?.contextInfo || {};
        const meus = [s.user?.id, s.user?.lid].filter(Boolean).map((x) => x.split(':')[0].split('@')[0]);
        const mencionado = grupo && [...(ctx.mentionedJid || []), ctx.participant || ''].some((x) => meus.includes(String(x).split(':')[0].split('@')[0]));
        const phone = (grupo ? (m.key.participantPn || m.key.participant || '') : (m.key.senderPn || jid)).split('@')[0].split(':')[0];
        const resposta = await responder(texto, phone, (m.pushName || '').split(' ')[0], { grupo, mencionado, botNumero: S.st.numero, menu: (grupo ? S.textos[jid]?.menu : null) || S.textos.privado?.menu, obrigado: (grupo ? S.textos[jid]?.obrigado : null) || S.textos.privado?.obrigado, gatilhos: grupo ? S.textos[jid]?.gatilhos : S.textos.privado?.gatilhos, tabela: S.textos.privado?.tabela || S.tabela, pagamento: S.textos.privado?.pagamento || S.pagamento, pagamentoGrupo: (grupo && S.textos[jid]?.pagamento) || S.pagamentoGrupo, tabelaGrupo: grupo ? (S.textos[jid]?.tabela || tabelaPorGrupo.get(jid)) : null });
        if (resposta) {
          ultimaResp.set(quem, Date.now());
          if (!grupo) await s.sendPresenceUpdate('composing', jid).catch(() => {});
          await s.sendMessage(jid, { text: resposta }, { quoted: grupo ? m : undefined, messageId: 'BOT' + Date.now().toString(16).toUpperCase() });
          S.st.respostas++;
        }
        if (!grupo && ehHumanoPedido(texto)) pausa.set(S.id + jid, Date.now() + 2 * 3600_000);
      } catch (e) { console.error('msg', e.message); }
    }
  });
}

// Envia avisos de pedidos (recebido / pago / enviado / entregue / cancelado) pelo 1º número ligado
async function enviarFila() {
  const S = SESSOES.find((x) => x.st.estado === 'Conectado' && x.sock);
  if (!S) return;
  const sock = S.sock;
  try {
    const fila = await rpc('bot_pull_outbox');
    for (const it of fila || []) {
      let ok = false;
      try {
        const [r] = await sock.onWhatsApp(it.phone);
        if (r?.exists) {
          await sock.sendMessage(r.jid, { text: it.body }, { messageId: 'BOT' + Date.now().toString(16).toUpperCase() });
          ok = true; S.st.enviados++;
        }
      } catch (e) { console.error('fila', e.message); }
      await rpc('bot_ack_outbox', { p_id: it.id, p_ok: ok }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch (e) { S.st.erro = e.message; }
}
setInterval(enviarFila, 10_000);

const gbT = (mb) => (Math.round((Number(mb) || 0) / 102.4) / 10).toString() + ' GB';
function textoRanking(k) {
  const pos = Number(k.posicao) || 1, n = Number(k.compras_hoje) || 1;
  let fim;
  if (pos === 1) fim = `Você está em 1º lugar hoje! 🏆 Continue comprando para manter o topo!`;
  else if (pos === 2) fim = `Você está em 2º lugar. Está quase no topo! Continue comprando para alcançar o 1º lugar. O líder já acumulou ${gbT(k.lider_mb)}! 🏆`;
  else fim = `Você está em ${pos}º lugar. Continue comprando para subir no ranking! O líder já acumulou ${gbT(k.lider_mb)}! 🏆`;
  return `✅ Obrigado, @${k.cliente}, Você está fazendo a sua ${n}ª compra do dia!\n\n` +
    `📱 Enviado para: ${k.numero}\n💰 Compra: ${gbT(k.mb)}\n📊 Total Hoje: ${gbT(k.hoje_mb)}\n📊 Total Sempre: ${gbT(k.sempre_mb)}\n` +
    `🏅 Posição Dia: ${pos}º lugar (de ${k.total_dia})\n\n${fim}`;
}
async function avisarDono(S, text) {
  await S.sock.sendMessage(semId(S.sock.user?.id) + '@s.whatsapp.net', { text }, { messageId: 'BOT' + Date.now().toString(16).toUpperCase() }).catch(() => {});
}

// ---------- Painel simples ----------
const app = express();
const URL_PUBLICA = (process.env.RENDER_EXTERNAL_URL || process.env.URL_PUBLICA || 'https://fast-shop-bot.onrender.com').replace(/\/$/, '');
const semId = (x) => String(x || '').split(':')[0].split('@')[0];
app.use(express.urlencoded({ extended: false }));
// Senha por número: o dono (PAINEL_SENHA) vê tudo; quem entra com a senha de um número só vê esse número
let senhasNum = {};
const guardaSenhasNum = () => rpc('bot_auth_set', { p_data: { 'cfg-senhas-numero': JSON.stringify(senhasNum) } });
const senhaReq = (req) => String(req.query?.senha ?? req.body?.senha ?? '');
const eDono = (req) => !PAINEL_SENHA || senhaReq(req) === PAINEL_SENHA;
const numDaSenha = (req) => { const s = senhaReq(req); return s ? (Object.keys(senhasNum).find((n) => senhasNum[n] === s) || null) : null; };
const autorizado = (req) => eDono(req) || !!numDaSenha(req);
const podeS = (req, i) => eDono(req) || (!!SESSOES[i] && SESSOES[i].padrao === numDaSenha(req));
const novaSenha = () => { const c = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < 8; i++) s += c[Math.floor(Math.random() * c.length)]; return s; };

app.get('/health', (_q, r) => r.json({ ok: true, estado: SESSOES[0].st.estado, numeros: SESSOES.map((S) => ({ numero: S.st.numero || S.padrao, estado: S.st.estado })) }));
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const caixa = 'background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002';
const formTexto = (q, h, i, alvo, campo, atual, original, titulo) => `<form method="post" action="/texto${q}" style="margin:8px 0">${h}<input type="hidden" name="s" value="${i}"><input type="hidden" name="alvo" value="${esc(alvo)}"><input type="hidden" name="campo" value="${campo}">
<b>${titulo}</b> ${atual ? '<small style="color:#0a0">(personalizada)</small>' : '<small style="color:#888">(original)</small>'}<br>
<textarea name="valor" placeholder="Escreve aqui o texto…">${esc(atual || original || '')}</textarea>
<button name="a" value="guardar" style="padding:8px 12px;background:#FF6A00;color:#fff;border:0;border-radius:6px">💾 Guardar</button>
${atual ? '<button name="a" value="apagar" style="padding:8px" onclick="return confirm(\'Voltar ao texto original?\')">↩️ Voltar ao original</button>' : ''}</form>`;
function abaTabelas(q, h, req) {
  return `<div style="${caixa}"><p style="margin:0;font-size:14px">Escolhe o número e o grupo, muda a <b>tabela</b> ou o <b>pagamento</b> e carrega em <b>💾 Guardar</b>. Funciona logo, não precisa de deploy. Grupos com ✅ estão ativados (o bot só responde nesses).</p></div>` +
  SESSOES.map((S, i) => {
    if (!podeS(req, i)) return '';
    const T = S.textos || {};
    const grupos = [...(S.listaGrupos || [])].sort((a, b) => (S.grupos.has(b.id) - S.grupos.has(a.id)));
    return `<div style="${caixa}"><h3 style="margin:0 0 6px">📱 ${esc(S.nome)}: ${esc(S.st.numero || S.padrao)}</h3>
${S.st.estado !== 'Conectado' ? '<p style="color:#b00">Número não conectado — liga-o primeiro na aba Números.</p>' : ''}
<details><summary style="padding:6px 0;font-weight:bold">💬 Privado (conversas normais)</summary>
${formTexto(q, h, i, 'privado', 'tabela', T.privado?.tabela, S.tabela, 'Tabela')}
${formTexto(q, h, i, 'privado', 'pagamento', T.privado?.pagamento, S.pagamento, 'Pagamento')}</details>
${grupos.map((g) => { const G = T[g.id] || {}; return `<details style="border-top:1px solid #eee"><summary style="padding:8px 0">${S.grupos.has(g.id) ? '✅' : '⬜'} ${esc(g.subject || g.id)} ${G.tabela ? '📋' : ''}</summary>
${formTexto(q, h, i, g.id, 'tabela', G.tabela, tabelaPorGrupo.get(g.id) || S.tabela, 'Tabela deste grupo')}
${formTexto(q, h, i, g.id, 'pagamento', G.pagamento, S.pagamentoGrupo, 'Pagamento deste grupo')}
<form method="post" action="/grupo${q}">${h}<input type="hidden" name="s" value="${i}"><input type="hidden" name="g" value="${g.id}"><input type="hidden" name="aba" value="tabelas"><button style="padding:6px">${S.grupos.has(g.id) ? '⛔ Desativar bot neste grupo' : '✅ Ativar bot neste grupo'}</button></form></details>`; }).join('') || '<p>(a carregar grupos…)</p>'}</div>`;
  }).join('');
}
const AJUDA_PAINEL = `<div style="${caixa}"><h3 style="margin:0 0 6px">❓ Como usar</h3>
<p><b>📱 Números</b>: ver se cada WhatsApp está Conectado. Se não estiver, carrega em <b>Gerar código</b> e no telemóvel vai a WhatsApp › Dispositivos ligados › Ligar com número de telefone.</p>
<p><b>📋 Tabelas</b>: abre o número, toca no nome do grupo, escreve a tabela nova e carrega em <b>💾 Guardar</b>. <b>↩️ Voltar ao original</b> apaga a tua versão. O mesmo para o Pagamento.</p>
<p><b>📤 Tasker</b>: quantos números estão na fila de SMS de cada WhatsApp. Usa <b>Limpar fila</b> antes de um envio novo.</p>
<p><b>Dica</b>: no WhatsApp também podes usar <b>!tabela</b>, <b>!pagamento</b>, <b>!ativarbot</b> e <b>!comandos</b>. O que mudas aqui e lá é a mesma coisa.</p></div>`;
app.get('/', (req, res) => {
  if (!autorizado(req)) return res.status(401).send('<form style="font-family:sans-serif;padding:30px"><h3>FAST SHOP Bot</h3><input name="senha" type="password" placeholder="Senha do painel"> <button>Entrar</button></form>');
  const q = PAINEL_SENHA ? `?senha=${encodeURIComponent(req.query.senha || '')}` : '';
  const h = `<input type="hidden" name="senha" value="${esc(req.query.senha || '')}">`;
  const dono = eDono(req); const meuNum = dono ? null : numDaSenha(req);
  const blocos = SESSOES.map((S, i) => { if (!podeS(req, i)) return ''; const st = S.st; return `
<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">📱 ${S.nome}: ${st.numero || S.padrao}</h3>
<p style="margin:4px 0"><a href="/tasker.xml${q}${q ? '&' : '?'}n=${String(st.numero || S.padrao).slice(-9)}" style="display:inline-block;padding:8px 10px;background:#FF6A00;color:#fff;border-radius:8px;text-decoration:none;font-weight:bold">📥 Ficheiro Tasker (SMS) do ${String(st.numero || S.padrao).slice(-9)}</a></p>
<p>Estado: <b>${st.estado}</b> · Respostas: ${st.respostas}${dono && i === 0 ? ` · Avisos enviados: ${SESSOES.reduce((a, x) => a + x.st.enviados, 0)}` : ''}</p>
${st.erro ? `<p style="color:#b00">Erro: ${st.erro}</p>` : ''}
${st.codigo ? `<h3>Código de ligação: <span style="font-size:32px;letter-spacing:4px">${st.codigo}</span></h3><p>No telemóvel <b>${S.padrao}</b>: WhatsApp › Dispositivos ligados › Ligar dispositivo › <b>Ligar com número de telefone</b> e escreve este código.</p>` : ''}
${st.estado !== 'Conectado' ? `
<form method="post" action="/codigo${q}">${h}<input type="hidden" name="s" value="${i}">
<input name="numero" value="${S.padrao}" style="padding:8px"> <button style="padding:8px">Gerar código</button></form>
${st.qr ? `<p>Ou lê este QR noutro telemóvel/ecrã:</p><img src="${st.qr}" width="220">` : ''}` : `
<p><b>Grupos</b> (o bot só responde nos ativados):</p>
${(S.listaGrupos || []).map((g) => `<form method="post" action="/grupo${q}" style="margin:4px 0">${h}<input type="hidden" name="s" value="${i}"><input type="hidden" name="g" value="${g.id}">
${S.grupos.has(g.id) ? '✅' : '⬜'} ${String(g.subject || g.id).replace(/[<>&"]/g, '')} <button style="padding:4px 8px">${S.grupos.has(g.id) ? 'Desativar' : 'Ativar'}</button></form>`).join('') || '<p>(a carregar grupos…)</p>'}
<form method="post" action="/sair${q}" style="margin-top:12px">${h}<input type="hidden" name="s" value="${i}"><button>Desligar este número</button></form>`}
${dono ? `<details style="margin-top:8px"><summary>🔑 Senha só deste número ${senhasNum[S.padrao] ? '<small style="color:#0a0">(ativa)</small>' : '<small style="color:#888">(sem senha)</small>'}</summary>
${senhasNum[S.padrao] ? `<p style="margin:6px 0">Senha: <b style="font-size:18px">${esc(senhasNum[S.padrao])}</b><br><small>Dá esta senha à pessoa. Ela entra em ${URL_PUBLICA} e só vê este número.</small></p>` : ''}
<form method="post" action="/senha-numero${q}">${h}<input type="hidden" name="s" value="${i}"><input name="nova" placeholder="nova senha (mín. 6)" style="padding:6px"> <button name="a" value="guardar" style="padding:6px">Guardar</button> <button name="a" value="gerar" style="padding:6px">🎲 Gerar</button>
${senhasNum[S.padrao] ? `<button name="a" value="apagar" style="padding:6px" onclick="return confirm('Apagar a senha deste número?')">Apagar</button>` : ''}</form></details>` : ''}
${dono && S.extra ? `<form method="post" action="/numero-remover${q}" style="margin-top:8px" onsubmit="return confirm('Remover este número do bot?')">${h}<input type="hidden" name="s" value="${i}"><button>🗑️ Remover número</button></form>` : ''}
</div>`; }).join('');
  res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:sans-serif;max-width:480px;margin:auto;padding:20px;background:#fff7f0">
<h2 style="color:#FF6A00">⚡ FAST SHOP 24H — Bot WhatsApp</h2>
<style>.abas{display:flex;flex-wrap:wrap;gap:6px;position:sticky;top:0;background:#fff7f0;padding:6px 0;z-index:9}.abas button{flex:1;padding:10px 6px;border:0;border-radius:8px;background:#ffe2cc;font-weight:bold}.abas button.on{background:#FF6A00;color:#fff}.aba{display:none}.aba.on{display:block}textarea{width:100%;box-sizing:border-box;min-height:140px;padding:8px;font-size:14px}</style>
<div class="abas"><button data-a="numeros">📱 Números</button><button data-a="tabelas">📋 Tabelas</button><button data-a="tasker">📤 Tasker</button><button data-a="ajuda">❓ Ajuda</button></div>
<div class="aba" id="numeros">${blocos}
${dono ? '' : `<p style="font-size:13px;color:#555">Painel do número ${esc(meuNum || '')}.</p>`}
${!dono ? '' : `<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">➕ Adicionar número</h3>
<form method="post" action="/numero-add${q}">${h}<input name="numero" placeholder="84xxxxxxx" style="padding:8px"> <button style="padding:8px">Adicionar</button></form>
<p style="font-size:13px;color:#555">Depois aparece um cartão novo com o botão Gerar código.</p></div>`}</div>
<div class="aba" id="tabelas">${abaTabelas(q, h, req)}</div>
<div class="aba" id="tasker">
<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">📤 Filas do Tasker (uma por número)</h3>
<p style="font-size:14px">📥 Ficheiro Tasker pronto para cada número (já com a chave e o número). No Tasker: apaga o projeto antigo desse número, depois Importar Projeto.</p>
${SESSOES.map((S, i) => { if (!podeS(req, i)) return ''; const n = String(S.st.numero || S.padrao).slice(-9); return `<p style="margin:4px 0"><a href="/tasker.xml${q}${q ? '&' : '?'}n=${n}">📥 MEGAS_24_SMS_${n}.prj.xml</a></p>`; }).join('')}
${Object.entries(filas).filter(([d]) => dono || d === numMZ(meuNum)).map(([d, Q]) => `<p style="font-size:14px;margin:8px 0 4px"><b>${d === 'geral' ? 'Geral (antiga)' : d}</b>: ${Q.fila.length} pendente(s) · ${Q.enviados.length} enviado(s)</p>
<form method="post" action="/fila-limpar${q}" onsubmit="return confirm('Limpar a fila ${d}?')">${h}<input type="hidden" name="de" value="${d}"><button style="padding:6px">Limpar fila ${d}</button></form>`).join('') || '<p>vazias</p>'}</div>
</div>
<div class="aba" id="ajuda">${AJUDA_PAINEL}</div>
<script>
const abrir=(a)=>{document.querySelectorAll('.aba').forEach(e=>e.classList.toggle('on',e.id===a));document.querySelectorAll('.abas button').forEach(b=>b.classList.toggle('on',b.dataset.a===a));localStorage.aba=a;};
document.querySelectorAll('.abas button').forEach(b=>b.onclick=()=>abrir(b.dataset.a));
{const u=new URL(location.href);const pa=u.searchParams.get('aba');if(pa){u.searchParams.delete('aba');history.replaceState(null,'',u);}abrir(pa||localStorage.aba||'numeros');}
let mexeu=false;document.addEventListener('input',()=>mexeu=true);
setInterval(()=>{if(localStorage.aba!=='tabelas'&&!mexeu)location.reload();},20000);
</script>
</body>`);
});
const volta = (req, res) => { const aba = /^[a-z]+$/.test(req.body.aba || '') ? req.body.aba : ''; const qs = [PAINEL_SENHA ? 'senha=' + encodeURIComponent(req.body.senha || '') : '', aba ? 'aba=' + aba : ''].filter(Boolean).join('&'); res.redirect('/' + (qs ? '?' + qs : '')); };
app.post('/texto', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  if (!podeS(req, Number(req.body.s) || 0)) return res.sendStatus(403);
  const S = SESSOES[Number(req.body.s) || 0] || SESSOES[0];
  const alvo = String(req.body.alvo || ''); const campo = String(req.body.campo || '');
  req.body.aba = 'tabelas';
  if (!(alvo === 'privado' || alvo.endsWith('@g.us')) || !['tabela', 'pagamento'].includes(campo)) return volta(req, res);
  const valor = String(req.body.valor || '').replace(/\r\n/g, '\n').trim();
  S.textos = S.textos || {}; S.textos[alvo] = S.textos[alvo] || {};
  if (req.body.a === 'apagar' || !valor) delete S.textos[alvo][campo]; else S.textos[alvo][campo] = valor.slice(0, 4000);
  await guardaTextos(S).catch((e) => (S.st.erro = 'textos: ' + e.message));
  console.log('painel texto', S.nome, alvo, campo, req.body.a);
  volta(req, res);
});
app.post('/codigo', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  if (!podeS(req, Number(req.body.s) || 0)) return res.sendStatus(403);
  const S = SESSOES[Number(req.body.s) || 0] || SESSOES[0];
  S.pedirCodigo = String(req.body.numero || '').replace(/\D/g, '');
  if (S.pedirCodigo.length === 9) S.pedirCodigo = '258' + S.pedirCodigo;
  S.st.codigo = null;
  await iniciar(S).catch((e) => (S.st.erro = e.message));
  setTimeout(() => volta(req, res), 5000);
});
app.post('/grupo', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  if (!podeS(req, Number(req.body.s) || 0)) return res.sendStatus(403);
  const S = SESSOES[Number(req.body.s) || 0] || SESSOES[0];
  const g = String(req.body.g || '');
  if (g.endsWith('@g.us')) {
    if (S.grupos.has(g)) S.grupos.delete(g); else S.grupos.add(g);
    await guardaGrupos(S).catch((e) => (S.st.erro = e.message));
  }
  volta(req, res);
});
// Tasker (MEGAS 24 SMS): pede o próximo número e depois marca como enviado
// Só quem tem a chave (?k=) usa a fila. Muda a chave com .chave nova na conversa contigo mesmo.
app.use('/fila', async (req, res, next) => {
  const app_ = String(req.query?.app || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
  if (req.query?.app !== undefined) { // pedido da app Net Fast SMS: só telefones aprovados pelo dono
    if (!app_) return res.status(403).type('text/plain').send('NAO AUTORIZADO');
    const A = aparelhos[app_];
    if (A?.ok) { A.visto = Date.now(); return next(); }
    if (!A && Object.keys(aparelhos).length < 60 && Date.now() - (globalThis.ultAvisoApp || 0) > 60_000) {
      globalThis.ultAvisoApp = Date.now();
      aparelhos[app_] = { cod: codAparelho(app_), mod: String(req.query?.mod || '?').slice(0, 40), ok: false, t: Date.now(), ip: req.ip };
      await guardaAparelhos();
      const S = SESSOES.find((x) => x.st.estado === 'Conectado' && x.sock);
      if (S) await avisarDono(S, `🚫 Um telefone tentou usar a app SMS e foi NEGADO.

Modelo: ${aparelhos[app_].mod}
Código: *${aparelhos[app_].cod}*

Se for teu, escreve aqui: .aprovar ${aparelhos[app_].cod}
Se não for, não faças nada (fica bloqueado).`);
      console.log('app negada', aparelhos[app_].cod, aparelhos[app_].mod, req.ip);
    }
    return res.status(403).type('text/plain').send('NAO AUTORIZADO ' + codAparelho(app_));
  }
  if (chaveTasker && req.query?.k !== chaveTasker) { console.log('tasker sem permissao', req.path, req.ip); return res.status(403).type('text/plain').send('SEM PERMISSAO'); } next();
});
// App Net Fast SMS: lista os grupos do número (?de=) e põe na fila os membros dos grupos escolhidos
const sessaoDe = (de) => { const d = numMZ(de); return SESSOES.find((S) => S.sock && S.st.estado === 'Conectado' && numMZ(S.st.numero || S.padrao) === d); };
app.get('/fila/grupos', async (req, res) => {
  const S = sessaoDe(req.query?.de); if (!S) return res.status(409).json({ erro: 'WhatsApp ' + (req.query?.de || '') + ' não está conectado no bot' });
  try { const G = Object.values(await S.sock.groupFetchAllParticipating()).sort((a, b) => String(a.subject).localeCompare(String(b.subject)));
    res.json(G.map((g) => ({ id: g.id, nome: g.subject || '(sem nome)', membros: (g.participants || []).length }))); } catch (e) { res.status(500).json({ erro: e.message }); }
});
app.post('/fila/capturar', express.text({ type: () => true }), async (req, res) => {
  const de = numMZ(req.query?.de); const S = sessaoDe(de); if (!S) return res.status(409).json({ erro: 'WhatsApp ' + (req.query?.de || '') + ' não está conectado no bot' });
  try {
    const ids = String(req.query?.g || req.body || '').split(/[\s,;]+/).filter((x) => x.endsWith('@g.us'));
    const todos = await S.sock.groupFetchAllParticipating(); const G = ids.map((i) => todos[i]).filter(Boolean);
    if (!G.length) return res.status(400).json({ erro: 'Nenhum grupo escolhido' });
    const Q = F(de); if (req.query?.limpar === '1') Q.fila = [];
    const meus = [S.sock.user?.id, S.sock.user?.lid].filter(Boolean).map((x) => x.split(':')[0].split('@')[0]);
    const nums = []; let membros = 0;
    for (const g of G) { membros += (g.participants || []).length; nums.push(...membrosNum(g).filter((n) => !meus.includes(n))); }
    const novos = filaAdd(nums, de); if (req.query?.limpar === '1') guardaFila();
    console.log('app capturar', de, G.length, 'grupos', novos, 'novos');
    res.json({ grupos: G.length, membros, novos, pendentes: Q.fila.length });
  } catch (e) { res.status(500).json({ erro: e.message }); }
});
app.get('/fila/proximo-tasker', (req, res) => res.type('text/plain').send(F(req.query?.de).fila[0]?.n || 'VAZIO'));
// Nome (primeiro nome do WhatsApp) do número ?n= ou do próximo da fila; 'Cliente' se não souber
app.get('/fila/nome-tasker', (req, res) => { const n = numMZ(req.query?.n) || F(req.query?.de).fila[0]?.n; res.type('text/plain').send((n && nomesTasker[n]) || 'Cliente'); });
// Aceita qualquer formato (JSON, texto, formulário ou ?number=) e nunca dá erro ao Tasker
app.all('/fila/marcar-enviado', express.text({ type: () => true }), async (req, res) => {
  const bruto = String(req.query?.number || '') + ' ' + (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || ''));
  console.log('tasker marcar', req.method, req.get('content-type') || '-', JSON.stringify(bruto.slice(0, 80)));
  const n = (bruto.match(/8[2-7]\d{7}(?!\d)/) || [''])[0];
  const Q = F(req.query?.de); const antes = Q.fila.length;
  Q.fila = Q.fila.filter((x) => x.n !== n);
  if (Q.fila.length !== antes) { if (!Q.enviados.includes(n)) Q.enviados.push(n); console.log('fila tasker enviado', deFila(req.query?.de), n); await guardaFila(); }
  res.json({ ok: true, restantes: Q.fila.length });
});
app.post('/fila-limpar', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  if (!eDono(req) && deFila(req.body?.de) !== numMZ(numDaSenha(req))) return res.sendStatus(403);
  const Q = F(req.body?.de); Q.fila = []; Q.enviados = []; await guardaFila(); volta(req, res);
});
// Ficheiro do Tasker gerado na hora para o número ?n= (só com a senha do painel)
app.get('/tasker.xml', (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  const n = String(req.query.n || '').replace(/\D/g, '').slice(-9);
  if (!/^8\d{8}$/.test(n)) return res.status(400).send('numero invalido');
  if (!eDono(req) && n !== String(numDaSenha(req)).slice(-9)) return res.sendStatus(403);
  res.set('Content-Disposition', `attachment; filename="MEGAS_24_SMS_${n}.prj.xml"`);
  res.type('application/xml').send(xmlTasker(n, chaveTasker, URL_PUBLICA));
});
app.post('/numero-add', async (req, res) => {
  if (!eDono(req)) return res.sendStatus(401);
  let n = String(req.body.numero || '').replace(/\D/g, '');
  if (n.length === 9) n = '258' + n;
  if (/^2588\d{8}$/.test(n) && !SESSOES.some((x) => x.padrao === n)) {
    const S = novaSessao(n, SESSOES.length, true);
    SESSOES.push(S);
    await guardaExtras().catch((e) => (S.st.erro = e.message));
    arrancar(S);
  }
  volta(req, res);
});
app.post('/numero-remover', async (req, res) => {
  if (!eDono(req)) return res.sendStatus(401);
  const i = Number(req.body.s);
  const S = SESSOES[i];
  if (S?.extra) {
    S.removido = true;
    try { await S.sock?.logout(); } catch {}
    try { S.sock?.end(undefined); } catch {}
    S.sock = null; clearInterval(S.tGrupos);
    SESSOES.splice(i, 1);
    await guardaExtras().catch(() => {});
    if (senhasNum[S.padrao]) { delete senhasNum[S.padrao]; await guardaSenhasNum().catch(() => {}); }
  }
  volta(req, res);
});
app.post('/senha-numero', async (req, res) => {
  if (!eDono(req) || !PAINEL_SENHA) return res.sendStatus(401);
  const S = SESSOES[Number(req.body.s)]; if (!S) return volta(req, res);
  let nova = String(req.body.nova || '').trim();
  if (req.body.a === 'apagar') delete senhasNum[S.padrao];
  else {
    if (req.body.a === 'gerar') nova = novaSenha();
    if (nova.length < 6 || nova.length > 40 || nova === PAINEL_SENHA || Object.entries(senhasNum).some(([n, s]) => s === nova && n !== S.padrao)) { S.st.erro = 'Senha inválida (mín. 6 letras, diferente das outras)'; return volta(req, res); }
    senhasNum[S.padrao] = nova;
  }
  await guardaSenhasNum().catch((e) => (S.st.erro = 'senha: ' + e.message));
  console.log('senha numero', S.padrao.slice(-4), req.body.a);
  volta(req, res);
});
app.post('/sair', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  if (!podeS(req, Number(req.body.s) || 0)) return res.sendStatus(403);
  const S = SESSOES[Number(req.body.s) || 0] || SESSOES[0];
  try { await S.sock?.logout(); } catch {}
  volta(req, res);
});

app.listen(PORT, () => console.log('Painel na porta', PORT));
// Ao reiniciar/deploy: grava as chaves e fecha o WhatsApp ANTES do novo servidor ligar (evita 2 ligações ao mesmo tempo)
let aSair = false;
let versaoWA = null;
// Liga de novo; se falhar (ex.: Supabase lento), tenta outra vez em 30s em vez de ficar preso em "A religar"
function religar(S) {
  if (aSair) return;
  iniciar(S).catch((e) => { S.st.erro = e.message; console.error('religar falhou', S.padrao, e.message); setTimeout(() => religar(S), 30000); });
}
// Vigia: número em "A religar" há mais de 3 min → força nova ligação
setInterval(() => {
  for (const S of SESSOES) if (/religar|A ligar/.test(S.st.estado || '') && S.desde && Date.now() - S.desde > 180000) { console.log('vigia religa', S.padrao); S.desde = Date.now(); religar(S); }
}, 60000);
// Memória: o servidor grátis tem 512 MB. Acima de ~400 MB grava as chaves e reinicia limpo (antes de rebentar)
let tMem = 0;
const LIM_HEAP = v8.getHeapStatistics().heap_size_limit;
setInterval(() => {
  const m = process.memoryUsage(); const mb = (x) => Math.round(x / 1048576);
  if (Date.now() - tMem > 10 * 60000) { tMem = Date.now(); console.log('memoria rss', mb(m.rss), 'heap', mb(m.heapUsed), 'limite', mb(LIM_HEAP), 'msgs', msgCache.size); }
  if (m.rss > 430 * 1048576 || m.heapUsed > 0.85 * LIM_HEAP) { console.log('memoria alta, a reiniciar', mb(m.rss), mb(m.heapUsed)); process.emit('SIGTERM'); }
}, 30000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => {
  if (aSair) return; aSair = true; console.log('a desligar', sig);
  for (const S of SESSOES) { const x = S.sock; S.sock = null; try { x?.end(undefined); } catch {} }
  try { await Promise.race([gravarTudo(), new Promise((r) => setTimeout(r, 8000))]); } catch {}
  process.exit(0);
});
// Liga cada número (o principal já tem sessão; os novos esperam por "Gerar código")
function arrancar(S) {
  useSupabaseAuthState(S.id).then(({ state }) => {
    if (S.id === '' || state.creds.registered) return iniciar(S);
    S.st.estado = 'Por ligar — carrega em Gerar código';
  }).catch((e) => { S.st.erro = e.message; console.error(e); });
}
(async () => {
  try {
    const r = await rpc('bot_auth_get', { p_keys: ['cfg-numeros-extra', 'cfg-senhas-numero'] });
    try { senhasNum = JSON.parse(r?.['cfg-senhas-numero'] || '{}') || {}; } catch {}
    for (const n of JSON.parse(r?.['cfg-numeros-extra'] || '[]')) if (!SESSOES.some((x) => x.padrao === n)) SESSOES.push(novaSessao(n, SESSOES.length, true));
  } catch (e) { console.error('numeros extra', e.message); }
  for (const S of SESSOES) arrancar(S);
})();

// Mantém o serviço acordado em hospedagens grátis (ex.: Render)
const SELF = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL;
if (SELF) setInterval(() => fetch(`${SELF}/health`).catch(() => {}), 10 * 60_000);
