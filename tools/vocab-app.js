// Kronos genérico (#ramo-atividade): troca, nos TEXTOS DE TELA do app.js, "Posto/Postos/posto/postos"
// pelo vocabulário do ramo (V.Posto, V.Postos, V.posto, V.postos). Usa o tokenizador do acorn: só mexe
// em literais de string e trechos de template — nunca em identificador (emp.posto), comentário ou regex.
// Pula literal que é chave de objeto, valor de comparação, `case`, argumento de includes/indexOf etc.
// Uso: node tools/vocab-app.js [--aplicar]   (sem --aplicar só lista o que mudaria)
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ARQ = path.join(__dirname, '..', 'app.js');
const src = fs.readFileSync(ARQ, 'utf8');
const aplicar = process.argv.includes('--aplicar');

// Maiúsculas: a palavra inteira. Minúsculas: só em frase (espaço antes; depois espaço, pontuação ou fim)
// — "emp-posto", "postoId", 'posto' (chave sozinha) ficam como estão.
const RE_MAI = /(^|[^\wÀ-ÿ-])(Postos|Posto)(?![\wÀ-ÿ-])/g;
const RE_MIN = /(\s)(postos|posto)(?=[\s.,;:!?)(]|$)/g;
const temAlvo = s => { RE_MAI.lastIndex = 0; RE_MIN.lastIndex = 0; return RE_MAI.test(s) || RE_MIN.test(s); };

const toks = [];
for (const t of acorn.tokenizer(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true })) toks.push(t);

const PULAR_ANTES = new Set(['===', '!==', '==', '!=', 'case']);
const PULAR_METODO = /^(includes|indexOf|startsWith|endsWith|getElementById|querySelector|querySelectorAll|match|test|replace|split|getItem|setItem|removeItem|has|get|add)$/;

const trocas = [];   // {ini, fim, novo, motivo}
const pulos = [];
for (let i = 0; i < toks.length; i++) {
  const t = toks[i];
  const tipo = t.type.label;
  if (tipo === 'string') {
    const raw = src.slice(t.start, t.end);
    if (!temAlvo(raw)) continue;
    const ant = toks[i - 1], prox = toks[i + 1];
    const antL = ant ? (ant.type.keyword || ant.value || ant.type.label) : '';
    const proxL = prox ? (prox.value || prox.type.label) : '';
    const linha = src.slice(0, t.start).split('\n').length;
    // chave de objeto: { 'x': ... } / , 'x': ...
    if (proxL === ':' && (antL === '{' || antL === ',')) { pulos.push([linha, raw, 'chave de objeto']); continue; }
    if (PULAR_ANTES.has(antL) || PULAR_ANTES.has(proxL)) { pulos.push([linha, raw, 'comparação']); continue; }
    if (antL === '(' && toks[i - 2] && toks[i - 2].type.label === 'name' && PULAR_METODO.test(toks[i - 2].value)) { pulos.push([linha, raw, 'argumento de ' + toks[i - 2].value]); continue; }
    if (antL === 'in' || proxL === 'in') { pulos.push([linha, raw, 'operador in']); continue; }
    const q = raw[0];
    let corpo = raw.slice(1, -1);
    corpo = corpo.replace(RE_MAI, (m, pre, w) => `${pre}${q}+V.${w}+${q}`)
                 .replace(RE_MIN, (m, pre, w) => `${pre}${q}+V.${w}+${q}`);
    let novo = `(${q}${corpo}${q})`.replace(new RegExp(`^\\(${q}${q}\\+`), '(').replace(new RegExp(`\\+${q}${q}\\)$`), ')');
    trocas.push({ ini: t.start, fim: t.end, novo, linha, raw });
  } else if (tipo === 'template') {
    const raw = src.slice(t.start, t.end);   // o texto cru entre ` e ${ ou entre } e `
    if (!temAlvo(raw)) continue;
    const linha = src.slice(0, t.start).split('\n').length;
    const novo = raw.replace(RE_MAI, (m, pre, w) => `${pre}\${V.${w}}`).replace(RE_MIN, (m, pre, w) => `${pre}\${V.${w}}`);
    if (novo !== raw) trocas.push({ ini: t.start, fim: t.end, novo, linha, raw });
  }
}

// Não mexer no próprio bloco do ramo (o _VOCS tem as palavras de propósito).
const iniRamo = src.indexOf('// RAMO DE ATIVIDADE — Kronos genérico');
const fimRamo = src.indexOf('function _aplicarSetores');
const validas = trocas.filter(x => !(x.ini > iniRamo && x.ini < fimRamo));

for (const p of pulos) console.log(`PULADO  L${p[0]}  ${p[2]}  ${p[1].slice(0, 90)}`);
for (const x of validas) console.log(`TROCA   L${x.linha}  ${x.raw.slice(0, 70).replace(/\n/g, ' ')}  →  ${x.novo.slice(0, 90).replace(/\n/g, ' ')}`);
console.log(`\n${validas.length} troca(s), ${pulos.length} pulada(s).`);

if (aplicar) {
  let out = src;
  for (const x of validas.sort((a, b) => b.ini - a.ini)) out = out.slice(0, x.ini) + x.novo + out.slice(x.fim);
  new Function(out);   // confere a sintaxe antes de gravar
  fs.writeFileSync(ARQ, out, 'utf8');
  console.log('app.js gravado.');
}
