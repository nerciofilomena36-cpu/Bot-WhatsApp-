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
import { montarGeator, novoCodigo, paraMB, acordarFila, geatorEstado, listaCelulares, alterarCelular, alterarCartao, mbTexto, pedirSaldo } from './geator.js';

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
const pendComp = new Map(); // chat|pessoa -> { txid, ate }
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
  grupos: new Set(),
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

async function iniciar(S) {
  const st = S.st;
  if (!configOk()) { st.estado = 'Falta configurar SUPABASE_URL, SUPABASE_ANON_KEY e BOT_SECRET'; return; }
  if (S.sock) { try { S.sock.end(undefined); } catch {} S.sock = null; }
  const { state, saveCreds, reset } = await useSupabaseAuthState(S.id);
  await carregaGrupos(S);
  await carregaTextos(S);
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
  s.ev.on('group-participants.update', (u) => grpCache.delete(u.id));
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
          // ---- Entregas automáticas (app GEATOR BOT MOBILE) ----
          if (proprio && /^[!.]\s*pairapp\b/i.test(bruto)) {
            await env(`📲 Código para parear a app GEATOR BOT MOBILE:\n\n*${novoCodigo()}*\n\nNa app: Parear › escreve este código e na URL do GEATOR RENT põe:\n${URL_PUBLICA}\n\n(Válido 15 min, só 1 vez)`);
            continue;
          }
          const me = bruto.match(/^!\s*enviar\s+(\+?[\d ]{9,16}?)\s+(\d+(?:[.,]\d+)?\s*(?:gb|g|mb|m)?)\s*$/i);
          if (me) {
            const num = me[1].replace(/\D/g, '').slice(-9); const mb = paraMB(me[2].replace(/\s/g, ''));
            if (!/^8[45]\d{7}$/.test(num) || mb < 10) { await env('Escreve assim: !enviar 841234567 1024  (ou 1GB). Só números Vodacom 84/85.'); continue; }
            const id = await rpc('geator_adicionar', { p_numero: num, p_mb: mb, p_avisar: proprio ? null : jid, p_pacote: `${mb}MB` });
            acordarFila();
            await env(`📲 Entrega #${id} na fila: *${mb} MB* → *${num}*. A app vai enviar já.`);
            continue;
          }
          const txtCel = () => '📱 Celulares GEATOR\n\n' + (listaCelulares().map((c) => `${c.ativo ? '🚀' : c.online ? '🟢' : '🔴'} Celular ${c.ordem}: ${c.estado} · total ~${mbTexto(c.total)}\n` + c.cartoes.map((k) => `   ${k.ativo ? '🚀' : k.estado === 'Sem megas' ? '🪫' : k.ligado ? '💳' : '⛔'} Cartão ${k.k}: ${k.ligado ? mbTexto(k.mb) : 'desligado'}${k.semMegas ? ' (sem megas)' : ''}`).join('\n')).join('\n\n') || '(nenhum ligado)') + '\n\n!saldo 1 2 10GB → celular 1, cartão 2 tem 10GB\n!cartao 1 2 desligar / ligar\n!celular 1 pausar / ativar / remover';
          if (proprio && cmd === 'entregas') {
            const L = await rpc('geator_lista').catch(() => []);
            const ic = { pendente: '⏳', reservado: '📤', executando: '⚙️', entregue: '✅', falhou: '❌' };
            await env('📦 Últimas entregas\n\n' + ((L || []).map((x) => `${ic[x.estado] || '•'} #${x.id} ${x.mb}MB → ${x.numero} (${x.estado})`).join('\n') || '(nenhuma)') + '\n\n' + txtCel());
            continue;
          }
          if (proprio && cmd === 'celulares') { await env(txtCel()); continue; }
          const ms = bruto.match(/^!\s*saldo\s+(\d+)\s+([12])\s+(\d+(?:[.,]\d+)?\s*(?:gb|g|mb|m)?)\s*$/i);
          if (proprio && ms) {
            const ok = await alterarCartao(ms[1], ms[2], 'saldo', paraMB(ms[3].replace(/\s+/g, '')));
            await env(ok ? '✅ Saldo guardado.\n\n' + txtCel() : `Não encontrei o Celular ${ms[1]}.`);
            continue;
          }
          const mk = bruto.match(/^!\s*cart[aã]o\s+(\d+)\s+([12])\s+(ligar|desligar)\s*$/i);
          if (proprio && mk) {
            const ok = await alterarCartao(mk[1], mk[2], mk[3].toLowerCase());
            await env(ok ? '✅ Feito.\n\n' + txtCel() : `Não encontrei o Celular ${mk[1]}.`);
            continue;
          }
          const mc = bruto.match(/^!\s*celular\s+(\d+)\s+(ativar|reativar|pausar|remover)\s*$/i);
          if (proprio && mc) {
            const ok = await alterarCelular(mc[1], mc[2].toLowerCase() === 'ativar' ? 'reativar' : mc[2].toLowerCase());
            await env(ok ? '✅ Feito.\n\n' + txtCel() : `Não encontrei o Celular ${mc[1]}.`);
            continue;
          }
          const mr = bruto.match(/^!\s*repetir\s+#?(\d+)\s*$/i);
          if (proprio && mr) {
            const ok = await rpc('geator_repetir', { p_id: Number(mr[1]) }).catch(() => false);
            acordarFila();
            await env(ok ? `🔁 Entrega #${mr[1]} voltou para a fila.` : `Não encontrei a entrega #${mr[1]} (ou já foi entregue).`);
            continue;
          }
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
            await env('⚙️ Comandos do dono\n\n!tabela + texto → muda a tabela\n!pagamento + texto → muda o pagamento\n!menu + texto → muda a resposta ao oi/olá\n!obrigado + texto → muda a resposta ao obrigado\n(!tabela apagar, !pagamento apagar… volta ao original)\n\n!gatilho palavra + resposta (linha de baixo) → cria palavra nova\n!gatilho palavra apagar → apaga\n!listar → mostra o que mudaste\n!ativarbot / !desativarbot → liga/desliga o bot no grupo\n\n📲 Entregas automáticas (app GEATOR)\n!pairapp → código para ligar a app\n!enviar 841234567 1GB → manda megas\n!entregas → ver últimas\n!repetir 12 → tenta de novo a #12\n!celulares → ver celulares e megas de cada cartão\n!saldo 1 2 10GB → define os megas do cartão 2 do celular 1\n!cartao 1 2 desligar / ligar\n!celular 1 ativar / pausar / remover\n\n📤 SMS pelo Tasker (na conversa contigo mesmo)\n.grupos → lista os grupos\n.capturar → números de todos os grupos\n.capturar 3 → só o grupo 3 (ou ID@g.us)\n.enviar + números (um por linha)\n.numero → ver números na fila\n.status → enviados e pendentes\n.limpar → limpa tudo (usa antes de novo envio)\n.idgrupo + link → ID @g.us, nome e membros\n.chave → ver a chave do Tasker\n.chave nova → bloqueia a antiga\n\nNo grupo muda só esse grupo. Na conversa contigo mesmo muda o privado.');
            continue;
          }
        }
        if (type !== 'notify' && !recente) continue;
        if (grupo && !S.grupos.has(jid) && !GRUPOS_ENV.includes(jid)) continue;
        const texto = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || '';
        if (m.key.id?.startsWith('BOT')) continue; // mensagens do próprio bot
        if (m.key.fromMe) {
          // Privado: se tu (dono) responderes à mão, o bot fica calado 2 h com essa pessoa
          if (!grupo) { pausa.set(S.id + jid, Date.now() + 2 * 3600_000); continue; }
        }
        if (!texto.trim()) continue;
        if (!m.key.fromMe && (!grupo || S.grupos.has(jid) || GRUPOS_ENV.includes(jid))) {
          const chaveC = S.id + jid + '|' + (m.key.participant || jid);
          const quemP = (grupo ? (m.key.participantPn || m.key.participant || '') : (m.key.senderPn || jid)).split('@')[0].split(':')[0];
          const resp = (text) => s.sendMessage(jid, { text }, { quoted: m, messageId: 'BOT' + Date.now().toString(16).toUpperCase() });
          const tratar = async (txid, num) => {
            const r = await rpc('geator_claim', { p_txid: txid, p_chat: jid, p_numero: num, p_remetente: quemP }).catch((e) => ({ estado: 'erro', e: e.message }));
            if (r.estado === 'confirmado') { acordarFila(); await resp(`✅ Pagamento de *${r.valor} MT* confirmado!\nA enviar *${r.mb} MB* para *${r.numero}*… aviso quando chegar.`); }
            else if (r.estado === 'pendente') await resp(`📝 Comprovativo recebido (ID *${txid}*).\nAssim que o pagamento cair, envio os megas para *${num}* automaticamente.`);
            else if (r.estado === 'repetido') await resp('⚠️ Este comprovativo já foi usado. Se achas que é engano, fala com o suporte.');
            else if (r.estado === 'valor_invalido') { await resp(`O valor recebido (*${r.valor} MT*) não corresponde a nenhum pacote diário. O dono vai verificar. 🙏`); await avisarDono(S, `⚠️ Comprovativo ${txid}: ${r.valor} MT não corresponde a nenhum pacote diário. Número: ${num}. Usa !enviar se for para enviar.`); }
            else if (r.estado === 'id_curto') await resp('Não consegui ler o ID da transação. Copia a mensagem completa do M-Pesa/e-Mola.');
            else console.error('claim', r.e || r.estado);
          };
          const cp = lerComprovativo(texto);
          const nums = numerosMsg(texto);
          if (cp) {
            if (nums.length) await tratar(cp, nums[nums.length - 1]);
            else { pendComp.set(chaveC, { txid: cp, ate: Date.now() + 30 * 60_000 }); await resp('✅ Recebi o comprovativo. Agora envia o *número Vodacom* que vai receber os megas (ex: 841234567).'); }
            continue;
          }
          const pc = pendComp.get(chaveC);
          if (pc && pc.ate > Date.now() && nums.length && texto.replace(/[\s+\-]/g, '').length <= 14) {
            pendComp.delete(chaveC); await tratar(pc.txid, nums[0]); continue;
          }
        }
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
async function verComprovativos() {
  const S = SESSOES.find((x) => x.st.estado === 'Conectado' && x.sock);
  if (!S) return;
  try {
    const L = await rpc('geator_claims_avisar');
    for (const c of L || []) {
      const env = (text) => S.sock.sendMessage(c.chat, { text }, { messageId: 'BOT' + Date.now().toString(16).toUpperCase() }).catch(() => {});
      if (c.estado === 'confirmado') { acordarFila(); await env(`✅ Pagamento de *${c.valor} MT* confirmado (ID ${c.txid})!\nA enviar *${c.mb} MB* para *${c.numero}*…`); }
      else if (c.estado === 'valor_invalido') { await env(`O valor recebido (*${c.valor} MT*, ID ${c.txid}) não corresponde a nenhum pacote diário. O dono vai verificar. 🙏`); await avisarDono(S, `⚠️ Comprovativo ${c.txid}: ${c.valor} MT sem pacote diário. Número ${c.numero}.`); }
      else if (c.estado === 'expirado') { await env(`⏰ Ainda não recebi o pagamento com o ID *${c.txid}*. Confirma o ID ou fala com o suporte.`); }
    }
  } catch (e) { console.error('comprovativos', e.message); }
}
setInterval(verComprovativos, 20_000);

