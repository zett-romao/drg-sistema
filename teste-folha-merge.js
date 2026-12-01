// teste-folha-merge.js — motor único de gravação da folha (3 vias). #folha-merge
// Roda: node teste-folha-merge.js
const { mesclar } = require('./folha-merge.js');
let n = 0, f = 0;
function ok(c, m){ n++; if(!c){ f++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); }
const clone = o => JSON.parse(JSON.stringify(o));
const dia = (d, o) => Object.assign({ dia: d, diaSem: 1, entrada: '', saida: '', intIni: '', intFim: '' }, o || {});
const meta = { por: 'eurides.moura', origem: 'gestor', em: '2026-11-30T18:00:00Z' };

console.log('1) tela aberta ANTES da batida do app + gestor salva → batida fica (caso Shayene/Queila)');
let base = { id: 'p', employeeId: 'E', mes: 12, ano: 2026, pontoManualDias: [dia(27), dia(28)] };
let theirs = clone(base); theirs.pontoManualDias[0].entrada = '06:58'; theirs.pontoManualDias[0].entrada_origem = 'app'; theirs.pontoManualDias[0].entrada_geo = { lat: 1 };
let mine = clone(base); mine.pontoManualDias[1].saida = '19:04';  // gestor lançou a saída do 28
let r = mesclar(base, mine, theirs, meta);
let d27 = r.doc.pontoManualDias.find(d => d.dia === 27), d28 = r.doc.pontoManualDias.find(d => d.dia === 28);
ok(d27.entrada === '06:58' && d27.entrada_origem === 'app', 'entrada 06:58 do app preservada');
ok(d28.saida === '19:04', 'saída do gestor gravada');
ok(r.historico.length === 0, 'nada sobrescrito → histórico vazio');

console.log('2) gestor TROCA um horário de propósito → vale o dele, o anterior vai pro histórico');
base = clone(theirs); mine = clone(theirs); mine.pontoManualDias[0].entrada = '07:00'; mine.pontoManualDias[0].entrada_origem = 'manual';
r = mesclar(base, mine, theirs, meta);
d27 = r.doc.pontoManualDias.find(d => d.dia === 27);
ok(d27.entrada === '07:00', 'entrada vira 07:00');
ok(r.historico.length === 1 && r.historico[0].de === '06:58' && r.historico[0].para === '07:00' && r.historico[0].por === 'eurides.moura' && r.historico[0].origemAntes === 'app', 'histórico: 06:58 (app) → 07:00 por eurides');
ok(r.doc.pontoHistorico.length === 1, 'pontoHistorico gravado no doc');

console.log('3) gestor APAGA um horário de propósito → apaga, e o histórico guarda');
mine = clone(theirs); mine.pontoManualDias[0].entrada = '';
r = mesclar(clone(theirs), mine, theirs, meta);
ok(r.doc.pontoManualDias.find(d => d.dia === 27).entrada === '' && r.historico[0].de === '06:58' && r.historico[0].para === '', 'apagado com histórico 06:58 → (vazio)');

console.log('4) colaborador ASSINOU no meio; gestor salva a folha inteira (DB.save) com cópia velha → assinatura fica');
base = { id: 'p', mes: 12, ano: 2026, valeTransporte: 100, pontoManualDias: [dia(1)] };
theirs = clone(base); theirs.holeriteAssinatura = { em: 'x', pin: true };
mine = clone(base); mine.valeTransporte = 150; mine.pontoManualDias[0].entrada = '07:00';
r = mesclar(base, mine, theirs, meta);
ok(r.doc.holeriteAssinatura && r.doc.holeriteAssinatura.pin === true, 'holeriteAssinatura preservada');
ok(r.doc.valeTransporte === 150, 'VT novo do gestor gravado');

console.log('5) campos que a TELA não conhece (heReview, ajusteSupervisor, _geo) não somem');
base = { id: 'p', pontoManualDias: [dia(5, { entrada: '07:00', entrada_geo: { lat: 2 }, heReview: { status: 'aprovado' }, ajusteSupervisor: { por: 's' } })] };
theirs = clone(base);
mine = { id: 'p', pontoManualDias: [dia(5, { entrada: '07:00', saida: '19:00' })] };   // tela devolve só os campos dela
r = mesclar(base, mine, theirs, meta);
let d5 = r.doc.pontoManualDias[0];
ok(d5.saida === '19:00' && d5.heReview && d5.heReview.status === 'aprovado' && d5.ajusteSupervisor && d5.entrada_geo, 'saída gravada; heReview, ajusteSupervisor e geo intactos');

