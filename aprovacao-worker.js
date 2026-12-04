/**
 * aprovacao-worker.js — DRG-Kronos
 * ============================================================
 * Worker de SEGURANÇA: 2FA (TOTP) e Aprovação de Pagamentos.
 * É a "trava real" — verifica identidade + 2FA NO SERVIDOR.
 *
 * DEPLOY no Cloudflare Workers:
 *   1. Workers & Pages → Create application → Create Worker
 *   2. Nome: "drg-aprovacao"  → Deploy
 *   3. Edit code → cole ESTE arquivo inteiro → Save and deploy
 *   4. Settings → Variables and Secrets → Add → tipo "Secret":
 *        Nome:  FIREBASE_SERVICE_ACCOUNT
 *        Valor: cole o CONTEÚDO INTEIRO do JSON da conta de serviço
 *   5. Deploy de novo
 *   URL resultante: https://drg-aprovacao.zett-romao.workers.dev
 *
 * Rotas (todas POST, corpo JSON):
 *   /mfa/enroll        { idToken }                      → gera segredo TOTP novo
 *   /mfa/confirm       { idToken, code }                → ativa o 2FA validando 1 código
 *   /mfa/status        { idToken }                      → diz se o 2FA está ativo
 *   /aprovar-pagamento { idToken, code, solicitacaoId } → valida 2FA + permissão e dispara o PIX
 *   /recuperar-acesso  { code }                         → [PÚBLICA] LEGADO: reseta o master se o Secret RECOVERY_CODE bater
 *   /recuperar-acesso/solicitar { email, tenantId? }    → [PÚBLICA] manda código de 6 dígitos p/ o e-mail do master (10 min)
 *   /recuperar-acesso/confirmar { email, code, novaSenha, tenantId? } → [PÚBLICA] confere o código e grava a senha nova
 *   /login             { username, password }           → [PÚBLICA] verifica a senha e devolve custom token
 *   /ponto-login       { matricula, pin }               → [PÚBLICA] valida colaborador e devolve custom token (role: colaborador)
 *   /operator-login    { password }                     → [PÚBLICA] valida a senha do Painel do Operador e devolve custom token (role: operator)
 *   /suporte/abrir|meus|todos|ver|mensagem|status, /suporte/config → chamados para a DR Systems (#central-ajuda)
 *   /tenant-cadastrar  { nome, cnpj, tipo, responsavel, usuario, senha } → [PÚBLICA] cria tenant trial 6 meses
 *   /planos-publicos   { }                                → [PÚBLICA] tabela comercial (configuracoes/planos) p/ landing
 *   /assinar-plano     { idToken, faixaIndex, cycle }     → [master] cria assinatura Asaas recorrente e devolve link
 *   /asaas-webhook     { event, payment }                 → [Asaas] confirma pagamento → ativa tenant + estende validade
 *   /tenant-excluir    { idToken, tenantId }            → [operator] apaga tenant ARQUIVADO + todos os dados
 *   /usuarios/listar       { idToken }                          → [master] lista usuários (sem hash)
 *   /usuarios/salvar       { idToken, user, novaSenha? }        → [master] cria/edita usuário
 *   /usuarios/excluir      { idToken, id }                      → [master] exclui usuário
 *   /usuarios/trocar-senha { idToken, currentPassword, newPassword } → troca a própria senha
 *   /faturamento/enviar    { idToken, faturas:[…] }            → [master raiz] manda as faturas dos condomínios ao DRG-BuscaNFe
 *   /faturamento/previa    { idToken, fatura }                  → [master raiz] PDF da prévia (base64), sem gravar
 *   /faturamento/lista     { idToken, competencia? }            → [master raiz] situação no BuscaNFe (boleto, NFS-e, pago)
 *   GET  /drs/v1/info | /drs/v1/licencas | /drs/v1/planos       → [Central DR Systems, token drs_] contrato de plataforma
 *   POST /drs/v1/licencas/{id}/acao                              → [Central] ativar · suspender · reativar · arquivar · definir
 *
 * SECRETS no Cloudflare (Settings → Variables and Secrets):
 *   FIREBASE_SERVICE_ACCOUNT  → JSON da conta de serviço
 *   RECOVERY_CODE             → código secreto de recuperação (LEGADO no master; ainda usado no Painel do Operador)
 *   EMAIL_REAL                → "true" LIBERA o envio de e-mail (opt-in, #cota-email — mesmo padrão do drg-monitor)
 *   RESEND_API_KEY            → chave do Resend (recuperação de acesso por e-mail)
 *   BREVO_API_KEY             → reserva do Resend (opcional)
 *   EMAIL_PROVEDOR            → opcional: "brevo" inverte a ordem de tentativa
 *   MAIL_FROM                 → ex.: "DRG-Kronos <avisos@drglobal.com.br>" (obrigatório p/ Brevo)
 *   KV RATELIMIT              → binding do KV `drg-ratelimit` (guarda o código de recuperação por 10 min)
 *   ASAAS_API_KEY             → chave da API Asaas de PRODUÇÃO ($aact_...)
 *   ASAAS_WEBHOOK_TOKEN       → token do webhook Asaas (mesmo valor no painel Asaas → Integrações → Webhooks)
 *   BUSCANFE_TOKEN            → token de integração do DRG-BuscaNFe (nome DRG-Kronos) — faturamento dos condomínios
 *   BUSCANFE_URL              → (opcional) padrão https://drg-buscanfe.onrender.com
 *   DRS_PLATAFORMA_TOKEN      → token drs_… da DR Systems Central (🧩 Apps › Kronos › Conectar)
 * ============================================================
 */

const PROJECT_ID   = 'drg-sistema';
const TOKEN_ISSUER = 'https://securetoken.google.com/' + PROJECT_ID;
const JWK_URL      = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const FS_BASE      = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const ORIGINS_OK   = ['https://zett-romao.github.io', 'http://localhost', 'http://127.0.0.1'];
const ASAAS_WORKER = 'https://drg-asaas.zett-romao.workers.dev';

// ── CORS / resposta ──────────────────────────────────────────
function corsHeaders(origin){
  const allow = ORIGINS_OK.some(o => (origin||'').startsWith(o)) ? origin : ORIGINS_OK[0];
  return {
    'Access-Control-Allow-Origin':  allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}
function json(obj, status, origin){
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
  });
}

// ── base64url ────────────────────────────────────────────────
function b64ToBytes(str){
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
function bytesToB64url(bytes){
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── Verificação do ID token do Firebase ─────────────────────
let _fbKeys = null;
async function getFirebaseKeys(){
  if (_fbKeys && _fbKeys.exp > Date.now()) return _fbKeys.map;
  const res  = await fetch(JWK_URL);
  const data = await res.json();
  const map  = {};
  for (const jwk of (data.keys || [])) {
    map[jwk.kid] = await crypto.subtle.importKey(
      'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }
  const m = (res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/);
  _fbKeys = { map, exp: Date.now() + (m ? +m[1] : 3600) * 1000 };
  return map;
}
async function verifyIdToken(idToken){
  if (!idToken) throw new Error('token ausente');
  const p = String(idToken).split('.');
  if (p.length !== 3) throw new Error('token malformado');
  const header  = JSON.parse(new TextDecoder().decode(b64ToBytes(p[0])));
  const payload = JSON.parse(new TextDecoder().decode(b64ToBytes(p[1])));
  if (header.alg !== 'RS256') throw new Error('alg invalido');
  const key = (await getFirebaseKeys())[header.kid];
  if (!key) throw new Error('chave nao encontrada');
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64ToBytes(p[2]),
    new TextEncoder().encode(p[0] + '.' + p[1]));
  if (!ok) throw new Error('assinatura invalida');
  const agora = Math.floor(Date.now() / 1000);
  if (payload.aud !== PROJECT_ID)   throw new Error('projeto invalido');
  if (payload.iss !== TOKEN_ISSUER) throw new Error('emissor invalido');
  if (!payload.sub || !payload.exp || payload.exp <= agora) throw new Error('token expirado');
  return { uid: payload.sub, email: payload.email || '', authTime: payload.auth_time || 0,
           tenantId: payload.tenantId || '', role: payload.role || '' };
}

// ── TOTP — RFC 6238 (Google Authenticator) ───────────────────
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(bytes){
  let bits = 0, val = 0, out = '';
  for (const x of bytes) { val = (val << 8) | x; bits += 8;
    while (bits >= 5) { bits -= 5; out += B32[(val >> bits) & 31]; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function base32Decode(s){
  s = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { bits -= 8; out.push((val >> bits) & 255); } }
  return new Uint8Array(out);
}
async function totpAt(keyBytes, counter){
  const buf = new ArrayBuffer(8), dv = new DataView(buf);
  dv.setUint32(0, Math.floor(counter / 0x100000000));
  dv.setUint32(4, counter >>> 0);
  const k   = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, buf));
  const off = mac[19] & 15;
  const n   = ((mac[off] & 127) << 24) | (mac[off+1] << 16) | (mac[off+2] << 8) | mac[off+3];
  return String(n % 1000000).padStart(6, '0');
}
async function verifyTotp(secretB32, code){
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6) return false;
  const key = base32Decode(secretB32);
  if (!key.length) return false;
  const passo = Math.floor(Date.now() / 1000 / 30);
  for (let d = -1; d <= 1; d++) { if (await totpAt(key, passo + d) === code) return true; }
  return false;
}

// ── Conta de serviço → access token (OAuth2) ─────────────────
let _accessToken = null;
async function getAccessToken(env){
  if (_accessToken && _accessToken.exp > Date.now() + 60000) return _accessToken.token;
  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new Error('FIREBASE_SERVICE_ACCOUNT nao configurado');
  const sa  = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const enc = s => bytesToB64url(new TextEncoder().encode(s));
  const header = enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim  = enc(JSON.stringify({
    iss:   sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud:   'https://oauth2.googleapis.com/token',
    iat:   now, exp: now + 3600,
  }));
  const pemB64  = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const keyBytes = b64ToBytes(pemB64);
  const key = await crypto.subtle.importKey(
    'pkcs8', keyBytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = bytesToB64url(new Uint8Array(await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header + '.' + claim))));
  const jwt = header + '.' + claim + '.' + sig;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + jwt,
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('falha OAuth: ' + (data.error_description || data.error || '?'));
  _accessToken = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return _accessToken.token;
}

// Gera um Firebase Custom Token (JWT assinado pela conta de serviço).
// O cliente troca por uma sessão real via signInWithCustomToken().
async function mintCustomToken(uid, claims, env){
  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new Error('FIREBASE_SERVICE_ACCOUNT nao configurado');
  const sa  = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const enc = s => bytesToB64url(new TextEncoder().encode(s));
  const header  = enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = enc(JSON.stringify({
    iss:    sa.client_email,
    sub:    sa.client_email,
    aud:    'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat:    now,
    exp:    now + 3600,
    uid:    String(uid),
    claims: claims || {},
  }));
  const pemB64   = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey(
    'pkcs8', b64ToBytes(pemB64), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = bytesToB64url(new Uint8Array(await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header + '.' + payload))));
  return header + '.' + payload + '.' + sig;
}

// ── Firestore REST — conversão de valores ────────────────────
function toFsValue(v){
  if (v === null || v === undefined)     return { nullValue: null };
  if (typeof v === 'boolean')            return { booleanValue: v };
  if (typeof v === 'number')             return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string')             return { stringValue: v };
  if (Array.isArray(v))                  return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object')             return { mapValue:   { fields: toFsFields(v) } };
  return { stringValue: String(v) };
}
function toFsFields(obj){
  const f = {}; for (const k in obj) f[k] = toFsValue(obj[k]); return f;
}
function fromFsValue(v){
  if (!v) return null;
  if ('stringValue'    in v) return v.stringValue;
  if ('booleanValue'   in v) return v.booleanValue;
  if ('integerValue'   in v) return parseInt(v.integerValue, 10);
  if ('doubleValue'    in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue'      in v) return null;
  if ('arrayValue'     in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ('mapValue'       in v) return fromFsFields(v.mapValue.fields || {});
  return null;
}
function fromFsFields(fields){
  const o = {}; for (const k in fields) o[k] = fromFsValue(fields[k]); return o;
}
async function fsGetDoc(path, token){
  const res = await fetch(FS_BASE + '/' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Firestore GET ' + res.status);
  const doc = await res.json();
  return fromFsFields(doc.fields || {});
}

// Igual ao fsGetDoc, mas devolve também o updateTime do doc — necessário pro
// compare-and-set (trava atômica que impede o PIX em dobro). #pix-idempotencia
async function fsGetDocMeta(path, token){
  const res = await fetch(FS_BASE + '/' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Firestore GET ' + res.status);
  const doc = await res.json();
  return { data: fromFsFields(doc.fields || {}), updateTime: doc.updateTime || '' };
}
async function fsSetDoc(path, obj, token){
  const res = await fetch(FS_BASE + '/' + path, {
    method:  'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ fields: toFsFields(obj) }),
  });
  if (!res.ok) throw new Error('Firestore PATCH ' + res.status + ' ' + (await res.text()));
  return true;
}
// PATCH parcial — atualiza SÓ os campos passados (updateMask), preserva o resto do doc.
async function fsUpdate(path, obj, token){
  const mask = Object.keys(obj).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const res  = await fetch(FS_BASE + '/' + path + '?' + mask, {
    method:  'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ fields: toFsFields(obj) }),
  });
  if (!res.ok) throw new Error('Firestore UPDATE ' + res.status + ' ' + (await res.text()));
  return true;
}

// Update CONDICIONAL (compare-and-set): só grava se o doc ainda tiver o updateTime
// informado. true = gravou; false = pré-condição falhou (outro request mexeu antes)
// OU qualquer erro — fail-safe p/ NÃO disparar PIX em dobro. #pix-idempotencia
async function fsUpdateIf(path, obj, token, updateTime){
  const mask = Object.keys(obj).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const cond = updateTime ? '&currentDocument.updateTime=' + encodeURIComponent(updateTime) : '';
  const res  = await fetch(FS_BASE + '/' + path + '?' + mask + cond, {
    method:  'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ fields: toFsFields(obj) }),
  });
  return res.ok;  // não-ok (incl. FAILED_PRECONDITION) → não ganhou a trava
}
// id curto único (mesmo formato do genId do app).
function genIdW(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,10); }
// Lista uma coleção inteira (1 página de 300 — suficiente para `users`).
async function fsListCollection(coll, token){
  const res = await fetch(FS_BASE + '/' + coll + '?pageSize=300', {
    headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) throw new Error('Firestore list ' + res.status);
  const data = await res.json();
  return (data.documents || []).map(d => {
    const o = fromFsFields(d.fields || {});
    if (!o.id) { const p = d.name.split('/'); o.id = p[p.length - 1]; }
    return o;
  });
}
async function fsDeleteDoc(path, token){
  const res = await fetch(FS_BASE + '/' + path, {
    method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok && res.status !== 404) throw new Error('Firestore DELETE ' + res.status);
  return true;
}
// Busca o doc de `users` por username (login).
async function fsFindUserByUsername(username, token){
  const res = await fetch(FS_BASE + ':runQuery', {
    method:  'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ structuredQuery: {
      from:  [{ collectionId: 'users' }],
      where: { fieldFilter: { field: { fieldPath: 'username' }, op: 'EQUAL',
               value: { stringValue: username } } },
      limit: 1,
    } }),
  });
  if (!res.ok) throw new Error('Firestore query ' + res.status);
  const rows = await res.json();
  for (const row of (rows || [])) if (row.document) {
    const o = fromFsFields(row.document.fields || {});
    if (!o.id) { const p = row.document.name.split('/'); o.id = p[p.length - 1]; }
    return o;
  }
  return null;
}
// MT-1 multi-tenant: busca o usuário por username DENTRO de um tenant
// (subcoleção tenants/{id}/users). runQuery ancorado no documento-pai do tenant.
// Espelha fsFindUserByUsername. #multitenant
async function fsFindUserByUsernameInTenant(tenantId, username, token){
  const res = await fetch(FS_BASE + '/tenants/' + tenantId + ':runQuery', {
    method:  'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ structuredQuery: {
      from:  [{ collectionId: 'users' }],
      where: { fieldFilter: { field: { fieldPath: 'username' }, op: 'EQUAL',
               value: { stringValue: username } } },
      limit: 1,
    } }),
  });
  if (!res.ok) throw new Error('Firestore query ' + res.status);
  const rows = await res.json();
  for (const row of (rows || [])) if (row.document) {
    const o = fromFsFields(row.document.fields || {});
    if (!o.id) { const p = row.document.name.split('/'); o.id = p[p.length - 1]; }
    return o;
  }
  return null;
}
// Busca o doc de `users` cujo firebaseUid casa com o uid do token.
async function fsFindUser(uid, token){
  const res = await fetch(FS_BASE + ':runQuery', {
    method:  'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ structuredQuery: {
      from:  [{ collectionId: 'users' }],
      where: { fieldFilter: { field: { fieldPath: 'firebaseUid' }, op: 'EQUAL',
               value: { stringValue: uid } } },
      limit: 1,
    } }),
  });
  if (!res.ok) throw new Error('Firestore query ' + res.status);
  const rows = await res.json();
  for (const row of (rows || [])) if (row.document) return fromFsFields(row.document.fields || {});
  return null;
}