// ---------- Painel simples ----------
const app = express();
const URL_PUBLICA = (process.env.RENDER_EXTERNAL_URL || process.env.URL_PUBLICA || 'https://fast-shop-bot.onrender.com').replace(/\/$/, '');
const semId = (x) => String(x || '').split(':')[0].split('@')[0];
montarGeator(app, {
  avisarDono: async (text) => { const S = SESSOES.find((x) => x.st.estado === 'Conectado' && x.sock); if (S) await avisarDono(S, text); },
  avisar: async (r, ok, msg) => {
    const S = SESSOES.find((x) => x.st.estado === 'Conectado' && x.sock);
    if (!S) return;
    const id = () => ({ messageId: 'BOT' + Date.now().toString(16).toUpperCase() });
    if (ok && r.avisar) {
      const rk = String(r.avisar).endsWith('@g.us') ? await rpc('geator_ranking', { p_id: r.id }).catch((e) => { console.error('ranking', e.message); return null; }) : null;
      if (rk?.cliente) await S.sock.sendMessage(r.avisar, { text: textoRanking(rk), mentions: [rk.cliente + (String(rk.cliente).length > 13 ? '@lid' : '@s.whatsapp.net')] }, id());
      else await S.sock.sendMessage(r.avisar, { text: `✅ Enviámos *${r.mb} MB* para o número *${r.numero}*. Obrigado pela preferência! 🙏` }, id());
    }
    if (!ok) await S.sock.sendMessage(semId(S.sock.user?.id) + '@s.whatsapp.net', { text: `⚠️ Entrega #${r.id} falhou (${r.mb} MB → ${r.numero}).\n${msg || ''}\n\nPara tentar de novo: !repetir ${r.id}` }, id());
  },
});
app.use(express.urlencoded({ extended: false }));
const autorizado = (req) => !PAINEL_SENHA || req.query.senha === PAINEL_SENHA || req.body?.senha === PAINEL_SENHA;

