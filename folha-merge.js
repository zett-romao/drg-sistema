/* folha-merge.js — DRG-Kronos · MOTOR ÚNICO de gravação da folha (payrolls). #folha-merge
 * ============================================================================
 * Usado pelo gestor (app.js), pelo supervisor (supervisor.html) e pelo app do
 * colaborador (ponto.html). Mesmo arquivo nos três — não copie a lógica.
 *
 * O PROBLEMA (30/11/2026): `pontoManualDias` é UM array com o mês inteiro, e mais de
 * 40 pontos do sistema regravavam o documento a partir de uma cópia (tela aberta,
 * State, sessão). Quem gravava por último com cópia velha apagava, sem rastro, o que
 * o outro tinha feito — batidas do app sumiam, ajuste do supervisor sumia, assinatura
 * do colaborador sumia. Casos reais: Shayene, Queila, Jefferson, Dayane, Kelvin.
 *
 * A REGRA (mesma da portaria do Flow): mesclagem em 3 vias.
 *   base   = o que ESTE cliente tinha quando começou a mexer
 *   mine   = o que ele quer gravar
 *   theirs = o que está no banco AGORA (lido dentro da transação)
 * Campo a campo (e, em `pontoManualDias`, dia a dia e campo a campo):
 *   • mine mudou em relação à base → vale mine (o cliente decidiu isso);
 *   • mine igual à base, ou campo ausente em mine → vale theirs (o cliente não mexeu:
 *     não tem o direito de desfazer o que outro gravou no meio do caminho).
 *   Campo ausente em mine NUNCA apaga nada ("sem opinião").
 * Horário de ponto (entrada/intIni/intFim/saida) que tinha valor e foi trocado ou
 * apagado → entra em `pontoHistorico` (de → para, quem, quando, origem). Nada some
 * em silêncio: o perdedor vira histórico.
 */
(function (root) {
  'use strict';
  var SLOTS = ['entrada', 'intIni', 'intFim', 'saida'];
  var HIST_MAX = 1500;

  // JSON estável (chaves ordenadas) — o Firestore devolve as chaves em qualquer ordem.
  function estavel(v) {
    if (v === undefined) return 'u';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(estavel).join(',') + ']';
    if (typeof v.toMillis === 'function') return 'T' + v.toMillis();   // Timestamp do Firestore
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
      .map(function (k) { return JSON.stringify(k) + ':' + estavel(v[k]); }).join(',') + '}';
  }
  function igual(a, b) { return estavel(a) === estavel(b); }
  function tem(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined; }

  // Um valor por campo, pela regra das 3 vias.
  function vazio(v) { return v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length); }
  function campo(k, b, m, t) {
    // Vazio num campo que o cliente NUNCA viu preenchido não é "apagar": é tela em branco.
    if (tem(m, k) && !tem(b, k) && vazio(m[k]) && tem(t, k)) return { v: t[k], de: 'theirs' };
    if (tem(m, k) && !(tem(b, k) && igual(m[k], b[k]))) return { v: m[k], de: 'mine' };
    // Cliente não mexeu (ou não opinou) → vale o banco. Se o banco não tem mais, foi
    // removido por outro: NÃO ressuscita.
    if (tem(t, k)) return { v: t[k], de: 'theirs' };
    return null;
  }
  function mesclarObj(b, m, t, pular) {
    var out = {}, ks = {};
    [t, m].forEach(function (o) { if (o) Object.keys(o).forEach(function (k) { ks[k] = 1; }); });
    Object.keys(ks).forEach(function (k) {
      if (pular && pular[k]) return;
      var r = campo(k, b, m, t);
      if (r) out[k] = r.v;
    });
    return out;
  }
  function porDia(arr) {
    var mp = {};
    (Array.isArray(arr) ? arr : []).forEach(function (d) { if (d && d.dia != null) mp[String(d.dia)] = d; });
    return mp;
  }

  /**
   * mesclar(base, mine, theirs, meta) → { doc, historico }
   *   meta: { por, origem, em, semHistorico, substituir }
   *   substituir=true → grava mine inteiro (restauração de backup): sem mesclagem.
   */
  function mesclar(base, mine, theirs, meta) {
    meta = meta || {};
    if (meta.substituir || !theirs) return { doc: mine, historico: [] };
    var b = base || {}, m = mine || {}, t = theirs || {};
    var doc = mesclarObj(b, m, t, { pontoManualDias: 1, pontoHistorico: 1 });
    var historico = [];
    var em = meta.em || new Date().toISOString();

    if (tem(m, 'pontoManualDias') || tem(t, 'pontoManualDias')) {
      var bD = porDia(b.pontoManualDias), mD = porDia(m.pontoManualDias), tD = porDia(t.pontoManualDias);
      var ordem = [];
      var visto = {};
      (Array.isArray(t.pontoManualDias) ? t.pontoManualDias : []).concat(Array.isArray(m.pontoManualDias) ? m.pontoManualDias : [])
        .forEach(function (d) { if (d && d.dia != null && !visto[String(d.dia)]) { visto[String(d.dia)] = 1; ordem.push(String(d.dia)); } });
      // diasAutoritativos: o cliente lista TODOS os dias que devem existir (ferramentas
      // que removem dias de propósito: limpar backfill, migração de competência). Dia que
      // ele viu (base) e tirou some — MAS só se ninguém mexeu nele no meio do caminho.
      if (meta.diasAutoritativos) {
        ordem = ordem.filter(function (k) { return mD[k] || !bD[k] || !igual(tD[k], bD[k]); });
      }
      doc.pontoManualDias = ordem.map(function (k) {
        var td = tD[k], md = mD[k], bd = bD[k];
        if (!md) return td;
        if (!td) return md;
        var r = mesclarObj(bd || {}, md, td);
        SLOTS.forEach(function (s) {
          var antes = td[s] || '', depois = r[s] || '';
          if (antes && antes !== depois) {
            historico.push({ dia: td.dia, campo: s, de: antes, para: depois, origemAntes: td[s + '_origem'] || '',
                             em: em, por: meta.por || '', origem: meta.origem || '' });
          }
        });
        return r;
      });
    }
    var histAnt = Array.isArray(t.pontoHistorico) ? t.pontoHistorico : [];
    if (historico.length && !meta.semHistorico) {
      doc.pontoHistorico = histAnt.concat(historico).slice(-HIST_MAX);
    } else if (histAnt.length) {
      doc.pontoHistorico = histAnt;
    }
    return { doc: doc, historico: historico };
  }

  var api = { mesclar: mesclar, igual: igual, SLOTS: SLOTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FolhaMerge = api;
})(typeof window !== 'undefined' ? window : globalThis);