// ── Permissão / Asaas ────────────────────────────────────────
// true se o usuário pode APROVAR pagamentos.
// Ordem IDÊNTICA à do painel (getUserModules em app.js): master > permissão por
// usuário > perfil/role. Desde 28/06/2026 a permissão é POR USUÁRIO
// (configuracoes/permissoesUsuarios); este Worker só olhava `perfis/` e por isso
// recusava quem a TELA tinha autorizado — a tela concedia, o Worker negava.
// Se as duas fontes divergirem de novo, é aqui que conserta. #perm-por-usuario
async function temPermAprovar(user, token){
  const role  = (user && user.role) || '';
  if (role === 'master') return true;
  // Lista própria do usuário é a FONTE PRINCIPAL — manda inclusive para NEGAR.
  const uname = (user && user.username) || '';
  if (uname) {
    const pu  = await fsGetDoc('configuracoes/permissoesUsuarios', token);
    const meu = pu && pu[uname];
    if (meu && meu.modules && typeof meu.modules === 'object')
      return !!meu.modules.pagamentosAprovar;
  }
  // Fallback: quem ainda não tem lista própria continua pelo perfil/role.
  if (role === 'operador') return false;
  if (role.startsWith('p_')) {
    const perfil = await fsGetDoc('perfis/' + role.slice(2), token);
    return !!(perfil && perfil.modules && perfil.modules.pagamentosAprovar);
  }
  return false;
}
// Dispara a transferência PIX DIRETO na API do Asaas (produção).
// Chamada server-to-server a partir DESTE Worker — não passa por outro
// Worker. O fetch de Worker-para-Worker via workers.dev se mostrou
// instável (o Cloudflare devolvia HTTP 404 mesmo com o proxy drg-asaas
// 100% correto). Por isso este Worker usa o seu próprio ASAAS_API_KEY.
async function asaasTransfer(body, env){
  if (!env || !env.ASAAS_API_KEY)
    throw new Error('ASAAS_API_KEY nao configurado no Worker drg-aprovacao');
  // Distingue FALHA DE REDE (a transferencia PODE ter sido efetivada e a resposta
  // se perdeu) de REJEICAO do Asaas (res.ok=false = nao saiu). A de rede marca
  // err.rede=true pra NAO permitir retentativa automatica (evita pagar em dobro). #fix-pix-idem
  let res, txt;
  try {
    res = await fetch('https://api.asaas.com/v3/transfers', {
      method:  'POST',
      headers: {
        'access_token': env.ASAAS_API_KEY,
        'Content-Type': 'application/json',
        'User-Agent':   'DRG-Kronos/3.0',
      },
      body: JSON.stringify(body),
    });
    txt = await res.text();
  } catch (e) {
    const err = new Error('falha de rede ao falar com o Asaas (a transferencia pode ter saido): ' + (e && e.message || e));
    err.rede = true;
    throw err;
  }
  let data = {};
  try { data = JSON.parse(txt); } catch (_) { /* corpo não-JSON */ }
  if (!res.ok) {
    const msg = (data.errors && data.errors[0] && data.errors[0].description)
              || data.description || data.error
              || ('Asaas HTTP ' + res.status + ' — ' + (txt ? txt.slice(0, 300) : 'sem corpo'));
    throw new Error(msg);
  }
  return data;
}