console.log('6) dois mexem no MESMO campo → vale o último, o perdedor vai pro histórico');
base = { id: 'p', pontoManualDias: [dia(9, { saida: '19:00' })] };
theirs = clone(base); theirs.pontoManualDias[0].saida = '19:30';   // supervisor ajustou
mine = clone(base); mine.pontoManualDias[0].saida = '18:45';       // gestor, com cópia velha, também
r = mesclar(base, mine, theirs, meta);
ok(r.doc.pontoManualDias[0].saida === '18:45' && r.historico.length === 1 && r.historico[0].de === '19:30', 'gestor vence; 19:30 do supervisor fica no histórico');

console.log('7) dia que o cliente nunca viu: campo vazio da tela NÃO apaga a batida');
base = { id: 'p', pontoManualDias: [] };
theirs = { id: 'p', pontoManualDias: [dia(30, { entrada: '06:58', entrada_origem: 'app' })] };
mine = { id: 'p', pontoManualDias: [dia(30)] };
r = mesclar(base, mine, theirs, meta);
ok(r.doc.pontoManualDias[0].entrada === '06:58' && !r.historico.length, 'entrada 06:58 intacta, sem histórico');

console.log('8) dias que só um lado tem → ficam os dois; histórico anterior preservado');
base = { id: 'p', pontoManualDias: [dia(1)] };
theirs = { id: 'p', pontoManualDias: [dia(1), dia(2, { entrada: '07:00' })], pontoHistorico: [{ dia: 1, campo: 'saida', de: 'a', para: 'b' }] };
mine = { id: 'p', pontoManualDias: [dia(1), dia(3, { entrada: '08:00' })] };
r = mesclar(base, mine, theirs, meta);
ok(r.doc.pontoManualDias.map(d => d.dia).join() === '1,2,3', 'dias 1, 2 e 3');
ok(r.doc.pontoHistorico.length === 1, 'histórico anterior preservado');

console.log('9) campo removido por outro e cliente não mexeu → continua removido');
base = { id: 'p', motivoReabertura: 'x', pontoManualDias: [] };
theirs = { id: 'p', pontoManualDias: [] };
mine = clone(base);
r = mesclar(base, mine, theirs, meta);
ok(!('motivoReabertura' in r.doc), 'não ressuscita o campo');

console.log('10) substituir (restauração de backup) e doc novo');
r = mesclar({}, { id: 'p', a: 1 }, { id: 'p', b: 2 }, { substituir: true });
ok(r.doc.a === 1 && !('b' in r.doc), 'substituir grava mine inteiro');
r = mesclar(null, { id: 'p', a: 1 }, null, meta);
ok(r.doc.a === 1, 'doc novo = mine');

console.log('11) semHistorico (app do colaborador): não escreve pontoHistorico');
base = { id: 'p', pontoManualDias: [dia(4, { entrada: '07:00' })] };
mine = clone(base); mine.pontoManualDias[0].entrada = '07:05';
r = mesclar(base, mine, clone(base), { semHistorico: true });
ok(!('pontoHistorico' in r.doc), 'sem pontoHistorico no doc');

console.log('12) diasAutoritativos (limpar backfill): remove o dia que viu — mas não o que outro mexeu');
base = { id: 'p', pontoManualDias: [dia(26, { entrada: '07:00' }), dia(27, { entrada: '07:00' }), dia(1)] };
theirs = clone(base); theirs.pontoManualDias[1].saida = '19:00';   // dia 27 ganhou saída no meio
mine = { id: 'p', pontoManualDias: [dia(1)] };                       // ferramenta tira 26 e 27
r = mesclar(base, mine, theirs, Object.assign({ diasAutoritativos: true }, meta));
ok(r.doc.pontoManualDias.map(d => d.dia).join() === '27,1', 'dia 26 removido; dia 27 (mexido por outro) fica');
r = mesclar(base, mine, clone(base), meta);
ok(r.doc.pontoManualDias.length === 3, 'sem a opção, ausente = sem opinião (nada removido)');

console.log(f ? `\nFALHOU — ${f} de ${n}` : `\nOK — motor da folha (3 vias): ${n} verificações`);
process.exit(f ? 1 : 0);
