// 🔐 PIN próprio do colaborador (#pin-proprio): conferência, PIN fraco e migração do PIN antigo.
// Roda o código REAL do aprovacao-worker.js (trecho do PIN), com hash/constant-time de mentira.
// Rodar: node teste-pin.js
'use strict';
const fs = require('fs');
const path = require('path');
const w = fs.readFileSync(path.join(__dirname, 'aprovacao-worker.js'), 'utf8');
const ini = w.indexOf('function _pinPadraoCpf(emp)');
const fim = w.indexOf('function _empPath(auth)');
let ok = 0, falha = 0;
const checa = (c, m) => { if (c) { ok++; console.log('  OK   ' + m); } else { falha++; console.log('  FALHA ' + m); } };
const verifyPassword = async (pin, h) => h === 'H:' + pin;          // hash de mentira (o real é PBKDF2)
const timingSafeEqual = (a, b) => String(a) === String(b);
const K = new Function('verifyPassword', 'timingSafeEqual', w.slice(ini, fim) + '\nreturn { _pinConfere, _pinFraco, _pinPadraoCpf };')(verifyPassword, timingSafeEqual);

(async () => {
  const cpf = { cpf: '123.456.789-09', dataNascimento: '1990-07-25' };
  let r = await K._pinConfere(cpf, '8909');
  checa(r.ok && r.padrao, 'sem PIN próprio: entra com os 4 últimos do CPF (provisório → app pede para criar)');
  checa(!(await K._pinConfere(cpf, '1111')).ok, 'sem PIN próprio: outro número não entra');
  r = await K._pinConfere({ ...cpf, pinHash: 'H:4826' }, '4826');
  checa(r.ok && !r.padrao && !r.legado, 'com PIN próprio: entra com ele');
  checa(!(await K._pinConfere({ ...cpf, pinHash: 'H:4826' }, '8909')).ok, '🔒 com PIN próprio, o final do CPF NÃO entra mais');
  r = await K._pinConfere({ ...cpf, pin: '5555' }, '5555');
  checa(r.ok && r.legado, 'PIN antigo do cadastro (texto puro) ainda entra e é marcado para migrar');
  checa(!(await K._pinConfere({ ...cpf, pin: '5555' }, '8909')).ok, 'com PIN antigo, o CPF não entra');

  checa(/4 números/.test(K._pinFraco(cpf, '12a4')) && /4 números/.test(K._pinFraco(cpf, '12345')), 'PIN precisa de exatamente 4 números');
  checa(!!K._pinFraco(cpf, '7777'), 'recusa 4 iguais');
  checa(!!K._pinFraco(cpf, '1234') && !!K._pinFraco(cpf, '6543'), 'recusa sequência');
  checa(/CPF/.test(K._pinFraco(cpf, '8909')), 'recusa o final do CPF');
  checa(!!K._pinFraco(cpf, '2507') && !!K._pinFraco(cpf, '0725') && !!K._pinFraco(cpf, '1990'), 'recusa a data de nascimento (ddmm, mmdd, ano)');
  checa(K._pinFraco(cpf, '4826') === '', 'aceita um PIN bom');

  // Worker: login devolve trocarPin, rotas novas, migração no login, sem pin em texto puro.
  checa(/trocarPin: !!\(conf\.padrao \|\| emp\.pinProvisorio\)/.test(w), 'login avisa o app quando ainda é o PIN provisório (CPF ou gerado pelo supervisor)');
  checa(/\/ponto-pin\/trocar' \|\| url\.pathname === '\/ponto-pin\/conferir'/.test(w), 'rotas /ponto-pin/trocar e /ponto-pin/conferir');
  checa(/if \(conf\.legado\)[\s\S]{0,200}pinHash: await hashPassword\(pinInput\), pin: null/.test(w), 'PIN antigo vira hash no 1º login certo (e o texto puro é apagado)');
  checa(/if \(auth\.role !== 'colaborador'\)/.test(w), 'só o próprio colaborador troca/confere');

  // App do ponto: assinatura confere no servidor; o final do CPF só vale se o servidor não tiver a rota.
  const pt = fs.readFileSync(path.join(__dirname, 'ponto.html'), 'utf8');
  const ass = pt.slice(pt.indexOf('async function confirmarAssinatura'), pt.indexOf('const btn = document.getElementById(\'btn-confirmar-assinatura\')'));
  checa(/_pinReq\('conferir'/.test(ass) && /if\(!e\.semRota\)/.test(ass), 'assinatura: PIN conferido no servidor (CPF só se a rota nova não existir)');

  console.log(falha ? `\nREPROVADO (${falha} falha(s), ${ok} ok)` : `\nAPROVADO (${ok})`);
  process.exit(falha ? 1 : 0);
})();