// ── Assinatura de plano (cobrança recorrente Asaas) ──────────
// Chamada genérica à API do Asaas (produção). Usa o MESMO ASAAS_API_KEY do PIX.
async function asaasApi(path, method, body, env){
  if (!env || !env.ASAAS_API_KEY)
    throw new Error('ASAAS_API_KEY nao configurado no Worker drg-aprovacao');
  const res = await fetch('https://api.asaas.com/v3' + path, {
    method,
    headers: {
      'access_token': env.ASAAS_API_KEY,
      'Content-Type': 'application/json',
      'User-Agent':   'DRG-Kronos/3.0',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  let data = {}; try { data = JSON.parse(txt); } catch(_){}
  if (!res.ok) {
    const msg = (data.errors && data.errors[0] && data.errors[0].description)
              || data.description || ('Asaas HTTP ' + res.status + ' — ' + (txt ? txt.slice(0,300) : ''));
    throw new Error(msg);
  }
  return data;
}
// Soma 1 ciclo a uma data YYYY-MM-DD (usa UTC p/ não escorregar fuso). Grafa a nova validade.
function _addPeriodo(ymd, cycle){
  const [y,m,d] = String(ymd).split('-').map(n=>parseInt(n,10));
  const base = new Date(Date.UTC(y, (m||1)-1, d||1));
  if (cycle === 'YEARLY') base.setUTCFullYear(base.getUTCFullYear()+1);
  else                    base.setUTCMonth(base.getUTCMonth()+1);
  base.setUTCDate(base.getUTCDate()+3); // 3 dias de folga até a próxima cobrança
  return base.toISOString().split('T')[0];
}
// Soma N dias a uma data YYYY-MM-DD (UTC).
function _addDias(ymd, n){
  const [y,m,d] = String(ymd).split('-').map(x=>parseInt(x,10));
  const base = new Date(Date.UTC(y, (m||1)-1, d||1));
  base.setUTCDate(base.getUTCDate() + (parseInt(n,10)||0));
  return base.toISOString().split('T')[0];
}

// [master do tenant] Cria (ou reusa) o cliente Asaas do tenant e abre uma assinatura
// recorrente para a faixa escolhida. Devolve o link de pagamento (PIX/boleto/cartão).
// O valor NÃO vem do cliente: é lido de configuracoes/planos no servidor. #planos-precos
async function handleAssinarPlano(auth, body, token, env){
  const tenantId = auth.tenantId;
  if (!tenantId) return { ok:false, erro:'somente contas de cliente (tenant) podem assinar' };
  if (auth.role && auth.role !== 'master') return { ok:false, erro:'apenas o master pode assinar o plano' };

  const cycle = (String(body.cycle||'MONTHLY').toUpperCase()==='YEARLY') ? 'YEARLY' : 'MONTHLY';
  const idx   = parseInt(body.faixaIndex, 10);

  // Preço e teto vêm da configuração (fonte da verdade), nunca do cliente.
  const planos = await fsGetDoc('configuracoes/planos', token);
  const faixas = (planos && Array.isArray(planos.faixas)) ? planos.faixas : [];
  const faixa  = faixas[idx];
  if (!faixa) return { ok:false, erro:'plano inválido' };
  const value   = cycle==='YEARLY' ? Number(faixa.anual) : Number(faixa.mensal);
  if (!(value > 0)) return { ok:false, erro:'este plano é sob consulta — fale com o suporte' };
  const maxFunc = (faixa.max==null || faixa.max==='') ? 0 : Math.max(0, parseInt(faixa.max,10)||0);

  // Metadata do tenant (nome + cliente Asaas + validade do trial)
  const meta = await fsGetDoc('operator/tenants/lista/' + tenantId, token) || {};
  const nome = meta.nome || ('Tenant ' + tenantId);

  // 1) Cliente Asaas — reusa se já existe; senão cria com o CNPJ (= tenantId)
  let customerId = meta.asaasCustomerId || '';
  if (!customerId) {
    const cli = await asaasApi('/customers', 'POST', {
      name: nome, cpfCnpj: tenantId, externalReference: 'kronos:' + tenantId,
    }, env);
    customerId = cli.id;
  }

  // 2) Primeira cobrança: se ainda está no período grátis, começa quando o trial acaba
  const hoje = new Date().toISOString().split('T')[0];
  let nextDueDate = hoje;
  if (meta.validade && meta.validade > hoje) nextDueDate = meta.validade;
  else { const d = new Date(); d.setUTCDate(d.getUTCDate()+3); nextDueDate = d.toISOString().split('T')[0]; }

  // 3) Assinatura recorrente. billingType UNDEFINED = cliente escolhe PIX/boleto/cartão na fatura.
  const sub = await asaasApi('/subscriptions', 'POST', {
    customer: customerId,
    billingType: 'UNDEFINED',
    value, cycle, nextDueDate,
    description: 'DRG-Kronos — plano ' + (faixa.nome||'') + (cycle==='YEARLY'?' (anual)':' (mensal)'),
    externalReference: 'kronos:' + tenantId,
  }, env);

  // 4) Link da 1ª fatura
  let invoiceUrl = '';
  try {
    const pays = await asaasApi('/subscriptions/' + sub.id + '/payments', 'GET', null, env);
    if (pays && pays.data && pays.data[0]) invoiceUrl = pays.data[0].invoiceUrl || '';
  } catch(_){}

  // 5) Guarda no tenant (status só vira 'ativo' quando o pagamento confirmar no webhook)
  await fsUpdate('operator/tenants/lista/' + tenantId, {
    asaasCustomerId: customerId,
    asaasSubscriptionId: sub.id,
    planoFaixa: faixa.nome || '',
    planoFaixaIndex: idx,
    planoCiclo: cycle,
    planoValor: value,
    planoMaxFuncionarios: maxFunc,
    assinaturaCriadaEm: new Date().toISOString(),
  }, token);

  return { ok:true, invoiceUrl, subscriptionId: sub.id, value, cycle, plano: faixa.nome||'', proximoVencimento: nextDueDate };
}

// [PÚBLICA c/ token] Webhook do Asaas: quando um pagamento CONFIRMA, ativa o tenant,
// estende a validade por 1 ciclo e grava o teto de funcionários da faixa. #planos-precos
async function handleAsaasWebhook(request, body, env, token){
  // Autenticação do webhook (token configurado no painel Asaas → header asaas-access-token)
  const hdr = request.headers.get('asaas-access-token') || '';
  if (!env.ASAAS_WEBHOOK_TOKEN || hdr !== env.ASAAS_WEBHOOK_TOKEN)
    return { received:false, erro:'token inválido' };

  const evento = String(body.event || '');
  const pay    = body.payment || {};
  const ref    = String(pay.externalReference || '');
  // Só tratamos cobranças do Kronos (prefixo kronos:) que foram pagas.
  if (!ref.startsWith('kronos:')) return { received:true, ignorado:'sem prefixo kronos:' };
  const tenantId = ref.slice('kronos:'.length);
  if (!tenantId) return { received:true, ignorado:'sem tenant' };

  if (evento === 'PAYMENT_CONFIRMED' || evento === 'PAYMENT_RECEIVED') {
    const meta  = await fsGetDoc('operator/tenants/lista/' + tenantId, token) || {};
    const cycle = meta.planoCiclo === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const baseData = pay.dueDate || pay.paymentDate || new Date().toISOString().split('T')[0];
    const novaValidade = _addPeriodo(baseData, cycle);
    const patch = {
      status: 'ativo', plano: 'pago',
      validade: novaValidade,
      inadimplente: false,
      inadimplenteDesde: '',   // limpa o marcador de atraso
      bloqueioEm: '',          // limpa a data-limite de bloqueio
      ultimoPagamentoEm: new Date().toISOString(),
      ultimoPagamentoValor: Number(pay.value)||0,
    };
    if (Number(meta.planoMaxFuncionarios) > 0) patch.maxFuncionarios = Number(meta.planoMaxFuncionarios);
    if (meta.planoFaixa) patch.planoNome = meta.planoFaixa;
    await fsUpdate('operator/tenants/lista/' + tenantId, patch, token);
    return { received:true, tenant:tenantId, ativado:true, validade:novaValidade };
  }
  if (evento === 'PAYMENT_OVERDUE') {
    // Tolerância editável em Configurações → Planos & Preços (configuracoes/planos.
    // toleranciaInadimplenciaDias, default 5). bloqueioEm = vencimento + tolerância.
    const meta   = await fsGetDoc('operator/tenants/lista/' + tenantId, token) || {};
    const planos = await fsGetDoc('configuracoes/planos', token) || {};
    let grace = Number(planos.toleranciaInadimplenciaDias);
    if (!(grace >= 0)) grace = 5;
    const due = pay.dueDate || new Date().toISOString().split('T')[0];
    const patch = { inadimplente:true, bloqueioEm: _addDias(due, grace) };
    if (!meta.inadimplenteDesde) patch.inadimplenteDesde = due;
    await fsUpdate('operator/tenants/lista/' + tenantId, patch, token);
    return { received:true, tenant:tenantId, inadimplente:true, bloqueioEm: patch.bloqueioEm };
  }
  return { received:true, evento };
}

// ── Recuperação de acesso do master (rota pública) ───────────
// SHA-256 hex — mesmo algoritmo do Auth.hashPassword do app.
async function sha256hex(str){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
}
// Comparação em TEMPO CONSTANTE de segredos (senha/PIN/código) — não vaza, pelo
// tempo de resposta, onde os valores diferem nem o tamanho. Frente C, etapa 1. #constant-time
function timingSafeEqual(a, b){
  a = String(a == null ? '' : a);
  b = String(b == null ? '' : b);
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// ── Hash de senha: PBKDF2-SHA256 + salt (Frente C, etapa 2). #pbkdf2 ──
// Formato self-describing: "pbkdf2$<iteracoes>$<saltB64url>$<hashB64url>".
// Backward-compat: hash antigo (SHA-256 hex puro, sem salt) AINDA valida via
// verifyPassword e é MIGRADO para PBKDF2 no próximo login — ninguém é trancado.
// 100k iterações: forte com salt e dentro do limite de CPU do Cloudflare Worker
// por requisição (210k+ pode estourar). Iterações ficam embutidas no hash, então
// dá pra subir no futuro sem quebrar os hashes já gravados.
const PBKDF2_ITERS = 100000;
async function _pbkdf2Bits(password, salt, iterations){
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', salt, iterations, hash:'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}
async function hashPassword(password){
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await _pbkdf2Bits(password, salt, PBKDF2_ITERS);
  return `pbkdf2$${PBKDF2_ITERS}$${bytesToB64url(salt)}$${bytesToB64url(bits)}`;
}
function isLegacyHash(stored){ return !!stored && !String(stored).startsWith('pbkdf2$'); }
async function verifyPassword(password, stored){
  if (!stored) return false;
  if (String(stored).startsWith('pbkdf2$')){
    const parts = String(stored).split('$');           // [pbkdf2, iter, salt, hash]
    if (parts.length !== 4) return false;
    const iters = parseInt(parts[1], 10) || PBKDF2_ITERS;
    const bits  = await _pbkdf2Bits(password, b64ToBytes(parts[2]), iters);
    return timingSafeEqual(bytesToB64url(bits), parts[3]);
  }
  return timingSafeEqual(await sha256hex(password), stored);  // legado SHA-256 hex
}

// ── Rate-limit / lockout (Frente C, etapa 3). #rate-limit ──
// Trava login/PIN após RL_MAX tentativas erradas, por RL_WINDOW segundos.
// Usa o KV `env.RATELIMIT`. FAIL-OPEN: se o KV não estiver vinculado (ou falhar),
// NÃO bloqueia ninguém — segurança extra, nunca uma barreira que tranca o acesso.
const RL_MAX    = 5;     // tentativas erradas antes de travar
const RL_WINDOW = 900;   // 15 min de bloqueio (e janela de contagem)
async function rlBlocked(env, key){
  if (!env || !env.RATELIMIT) return false;
  try { const n = parseInt(await env.RATELIMIT.get('rl:' + key), 10) || 0; return n >= RL_MAX; }
  catch (_) { return false; }
}
async function rlFail(env, key){
  if (!env || !env.RATELIMIT) return;
  try {
    const n = (parseInt(await env.RATELIMIT.get('rl:' + key), 10) || 0) + 1;
    await env.RATELIMIT.put('rl:' + key, String(n), { expirationTtl: RL_WINDOW });
  } catch (_) {}
}
async function rlClear(env, key){
  if (!env || !env.RATELIMIT) return;
  try { await env.RATELIMIT.delete('rl:' + key); } catch (_) {}
}
const RL_MSG = 'Muitas tentativas erradas. Aguarde 15 minutos e tente de novo.';

// Gera uma senha temporária forte (sem caracteres ambíguos).
function gerarSenhaTemp(){
  const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r  = crypto.getRandomValues(new Uint8Array(11));
  let s = '';
  for (const x of r) s += cs[x % cs.length];
  return s + '@' + new Date().getFullYear();
}
async function handleRecuperarAcesso(body, env, token){
  const code = String(body.code || '');
  if (!env.RECOVERY_CODE)        return { ok:false, erro:'recuperação não configurada no servidor' };
  if (!code)                     return { ok:false, erro:'informe o código de recuperação' };
  if (!timingSafeEqual(code, env.RECOVERY_CODE)) return { ok:false, erro:'código de recuperação incorreto' };
  const senha = gerarSenhaTemp();
  const hash  = await hashPassword(senha);   // PBKDF2 (#pbkdf2)
  await fsUpdate('users/master-default', {
    username:'admin', passwordHash:hash, role:'master',
    active:true, forceChange:true, recuperadoEm:new Date().toISOString(),
  }, token);
  return { ok:true, username:'admin', senha };
}

// ── Recuperação de acesso por E-MAIL (09/11/2026, dono: "altere isso para redefinir
// pro email"). Substitui, na tela, o código fixo RECOVERY_CODE (que ele não tinha como
// lembrar: Secret do Cloudflare não se lê depois de salvo). Fluxo em 2 passos:
//   1. /recuperar-acesso/solicitar { email }  → acha o MASTER com esse e-mail, gera um
//      código de 6 dígitos, guarda SÓ O HASH no KV RATELIMIT por 10 min e manda por e-mail.
//   2. /recuperar-acesso/confirmar { email, code, novaSenha } → confere (constant-time),
//      no máximo 5 erros por código, e grava a senha NOVA digitada pelo dono (🔐 senha é
//      sempre digitada por ele — não existe mais senha temporária na tela).
// Rate-limit: por IP e por e-mail (RL_MAX pedidos / RL_WINDOW). Multi-tenant: tenantId
// da URL → procura em tenants/{id}/users. #recuperacao-email
const REC_TTL      = 600;   // 10 min de validade do código
const REC_MAX_ERRO = 5;     // erros antes de queimar o código

function _recEmailOk(e){ return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); }
function _recMascarar(e){
  const [u,d] = String(e).split('@');
  const um = u.length <= 2 ? u[0] + '*' : u.slice(0,2) + '*'.repeat(Math.max(1, u.length-2));
  const dp = d.split('.'); const dm = dp[0].length <= 1 ? dp[0] : dp[0][0] + '*'.repeat(Math.max(1, dp[0].length-1));
  return um + '@' + [dm].concat(dp.slice(1)).join('.');
}
function _recUsersColl(tenantId){ return tenantId ? ('tenants/' + tenantId + '/users') : 'users'; }
// Acha o(s) master(es) ativos com esse e-mail. Lista a coleção (≤300) — é o que `users` tem.
async function _recAcharMaster(email, tenantId, token){
  const todos = await fsListCollection(_recUsersColl(tenantId), token);
  return todos.filter(u => u && u.role === 'master' && u.active !== false
                        && String(u.email || '').trim().toLowerCase() === email);
}
function _recGerarCodigo(){
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(n).padStart(6, '0');
}
async function handleRecuperarSolicitar(body, env, token, ip){
  const email    = String(body.email || '').trim().toLowerCase();
  const tenantId = String(body.tenantId || '').replace(/[^a-zA-Z0-9]/g, '');
  if (!_recEmailOk(email)) return { ok:false, erro:'informe um e-mail válido' };
  if (!env.RATELIMIT) return { ok:false, erro:'Recuperação indisponível: o KV RATELIMIT não está vinculado ao Worker drg-aprovacao.' };
  const kIp = 'rec:ip:' + (ip || 'noip'), kMail = 'rec:mail:' + email;
  if (await rlBlocked(env, kIp) || await rlBlocked(env, kMail)) return { ok:false, erro: RL_MSG };
  await rlFail(env, kIp); await rlFail(env, kMail);   // cada PEDIDO conta — limita o disparo de e-mails
  const masters = await _recAcharMaster(email, tenantId, token);
  if (!masters.length) return { ok:false, erro:'Nenhum usuário master ativo está cadastrado com este e-mail. Confira o e-mail em Usuários (ou peça a outro master).' };
  const code = _recGerarCodigo();
  const hash = await sha256hex(code + ':' + email + ':' + tenantId);
  await env.RATELIMIT.put('rec:code:' + tenantId + ':' + email,
    JSON.stringify({ hash, erros:0, exp: Date.now() + REC_TTL*1000 }), { expirationTtl: REC_TTL });
  const quando = new Date().toLocaleString('pt-BR', { timeZone:'America/Sao_Paulo' });
  const nomes  = masters.map(m => m.username).join(', ');
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#1F2937">
      <h2 style="color:#1A237E;margin:0 0 12px">DRG-Kronos — Recuperação de acesso</h2>
      <p>Recebemos um pedido para redefinir a senha do acesso master <strong>${nomes}</strong>.</p>
      <p>Seu código de recuperação é:</p>
      <p style="font-size:32px;letter-spacing:8px;font-weight:700;color:#1A237E;margin:8px 0 16px">${code}</p>
      <p>Ele vale por <strong>10 minutos</strong>. Digite-o na tela "Recuperar acesso" e escolha a senha nova.</p>
      <p style="font-size:12px;color:#6B7280;margin-top:20px">Pedido feito em ${quando} (IP ${ip || 'desconhecido'}).
      Se não foi você, ignore este e-mail: sem o código ninguém altera a senha.</p>
    </div>`;
  const envio = await enviarEmail(env, email, 'DRG-Kronos — seu código de recuperação: ' + code, html);
  if (!envio.ok) {
    try { await env.RATELIMIT.delete('rec:code:' + tenantId + ':' + email); } catch (_) {}
    return { ok:false, erro:'Não foi possível enviar o e-mail: ' + (envio.erro || envio.motivo || 'falha no provedor') };
  }
  return { ok:true, emailMascarado:_recMascarar(email), validadeMin: REC_TTL/60, usuarios: masters.map(m => m.username) };
}
async function handleRecuperarConfirmar(body, env, token, ip){
  const email     = String(body.email || '').trim().toLowerCase();
  const tenantId  = String(body.tenantId || '').replace(/[^a-zA-Z0-9]/g, '');
  const code      = String(body.code || '').replace(/\D/g, '');
  const novaSenha = String(body.novaSenha || '');
  if (!_recEmailOk(email))  return { ok:false, erro:'informe o e-mail' };
  if (code.length !== 6)    return { ok:false, erro:'o código tem 6 dígitos' };
  if (novaSenha.length < 8) return { ok:false, erro:'a senha nova precisa ter pelo menos 8 caracteres' };
  if (!env.RATELIMIT) return { ok:false, erro:'Recuperação indisponível: o KV RATELIMIT não está vinculado ao Worker drg-aprovacao.' };
  const kIp = 'rec:ip:' + (ip || 'noip');
  if (await rlBlocked(env, kIp)) return { ok:false, erro: RL_MSG };
  const kCode = 'rec:code:' + tenantId + ':' + email;
  let reg = null; try { reg = JSON.parse(await env.RATELIMIT.get(kCode) || 'null'); } catch (_) {}
  if (!reg || !reg.hash || Date.now() > reg.exp) return { ok:false, erro:'Código expirado ou não solicitado. Peça um código novo.', expirado:true };
  const hash = await sha256hex(code + ':' + email + ':' + tenantId);
  if (!timingSafeEqual(hash, reg.hash)) {
    reg.erros = (reg.erros || 0) + 1;
    if (reg.erros >= REC_MAX_ERRO) {
      try { await env.RATELIMIT.delete(kCode); } catch (_) {}
      await rlFail(env, kIp);
      return { ok:false, erro:'Código errado 5 vezes — ele foi cancelado. Peça um código novo.', expirado:true };
    }
    try { await env.RATELIMIT.put(kCode, JSON.stringify(reg), { expirationTtl: Math.max(60, Math.ceil((reg.exp - Date.now())/1000)) }); } catch (_) {}
    return { ok:false, erro:`código incorreto (${REC_MAX_ERRO - reg.erros} tentativa(s) restante(s))` };
  }
  const masters = await _recAcharMaster(email, tenantId, token);
  if (!masters.length) return { ok:false, erro:'usuário master não encontrado' };
  const passwordHash = await hashPassword(novaSenha);   // PBKDF2 (#pbkdf2)
  const agora = new Date().toISOString();
  const coll  = _recUsersColl(tenantId);
  for (const m of masters) {
    await fsUpdate(coll + '/' + m.id, { passwordHash, active:true, forceChange:false, recuperadoEm: agora, recuperadoPor:'email' }, token);
    await rlClear(env, 'login:' + String(m.username || '').toLowerCase());   // destrava o login se estava bloqueado
  }
  try { await env.RATELIMIT.delete(kCode); } catch (_) {}
  return { ok:true, usuarios: masters.map(m => m.username), username: masters[0].username };
}

// ── E-mail (Resend, Brevo de reserva) — cópia fiel do drg-monitor-worker. #cota-email ──
// 🔒 ENVIO REAL É OPT-IN: sem EMAIL_REAL="true" a chave é IGNORADA (a cota do Resend é da
// conta inteira, compartilhada pelos apps da casa). Este Worker não tem wrangler.toml:
// EMAIL_REAL, RESEND_API_KEY e MAIL_FROM entram À MÃO no painel da Cloudflare.
async function enviarEmail(env, to, subject, html){
  const emailReal = String(env.EMAIL_REAL || '').toLowerCase() === 'true';
  if (!emailReal) return { ok:false, skip:true,
    motivo: env.RESEND_API_KEY
      ? 'EMAIL_REAL não é "true" no Worker drg-aprovacao: a RESEND_API_KEY existe e foi IGNORADA'
      : 'Worker drg-aprovacao sem EMAIL_REAL="true" e sem RESEND_API_KEY/BREVO_API_KEY (Settings → Variables and Secrets)' };
  const ordem   = String(env.EMAIL_PROVEDOR || '').toLowerCase() === 'brevo' ? ['brevo','resend'] : ['resend','brevo'];
  const ligados = ordem.filter(p => p === 'resend' ? env.RESEND_API_KEY : env.BREVO_API_KEY);
  if (!ligados.length) return { ok:false, skip:true, motivo:'sem RESEND_API_KEY e sem BREVO_API_KEY no Worker drg-aprovacao' };
  const dest = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!dest.length) return { ok:false, skip:true, motivo:'sem destinatários' };
  const _deTeste = env.MAIL_FROM && /onboarding@resend\.dev/i.test(env.MAIL_FROM);
  const from = (!_deTeste && env.MAIL_FROM) || 'DRG-Kronos <avisos@drglobal.com.br>';
  const falhas = [];
  for (const prov of ligados) {
    try {
      let res;
      if (prov === 'brevo') {
        if (!env.MAIL_FROM) { falhas.push('brevo: defina MAIL_FROM com endereço do domínio verificado'); continue; }
        const m  = String(from).match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
        const de = m ? { name:m[1] || undefined, email:m[2] } : { email:String(from).trim() };
        const r  = await fetch('https://api.brevo.com/v3/smtp/email', {
          method:'POST', headers:{ 'api-key':env.BREVO_API_KEY, 'content-type':'application/json', accept:'application/json' },
          body: JSON.stringify({ sender: de.name ? { name:de.name, email:de.email } : { email:de.email },
                                 to: dest.map(email => ({ email })), subject, htmlContent: html }) });
        let erro = null; if (!r.ok) { try { const j = await r.json(); erro = j && (j.message || j.code); } catch (_) {} }
        res = { ok:r.ok, status:r.status, erro };
      } else {
        const r = await fetch('https://api.resend.com/emails', {
          method:'POST', headers:{ authorization:'Bearer ' + env.RESEND_API_KEY, 'content-type':'application/json' },
          body: JSON.stringify({ from, to:dest, subject, html }) });
        let erro = null; if (!r.ok) { try { const j = await r.json(); erro = j && (j.message || j.name); } catch (_) {} }
        res = { ok:r.ok, status:r.status, erro };
      }
      if (res.ok) return { ok:true, status:res.status, provedor:prov };
      falhas.push(prov + ': ' + (res.erro || res.status));
      if (res.status === 400 || res.status === 422) return { ok:false, status:res.status, erro:res.erro };  // payload nosso: não repete
    } catch (e) { falhas.push(prov + ': ' + String(e && e.message || e)); }
  }
  return { ok:false, erro: falhas.join(' | ') };
}

// ── Recibo público (rota pública) ────────────────────────────
// Substitui o signInAnonymously() do link #/recibo/<token>. O token (16-64 hex,
// imprevisível) é a credencial. Lê holeritesEnviados por token via conta de
// serviço e marca a 1ª visualização. Frente C, etapa 5. #recibo-publico
async function handleReciboPublico(body, token){
  const recToken = String(body.token || '').trim();
  if (!/^[A-Fa-f0-9]{16,64}$/.test(recToken)) return { ok:false, erro:'token inválido' };
  const res = await fetch(FS_BASE + ':runQuery', {
    method:  'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ structuredQuery: {
      from:  [{ collectionId: 'holeritesEnviados', allDescendants: true }],
      where: { fieldFilter: { field: { fieldPath: 'token' }, op: 'EQUAL',
               value: { stringValue: recToken } } },
      limit: 1,
    } }),
  });
  if (!res.ok) throw new Error('Firestore query ' + res.status);
  const rows = await res.json();
  let docName = null, data = null;
  for (const row of (rows || [])) if (row.document) { docName = row.document.name; data = fromFsFields(row.document.fields || {}); break; }
  if (!data)         return { ok:false, erro:'nao_encontrado' };
  if (data.anulado)  return { ok:false, anulado:true };
  // Marca a visualização na 1ª abertura (não-crítico).
  let visualizadoEm = data.visualizadoEm;
  if (!visualizadoEm && docName) {
    visualizadoEm = new Date().toISOString();
    const relPath = docName.split('/documents/')[1];
    try { await fsUpdate(relPath, { visualizadoEm, userAgent: String(body.userAgent || '').slice(0,200) }, token); } catch (_) {}
  }
  return { ok:true, recibo: {
    empSnapshot: data.empSnapshot || {},
    pSnapshot:   data.pSnapshot   || {},
    mes:         data.mes,
    ano:         data.ano,
    protocolo:   data.protocolo || '',
    visualizadoEm,
  } };
}

// ── Login do app de ponto (rota pública) ─────────────────────
// Recebe { matricula, pin }, confere contra `employees` e devolve um
// custom token com claim `role: 'colaborador'`. Substitui o
// signInAnonymously() que o ponto.html usava — S3-B da blindagem.
async function fsFindEmployeeByRegistro(fsValue, token){
  const res = await fetch(FS_BASE + ':runQuery', {
    method:  'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ structuredQuery: {
      from:  [{ collectionId: 'employees' }],
      where: { fieldFilter: { field: { fieldPath: 'registro' },
               op: 'EQUAL', value: fsValue } },
      limit: 1,
    } }),
  });
  if (!res.ok) throw new Error('Firestore query ' + res.status);
  const rows = await res.json();
  for (const row of (rows || [])) if (row.document) {
    const o = fromFsFields(row.document.fields || {});
    if (!o.id) { const p = row.document.name.split('/'); o.id = p[p.length - 1]; }
    return o;
  }
  return null;
}
// MT-3: variante por tenant — busca o employee na subcoleção tenants/{id}/employees. #multitenant
async function fsFindEmployeeByRegistroInTenant(tenantId, fsValue, token){
  const res = await fetch(FS_BASE + '/tenants/' + tenantId + ':runQuery', {
    method:  'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body:    JSON.stringify({ structuredQuery: {
      from:  [{ collectionId: 'employees' }],
      where: { fieldFilter: { field: { fieldPath: 'registro' },
               op: 'EQUAL', value: fsValue } },
      limit: 1,
    } }),
  });
  if (!res.ok) throw new Error('Firestore query ' + res.status);
  const rows = await res.json();
  for (const row of (rows || [])) if (row.document) {
    const o = fromFsFields(row.document.fields || {});
    if (!o.id) { const p = row.document.name.split('/'); o.id = p[p.length - 1]; }
    return o;
  }
  return null;
}
// ── 🔐 PIN PRÓPRIO do colaborador (04/12/2026, dono: "bora ver o pin") #pin-proprio ──
// Antes: PIN = emp.pin (texto puro no cadastro) ou os 4 últimos do CPF — e a ASSINATURA de documentos
// conferia o CPF só no celular. Agora: cada um cria o próprio PIN (4 dígitos), guardado só como
// PBKDF2 em emp.pinHash; a assinatura confere no servidor; o gestor "zera" (apaga pinHash/pin) e o
// colaborador volta ao CPF até criar outro. emp.pin antigo migra para hash no 1º login certo.
function _pinPadraoCpf(emp){ const c = String(emp.cpf || '').replace(/\D/g, ''); return c.length >= 4 ? c.slice(-4) : '0000'; }
async function _pinConfere(emp, pin){
  pin = String(pin || '').trim();
  if (emp.pinHash) return { ok: await verifyPassword(pin, emp.pinHash), padrao:false, legado:false };
  if (emp.pin)     return { ok: timingSafeEqual(pin, String(emp.pin)), padrao:false, legado:true };
  return { ok: timingSafeEqual(pin, _pinPadraoCpf(emp)), padrao:true, legado:false };
}
// PIN fraco: repetido, sequência, o próprio CPF ou a data de nascimento.
function _pinFraco(emp, pin){
  if (!/^\d{4}$/.test(pin)) return 'O PIN precisa ter exatamente 4 números.';
  if (/^(\d)\1{3}$/.test(pin)) return 'Não use 4 números iguais.';
  if ('0123456789'.includes(pin) || '9876543210'.includes(pin)) return 'Não use sequência (1234, 4321...).';
  if (pin === _pinPadraoCpf(emp)) return 'Não use os 4 últimos dígitos do CPF — esse é o PIN provisório.';
  const n = String(emp.dataNascimento || '').replace(/\D/g, '');   // AAAAMMDD
  if (n.length === 8 && [n.slice(6, 8) + n.slice(4, 6), n.slice(4, 6) + n.slice(6, 8), n.slice(0, 4)].includes(pin)) return 'Não use a sua data de nascimento.';
  return '';
}
// ── 🔑 PIN PROVISÓRIO gerado por supervisor/gestor (dono 04/12/2026: "o supervisor pode criar outro
// provisório"). Aleatório, mostrado UMA vez a quem gerou; no login o app obriga a criar o próprio. ──
async function _staffDoToken(auth, token){
  if (!auth.tenantId) return fsFindUser(auth.uid, token);
  const res = await fetch(FS_BASE + '/tenants/' + auth.tenantId + ':runQuery', { method:'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'users' }],
      where: { fieldFilter: { field: { fieldPath: 'firebaseUid' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 1 } }) });
  if (!res.ok) return null;
  for (const row of ((await res.json()) || [])) if (row.document) return fromFsFields(row.document.fields || {});
  return null;
}
async function handlePinProvisorio(auth, body, token){
  if (!auth.role || auth.role === 'colaborador') return { ok:false, erro:'só supervisor ou gestor gera PIN provisório' };
  const u = await _staffDoToken(auth, token);
  if (!u || u.active === false) return { ok:false, erro:'usuário não encontrado' };
  const empId = String(body.empId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const caminho = (auth.tenantId ? 'tenants/' + auth.tenantId + '/' : '') + 'employees/' + empId;
  const emp = empId && await fsGetDoc(caminho, token);
  if (!emp) return { ok:false, erro:'colaborador não encontrado' };
  const escopo = Array.isArray(u.postosResponsavel) ? u.postosResponsavel.filter(Boolean) : [];
  if (u.role !== 'master' && escopo.length && !escopo.includes(emp.posto))
    return { ok:false, erro:'este colaborador não é de um posto sob a sua responsabilidade' };
  let pin = '';
  for (let k = 0; k < 50 && (!pin || _pinFraco(emp, pin)); k++) {
    const r = crypto.getRandomValues(new Uint32Array(1))[0] % 10000; pin = String(r).padStart(4, '0');
  }
  await fsUpdate(caminho, { pinHash: await hashPassword(pin), pin: null, pinProvisorio: true,
    pinProvisorioEm: new Date().toISOString(), pinProvisorioPor: u.username || u.nome || '' }, token);
  return { ok:true, pin, nome: emp.nome || '' };
}

// ── 👆 DIGITAL / ROSTO NO CELULAR (WebAuthn, dono 04/12/2026) #ponto-bio ──
// O celular cria um par de chaves que SÓ a digital/rosto do dono libera (userVerification
// 'required'). Guardamos a chave PÚBLICA em emp.bioCreds e conferimos aqui cada assinatura:
// desafio de uso único (KV, 5 min), origem do app, hash do rpId, flags UP+UV e o contador
// anti-clonagem. Serve para ENTRAR e para ASSINAR documentos. O PIN continua como reserva.
const BIO_RPID = 'zett-romao.github.io';
const BIO_ORIGENS = ['https://zett-romao.github.io'];
const _u8 = (s) => new TextEncoder().encode(s);
async function _sha256b(bytes){ return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); }
function _derParaRaw(der){   // assinatura ECDSA DER → r||s (64 bytes), formato do WebCrypto
  let i = 2; if (der[1] & 0x80) i += der[1] & 0x7f;
  const ler = () => { i++; const n = der[i++]; let v = der.slice(i, i + n); i += n; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = ler(), s = ler(); const out = new Uint8Array(64); out.set(r, 0); out.set(s, 32); return out;
}
async function _bioDesafio(env, dados){
  if (!env.RATELIMIT) throw new Error('Digital/rosto indisponível: o KV RATELIMIT não está vinculado ao Worker.');
  const ch = bytesToB64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.RATELIMIT.put('bio:ch:' + ch, JSON.stringify(dados), { expirationTtl: 300 });
  return ch;
}
async function _bioPegarDesafio(env, ch){
  if (!env.RATELIMIT || !ch) return null;
  const k = 'bio:ch:' + String(ch).replace(/[^A-Za-z0-9_-]/g, '');
  let d = null; try { d = JSON.parse(await env.RATELIMIT.get(k) || 'null'); } catch (_) {}
  if (d) { try { await env.RATELIMIT.delete(k); } catch (_) {} }   // uso único
  return d;
}
function _bioClientData(b64, tipo, ch){
  let cd = null; try { cd = JSON.parse(new TextDecoder().decode(b64ToBytes(b64))); } catch (_) {}
  if (!cd || cd.type !== tipo) return 'resposta do celular inválida';
  if (cd.challenge !== ch) return 'desafio não confere';
  if (!BIO_ORIGENS.includes(cd.origin)) return 'origem não autorizada';
  return '';
}
async function _bioConfere(cred, a, ch){
  const err = _bioClientData(a.clientDataJSON, 'webauthn.get', ch); if (err) return { ok:false, erro:err };
  const ad = b64ToBytes(a.authenticatorData), cdj = b64ToBytes(a.clientDataJSON), sig = b64ToBytes(a.signature);
  const rp = await _sha256b(_u8(BIO_RPID));
  if (ad.length < 37 || !rp.every((x, k) => x === ad[k])) return { ok:false, erro:'aparelho de outro site' };
  if (!(ad[32] & 0x01) || !(ad[32] & 0x04)) return { ok:false, erro:'a digital/rosto não foi confirmada' };
  const count = ((ad[33] << 24) >>> 0) + (ad[34] << 16) + (ad[35] << 8) + ad[36];
  const dados = new Uint8Array(ad.length + 32); dados.set(ad, 0); dados.set(await _sha256b(cdj), ad.length);
  let valido = false;
  try {
    if (Number(cred.alg) === -7) {
      const k = await crypto.subtle.importKey('spki', b64ToBytes(cred.pk), { name:'ECDSA', namedCurve:'P-256' }, false, ['verify']);
      valido = await crypto.subtle.verify({ name:'ECDSA', hash:'SHA-256' }, k, _derParaRaw(sig), dados);
    } else if (Number(cred.alg) === -257) {
      const k = await crypto.subtle.importKey('spki', b64ToBytes(cred.pk), { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['verify']);
      valido = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, sig, dados);
    }
  } catch (_) { valido = false; }
  if (!valido) return { ok:false, erro:'assinatura do aparelho não confere' };
  if (count > 0 && Number(cred.cnt || 0) > 0 && count <= Number(cred.cnt)) return { ok:false, erro:'aparelho clonado? contador voltou — cadastre de novo' };
  return { ok:true, count };
}
async function _bioGravarContador(caminho, emp, credId, count, token){
  const lst = (emp.bioCreds || []).map(c => c.id === credId ? Object.assign({}, c, { cnt: count, usadoEm: new Date().toISOString() }) : c);
  try { await fsUpdate(caminho, { bioCreds: lst }, token); } catch (_) {}
}
// Rotas PÚBLICAS de login por digital/rosto.
async function handleBioPublico(rota, body, token, env){
  const matInput = String(body.matricula || '').trim();
  if (!matInput) return { ok:false, erro:'informe a matrícula' };
  const rlK = 'bio:' + matInput;
  if (await rlBlocked(env, rlK)) return { ok:false, erro: RL_MSG };
  const ach = await _pontoAcharEmp(matInput, body, token);
  if (ach.erro) return { ok:false, erro: ach.erro };
  const { emp, tenantId } = ach;
  const creds = Array.isArray(emp.bioCreds) ? emp.bioCreds : [];
  if (!creds.length) return { ok:false, semBio:true, erro:'digital/rosto ainda não ativada — entre com o PIN e ative no 🔐' };
  if (rota === 'login-opcoes') {
    const ch = await _bioDesafio(env, { tipo:'login', emp: emp.id, t: tenantId });
    return { ok:true, challenge: ch, rpId: BIO_RPID, allow: creds.map(c => c.id) };
  }
  if (rota === 'login') {
    const d = await _bioPegarDesafio(env, body.challenge);
    if (!d || d.tipo !== 'login' || d.emp !== emp.id || (d.t || '') !== tenantId) return { ok:false, erro:'tempo esgotado — toque de novo em "Entrar com digital/rosto"' };
    const cred = creds.find(c => c.id === body.credId);
    if (!cred) return { ok:false, erro:'este celular não está cadastrado para você' };
    const v = await _bioConfere(cred, body, body.challenge);
    if (!v.ok) { await rlFail(env, rlK); return { ok:false, erro: v.erro }; }
    await rlClear(env, rlK);
    await _bioGravarContador((tenantId ? 'tenants/' + tenantId + '/' : '') + 'employees/' + emp.id, emp, cred.id, v.count, token);
    return _pontoSessao(emp, tenantId, env, { trocarPin: false, temBio: true, viaBio: true });
  }
  return { ok:false, erro:'rota desconhecida' };
}
// Rotas do colaborador LOGADO: ativar neste celular, conferir para assinar, remover.
async function handleBioLogado(rota, auth, body, token, env){
  if (auth.role !== 'colaborador') return { ok:false, erro:'só o próprio colaborador, pelo app do ponto' };
  const caminho = _empPath(auth);
  const emp = await fsGetDoc(caminho, token);
  if (!emp) return { ok:false, erro:'colaborador não encontrado' };
  const creds = Array.isArray(emp.bioCreds) ? emp.bioCreds : [];
  if (rota === 'registrar-opcoes') {
    const ch = await _bioDesafio(env, { tipo:'reg', emp: auth.uid, t: auth.tenantId || '' });
    return { ok:true, challenge: ch, rpId: BIO_RPID, userId: bytesToB64url(_u8(auth.uid)), userName: String(emp.registro || auth.uid), displayName: emp.nome || 'Colaborador', exclude: creds.map(c => c.id) };
  }
  if (rota === 'registrar') {
    const d = await _bioPegarDesafio(env, body.challenge);
    if (!d || d.tipo !== 'reg' || d.emp !== auth.uid) return { ok:false, erro:'tempo esgotado — tente ativar de novo' };
    const err = _bioClientData(body.clientDataJSON, 'webauthn.create', body.challenge); if (err) return { ok:false, erro: err };
    const alg = Number(body.alg); if (alg !== -7 && alg !== -257) return { ok:false, erro:'este celular usa um tipo de chave não suportado' };
    const id = String(body.credId || '').replace(/[^A-Za-z0-9_-]/g, ''); const pk = String(body.publicKey || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!id || pk.length < 60) return { ok:false, erro:'resposta do celular incompleta' };
    const lst = creds.filter(c => c.id !== id).slice(-4).concat([{ id, pk, alg, cnt: 0, aparelho: String(body.aparelho || '').slice(0, 80), criadoEm: new Date().toISOString() }]);
    await fsUpdate(caminho, { bioCreds: lst }, token);
    return { ok:true, total: lst.length };
  }
  if (rota === 'opcoes') {
    if (!creds.length) return { ok:false, semBio:true, erro:'digital/rosto não ativada neste cadastro' };
    const ch = await _bioDesafio(env, { tipo:'conf', emp: auth.uid, t: auth.tenantId || '' });
    return { ok:true, challenge: ch, rpId: BIO_RPID, allow: creds.map(c => c.id) };
  }
  if (rota === 'conferir') {
    const d = await _bioPegarDesafio(env, body.challenge);
    if (!d || d.tipo !== 'conf' || d.emp !== auth.uid) return { ok:false, erro:'tempo esgotado — tente de novo' };
    const cred = creds.find(c => c.id === body.credId);
    if (!cred) return { ok:false, erro:'este celular não está cadastrado para você' };
    const v = await _bioConfere(cred, body, body.challenge);
    if (!v.ok) return { ok:false, erro: v.erro };
    await _bioGravarContador(caminho, emp, cred.id, v.count, token);
    return { ok:true };
  }
  if (rota === 'remover') {
    await fsUpdate(caminho, { bioCreds: creds.filter(c => c.id !== String(body.credId || '')) }, token);
    return { ok:true };
  }
  return { ok:false, erro:'rota desconhecida' };
}

function _empPath(auth){ return (auth.tenantId ? 'tenants/' + auth.tenantId + '/' : '') + 'employees/' + auth.uid; }
async function handlePontoPin(rota, auth, body, token, env){
  if (auth.role !== 'colaborador') return { ok:false, erro:'só o próprio colaborador, pelo app do ponto' };
  const caminho = _empPath(auth);
  const emp = await fsGetDoc(caminho, token);
  if (!emp) return { ok:false, erro:'colaborador não encontrado' };
  const rlK = 'pin:' + (auth.tenantId || '') + ':' + auth.uid;
  if (await rlBlocked(env, rlK)) return { ok:false, erro: RL_MSG };
  const atual = await _pinConfere(emp, body.pin || body.pinAtual);
  if (!atual.ok) { await rlFail(env, rlK); return { ok:false, erro: atual.padrao ? 'PIN incorreto. Use os 4 últimos dígitos do seu CPF.' : 'PIN incorreto.' }; }
  await rlClear(env, rlK);
  if (rota === 'conferir') return { ok:true, padrao: atual.padrao };   // assinatura de documento
  if (rota === 'trocar') {
    const novo = String(body.pinNovo || '').trim();
    const fraco = _pinFraco(emp, novo); if (fraco) return { ok:false, erro: fraco };
    await fsUpdate(caminho, { pinHash: await hashPassword(novo), pin: null, pinProvisorio: false, pinTrocadoEm: new Date().toISOString() }, token);
    return { ok:true };
  }
  return { ok:false, erro:'rota de PIN desconhecida' };
}

// Acha o colaborador pela matrícula (raiz ou tenant) e barra inativo/isento. #pin-proprio #ponto-bio
async function _pontoAcharEmp(matInput, body, token){
  // MT-3: tenant da URL do ponto.html (?tenant=). Vazio = raiz/legado. #multitenant
  const tenantId = String(body.tenantId || '').replace(/[^a-zA-Z0-9]/g, '');
  const findEmp = (fsValue) => tenantId
    ? fsFindEmployeeByRegistroInTenant(tenantId, fsValue, token)
    : fsFindEmployeeByRegistro(fsValue, token);
  // registro pode estar salvo como int OU string — tenta os dois (mesma lógica do app)
  let emp = null;
  const matNum = parseInt(matInput, 10);
  if (!Number.isNaN(matNum)) {
    emp = await findEmp({ integerValue: String(matNum) });
  }
  if (!emp) {
    emp = await findEmp({ stringValue: matInput });
  }
  if (!emp) return { erro:'matrícula não encontrada' };

  if ((emp.status || 'ativo') === 'inativo')
    return { erro:'colaborador inativo — procure o gestor' };

  // Isento de controle de jornada (CLT Art. 62) não bate ponto.
  if (emp.isentoPonto)
    return { erro:'seu cargo é isento de controle de ponto — não precisa registrar batidas' };

  return { emp, tenantId };
}
// Sessão do colaborador (custom token + dados do app) — a MESMA para PIN e para digital/rosto.
async function _pontoSessao(emp, tenantId, env, extra){
  // uid estável = id do doc do employee. Claim empId pra S3-C usar nas regras.
  // MT-3: carimba tenantId quando o login veio sob um tenant (regra meuTenant). #multitenant
  const _claims = { role: 'colaborador', empId: emp.id, drg: true };
  if (tenantId) _claims.tenantId = tenantId;
  const customToken = await mintCustomToken(emp.id, _claims, env);

  return { ok:true, customToken, ...(extra || {}), emp: {
    id:          emp.id,
    nome:        emp.nome || '',
    registro:    emp.registro,
    cpf:         emp.cpf || '',
    cargo:       emp.cargo || '',
    posto:       emp.posto || '',
    foto:        emp.foto || '',
    // Flag "trabalha sozinho" — usada pela UI do ponto pra pular intervalos
    semRefeicao: !!emp.semRefeicao,
    // Opt-in do botão "Trabalhei sem intervalo hoje" (refeição não rendida →
    // indenização). SEM isto o campo morre no Worker e o botão nunca aparece
    // no app, mesmo o gestor tendo habilitado no cadastro. #sem-intervalo-optin
    permiteSemIntervalo: !!emp.permiteSemIntervalo,
    // Horários contratuais — usados pela TRAVA de disciplina (entrada/saída
    // só com tolerância de 5min; fora disso pede autorização do supervisor).
    escala:           emp.escala || '',
    horarioEntrada:   emp.horarioEntrada || '',
    horarioSaida:     emp.horarioSaida   || '',
    horarioRefIni:    emp.horarioRefIni  || '',
    horarioRefFim:    emp.horarioRefFim  || '',
    turnoNoturno:     !!emp.turnoNoturno,
    // Períodos de mudança e dias avulsos (override) — prioridade sobre cadastro
    overridesHorario: emp.overridesHorario || [],
    historicoEscalas: emp.historicoEscalas || [],
    // Para detecção de dia de folga (12x36 e 6x1ALT)
    ciclo12x36Inicio:        emp.ciclo12x36Inicio || '',
    alternadaPrimeiraFolga:  emp.alternadaPrimeiraFolga || '',
    dataAdmissao:            emp.dataAdmissao || '',
  } };
}
async function handlePontoLogin(body, token, env){
  const matInput = String(body.matricula || '').trim();
  const pinInput = String(body.pin || '').trim();
  if (!matInput || !pinInput) return { ok:false, erro:'informe matrícula e PIN' };
  if (await rlBlocked(env, 'pin:' + matInput)) return { ok:false, erro: RL_MSG };   // #rate-limit
  const ach = await _pontoAcharEmp(matInput, body, token);
  if (ach.erro) return { ok:false, erro: ach.erro };
  const { emp, tenantId } = ach;

  // PIN: o próprio (hash) → o antigo do cadastro (texto puro, migra agora) → 4 últimos do CPF (provisório). #pin-proprio
  const conf = await _pinConfere(emp, pinInput);
  if (!conf.ok) {
    await rlFail(env, 'pin:' + matInput);   // #rate-limit
    return { ok:false, erro: conf.padrao ? 'PIN incorreto. Se ainda não criou o seu, use os 4 últimos dígitos do CPF.' : 'PIN incorreto. Esqueceu? Peça ao supervisor um PIN provisório.' };
  }
  await rlClear(env, 'pin:' + matInput);    // acertou → zera o contador
  if (conf.legado) {
    try { await fsUpdate((tenantId ? 'tenants/' + tenantId + '/' : '') + 'employees/' + emp.id,
      { pinHash: await hashPassword(pinInput), pin: null, pinTrocadoEm: new Date().toISOString() }, token); } catch (_) {}
  }

  // Provisório (gerado pelo supervisor/gestor) ou final do CPF → o app pede para criar o próprio.
  return _pontoSessao(emp, tenantId, env, { trocarPin: !!(conf.padrao || emp.pinProvisorio), temBio: Array.isArray(emp.bioCreds) && emp.bioCreds.length > 0 });
}

// ── Login (rota pública) ─────────────────────────────────────
// Verifica a senha NO SERVIDOR e devolve um custom token + o usuário.
async function handleLogin(body, token, env){
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!username || !password) return { ok:false, erro:'informe usuário e senha' };
  const _rlK = 'login:' + username.toLowerCase();
  if (await rlBlocked(env, _rlK)) return { ok:false, erro: RL_MSG };   // #rate-limit
  // MT-1: se a página passou tenantId (?tenant= da URL), autentica DENTRO daquele tenant
  // e carimba o token. Sem tenantId = modo raiz/legado (comportamento idêntico). #multitenant
  const tenantId  = String(body.tenantId || '').replace(/[^a-zA-Z0-9]/g, '');
  const usersBase = tenantId ? ('tenants/' + tenantId + '/users') : 'users';
  const user = tenantId
    ? await fsFindUserByUsernameInTenant(tenantId, username, token)
    : await fsFindUserByUsername(username, token);
  if (!user)                return { ok:false, erro:'usuário inválido ou sem acesso' };
  if (user.active === false) return { ok:false, erro:'usuário inativo' };
  if (!user.passwordHash)   return { ok:false, erro:'usuário sem senha definida' };
  if (!(await verifyPassword(password, user.passwordHash))) {
    await rlFail(env, _rlK);   // #rate-limit
    return { ok:false, erro:'senha incorreta' };
  }
  await rlClear(env, _rlK);   // senha correta → zera o contador
  // uid estável: reusa firebaseUid se já existe (preserva o 2FA enrollado),
  // senão usa o id do doc de users.
  const uid   = user.firebaseUid || user.id;
  const agora = new Date().toISOString();
  const upd   = { lastLogin: agora };
  if (!user.firebaseUid) upd.firebaseUid = uid;
  // Migração transparente: senha antiga (SHA-256) → PBKDF2 no 1º login pós-deploy. #pbkdf2
  if (isLegacyHash(user.passwordHash)) upd.passwordHash = await hashPassword(password);
  // --- TRAVA DE DISPOSITIVO: N máquinas por usuário (LGPD). Master é LIVRE. ---
  // Cada usuário tem um limite `maxDispositivos` (default 1). Os primeiros logins
  // registram as máquinas até o limite; além disso → bloqueio. Compat: o campo
  // antigo `deviceId` (string) é lido como lista de 1. Master reseta (zera tudo).
  if (user.role !== 'master') {
    const deviceId = String(body.deviceId || '').trim();
    if (!deviceId) return { ok:false, erro:'dispositivo não identificado', deviceBlocked:true };
    const devices = Array.isArray(user.deviceIds) ? user.deviceIds.slice()
                  : (user.deviceId ? [user.deviceId] : []);
    const max = Math.max(1, parseInt(user.maxDispositivos) || 1);
    if (!devices.includes(deviceId)) {
      if (devices.length >= max)
        return { ok:false, erro:'dispositivo não autorizado', deviceBlocked:true };
      devices.push(deviceId);          // registra mais uma máquina
      upd.deviceIds = devices;
      upd.deviceId  = null;            // migra do campo antigo para a lista
    }
  }
  await fsUpdate(usersBase + '/' + user.id, upd, token);
  // Token carimba tenantId quando o login foi sob um tenant — base do MT-2/MT-3
  // (app confia no token, regras isolam por tenant). Raiz/legado segue sem tenantId. #multitenant
  const _claims = { role: user.role || '', drg: true };
  if (tenantId) _claims.tenantId = tenantId;
  const customToken = await mintCustomToken(uid, _claims, env);
  user.firebaseUid = uid;
  user.lastLogin   = agora;
  delete user.passwordHash;   // o hash nunca volta para o cliente
  return { ok:true, user, customToken };
}

// ── Login do Painel do Operador (rota pública) ───────────────
// Substitui o signInAnonymously() do operator.html. Senha master
// armazenada em `operator/config.senhaHash` (SHA-256). No 1º acesso
// cria o doc com a senha digitada. uid estável = 'operator-default'.
async function handleOperatorLogin(body, token, env, ip){
  const password = String(body.password || '');
  if (!password) return { ok:false, erro:'digite a senha' };
  // Rate-limit POR IP (antes era chave global 'op:operator' → qualquer um na internet
  // travava o operador legitimo). Agora um atacante so trava o proprio IP. #fix-rl-operator
  const opK = 'op:' + (ip || 'noip');
  if (await rlBlocked(env, opK)) return { ok:false, erro: RL_MSG };

  const cfg  = await fsGetDoc('operator/config', token);

  // 🔑 ESQUECI A SENHA (02/11/2026, dono: "precisa melhorar a entrada do painel do operador com opção
  // de recuperar senha"): com o código de recuperação (Secret RECOVERY_CODE, o mesmo do master) o
  // operador define uma senha NOVA, digitada por ele. Código errado conta no rate-limit do IP.
  if (body.recoveryCode !== undefined) {
    if (!env.RECOVERY_CODE) return { ok:false, erro:'Recuperação indisponível: o código de recuperação não está configurado no servidor.' };
    if (!timingSafeEqual(String(body.recoveryCode || ''), env.RECOVERY_CODE)) {
      await rlFail(env, opK);
      return { ok:false, erro:'código de recuperação incorreto' };
    }
    if (password.length < 8) return { ok:false, erro:'a senha nova precisa ter pelo menos 8 caracteres' };
    await fsSetDoc('operator/config', {
      senhaHash: await hashPassword(password),
      criadoEm: (cfg && cfg.criadoEm) || new Date().toISOString(),
      senhaRedefinidaEm: new Date().toISOString(),
    }, token);
    await rlClear(env, opK);
    const ct = await mintCustomToken('operator-default', { role: 'operator', drg: true }, env);
    return { ok:true, customToken: ct, senhaRedefinida:true };
  }

  if (!cfg) {
    // BOOTSTRAP PROTEGIDO (Frente C, etapa 4): no 1º acesso a senha do operador
    // só é criada se vier o código de bootstrap (= RECOVERY_CODE). Sem isso,
    // qualquer um que chamasse /operator-login antes sequestraria o painel. #op-bootstrap
    if (!env.RECOVERY_CODE || !timingSafeEqual(String(body.bootstrapCode || ''), env.RECOVERY_CODE))
      return { ok:false, erro:'Painel do Operador ainda não configurado. Informe o código de bootstrap para definir a senha.', bootstrapNeeded:true };
    await fsSetDoc('operator/config', {
      senhaHash: await hashPassword(password), criadoEm: new Date().toISOString(),
    }, token);
  } else if (!(await verifyPassword(password, cfg.senhaHash))) {
    await rlFail(env, opK);   // #rate-limit
    return { ok:false, erro:'senha incorreta' };
  } else if (isLegacyHash(cfg.senhaHash)) {
    await fsUpdate('operator/config', { senhaHash: await hashPassword(password) }, token);  // migra #pbkdf2
  }
  await rlClear(env, opK);   // senha correta → zera o contador

  const customToken = await mintCustomToken('operator-default',
    { role: 'operator', drg: true }, env);
  return { ok:true, customToken };
}

// ── Cadastro de novo tenant (rota pública) ───────────────────
// Substitui as escritas diretas do cadastro.html (auto-cadastro de
// novos clientes — trial 6 meses). O Worker faz todas as 3 escritas
// com a conta de serviço (operator/tenants/lista/{id}, tenants/{id}/
// users/master_{id}, tenants/{id}/configuracoes/empresa).
// [PÚBLICA] Devolve a tabela comercial (configuracoes/planos) para a landing/cadastro
// exibir os planos. São dados públicos de marketing (sem login). #planos-precos
async function handlePlanosPublicos(token){
  try{
    const pl = await fsGetDoc('configuracoes/planos', token);
    if (pl && Array.isArray(pl.faixas) && pl.faixas.length){
      return { ok:true, trialDias: Number(pl.trialDias) || 180, faixas: pl.faixas };
    }
  }catch(_){ /* cai no default do cliente */ }
  return { ok:true, trialDias:180, faixas:null };
}

async function handleTenantCadastrar(body, token){
  const nome        = String(body.nome || '').trim();
  const cnpjRaw     = String(body.cnpj || '').replace(/\D/g, '');
  const tipo        = String(body.tipo || '').trim();
  const responsavel = String(body.responsavel || '').trim();
  const usuario     = String(body.usuario || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const senha       = String(body.senha || '');
  const cnpjFmt     = String(body.cnpjFmt || '').trim() || cnpjRaw;

  if (!nome)                 return { ok:false, erro:'informe o nome da empresa' };
  if (cnpjRaw.length !== 14) return { ok:false, erro:'CNPJ inválido — verifique os 14 dígitos' };
  if (!responsavel)          return { ok:false, erro:'informe o nome do responsável' };
  if (usuario.length < 3)    return { ok:false, erro:'usuário deve ter ao menos 3 caracteres' };
  if (senha.length < 6)      return { ok:false, erro:'senha deve ter ao menos 6 caracteres' };

  const tenantId = cnpjRaw;

  // Verifica se já existe
  const existing = await fsGetDoc('operator/tenants/lista/' + tenantId, token);
  if (existing) return { ok:false, erro:'este CNPJ já possui uma conta', jaExiste:true };

  // Período grátis configurável pelo master (Configurações → Planos & Preços →
  // configuracoes/planos.trialDias). Default 180 = 6 meses. #planos-precos
  let trialDias = 180;
  try {
    const pl = await fsGetDoc('configuracoes/planos', token);
    if (pl && Number(pl.trialDias) > 0) trialDias = Math.round(Number(pl.trialDias));
  } catch(_){ /* usa default */ }
  const validade = new Date(); validade.setDate(validade.getDate() + trialDias);
  const validadeStr = validade.toISOString().split('T')[0];
  const agora       = new Date().toISOString();

  // 1. Metadata do tenant no painel operador
  await fsSetDoc('operator/tenants/lista/' + tenantId, {
    id: tenantId, nome, cnpj: cnpjFmt, tipo,
    plano: 'trial', status: 'trial',
    mensalidade: 0, validade: validadeStr, responsavel,
    criadoEm: agora, updatedAt: agora,
  }, token);

  // 2. Usuário master no tenant
  const userId = 'master_' + tenantId;
  await fsSetDoc('tenants/' + tenantId + '/users/' + userId, {
    id: userId, username: usuario, passwordHash: await hashPassword(senha),
    role: 'master', active: true, criadoEm: agora,
  }, token);

  // 3. Config inicial da empresa
  await fsSetDoc('tenants/' + tenantId + '/configuracoes/empresa', {
    nomeEmpresa: nome, cnpj: cnpjFmt,
    descricao: tipo, subdesc: 'Sistema de Gestão de Colaboradores',
    logoUrl: '', modoContabilidade: 'ambas',
  }, token);

  return { ok:true, tenantId };
}

// ── Excluir tenant (Painel do Operador) ──────────────────────
// Apaga a metadata em operator/tenants/lista/{id} + todos os dados
// em tenants/{id}/* (recursivo, paginado). Duas travas server-side:
//   1. Só sessão do operador (uid === 'operator-default', minted por
//      /operator-login) pode chamar.
//   2. O tenant TEM que estar status === 'arquivado'. Quem tenta
//      excluir um ativo precisa arquivar antes.
// Storage NÃO é tocado — fica para o usuário limpar no Console
// (Firebase REST não tem delete recursivo de Storage barato).
async function listSubcollections(parentPath, token){
  const url = FS_BASE + (parentPath ? '/' + parentPath : '') + ':listCollectionIds';
  const ids = [];
  let pageToken = null;
  do {
    const body = { pageSize: 100 };
    if (pageToken) body.pageToken = pageToken;
    const res = await fetch(url, {
      method:  'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });
    if (!res.ok) break;
    const data = await res.json();
    (data.collectionIds || []).forEach(id => ids.push(id));
    pageToken = data.nextPageToken || null;
  } while (pageToken);
  return ids;
}
async function deleteCollection(collPath, token){
  let total = 0;
  let pageToken = null;
  do {
    const url = FS_BASE + '/' + collPath + '?pageSize=300'
              + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) break;
    const data = await res.json();
    const docs = data.documents || [];
    // Deleta em paralelo, em chunks de 10, pra acelerar sem estourar o Worker
    for (let i = 0; i < docs.length; i += 10) {
      const chunk = docs.slice(i, i + 10);
      await Promise.all(chunk.map(d => {
        const path = d.name.replace(FS_BASE + '/', '');
        return fsDeleteDoc(path, token);
      }));
    }
    total += docs.length;
    pageToken = data.nextPageToken || null;
  } while (pageToken);
  return total;
}
async function handleTenantExcluir(auth, body, token){
  if (auth.uid !== 'operator-default')
    return { ok:false, erro:'apenas o Painel do Operador pode excluir tenants' };

  const tenantId = String(body.tenantId || '').trim();
  if (!tenantId) return { ok:false, erro:'tenantId não informado' };

  const meta = await fsGetDoc('operator/tenants/lista/' + tenantId, token);
  if (!meta) return { ok:false, erro:'tenant não encontrado' };
  if (meta.status !== 'arquivado')
    return { ok:false, erro:'só dá pra excluir tenants ARQUIVADOS — arquive primeiro' };

  let deleted = 0;

  // Apaga todas as subcoleções de tenants/{id}/
  const subcols = await listSubcollections('tenants/' + tenantId, token);
  for (const col of subcols) {
    deleted += await deleteCollection('tenants/' + tenantId + '/' + col, token);
  }

  // Apaga o doc parent (se existir como doc autônomo) e a metadata
  try { await fsDeleteDoc('tenants/' + tenantId, token); } catch (_) { /* não existia */ }
  await fsDeleteDoc('operator/tenants/lista/' + tenantId, token);

  return { ok:true, deletedDocs: deleted };
}

// ── Gestão de usuários (coleção `users` é só-servidor) ───────
async function exigirMaster(auth, token){
  const u = await fsFindUser(auth.uid, token);
  if (!u)                  return { erro: 'usuário não encontrado' };
  if (u.role !== 'master') return { erro: 'apenas o master pode gerir usuários' };
  return { user: u };
}
// Gestão de usuários: master OU quem o master delegou ("Usuários & Acessos" + Editar, na lista
// própria configuracoes/permissoesUsuarios). Dono 04/12/2026: "somente o master, mas ele pode delegar".
// O delegado não toca em master, não cria master e não edita a si mesmo. #usuarios-delegar
async function exigirGestorUsuarios(auth, token){
  const u = await fsFindUser(auth.uid, token);
  if (!u) return { erro: 'usuário não encontrado' };
  if (u.role === 'master') return { user: u, master: true };
  const pu  = await fsGetDoc('configuracoes/permissoesUsuarios', token);
  const meu = pu && pu[u.username];
  const ok  = !!(meu && meu.modules && meu.modules.users) && !(meu.modulesPerm && meu.modulesPerm.users === 'view');
  return ok ? { user: u, master: false } : { erro: 'apenas o master (ou quem ele delegou) pode gerir usuários' };
}
async function handleUsuariosListar(auth, token){
  const m = await exigirGestorUsuarios(auth, token);
  if (m.erro) return { ok:false, erro:m.erro };
  const lista = await fsListCollection('users', token);
  lista.forEach(u => { delete u.passwordHash; });
  return { ok:true, usuarios:lista };
}
// Sanitiza a lista de postos sob responsabilidade — só strings não-vazias, sem
// duplicar. Master nunca tem restrição (a coleção fica vazia mesmo se vier algo).
function _sanitizePostosResponsavel(v, role){
  if (role === 'master') return [];
  if (!Array.isArray(v)) return [];
  const seen = new Set(); const out = [];
  for (const it of v) {
    if (typeof it !== 'string') continue;
    const t = it.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t); out.push(t);
  }
  return out;
}
// Sanitiza a janela de notificações (dias/horários + exceções). #janela-notif
function _sanitizeJanelaNotif(v){
  const def = () => ({ ativa:false,
    dias: Array.from({length:7}, () => ({ on:false, ini:'06:00', fim:'22:00' })),
    excecoes: { folga:false, foraJanela:false, falta:false } });
  if (!v || typeof v !== 'object') return def();
  const hm = (s, d) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); if (!m) return d;
    const h = Math.min(23, parseInt(m[1])), mi = Math.min(59, parseInt(m[2]));
    return String(h).padStart(2,'0') + ':' + String(mi).padStart(2,'0'); };
  const dias = [];
  for (let i = 0; i < 7; i++) { const s = (Array.isArray(v.dias) && v.dias[i]) || {};
    dias.push({ on: !!s.on, ini: hm(s.ini, '06:00'), fim: hm(s.fim, '22:00') }); }
  const ex = v.excecoes || {};
  return { ativa: !!v.ativa, dias, excecoes: { folga: !!ex.folga, foraJanela: !!ex.foraJanela, falta: !!ex.falta } };
}
async function handleUsuariosSalvar(auth, body, token){
  const m = await exigirGestorUsuarios(auth, token);
  if (m.erro) return { ok:false, erro:m.erro };
  const dados = body.user || {};
  const novaSenha = String(body.novaSenha || '');
  const username = String(dados.username || '').trim().toLowerCase().replace(/\s+/g, '.');
  const email    = String(dados.email || '').trim().toLowerCase();
  if (!username) return { ok:false, erro:'usuário obrigatório' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok:false, erro:'e-mail inválido' };
  const todos = await fsListCollection('users', token);
  if (todos.some(u => u.username === username && u.id !== dados.id))
    return { ok:false, erro:'já existe um usuário com esse nome' };
  if (todos.some(u => (u.email || '').toLowerCase() === email && u.id !== dados.id))
    return { ok:false, erro:'esse e-mail já está em uso por outro usuário' };
  if (!m.master && dados.role === 'master') return { ok:false, erro:'só o master cria ou promove um master' };
  if (dados.id) {
    const ex = todos.find(u => u.id === dados.id);
    if (!ex) return { ok:false, erro:'usuário não encontrado' };
    if (!m.master && (ex.role === 'master' || ex.id === m.user.id || ex.id === 'master-default'))
      return { ok:false, erro:'usuário master e o seu próprio usuário só o master edita' };
    const role = dados.role || ex.role;
    const merged = { ...ex, username, email,
      role, active: dados.active !== false };
    if ('showLog' in dados) merged.showLog = !!dados.showLog;
    if ('postosResponsavel' in dados)
      merged.postosResponsavel = _sanitizePostosResponsavel(dados.postosResponsavel, role);
    if ('janelaNotif' in dados)
      merged.janelaNotif = _sanitizeJanelaNotif(dados.janelaNotif);
    if ('maxDispositivos' in dados) {
      const md = parseInt(dados.maxDispositivos);
      merged.maxDispositivos = (Number.isFinite(md) && md >= 1) ? Math.min(md, 20) : 1;
    }
    if (body.resetDevice) { merged.deviceIds = []; merged.deviceId = null; }  // master zera os dispositivos
    if (novaSenha) {
      if (novaSenha.length < 6) return { ok:false, erro:'a senha precisa de ao menos 6 caracteres' };
      merged.passwordHash = await hashPassword(novaSenha);   // #pbkdf2
      merged.forceChange  = false;
    }
    await fsSetDoc('users/' + dados.id, merged, token);
    return { ok:true, id:dados.id };
  }
  if (!novaSenha || novaSenha.length < 6)
    return { ok:false, erro:'informe uma senha de ao menos 6 caracteres' };
  const id = genIdW();
  const role = dados.role || 'operador';
  const mdNovo = parseInt(dados.maxDispositivos);
  await fsSetDoc('users/' + id, {
    id, username, email, role,
    active: dados.active !== false, passwordHash: await hashPassword(novaSenha),
    postosResponsavel: _sanitizePostosResponsavel(dados.postosResponsavel, role),
    janelaNotif: _sanitizeJanelaNotif(dados.janelaNotif),
    maxDispositivos: (Number.isFinite(mdNovo) && mdNovo >= 1) ? Math.min(mdNovo, 20) : 1,
    deviceIds: [],
    createdAt: new Date().toISOString(), lastLogin: null, forceChange: false,
  }, token);
  return { ok:true, id };
}
async function handleUsuariosExcluir(auth, body, token){
  const m = await exigirGestorUsuarios(auth, token);
  if (m.erro) return { ok:false, erro:m.erro };
  const id = String(body.id || '');
  if (!m.master) {
    const alvo = await fsGetDoc('users/' + id, token);
    if (!alvo || alvo.role === 'master') return { ok:false, erro:'só o master exclui um master' };
  }
  if (!id)                    return { ok:false, erro:'id não informado' };
  if (id === 'master-default') return { ok:false, erro:'o usuário padrão não pode ser removido' };
  if (m.user.id === id)        return { ok:false, erro:'você não pode excluir o próprio usuário' };
  await fsDeleteDoc('users/' + id, token);
  return { ok:true };
}
async function handleTrocarSenha(auth, body, token){
  const atual = String(body.currentPassword || '');
  const nova  = String(body.newPassword || '');
  if (nova.length < 6) return { ok:false, erro:'a nova senha precisa de ao menos 6 caracteres' };
  const user = await fsFindUser(auth.uid, token);
  if (!user) return { ok:false, erro:'usuário não encontrado' };
  if (!(await verifyPassword(atual, user.passwordHash)))
    return { ok:false, erro:'senha atual incorreta' };
  await fsUpdate('users/' + user.id, {
    passwordHash: await hashPassword(nova), forceChange: false,
    senhaAlteradaEm: new Date().toISOString(),
  }, token);
  return { ok:true };
}

// ── Handlers de 2FA ──────────────────────────────────────────
async function handleEnroll(auth, token){
  const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
  await fsSetDoc('mfa/' + auth.uid,
    { secretBase32: secret, ativo: false, atualizadoEm: new Date().toISOString() }, token);
  const label = encodeURIComponent('DRG-Kronos:' + (auth.email || auth.uid));
  const uri   = `otpauth://totp/${label}?secret=${secret}&issuer=DRG-Kronos&algorithm=SHA1&digits=6&period=30`;
  return { secret, uri };
}
async function handleConfirm(auth, code, token){
  const mfa = await fsGetDoc('mfa/' + auth.uid, token);
  if (!mfa || !mfa.secretBase32) throw new Error('Configure o 2FA primeiro (enroll).');
  if (!(await verifyTotp(mfa.secretBase32, code))) return { ok: false };
  await fsSetDoc('mfa/' + auth.uid,
    { secretBase32: mfa.secretBase32, ativo: true, atualizadoEm: new Date().toISOString() }, token);
  return { ok: true };
}
async function handleStatus(auth, token){
  const mfa = await fsGetDoc('mfa/' + auth.uid, token);
  return { ativo: !!(mfa && mfa.ativo) };
}

// ── Handler de Aprovação de Pagamento (Etapa 4c) ─────────────
// Valida identidade + permissão "pagamentosAprovar" + 2FA TOTP,
// confere a solicitação pendente e dispara o PIX no Asaas.
async function handleAprovarPagamento(auth, body, token, env){
  const code  = String(body.code || '');
  const solId = String(body.solicitacaoId || '');
  if (!solId) throw new Error('solicitação não informada');

  // 1. usuário do sistema + permissão de aprovar
  const user = await fsFindUser(auth.uid, token);
  if (!user) return { ok: false, erro: 'usuário não encontrado no sistema' };
  if (!(await temPermAprovar(user, token)))
    return { ok: false, erro: 'sem permissão para aprovar pagamentos' };

  // 2. segundo fator — TOTP
  const mfa = await fsGetDoc('mfa/' + auth.uid, token);
  if (!mfa || !mfa.ativo || !mfa.secretBase32)
    return { ok: false, erro: '2FA não ativado — ative em "Minha Conta"' };
  if (!(await verifyTotp(mfa.secretBase32, code)))
    return { ok: false, erro: 'código 2FA inválido' };

  // 3. solicitação pendente
  const path = 'solicitacoesPagamento/' + solId;
  const meta = await fsGetDocMeta(path, token);
  if (!meta) throw new Error('solicitação não encontrada');
  const sol = meta.data;
  if (sol.status === 'pago')
    return { ok: true, jaPago: true, asaasTransferId: sol.asaasTransferId || '', status: sol.asaasStatus || '' };
  if (sol.status === 'processando')
    return { ok: false, erro: 'pagamento já está sendo processado — aguarde (evitado pagamento em dobro)' };
  // aceita 'pendente' e 'erro' (retentativa de uma que falhou no Asaas)
  if (sol.status !== 'pendente' && sol.status !== 'erro')
    return { ok: false, erro: 'solicitação não está pendente (status: ' + sol.status + ')' };

  const nome  = user.nome || auth.email || auth.uid;
  const agora = new Date().toISOString();

  // 3b. TRAVA ATÔMICA (compare-and-set): pendente/erro → processando SÓ se o doc
  // não mudou desde a leitura. Dois requests simultâneos (duplo clique/retry):
  // apenas UM ganha a trava; o outro é recusado. Fecha a janela de corrida (TOCTOU)
  // entre ler o status e disparar o PIX, que permitia pagar 2×. #pix-idempotencia
  const ganhouTrava = await fsUpdateIf(path, {
    status: 'processando', aprovadoPor: auth.uid, aprovadoPorNome: nome, aprovadoEm: agora,
  }, token, meta.updateTime);
  if (!ganhouTrava)
    return { ok: false, erro: 'pagamento já está sendo processado por outra aprovação — recusado para evitar pagamento em dobro' };

  // 4. dispara o PIX no Asaas
  let resp;
  try {
    const tBody = {
      value:             sol.valor,
      pixAddressKey:     sol.pixKey,
      pixAddressKeyType: sol.keyType || 'CPF',
      description:       sol.descricao || 'Pagamento DRG-Kronos',
      externalReference: solId,   // rastreio/idempotencia no Asaas. #fix-pix-idem
    };
    if (sol.scheduleDate) tBody.scheduleDate = sol.scheduleDate;
    resp = await asaasTransfer(tBody, env);
  } catch (e) {
    // Falha de REDE (e.rede): a transferencia PODE ter sido efetivada → status 'incerto',
    // que o guard NAO aceita p/ retentativa automatica (evita pagar em dobro). Rejeicao do
    // Asaas (sem e.rede) = nao saiu → 'erro' (retentavel com seguranca). #fix-pix-idem
    const incerto = !!(e && e.rede);
    await fsUpdate(path, { status: incerto ? 'incerto' : 'erro', erro: String(e.message || e),
      aprovadoPor: auth.uid, aprovadoPorNome: nome, aprovadoEm: agora }, token);
    return { ok: false, erro: incerto
      ? 'Falha de rede APOS o possivel envio. NAO repita automaticamente — confira no painel do Asaas se o PIX saiu antes de tentar de novo (status: incerto).'
      : String(e.message || e) };
  }

  // 5. grava a aprovação na solicitação
  await fsUpdate(path, {
    status: 'pago',
    asaasTransferId: resp.id || '',
    asaasStatus:     resp.status || 'PENDING',
    aprovadoPor:     auth.uid,
    aprovadoPorNome: nome,
    aprovadoEm:      agora,
  }, token);

  // 6. espelha o pagamento na folha (não-crítico — não falha o pagamento)
  if (sol.payrollId) {
    try {
      await fsUpdate('payrolls/' + sol.payrollId, { pagamentoAsaas: {
        asaasTransferId: resp.id || '', asaasTipo: 'pix', asaasValor: sol.valor,
        asaasStatus: resp.status || 'PENDING', asaasData: sol.scheduleDate || '',
        asaasPagoEm: agora, solicitacaoId: solId,
      } }, token);
    } catch (e) { /* silencioso */ }
  }

  return { ok: true, asaasTransferId: resp.id || '', status: resp.status || 'PENDING' };
}

// ── 🏢 Faturamento dos contratos de condomínio (01/11/2026) ──────
// Do dono: "tenho alguns contratos de condominios no kronos, estou querendo gerar tudo
// automaticamente por aqui também ... emissão nota, nota de débito e boleto pix no asaas".
// O Kronos monta a fatura do contrato e ESTE Worker a entrega ao DRG-BuscaNFe (que emite a NFS-e
// de Barueri, a nota de débito e o boleto com Pix no Asaas). 🔒 O token do BuscaNFe mora SÓ aqui,
// no Secret BUSCANFE_TOKEN — o Firestore é legível pelo escritório. 🔒 Só o master da DR Global
// (raiz, sem tenant): o token é da DR, cliente do Kronos não fatura por ele.
const BUSCANFE_URL_PADRAO = 'https://drg-buscanfe.onrender.com';
async function exigirMasterRaiz(auth, token){
  if (auth.tenantId) return { erro: 'o faturamento dos condomínios é exclusivo da DR Global' };
  const m = await exigirMaster(auth, token);
  return m.erro ? { erro: 'apenas o master fatura os condomínios' } : m;
}
function bnf(env, caminho, opts){
  if (!env.BUSCANFE_TOKEN) throw new Error('Falta o Secret BUSCANFE_TOKEN no Worker drg-aprovacao (gere em BuscaNFe › ⚙️ Configurações › 🧾 Faturas, com o nome DRG-Kronos).');
  const base = String(env.BUSCANFE_URL || BUSCANFE_URL_PADRAO).replace(/\/+$/, '');
  return fetch(base + '/api/integracao' + caminho, Object.assign({}, opts || {}, {
    headers: { Authorization: 'Bearer ' + env.BUSCANFE_TOKEN, 'Content-Type': 'application/json' } }));
}
const _refKronos = (f) => /^kronos:/.test(String((f && f.ref) || ''));
async function handleFatEnviar(auth, body, token, env){
  const m = await exigirMasterRaiz(auth, token); if (m.erro) return { ok:false, erro:m.erro };
  // 🔒 CHAVE GERAL (dono: "deixe um mecanismo para eu ligar o faturamento do kronos depois que eu
  // parametrizar"): enquanto `configuracoes/faturamento.ligado` não for true, NADA é enviado — a trava
  // vale aqui no servidor, não só no botão da tela. Prévia e situação continuam livres (não geram nada).
  const cfgFat = await fsGetDoc('configuracoes/faturamento', token);
  if (!cfgFat || cfgFat.ligado !== true) return { ok:false, erro:'O faturamento dos condomínios está DESLIGADO. Ligue em Faturar condomínios › Padrões › "Faturamento ligado" depois de parametrizar.' };
  const lista = Array.isArray(body.faturas) ? body.faturas : [];
  if (!lista.length) return { ok:false, erro:'nenhuma fatura para enviar' };
  if (lista.length > 40) return { ok:false, erro:'no máximo 40 faturas por envio' };   // limite de subrequests do Worker
  const resultados = [];
  for (const f of lista) {
    if (!_refKronos(f)) { resultados.push({ ref: f && f.ref, ok:false, erro:'ref precisa começar com kronos:' }); continue; }
    try {
      const r = await bnf(env, '/faturas', { method:'POST', body: JSON.stringify(f) });
      const j = await r.json().catch(() => ({}));
      resultados.push(r.ok ? Object.assign({ ref:f.ref, ok:true }, j) : { ref:f.ref, ok:false, erro: j.erro || ('BuscaNFe respondeu ' + r.status) });
    } catch (e) { resultados.push({ ref:f.ref, ok:false, erro: String(e.message || e) }); }
  }
  return { ok:true, resultados };
}
async function handleFatPrevia(auth, body, token, env){
  const m = await exigirMasterRaiz(auth, token); if (m.erro) return { ok:false, erro:m.erro };
  if (!_refKronos(body.fatura)) return { ok:false, erro:'ref precisa começar com kronos:' };
  const r = await bnf(env, '/faturas/previa', { method:'POST', body: JSON.stringify(body.fatura) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); return { ok:false, erro: j.erro || ('BuscaNFe respondeu ' + r.status) }; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { ok:true, pdfBase64: btoa(bin) };
}
async function handleFatLista(auth, body, token, env){
  const m = await exigirMasterRaiz(auth, token); if (m.erro) return { ok:false, erro:m.erro };
  const comp = /^\d{4}-\d{2}$/.test(String(body.competencia || '')) ? body.competencia : '';
  const r = await bnf(env, '/faturas' + (comp ? '?competencia=' + comp : ''), { method:'GET' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { ok:false, erro: j.erro || ('BuscaNFe respondeu ' + r.status) };
  return { ok:true, faturas: (j.faturas || []).filter(_refKronos) };
}

// ── 🧩 CONTRATO DE PLATAFORMA DR SYSTEMS v1 (02/11/2026) ─────────
// Do dono: "o kronos não vai para a plataforma, para eu administrar todos os apps por lá?" — a
// DR Systems Central administra as licenças de TODOS os apps pelo mesmo contrato
// (DRG-BuscaNFe/docs/PLATAFORMA-CONTRATO.md). Aqui o Kronos o implementa sobre a lista de clientes
// do operador (operator/tenants/lista). 🔒 Token próprio: Secret DRS_PLATAFORMA_TOKEN, gerado na
// Central (🧩 Apps › Conectar). 🔒 Nunca apaga cliente — "excluir de vez" segue só no operator.html.
// Tradução dos status do Kronos para o vocabulário do contrato:
//   arquivado → arquivado · bloqueado → suspenso · inadimplente:true → inadimplente ·
//   status/plano trial → trial · o resto → ativo
function _drsJson(obj, status){
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
}
function _drsStatus(t){
  if (t.status === 'arquivado') return 'arquivado';
  if (t.status === 'bloqueado') return 'suspenso';
  if (t.inadimplente === true && !t.isentoInadimplencia) return 'inadimplente';
  if (t.status === 'trial' || t.plano === 'trial') return 'trial';
  return 'ativo';
}
function _drsLicenca(t){
  const lim = Number(t.maxFuncionarios);
  const mens = t.mensalidade != null && t.mensalidade !== '' ? Number(t.mensalidade) : (t.planoValor != null ? Number(t.planoValor) : null);
  return {
    id: String(t.id || ''), nome: t.nome || '', documento: String(t.cnpj || t.id || '').replace(/\D/g, ''),
    status: _drsStatus(t), plano: t.planoFaixa || t.plano || '',
    limite: lim > 0 ? lim : null, validade: t.validade || null,
    mensalidade: Number.isFinite(mens) ? mens : null,
    contato: { email: t.email || '', telefone: t.telefone || '' },
    criadoEm: t.criadoEm || null,
  };
}
async function handleDrs(request, url, env){
  const tk = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!env.DRS_PLATAFORMA_TOKEN || !tk || !timingSafeEqual(tk, env.DRS_PLATAFORMA_TOKEN))
    return _drsJson({ ok:false, erro:'token da plataforma inválido' }, 401);
  const token = await getAccessToken(env);
  const rota = url.pathname;
  if (request.method === 'GET' && rota === '/drs/v1/info')
    return _drsJson({ contrato:1, app:'kronos', nome:'DRG-Kronos', versao:'3.0', recursos:['licencas','acoes','planos'], unidadeLimite:'funcionários' });
  if (request.method === 'GET' && rota === '/drs/v1/licencas') {
    const lista = await fsListCollection('operator/tenants/lista', token);
    return _drsJson({ licencas: lista.map(_drsLicenca) });
  }
  if (request.method === 'GET' && rota === '/drs/v1/planos')
    return _drsJson({ planos: await fsGetDoc('configuracoes/planos', token) });
  const m = rota.match(/^\/drs\/v1\/licencas\/([^/]+)\/acao$/);
  if (request.method === 'POST' && m) {
    const id = decodeURIComponent(m[1]);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return _drsJson({ ok:false, erro:'id inválido' }, 400);
    const caminho = 'operator/tenants/lista/' + id;
    const meta = await fsGetDoc(caminho, token);
    if (!meta) return _drsJson({ ok:false, erro:'licença não encontrada no Kronos' }, 404);
    const b = await request.json().catch(() => ({}));
    const agora = new Date().toISOString();
    let patch;
    if (b.acao === 'ativar' || b.acao === 'reativar') patch = { status:'ativo', inadimplente:false, msgBloqueio:'' };
    else if (b.acao === 'suspender') patch = { status:'bloqueado', msgBloqueio: String(b.motivo || 'Acesso suspenso pela DR Systems. Fale com o suporte.').slice(0, 300), bloqueadoEm: agora };
    else if (b.acao === 'arquivar') patch = { status:'arquivado', arquivadoEm: agora };
    else if (b.acao === 'definir') {
      patch = {};
      if (b.validade != null) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.validade))) return _drsJson({ ok:false, erro:'validade AAAA-MM-DD' }, 400); patch.validade = String(b.validade); }
      if (b.plano != null && b.plano !== '') patch.planoFaixa = String(b.plano).slice(0, 60);
      if (b.limite != null && b.limite !== '') { const n = parseInt(b.limite, 10); if (!(n >= 0)) return _drsJson({ ok:false, erro:'limite inválido' }, 400); patch.maxFuncionarios = n; }
      if (b.mensalidade != null && b.mensalidade !== '') { const n = Number(b.mensalidade); if (!(n >= 0)) return _drsJson({ ok:false, erro:'mensalidade inválida' }, 400); patch.mensalidade = n; }
      if (!Object.keys(patch).length) return _drsJson({ ok:false, erro:'nada para definir' }, 400);
    }
    else return _drsJson({ ok:false, erro:'ação desconhecida' }, 400);
    patch.plataformaAtualizadoEm = agora;
    await fsUpdate(caminho, patch, token);
    const novo = await fsGetDoc(caminho, token);
    return _drsJson({ ok:true, licenca: _drsLicenca(Object.assign({ id }, novo || {})) });
  }
  return _drsJson({ ok:false, erro:'rota do contrato não encontrada' }, 404);
}

// ── 🎧 SUPORTE — chamados do Kronos para a DR Systems (04/12/2026) #central-ajuda ──────────

// Dono: "quero um sistema de ajuda com ia, igual aos dos outros apps" (Jurídico/Check/Sign: Tira-dúvidas

// IA + Falar com o suporte + Central de Ajuda). Os chamados de TODAS as empresas (raiz e licenças) caem

// numa fila só, que o master da RAIZ responde no próprio Kronos.

// 🔒 Guardados em users/_suporte/chamados/{id}: as regras do Firestore já negam QUALQUER acesso do

// navegador a subcoleções de `users` — só este Worker (conta de serviço) lê e grava. Nenhuma empresa

// vê o chamado de outra, e nem a equipe da raiz lê a fila direto do banco.

// 🔒 E-mail do aviso: configuracoes/suporte.email (o master da raiz define na tela) — nada no código.

const SUP_COL = 'users/_suporte/chamados';

const SUP_TIPOS = ['DUVIDA', 'PROBLEMA', 'SUGESTAO', 'RECLAMACAO'];

const _supTxt = (s, max) => String(s == null ? '' : s).replace(/\u0000/g, '').trim().slice(0, max);

const _supEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function _supEhSuporte(auth, token){

  if (auth.tenantId) return false;                        // licença nunca é o suporte

  const m = await exigirMaster(auth, token); return !m.erro;

}

function _supResumo(c, ladoSuporte){

  const ult = (c.mensagens || [])[(c.mensagens || []).length - 1] || {};

  return { id:c.id, tenantId:c.tenantId || '', empresa:c.empresa || '', autorNome:c.autorNome || '', tipo:c.tipo, assunto:c.assunto,

    status:c.status, criadoEm:c.criadoEm, atualizadoEm:c.atualizadoEm, total:(c.mensagens || []).length,

    ultimaDe: ult.de || '', naoLido: ladoSuporte ? !!c.naoLidoSuporte : !!c.naoLidoCliente };

}

async function _supAvisar(env, token, assunto, html){

  try {

    const cfg = await fsGetDoc('configuracoes/suporte', token);

    const para = cfg && String(cfg.email || '').trim();

    if (!para) return { ok:false, skip:true, motivo:'sem e-mail do suporte em Configurações' };

    return await enviarEmail(env, para, assunto, html);

  } catch (e) { return { ok:false, erro:String(e && e.message || e) }; }

}

async function handleSuporte(rota, auth, body, token, env){

  const agora = new Date().toISOString();

  const ehSup = await _supEhSuporte(auth, token);

  if (rota === 'abrir') {

    const tipo = SUP_TIPOS.includes(body.tipo) ? body.tipo : 'DUVIDA';

    const assunto = _supTxt(body.assunto, 140), texto = _supTxt(body.mensagem, 6000);

    if (!assunto || !texto) return { ok:false, erro:'informe o assunto e a mensagem' };

    const id = genIdW();

    const c = { id, tenantId:auth.tenantId || '', autorUid:auth.uid, autorNome:_supTxt(body.autorNome, 80),

      empresa:_supTxt(body.empresa, 120), tela:_supTxt(body.tela, 120), tipo, assunto, status:'aberto',

      criadoEm:agora, atualizadoEm:agora, naoLidoSuporte:true, naoLidoCliente:false,

      mensagens:[{ de:'cliente', autor:_supTxt(body.autorNome, 80), texto, em:agora }] };

    await fsSetDoc(SUP_COL + '/' + id, c, token);

    const aviso = await _supAvisar(env, token, '[Kronos] Chamado novo: ' + assunto,

      '<p><b>' + _supEsc(c.empresa || 'Empresa') + '</b> — ' + _supEsc(c.autorNome) + ' (' + tipo + ')</p><p><b>' + _supEsc(assunto) + '</b></p><p style="white-space:pre-wrap">' + _supEsc(texto) + '</p><p>Responda no Kronos: ❓ Ajuda › Chamados recebidos.</p>');

    return { ok:true, chamado:_supResumo(c, false), emailAviso: !!(aviso && aviso.ok) };

  }

  const todos = await fsListCollection(SUP_COL, token);

  const meu = (c) => (c.tenantId || '') === (auth.tenantId || '') && c.autorUid === auth.uid;

  if (rota === 'meus') {

    return { ok:true, chamados: todos.filter(meu).sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm))).map(c => _supResumo(c, false)), ehSuporte:ehSup };

  }

  if (rota === 'todos') {

    if (!ehSup) return { ok:false, erro:'só o suporte (master da raiz) vê todos os chamados' };

    return { ok:true, chamados: todos.sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm))).map(c => _supResumo(c, true)) };

  }

  const c = todos.find(x => x.id === String(body.id || ''));

  if (!c || !(meu(c) || ehSup)) return { ok:false, erro:'chamado não encontrado' };

  const comoSuporte = ehSup && !meu(c);

  if (rota === 'ver') {

    const marca = comoSuporte ? { naoLidoSuporte:false } : { naoLidoCliente:false };

    if (comoSuporte ? c.naoLidoSuporte : c.naoLidoCliente) await fsUpdate(SUP_COL + '/' + c.id, marca, token);

    return { ok:true, chamado:Object.assign(_supResumo(c, comoSuporte), { mensagens:c.mensagens || [], tela:c.tela || '' }), comoSuporte };

  }

  if (rota === 'mensagem') {

    const texto = _supTxt(body.texto, 6000); if (!texto) return { ok:false, erro:'escreva a mensagem' };

    const msgs = (c.mensagens || []).concat([{ de: comoSuporte ? 'suporte' : 'cliente', autor:_supTxt(body.autorNome, 80), texto, em:agora }]);

    const patch = { mensagens:msgs, atualizadoEm:agora,

      status: comoSuporte ? 'respondido' : (c.status === 'resolvido' ? 'aberto' : (c.status === 'respondido' ? 'aberto' : c.status)),

      naoLidoCliente: comoSuporte ? true : !!c.naoLidoCliente, naoLidoSuporte: comoSuporte ? !!c.naoLidoSuporte : true };

    await fsUpdate(SUP_COL + '/' + c.id, patch, token);

    if (!comoSuporte) await _supAvisar(env, token, '[Kronos] Resposta no chamado: ' + c.assunto,

      '<p><b>' + _supEsc(c.empresa || 'Empresa') + '</b> respondeu:</p><p style="white-space:pre-wrap">' + _supEsc(texto) + '</p>');

    return { ok:true };

  }

  if (rota === 'status') {

    if (!ehSup) return { ok:false, erro:'só o suporte muda a situação do chamado' };

    const st = ['aberto', 'respondido', 'resolvido'].includes(body.status) ? body.status : null;

    if (!st) return { ok:false, erro:'situação inválida' };

    await fsUpdate(SUP_COL + '/' + c.id, { status:st, atualizadoEm:agora, naoLidoCliente: st === 'resolvido' ? true : !!c.naoLidoCliente }, token);

    return { ok:true };

  }

  return { ok:false, erro:'rota de suporte desconhecida' };

}

