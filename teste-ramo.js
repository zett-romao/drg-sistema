// Kronos genérico (#ramo-atividade): ramo de atividade → vocabulário, setores e funções sugeridas.
// Rodar: node teste-ramo.js
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const ini = src.indexOf('const RAMOS = {');
const fim = src.indexOf('// Textos ESTÁTICOS do index.html');
const bloco = src.slice(ini, fim);
const iniS = src.indexOf('function _setoresLista(){');
const fimS = src.indexOf('function _aplicarSetores(){');
const setores = src.slice(iniS, fimS);
const iniC = src.indexOf('const CCT_FUNCOES_DEFAULT = [');
const fimC = src.indexOf('function renderCctSalariosFuncao(');
const cct = src.slice(iniC, fimC);

let ok = 0, falha = 0;
const checa = (c, m) => { if (c) { ok++; console.log('  OK   ' + m); } else { falha++; console.log('  FALHA ' + m); } };

function montar({ empresa = {}, employees = [], tenantId = null, cache = null } = {}) {
  const State = { empresa, employees, _empresaCarregada: !!empresa._carregada };
  const DB = { tenantId };
  const mem = cache ? { kronos_ramo: cache } : {};
  const localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  return new Function('State', 'DB', 'localStorage', bloco + setores + cct +
    '\nreturn { _ramo, _ramoInfo, V, RAMOS, _setoresLista, _cctFuncoesDefault };')(State, DB, localStorage);
}

// 1. A D.R. Global (raiz, sem ramo gravado) continua como sempre foi.
let K = montar({ empresa: { descricao: 'Gestão de Condomínios e BPO' } });
checa(K._ramo() === 'prestadora', 'raiz sem ramo = prestadora');
checa(K.V.Posto === 'Posto' && K.V.Postos === 'Postos' && K.V.posto === 'posto', 'raiz: vocabulário "Posto" intacto');
checa(K._setoresLista().join('|') === 'Portaria|Limpeza|Manutenção|Zeladoria|Administrativo|Outros', 'raiz: setores de sempre');
checa(K._cctFuncoesDefault()[0].funcao === 'Porteiro/Controlador de Acesso', 'raiz: funções da CCT de portaria');
checa(K._ramoInfo().clientes === true, 'raiz: módulo de clientes/contratos visível');

// 2. Empresa de comércio.
K = montar({ empresa: { ramo: 'comercio' }, tenantId: 'T1' });
checa(K.V.Posto === 'Local' && K.V.Postos === 'Locais' && K.V.posto === 'local' && K.V.postos === 'locais', 'comércio: "Local/Locais"');
checa(K._setoresLista().includes('Vendas') && !K._setoresLista().includes('Portaria'), 'comércio: setores de comércio');
checa(K._cctFuncoesDefault().map(f => f.funcao).join('|') === 'Vendedor|Operador de Caixa|Repositor|Gerente de Loja', 'comércio: funções sugeridas');
checa(!K._ramoInfo().clientes, 'comércio: sem módulo de clientes/contratos');

// 3. Setor já gravado em colaborador nunca some; "Outros" vai para o fim; lista própria vence a do ramo.
K = montar({ empresa: { ramo: 'comercio' }, employees: [{ setor: 'Portaria' }, { setor: 'Vendas' }] });
const l3 = K._setoresLista();
checa(l3.includes('Portaria') && l3.filter(s => s === 'Vendas').length === 1 && l3[l3.length - 1] === 'Outros', 'setor antigo continua, sem duplicar, "Outros" no fim');
K = montar({ empresa: { ramo: 'industria', setores: ['Linha 1', 'Linha 2'] } });
checa(K._setoresLista().join('|') === 'Linha 1|Linha 2', 'setores da empresa substituem os do ramo');

// 4. Licença do cadastro público: o ramo vem do rótulo gravado em descricao; licenças antigas também.
K = montar({ empresa: { descricao: 'Bares, restaurantes e alimentação' }, tenantId: 'T2' });
checa(K._ramo() === 'alimentacao', 'cadastro público: rótulo → alimentação');
K = montar({ empresa: { descricao: 'Portaria' }, tenantId: 'T3' });
checa(K._ramo() === 'prestadora', 'licença antiga "Portaria" → prestadora');
K = montar({ empresa: { descricao: 'qualquer coisa' }, tenantId: 'T4' });
checa(K._ramo() === 'servicos' && K.V.Posto === 'Local', 'licença sem ramo → serviços ("Local")');

// 5. Antes de a configuração chegar do banco, vale o último ramo visto no aparelho.
K = montar({ empresa: {}, cache: 'saude' });
checa(K._ramo() === 'saude', 'cache do aparelho usado antes de a configuração carregar');
K = montar({ empresa: { ramo: 'industria' }, cache: 'saude' });
checa(K._ramo() === 'industria', 'ramo gravado vence o cache');
K = montar({ empresa: { descricao: 'Gestão de Condomínios e BPO', _carregada: true }, cache: 'comercio' });
checa(K._ramo() === 'prestadora', 'depois de carregada, a raiz ignora o cache de outra empresa no mesmo aparelho');

// 6. O cadastro público oferece exatamente os rótulos do catálogo (o app deduz o ramo pelo texto).
const cad = fs.readFileSync(path.join(__dirname, 'cadastro.html'), 'utf8');
const opcoes = [...cad.matchAll(/<option value="([^"]+)">/g)].map(m => m[1]);
const rotulos = Object.values(montar().RAMOS).map(r => r.label);
checa(rotulos.every(r => opcoes.includes(r)), 'cadastro.html tem todos os ramos do catálogo, com o texto igual');

// 6b. O Painel do Operador oferece os mesmos ramos no "Tipo" da licença.
const op = fs.readFileSync(path.join(__dirname, 'operator.html'), 'utf8');
checa(rotulos.every(r => op.includes(`<option value="${r}">`)), 'operator.html tem todos os ramos do catálogo');

// 6c. CBO dos outros ramos: casa o nome exato e não chuta parcial; a tabela de portaria segue igual.
const iniB = src.indexOf('const CARGO_CBO = ['), fimB = src.indexOf('function _abrirBuscaCbo');
const cbo = new Function(src.slice(iniB, fimB) + ';return _buscarCboPorFuncao;')();
const c = s => (cbo(s) || {}).cbo || null;
checa(c('Vendedor') === '521110' && c('Operador de Caixa') === '421125' && c('Técnico de Enfermagem') === '322205' && c('Garçom') === '513405', 'CBO: vendedor, caixa, técnico de enfermagem, garçom');
checa(c('Vendedor Externo') === null && c('Recepcionista de Portaria') === null, 'CBO novo não chuta por nome parecido');
checa(c('Porteiro de condomínio') === '517410' && c('Auxiliar de Limpeza') === '514320' && c('Zelador') === '514120', 'CBO de portaria/limpeza inalterado (inclusive o parcial)');

// 7. Nenhum texto de tela com "Posto" ficou fora do vocabulário.
const { execFileSync } = require('child_process');
const saida = execFileSync(process.execPath, [path.join(__dirname, 'tools', 'vocab-app.js')], { encoding: 'utf8' });
checa(/^0 troca\(s\)/m.test(saida.trim().split('\n').pop()), 'app.js sem texto de tela "Posto" fora do V.*');

console.log(falha ? `\nREPROVADO (${falha} falha(s), ${ok} ok)` : `\nAPROVADO (${ok})`);
process.exit(falha ? 1 : 0);
