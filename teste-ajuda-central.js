// ❓ Central de Ajuda & Suporte (#central-ajuda): o manual só cita telas que existem e o Worker tem as rotas.
// Rodar: node teste-ajuda-central.js
'use strict';
const fs = require('fs');
const path = require('path');
const ler = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
let ok = 0, falha = 0;
const checa = (c, m) => { if (c) { ok++; console.log('  OK   ' + m); } else { falha++; console.log('  FALHA ' + m); } };

const js = ler('ajuda-central.js');
new Function(js);   // sintaxe
const ini = js.indexOf('const KRONOS_FAQ = ['), fim = js.indexOf('// ---- estado ----');
const FAQ = new Function(js.slice(ini, fim) + ';return KRONOS_FAQ;')();
checa(FAQ.length >= 15 && FAQ.every(f => f.cat && f.titulo && f.corpo), `manual com ${FAQ.length} itens completos`);

// Toda tela que o manual manda abrir ("Grupo › Item") existe no menu do index.html.
const html = ler('index.html').replace(/&amp;/g, '&');
const menu = new Set([...html.matchAll(/<span(?: class="nav-group-title")?>([^<]+)<\/span>/g)].map(m => m[1].trim()));
const citados = new Set();
FAQ.forEach(f => [...f.corpo.matchAll(/(Pessoas|Ponto & Jornada|Pagamentos|CLT Periódico|Operação|Sistema) › ([A-ZÁÉÍÓÚÂÊÔÃÕÇ][\wÀ-ÿ&/ ]*?)(?= ›|[,.:;(]| há| use| monta| escolha| o master| abra| mostra|$)/g)]
  .forEach(m => citados.add(m[2].trim())));

const faltando = [...citados].filter(c => ![...menu].some(m => m === c || m.startsWith(c)));
checa(citados.size >= 8, `${citados.size} telas citadas pelo manual`);
checa(faltando.length === 0, 'toda tela citada existe no menu' + (faltando.length ? ' — faltando: ' + faltando.join(', ') : ''));

// 📖 Manual do gestor: todo caminho "Grupo › Item" citado existe no menu; está linkado no ❓ e vai para a IA.
const man = ler('manual.html');
const caminhos = [...man.matchAll(/<span class="caminho">([^<]+)<\/span>/g)].map(m => m[1].replace(/&amp;/g, '&').split(' › '));
const itensMenu = [...menu];
const ruins = caminhos.filter(c => c.length >= 2 && !c.slice(1).every(parte => itensMenu.some(m => m === parte.trim() || m.startsWith(parte.trim()) || parte.trim().startsWith(m))));
checa(caminhos.length >= 10, `${caminhos.length} caminhos de menu no manual`);
checa(ruins.length === 0, 'todo caminho do manual existe no menu' + (ruins.length ? ' — revisar: ' + ruins.map(c => c.join(' › ')).join('; ') : ''));
checa(/href="manual\.html"/.test(js) && /_cajManualTexto\(\)/.test(js), 'manual linkado na Central de Ajuda e lido pela IA');
checa(!/D\.R\. Global/.test(man.replace(/<!--[\s\S]*?-->/g, '')), 'manual genérico (não cita a D.R. Global)');
// 🚀 Guia de implantação: mesmos cuidados (caminhos reais, genérico).
const impl = ler('manual_implantacao.html');
const cImpl = [...impl.matchAll(/<span class="caminho">([^<]+)<\/span>/g)].map(m => m[1].replace(/&amp;/g, '&').split(' › '));
const rImpl = cImpl.filter(c => c.length >= 2 && !c.slice(1).every(parte => itensMenu.some(m => m === parte.trim() || m.startsWith(parte.trim()) || parte.trim().startsWith(m))));
checa(cImpl.length >= 6 && rImpl.length === 0, `guia de implantação: ${cImpl.length} caminhos, todos existem` + (rImpl.length ? ' — revisar: ' + rImpl.map(c => c.join(' › ')).join('; ') : ''));
checa(!/D\.R\. Global|Firebase|pen drive/i.test(impl.replace(/<!--[\s\S]*?-->/g, '')), 'guia de implantação genérico e atual (sem D.R. Global, Firebase ou pen drive)');

// Botão, script e versão.
checa(/id="btn-central-ajuda"[^>]*onclick="abrirCentralAjuda\(\)"/.test(ler('index.html')), 'botão ❓ no topo chama abrirCentralAjuda()');
const vApp = (ler('index.html').match(/src="app\.js\?v=([^"]+)"/) || [])[1];
const vAj = (ler('index.html').match(/ajuda-central\.js\?v=([^"]+)/) || [])[1];
checa(vApp && vApp === vAj, 'ajuda-central.js com o mesmo ?v= do app.js');

// Worker: rotas e a trava de que só a raiz é o suporte.
const w = ler('aprovacao-worker.js');
checa(/url\.pathname\.startsWith\('\/suporte\/'\)/.test(w) && /\/suporte\/config/.test(w), 'Worker roteia /suporte/* e /suporte/config');
checa(/if \(auth\.tenantId\) return false;/.test(w), 'licença nunca é o suporte');
checa(/const SUP_COL = 'users\/_suporte\/chamados'/.test(w), 'fila guardada onde o navegador não lê (subcoleção de users)');

// Globais do app.js que o arquivo usa continuam existindo.
const app = ler('app.js');
['async function _aprovacaoReq', 'async function _ajudaChamarIA', 'const AJUDA_IA_CEREBRO', 'const _AJUDA_PIXEL', 'async function abrirAjudaIA', 'function closeModal']
  .forEach(s => checa(app.includes(s), 'app.js tem ' + s));

console.log(falha ? `\nREPROVADO (${falha} falha(s), ${ok} ok)` : `\nAPROVADO (${ok})`);
process.exit(falha ? 1 : 0);