app.get('/health', (_q, r) => r.json({ ok: true, estado: SESSOES[0].st.estado, numeros: SESSOES.map((S) => ({ numero: S.st.numero || S.padrao, estado: S.st.estado })) }));
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const caixa = 'background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002';
const formTexto = (q, h, i, alvo, campo, atual, original, titulo) => `<form method="post" action="/texto${q}" style="margin:8px 0">${h}<input type="hidden" name="s" value="${i}"><input type="hidden" name="alvo" value="${esc(alvo)}"><input type="hidden" name="campo" value="${campo}">
<b>${titulo}</b> ${atual ? '<small style="color:#0a0">(personalizada)</small>' : '<small style="color:#888">(original)</small>'}<br>
<textarea name="valor" placeholder="Escreve aqui o texto…">${esc(atual || original || '')}</textarea>
<button name="a" value="guardar" style="padding:8px 12px;background:#FF6A00;color:#fff;border:0;border-radius:6px">💾 Guardar</button>
${atual ? '<button name="a" value="apagar" style="padding:8px" onclick="return confirm(\'Voltar ao texto original?\')">↩️ Voltar ao original</button>' : ''}</form>`;
function abaTabelas(q, h) {
  return `<div style="${caixa}"><p style="margin:0;font-size:14px">Escolhe o número e o grupo, muda a <b>tabela</b> ou o <b>pagamento</b> e carrega em <b>💾 Guardar</b>. Funciona logo, não precisa de deploy. Grupos com ✅ estão ativados (o bot só responde nesses).</p></div>` +
  SESSOES.map((S, i) => {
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
<p><b>📲 Celulares</b>: app GEATOR (entregas automáticas de megas).</p>
<p><b>Dica</b>: no WhatsApp também podes usar <b>!tabela</b>, <b>!pagamento</b>, <b>!ativarbot</b> e <b>!comandos</b>. O que mudas aqui e lá é a mesma coisa.</p></div>`;
app.get('/', (req, res) => {
  if (!autorizado(req)) return res.status(401).send('<form style="font-family:sans-serif;padding:30px"><h3>FAST SHOP Bot</h3><input name="senha" type="password" placeholder="Senha do painel"> <button>Entrar</button></form>');
  const q = PAINEL_SENHA ? `?senha=${encodeURIComponent(req.query.senha || '')}` : '';
  const h = `<input type="hidden" name="senha" value="${req.query.senha || ''}">`;
  const blocos = SESSOES.map((S, i) => { const st = S.st; return `
<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">📱 ${S.nome}: ${st.numero || S.padrao}</h3>
<p style="margin:4px 0"><a href="/tasker.xml${q}${q ? '&' : '?'}n=${String(st.numero || S.padrao).slice(-9)}" style="display:inline-block;padding:8px 10px;background:#FF6A00;color:#fff;border-radius:8px;text-decoration:none;font-weight:bold">📥 Ficheiro Tasker (SMS) do ${String(st.numero || S.padrao).slice(-9)}</a></p>
<p>Estado: <b>${st.estado}</b> · Respostas: ${st.respostas}${i === 0 ? ` · Avisos enviados: ${SESSOES.reduce((a, x) => a + x.st.enviados, 0)}` : ''}</p>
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
${S.extra ? `<form method="post" action="/numero-remover${q}" style="margin-top:8px" onsubmit="return confirm('Remover este número do bot?')">${h}<input type="hidden" name="s" value="${i}"><button>🗑️ Remover número</button></form>` : ''}
</div>`; }).join('');
  res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:sans-serif;max-width:480px;margin:auto;padding:20px;background:#fff7f0">
<h2 style="color:#FF6A00">⚡ FAST SHOP 24H — Bot WhatsApp</h2>
<style>.abas{display:flex;flex-wrap:wrap;gap:6px;position:sticky;top:0;background:#fff7f0;padding:6px 0;z-index:9}.abas button{flex:1;padding:10px 6px;border:0;border-radius:8px;background:#ffe2cc;font-weight:bold}.abas button.on{background:#FF6A00;color:#fff}.aba{display:none}.aba.on{display:block}textarea{width:100%;box-sizing:border-box;min-height:140px;padding:8px;font-size:14px}</style>
<div class="abas"><button data-a="numeros">📱 Números</button><button data-a="tabelas">📋 Tabelas</button><button data-a="tasker">📤 Tasker</button><button data-a="celulares">📲 Celulares</button><button data-a="ajuda">❓ Ajuda</button></div>
<div class="aba" id="numeros">${blocos}
<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">➕ Adicionar número</h3>
<form method="post" action="/numero-add${q}">${h}<input name="numero" placeholder="84xxxxxxx" style="padding:8px"> <button style="padding:8px">Adicionar</button></form>
<p style="font-size:13px;color:#555">Depois aparece um cartão novo com o botão Gerar código.</p></div></div>
<div class="aba" id="tabelas">${abaTabelas(q, h)}</div>
<div class="aba" id="tasker">
<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">📤 Filas do Tasker (uma por número)</h3>
<p style="font-size:14px">📥 Ficheiro Tasker pronto para cada número (já com a chave e o número). No Tasker: apaga o projeto antigo desse número, depois Importar Projeto.</p>
${SESSOES.map((S) => { const n = String(S.st.numero || S.padrao).slice(-9); return `<p style="margin:4px 0"><a href="/tasker.xml${q}${q ? '&' : '?'}n=${n}">📥 MEGAS_24_SMS_${n}.prj.xml</a></p>`; }).join('')}
${Object.entries(filas).map(([d, Q]) => `<p style="font-size:14px;margin:8px 0 4px"><b>${d === 'geral' ? 'Geral (antiga)' : d}</b>: ${Q.fila.length} pendente(s) · ${Q.enviados.length} enviado(s)</p>
<form method="post" action="/fila-limpar${q}" onsubmit="return confirm('Limpar a fila ${d}?')">${h}<input type="hidden" name="de" value="${d}"><button style="padding:6px">Limpar fila ${d}</button></form>`).join('') || '<p>vazias</p>'}</div>
</div>
<div class="aba" id="celulares">
<div style="background:#fff;border-radius:12px;padding:14px;margin:14px 0;box-shadow:0 1px 4px #0002">
<h3 style="margin:0 0 6px">📲 Celulares GEATOR (${listaCelulares().filter((c) => c.online).length} ligado(s) de ${listaCelulares().length})</h3>
<p style="font-size:13px;color:#555">O bot envia pelo cartão com mais megas (🚀) e desconta cada entrega. Sem megas → salta para o próximo cartão ou celular. Para atualizar os megas: carrega em 🔄 Atualizar megas e marca *100# nesse cartão.</p>
${listaCelulares().map((c) => `<div style="border:1px solid #eee;border-radius:8px;padding:8px;margin:6px 0">
<b>${c.ativo ? '🚀' : c.online ? '🟢' : '🔴'} Celular ${c.ordem}</b> ${c.dispositivo ? '· ' + c.dispositivo.replace(/[<>&"]/g, '') : ''}<br>
Estado: <b>${c.estado}</b> · Total ~<b>${mbTexto(c.total)}</b> · ✅ ${c.ok} · ❌ ${c.falhas}${c.ultimo ? `<br><small>${c.ultimo.replace(/[<>&"]/g, '')}</small>` : ''}
${c.cartoes.map((k) => `<form method="post" action="/cartao${q}" style="margin:6px 0;padding:6px;background:#fafafa;border-radius:6px">${h}<input type="hidden" name="c" value="${c.id}"><input type="hidden" name="k" value="${k.k}">
${k.ativo ? '🚀' : k.semMegas ? '🪫' : k.ligado ? '💳' : '⛔'} <b>Cartão ${k.k}</b>: ${k.ligado ? mbTexto(k.mb) : 'desligado'} ${k.semMegas ? '(sem megas)' : ''}<br>
<input name="mb" placeholder="ex: 10GB" style="width:80px;padding:4px"> <button name="a" value="saldo" style="padding:4px">Definir megas</button>
<button name="a" value="${k.ligado ? 'desligar' : 'ligar'}" style="padding:4px">${k.ligado ? 'Desligar' : 'Ligar'}</button>
<br><button name="a" value="atualizar" style="padding:6px;margin-top:4px;background:#FF6A00;color:#fff;border:0;border-radius:6px">🔄 Atualizar megas</button>
${k.esperaSms ? '<br><small style="color:#c50">⏳ À espera do SMS: marca <b>*100#</b> com o cartão ' + k.k + ' deste celular (10 min).</small>' : k.atualizado ? '<br><small>Atualizado pelo SMS às ' + new Date(k.atualizado).toLocaleTimeString('pt-PT', { timeZone: 'Africa/Maputo', hour: '2-digit', minute: '2-digit' }) + '</small>' : ''}</form>`).join('')}
${c.ultimoSaldoSms && !c.ultimoSaldoSms.aplicado ? `<small style="color:#c50">📩 Chegou SMS de ${mbTexto(c.ultimoSaldoSms.mb)} — carrega em "Atualizar megas" no cartão certo.</small>` : ''}
<form method="post" action="/celular${q}" style="margin-top:6px">${h}<input type="hidden" name="c" value="${c.id}">
${c.estado === 'Pausado' ? '<button name="a" value="reativar" style="padding:6px">Reativar</button>' : '<button name="a" value="pausar" style="padding:6px">Pausar</button>'}
<button name="a" value="remover" style="padding:6px" onclick="return confirm('Remover este celular?')">Remover</button></form></div>`).join('') || '<p>(nenhum celular ligado ainda)</p>'}
${geatorEstado.ultimo ? `<p>Última entrega pedida: ${geatorEstado.ultimo}</p>` : ''}
${codigoApp && codigoApp.ate > Date.now() ? `<h3>Código: <span style="letter-spacing:2px">${codigoApp.c}</span></h3><p>URL do GEATOR RENT: <b>${URL_PUBLICA}</b></p>` : ''}
<form method="post" action="/geator-codigo${q}">${h}<button style="padding:8px">Gerar código para ligar mais um celular</button></form>
</div></div>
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
  const S = SESSOES[Number(req.body.s) || 0] || SESSOES[0];
  S.pedirCodigo = String(req.body.numero || '').replace(/\D/g, '');
  if (S.pedirCodigo.length === 9) S.pedirCodigo = '258' + S.pedirCodigo;
  S.st.codigo = null;
  await iniciar(S).catch((e) => (S.st.erro = e.message));
  setTimeout(() => volta(req, res), 5000);
});
app.post('/grupo', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  const S = SESSOES[Number(req.body.s) || 0] || SESSOES[0];
  const g = String(req.body.g || '');
  if (g.endsWith('@g.us')) {
    if (S.grupos.has(g)) S.grupos.delete(g); else S.grupos.add(g);
    await guardaGrupos(S).catch((e) => (S.st.erro = e.message));
  }
  volta(req, res);
});
let codigoApp = null;
app.post('/cartao', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  const a = String(req.body.a || '');
  if (a === 'saldo' && !/\d/.test(String(req.body.mb || ''))) return volta(req, res);
  if (a === 'atualizar') { await pedirSaldo(String(req.body.c || ''), Number(req.body.k)).catch(() => {}); return volta(req, res); }
  await alterarCartao(String(req.body.c || ''), Number(req.body.k), a, a === 'saldo' ? paraMB(String(req.body.mb || '').replace(/\s+/g, '')) : undefined).catch(() => {});
  volta(req, res);
});
app.post('/celular', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  await alterarCelular(String(req.body.c || ''), String(req.body.a || '')).catch(() => {});
  volta(req, res);
});
app.post('/geator-codigo', (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  codigoApp = { c: novoCodigo(), ate: Date.now() + 15 * 60_000 };
  volta(req, res);
});
// Tasker (MEGAS 24 SMS): pede o próximo número e depois marca como enviado
// Só quem tem a chave (?k=) usa a fila. Muda a chave com .chave nova na conversa contigo mesmo.
app.use('/fila', (req, res, next) => { if (chaveTasker && req.query?.k !== chaveTasker) { console.log('tasker sem permissao', req.path, req.ip); return res.status(403).type('text/plain').send('SEM PERMISSAO'); } next(); });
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
  const Q = F(req.body?.de); Q.fila = []; Q.enviados = []; await guardaFila(); volta(req, res);
});
// Ficheiro do Tasker gerado na hora para o número ?n= (só com a senha do painel)
app.get('/tasker.xml', (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
  const n = String(req.query.n || '').replace(/\D/g, '').slice(-9);
  if (!/^8\d{8}$/.test(n)) return res.status(400).send('numero invalido');
  res.set('Content-Disposition', `attachment; filename="MEGAS_24_SMS_${n}.prj.xml"`);
  res.type('application/xml').send(xmlTasker(n, chaveTasker, URL_PUBLICA));
});
app.post('/numero-add', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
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
  if (!autorizado(req)) return res.sendStatus(401);
  const i = Number(req.body.s);
  const S = SESSOES[i];
  if (S?.extra) {
    S.removido = true;
    try { await S.sock?.logout(); } catch {}
    try { S.sock?.end(undefined); } catch {}
    S.sock = null; clearInterval(S.tGrupos);
    SESSOES.splice(i, 1);
    await guardaExtras().catch(() => {});
  }
  volta(req, res);
});
app.post('/sair', async (req, res) => {
  if (!autorizado(req)) return res.sendStatus(401);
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
    const r = await rpc('bot_auth_get', { p_keys: ['cfg-numeros-extra'] });
    for (const n of JSON.parse(r?.['cfg-numeros-extra'] || '[]')) if (!SESSOES.some((x) => x.padrao === n)) SESSOES.push(novaSessao(n, SESSOES.length, true));
  } catch (e) { console.error('numeros extra', e.message); }
  for (const S of SESSOES) arrancar(S);
})();

// Mantém o serviço acordado em hospedagens grátis (ex.: Render)
const SELF = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL;
if (SELF) setInterval(() => fetch(`${SELF}/health`).catch(() => {}), 10 * 60_000);