async function handleSuporteConfig(auth, body, token){

  if (!(await _supEhSuporte(auth, token))) return { ok:false, erro:'só o master da raiz configura o suporte' };

  const email = _supTxt(body.email, 160);

  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok:false, erro:'e-mail inválido' };

  await fsSetDoc('configuracoes/suporte', { email, atualizadoEm:new Date().toISOString() }, token);

  return { ok:true };

}



// ── Roteador ─────────────────────────────────────────────────
export default {
  async fetch(request, env){
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(origin) });
    const url = new URL(request.url);
    // 🧩 Contrato de Plataforma DR Systems (servidor a servidor, GET e POST, token próprio)
    if (url.pathname.startsWith('/drs/')) {
      try { return await handleDrs(request, url, env); }
      catch (e) { return _drsJson({ ok:false, erro: String((e && e.message) || e).slice(0, 300) }, 500); }
    }
    if (request.method !== 'POST')    return json({ error: 'método não permitido' }, 405, origin);

    try {
      const body  = await request.json().catch(() => ({}));

      // Rotas PÚBLICAS — não exigem login.
      if (url.pathname === '/recuperar-acesso') {
        const t = await getAccessToken(env);
        return json(await handleRecuperarAcesso(body, env, t), 200, origin);
      }
      if (url.pathname === '/recuperar-acesso/solicitar') {   // #recuperacao-email
        const t = await getAccessToken(env);
        return json(await handleRecuperarSolicitar(body, env, t, request.headers.get('CF-Connecting-IP') || ''), 200, origin);
      }
      if (url.pathname === '/recuperar-acesso/confirmar') {
        const t = await getAccessToken(env);
        return json(await handleRecuperarConfirmar(body, env, t, request.headers.get('CF-Connecting-IP') || ''), 200, origin);
      }
      if (url.pathname === '/recibo-publico') {
        const t = await getAccessToken(env);
        return json(await handleReciboPublico(body, t), 200, origin);
      }
      if (url.pathname === '/login') {
        const t = await getAccessToken(env);
        return json(await handleLogin(body, t, env), 200, origin);
      }
      if (url.pathname === '/ponto-bio/login-opcoes' || url.pathname === '/ponto-bio/login') {   // #ponto-bio (pública)
        return json(await handleBioPublico(url.pathname.slice(11), body, await getAccessToken(env), env), 200, origin);
      }
      if (url.pathname === '/ponto-login') {
        const t = await getAccessToken(env);
        return json(await handlePontoLogin(body, t, env), 200, origin);
      }
      if (url.pathname === '/operator-login') {
        const t = await getAccessToken(env);
        return json(await handleOperatorLogin(body, t, env, request.headers.get('CF-Connecting-IP') || ''), 200, origin);
      }
      if (url.pathname === '/tenant-cadastrar') {
        const t = await getAccessToken(env);
        return json(await handleTenantCadastrar(body, t), 200, origin);
      }
      if (url.pathname === '/planos-publicos') {
        const t = await getAccessToken(env);
        return json(await handlePlanosPublicos(t), 200, origin);
      }
      if (url.pathname === '/asaas-webhook') {
        const t = await getAccessToken(env);
        return json(await handleAsaasWebhook(request, body, env, t), 200, origin);
      }

      const auth  = await verifyIdToken(body.idToken);   // 401 se o token for inválido
      const token = await getAccessToken(env);

      if (url.pathname === '/mfa/enroll')  return json(await handleEnroll(auth, token), 200, origin);
      if (url.pathname === '/mfa/confirm') return json(await handleConfirm(auth, body.code, token), 200, origin);
      if (url.pathname === '/mfa/status')  return json(await handleStatus(auth, token), 200, origin);
      if (url.pathname === '/aprovar-pagamento') return json(await handleAprovarPagamento(auth, body, token, env), 200, origin);
      if (url.pathname === '/assinar-plano')     return json(await handleAssinarPlano(auth, body, token, env), 200, origin);
      if (url.pathname === '/tenant-excluir')    return json(await handleTenantExcluir(auth, body, token), 200, origin);
      if (url.pathname === '/usuarios/listar')       return json(await handleUsuariosListar(auth, token), 200, origin);
      if (url.pathname === '/usuarios/salvar')       return json(await handleUsuariosSalvar(auth, body, token), 200, origin);
      if (url.pathname === '/usuarios/excluir')      return json(await handleUsuariosExcluir(auth, body, token), 200, origin);
      if (url.pathname === '/usuarios/trocar-senha') return json(await handleTrocarSenha(auth, body, token), 200, origin);
      if (url.pathname === '/faturamento/enviar') return json(await handleFatEnviar(auth, body, token, env), 200, origin);
      if (url.pathname === '/faturamento/previa') return json(await handleFatPrevia(auth, body, token, env), 200, origin);
      if (url.pathname === '/faturamento/lista')  return json(await handleFatLista(auth, body, token, env), 200, origin);
      if (url.pathname === '/ponto-pin/provisorio') return json(await handlePinProvisorio(auth, body, token), 200, origin);   // #pin-proprio
      if (url.pathname.startsWith('/ponto-bio/')) return json(await handleBioLogado(url.pathname.slice(11), auth, body, token, env), 200, origin);   // #ponto-bio
      if (url.pathname === '/ponto-pin/trocar' || url.pathname === '/ponto-pin/conferir')   // #pin-proprio
        return json(await handlePontoPin(url.pathname.slice(11), auth, body, token, env), 200, origin);
      if (url.pathname === '/suporte/config')      return json(await handleSuporteConfig(auth, body, token), 200, origin);   // #central-ajuda

      if (url.pathname.startsWith('/suporte/'))  return json(await handleSuporte(url.pathname.slice(9), auth, body, token, env), 200, origin);


      return json({ error: 'rota desconhecida' }, 404, origin);
    } catch (e) {
      const msg  = String((e && e.message) || e);
      const auth = /token|assinatura|expirad|emissor|projeto|ausente|malformado|chave nao/.test(msg);
      return json({ error: msg }, auth ? 401 : 500, origin);
    }
  },
};
