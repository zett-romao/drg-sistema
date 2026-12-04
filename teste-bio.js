// 👆 Digital/rosto (WebAuthn) e PIN provisório (#ponto-bio #pin-proprio): roda a conferência REAL do
// aprovacao-worker.js com chaves geradas aqui (P-256 e RSA), como o celular faria. Rodar: node teste-bio.js
'use strict';
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
const w = fs.readFileSync(path.join(__dirname, 'aprovacao-worker.js'), 'utf8');
const corte = (a, b) => w.slice(w.indexOf(a), w.indexOf(b));
const _iB = w.indexOf('function b64ToBytes(str){'), _iC = w.indexOf('function bytesToB64url(bytes){');
const helpers = w.slice(_iB, w.indexOf('\n}', _iC) + 2) + '\n';
const bio = corte('const BIO_RPID', '// Rotas PÚBLICAS de login por digital/rosto.');
const K = new Function('crypto', helpers + bio + '\nreturn { _bioConfere, _bioClientData, _derParaRaw, bytesToB64url, BIO_RPID };')(webcrypto);
let ok = 0, falha = 0;
const checa = (c, m) => { if (c) { ok++; console.log('  OK   ' + m); } else { falha++; console.log('  FALHA ' + m); } };
const b64 = (u8) => K.bytesToB64url(new Uint8Array(u8));
const sha = async (u8) => new Uint8Array(await webcrypto.subtle.digest('SHA-256', u8));
function rawParaDer(raw) {   // r||s → DER (o formato que o celular manda)
  const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; b = b.slice(i); if (b[0] & 0x80) b = Uint8Array.from([0, ...b]); return [0x02, b.length, ...b]; };
  const r = int(raw.slice(0, 32)), s = int(raw.slice(32)); return Uint8Array.from([0x30, r.length + s.length, ...r, ...s]);
}
async function assinarComo(key, alg, { flags = 0x05, count = 7, rpId = K.BIO_RPID, origin = 'https://zett-romao.github.io', type = 'webauthn.get', challenge = 'CH1' } = {}) {
  const rp = await sha(new TextEncoder().encode(rpId));
  const ad = new Uint8Array(37); ad.set(rp, 0); ad[32] = flags; ad[33] = (count >>> 24) & 255; ad[34] = (count >>> 16) & 255; ad[35] = (count >>> 8) & 255; ad[36] = count & 255;
  const cd = new TextEncoder().encode(JSON.stringify({ type, challenge, origin }));
  const dados = new Uint8Array(ad.length + 32); dados.set(ad); dados.set(await sha(cd), ad.length);
  let sig;
  if (alg === -7) sig = rawParaDer(new Uint8Array(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, dados)));
  else sig = new Uint8Array(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, dados));
  return { authenticatorData: b64(ad), clientDataJSON: b64(cd), signature: b64(sig) };
}

(async () => {
  const ec = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const credEc = { id: 'c1', alg: -7, pk: b64(await webcrypto.subtle.exportKey('spki', ec.publicKey)), cnt: 3 };
  let r = await K._bioConfere(credEc, await assinarComo(ec, -7), 'CH1');
  checa(r.ok && r.count === 7, 'digital P-256 (Android/iPhone) certa → entra');
  checa(!(await K._bioConfere(credEc, await assinarComo(ec, -7), 'OUTRO')).ok, 'desafio diferente → recusa');
  checa(!(await K._bioConfere(credEc, await assinarComo(ec, -7, { flags: 0x01 }), 'CH1')).ok, 'sem confirmação de digital/rosto (UV) → recusa');
  checa(!(await K._bioConfere(credEc, await assinarComo(ec, -7, { origin: 'https://golpe.com' }), 'CH1')).ok, 'outra origem (site falso) → recusa');
  checa(!(await K._bioConfere(credEc, await assinarComo(ec, -7, { rpId: 'golpe.com' }), 'CH1')).ok, 'chave de outro site → recusa');
  checa(!(await K._bioConfere(credEc, await assinarComo(ec, -7, { count: 2 }), 'CH1')).ok, 'contador voltou (aparelho clonado) → recusa');
  const outra = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  checa(!(await K._bioConfere(credEc, await assinarComo(outra, -7), 'CH1')).ok, 'celular de OUTRA pessoa → recusa');
  const rsa = await webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const credRsa = { id: 'c2', alg: -257, pk: b64(await webcrypto.subtle.exportKey('spki', rsa.publicKey)), cnt: 0 };
  checa((await K._bioConfere(credRsa, await assinarComo(rsa, -257, { count: 0 }), 'CH1')).ok, 'chave RSA (Windows Hello) certa → entra');
  checa(K._bioClientData(b64(new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge: 'X', origin: 'https://zett-romao.github.io' }))), 'webauthn.create', 'X') === '', 'cadastro: clientData do app aceito');

  // PIN provisório e fluxo no Worker
  checa(/async function handlePinProvisorio/.test(w) && /escopo\.length && !escopo\.includes\(emp\.posto\)/.test(w), 'PIN provisório respeita os postos do supervisor');
  checa(/pinProvisorio: true/.test(w) && /trocarPin: !!\(conf\.padrao \|\| emp\.pinProvisorio\)/.test(w), 'provisório obriga a criar o próprio no login');
  checa(/pinProvisorio: false, pinTrocadoEm/.test(w), 'criar o próprio limpa o provisório');
  checa(/_pontoSessao\(emp, tenantId, env, \{ trocarPin: false, temBio: true, viaBio: true \}\)/.test(w), 'login por digital usa a MESMA sessão do PIN');
  const pt = fs.readFileSync(path.join(__dirname, 'ponto.html'), 'utf8');
  checa(/userVerification: *'required'/.test(pt), 'app exige a digital/rosto (userVerification required)');

  console.log(falha ? `\nREPROVADO (${falha} falha(s), ${ok} ok)` : `\nAPROVADO (${ok})`);
  process.exit(falha ? 1 : 0);
})();
