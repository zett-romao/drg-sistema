/* ============================================================================
 * DRG-Kronos Contábil — a tela (F0). O servidor é o repo privado drg-kronos-contabil
 * (ARQUITETURA.md lá). Decisão do dono, 02/12/2026: "vamos construir tudo que ela quer
 * dentro do próprio Kronos" — o escritório contábil é o tenant; cada cliente é uma empresa.
 *
 * 🔒 Só aparece no menu quando há servidor configurado (KC_API_URL ou localStorage.kc_api)
 *    E a pessoa tem acesso (/api/eu responde 200). Sem isso, nada muda no Kronos.
 * 🔒 Login = o ID token do Firebase que o Kronos já tem; o servidor tira o escritório do token.
 * 🔒 Botão nunca é mudo: tudo passa por drgSubmit (drg-ui.js) com a mensagem real do servidor.
 * ========================================================================== */
(function () {
  'use strict';
  const KC_API_URL = 'https://api-contabil.drsystems.dev.br';   // AWS Lightsail SP 54.21.3.211 (03/12/2026); reserva: https://54-21-3-211.sslip.io
  const VERSAO_TELA = '0.21.0';
  const api = () => { try { return (localStorage.getItem('kc_api') || KC_API_URL || '').replace(/\/+$/, ''); } catch (_) { return KC_API_URL; } };

  const K = { eu: null, empresas: [], acessos: [], aba: 'empresas', inativas: false, checadoPara: null };
  /* 🔒 o app.js declara `const Auth` / `const State` no topo do script: isso NÃO vira window.Auth / window.State.
     Ler por window.* dava sempre vazio → o item "Contábil (escritório)" nunca aparecia em produção (04/12/2026). */
  const gAuth = () => (typeof Auth !== 'undefined' ? Auth : window.Auth) || null;
  const gState = () => (typeof State !== 'undefined' ? State : window.State) || null;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtCnpj = (c) => { c = String(c || ''); return c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c; };

  async function req(metodo, caminho, corpo) {
    const base = api();
    if (!base) throw new Error('Servidor do Kronos Contábil não configurado.');
    const fu = window.firebase && firebase.auth && firebase.auth().currentUser;
    if (!fu || fu.isAnonymous) throw new Error('Sessão segura indisponível — saia e entre de novo.');
    const h = { Authorization: 'Bearer ' + (await fu.getIdToken()) };
    if (corpo !== undefined) h['Content-Type'] = 'application/json';
    let r;
    try { r = await fetch(base + '/contabil/api' + caminho, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) }); }
    catch (e) { throw new Error('Sem conexão com o servidor do Kronos Contábil (' + e.message + ').'); }
    let j = null; try { j = await r.json(); } catch (_) {}
    if (!r.ok) throw new Error((j && j.erro) || ('Erro ' + r.status + ' no servidor do Kronos Contábil.'));
    if (j && typeof j.mensagem === 'string') j.mensagem = j.mensagem.replace(/^✓\s*/, '');   // o drgMsg já põe o ✓
    return j || {};
  }

  /* ── menu e seção (injetados: o index.html só carrega este arquivo) ── */
  function montar() {
    if (document.getElementById('section-kcontabil')) return;
    const ref = document.getElementById('nav-contabilidade-li');
    const secRef = document.getElementById('section-contabilidade');
    if (!ref || !secRef) return;
    const li = document.createElement('li');
    li.id = 'nav-kcontabil-li'; li.style.display = 'none';
    li.innerHTML = '<a class="nav-link" id="nav-kcontabil" onclick="showSection(\'kcontabil\')"><i class="fa-solid fa-scale-balanced"></i><span>Contábil (escritório)</span></a>';
    ref.parentNode.insertBefore(li, ref.nextSibling);
    const sec = document.createElement('section');
    sec.id = 'section-kcontabil'; sec.className = 'section';
    sec.innerHTML = `
      <div class="page-header"><div><h2>Kronos Contábil</h2><p>Escritório → empresas-clientes · honorários, financeiro, cobrança, NFS-e, operacional, contábil e fiscal (F1–F5) · tela ${VERSAO_TELA}</p></div></div>
      <div class="kc-abas" id="kc-abas"></div>
      <div id="kc-corpo"></div>
      <div class="modal-overlay hidden" id="kc-modal" onclick="if(event.target===this)KCont.fechar()">
        <div class="modal-dialog" style="max-width:640px">
          <div class="modal-header"><h3 id="kc-modal-titulo"></h3>
            <button class="modal-close" aria-label="Fechar" onclick="KCont.fechar()"><i class="fa-solid fa-xmark"></i></button></div>
          <div class="modal-body" id="kc-modal-corpo"></div>
        </div>
      </div>`;
    secRef.parentNode.insertBefore(sec, secRef.nextSibling);
    const st = document.createElement('style');
    st.textContent = `
      .kc-abas{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin:0 0 14px}
      .kc-abas .btn{width:100%;min-height:40px}
      .kc-acoes{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-top:14px}
      .kc-acoes .btn{width:100%;min-height:40px}
      .kc-linha-btns{display:flex;gap:6px;flex-wrap:wrap}
      .kc-badge{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;background:#E8EEF8;color:#1a3a6b}
      .kc-badge.off{background:#F3E5E5;color:#8B1E1E}
      .kc-vazio{padding:28px;text-align:center;color:var(--text-muted)}
      .kc-msg{margin-top:10px;font-size:14px;font-weight:600}
      .kc-sub{margin:18px 0 8px;padding-top:12px;border-top:1px solid var(--border,#ddd);font-size:15px}
      .kc-ajuda{font-size:13px;color:var(--text-muted);margin:0 0 10px}
      .kc-aviso{background:#FFF8E1;color:#7A4F00;border-left:4px solid #F9A825;padding:8px 10px;border-radius:6px;margin:0 0 8px;font-size:13px;font-weight:600}
      .kc-check{display:flex;gap:8px;align-items:center;font-weight:400;margin:4px 0}
      .kc-pend{color:#B26A00;font-weight:600;font-size:12px}
      .kc-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
      .kc-kpi{padding:14px;display:flex;flex-direction:column;gap:4px;margin:0}
      .kc-kpi b{font-size:20px}
      .kc-kpi small{color:var(--text-muted)}
      .kc-copia{display:grid;grid-template-columns:1fr auto;gap:6px}
      .kc-copia input{font-family:monospace;font-size:12px;min-height:40px}
      .kc-conta{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--border,#eee)}
      .kc-conta.off{opacity:.55}
      .kc-cob{font-size:12px;font-weight:600}
      .kc-etapa{border:1px solid var(--border,#e3e3e3);border-radius:8px;padding:10px;margin-bottom:10px}
      .kc-previa{margin:0 0 10px 18px;font-size:13px}
      .kc-filtros{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end;margin-bottom:10px}
      .kc-filtros label{display:flex;flex-direction:column;gap:4px;font-size:13px}
      .kc-filtros input,.kc-filtros select,.kc-filtros .btn{min-height:40px}
      .kc-areas{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px}
      .kc-emps{max-height:220px;overflow:auto;border:1px solid var(--border,#ddd);border-radius:8px;padding:8px}
      .kc-emps label{display:flex;gap:8px;align-items:center;padding:4px 0;font-weight:400}
      button:active{transform:scale(.98);filter:brightness(.92)}
      @media (max-width:600px){ .kc-tabela td,.kc-tabela th{font-size:13px;padding:8px 6px} }`;
    document.head.appendChild(st);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('kc-modal').classList.contains('hidden')) KCont.fechar(); });
  }

  /* Confere uma vez por usuário logado se o Contábil está disponível para ele. */
  async function checar() {
    const u = gAuth() && gAuth().currentUser;
    const chave = u ? (u.id || u.username || '') + '|' + api() : null;
    if (!chave || chave === K.checadoPara) return;
    K.checadoPara = chave;
    const li = document.getElementById('nav-kcontabil-li');
    if (!api() || !li) { if (li) li.style.display = 'none'; return; }
    try { K.eu = await req('GET', '/eu'); li.style.display = (K.eu.responsavel || K.eu.acesso) ? '' : 'none'; }   // 🔒 /eu responde a todo logado; o item só aparece para quem TEM acesso (achado no teste de tela)
    catch (e) {
      K.eu = null; li.style.display = 'none';   // sem acesso = o item não aparece (o motivo aparece se abrir direto)
      /* 🔒 login do Firebase ainda carregando / rede caiu → tenta de novo no próximo ciclo (3s). Antes marcava como checado e o item
         sumia PARA SEMPRE na sessão — o dono não achou "Contábil (escritório)" no menu (04/12/2026). Só "sem acesso" (403) fica escondido. */
      if (/Sessão segura|Sem conexão|Sessão inválida|Entre no Kronos|Erro 5\d\d/.test(String(e && e.message))) K.checadoPara = null;
    }
  }

  /* ── telas ── */
  function abas() {
    const lst = [['empresas', 'fa-building', 'Empresas']];
    const ar = (K.eu && K.eu.acesso && K.eu.acesso.areas) || {};
    if (ar.honorarios) lst.push(['honorarios', 'fa-file-invoice-dollar', 'Honorários']);
    if (ar.financeiro) lst.push(['financeiro', 'fa-sack-dollar', 'Financeiro']);
    if (ar.operacional) lst.push(['operacional', 'fa-list-check', 'Operacional']);
    if (ar.contabil) lst.push(['contabil', 'fa-scale-balanced', 'Contábil']);
    if (ar.fiscal) lst.push(['fiscal', 'fa-receipt', 'Fiscal']);
    if (K.eu && K.eu.responsavel) lst.push(['acessos', 'fa-user-lock', 'Acessos'], ['auditoria', 'fa-link', 'Auditoria']);
    document.getElementById('kc-abas').innerHTML = lst.map(([k, i, t]) =>
      `<button type="button" class="btn ${K.aba === k ? 'btn-primary' : 'btn-outline'}" onclick="KCont.aba('${k}')"><i class="fa-solid ${i}"></i> ${t}</button>`).join('');
  }
  function corpo(html) { document.getElementById('kc-corpo').innerHTML = html; }
  /* 🔒 resposta que chega DEPOIS de a pessoa trocar de aba não pinta por cima da aba nova (achado no teste de tela) */
  const naAba = (a) => K.aba === a && !!document.getElementById('kc-corpo');
  const erroCard = (m) => `<div class="card" style="padding:18px;border-left:4px solid #C62828"><b style="color:#C62828">⚠ ${esc(m)}</b></div>`;

  async function abrir() {
    montar();
    const t = document.getElementById('topbar-title'); if (t) t.textContent = 'Kronos Contábil';
    if (window.scrollTo) window.scrollTo(0, 0);
    corpo('<div class="kc-vazio">⏳ Carregando… aguarde</div>');
    try { K.eu = await req('GET', '/eu'); } catch (e) { abas(); return corpo(erroCard(e.message)); }
    const ar = (K.eu.acesso && K.eu.acesso.areas) || {};
    if ((K.aba === 'acessos' || K.aba === 'auditoria') && !K.eu.responsavel) K.aba = 'empresas';
    if ((K.aba === 'honorarios' && !ar.honorarios) || (K.aba === 'financeiro' && !ar.financeiro) || (K.aba === 'operacional' && !ar.operacional) || (K.aba === 'contabil' && !ar.contabil) || (K.aba === 'fiscal' && !ar.fiscal)) K.aba = 'empresas';
    abas();
    if (K.aba === 'empresas') return telaEmpresas();
    if (K.aba === 'honorarios') return telaHonorarios();
    if (K.aba === 'financeiro') return telaFinanceiro();
    if (K.aba === 'operacional') return telaOperacional();
    if (K.aba === 'contabil') return telaContabil();
    if (K.aba === 'fiscal') return telaFiscal();
    if (K.aba === 'acessos') return telaAcessos();
    return telaAuditoria();
  }

  async function telaEmpresas() {
    if (!naAba('empresas')) return;
    if (K.empVista === 'enq') return telaEnquadramento();
    try { K.empresas = (await req('GET', '/empresas' + (K.inativas ? '?inativas=1' : ''))).empresas || []; }
    catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('empresas')) return;
    const resp = K.eu.responsavel;
    const temOp = !!(((K.eu.acesso || {}).areas || {}).operacional);
    const linhas = K.empresas.map((e) => `<tr>
        <td><b>${esc(e.razaoSocial)}</b>${e.nomeFantasia ? `<br><small>${esc(e.nomeFantasia)}</small>` : ''}</td>
        <td style="white-space:nowrap">${esc(fmtCnpj(e.cnpj))}</td>
        <td>${esc((K.eu.regimes || {})[e.regime] || e.regime)}</td>
        <td style="white-space:nowrap">${e.sped ? ['ecd', 'ecf'].map((k) => `<span class="kc-badge ${e.sped[k].entrega ? '' : 'off'}" title="${esc(e.sped[k].motivo)}">${k.toUpperCase()} ${e.sped[k].entrega ? '✓' : '—'}</span>`).join(' ') : ''}</td>
        <td>${esc(e.uf || '')}</td>
        <td>${e.ativa ? '<span class="kc-badge">ativa</span>' : '<span class="kc-badge off">desativada</span>'}
          <span class="kc-badge" title="${esc((K.eu.modos || {})[e.modoContabil] || '')}">${{ interna: 'contab. interna', externa: 'contab. externa', ambas: 'interna + externa' }[e.modoContabil] || 'contab. interna'}</span>
          ${(e.pendencias || []).length ? `<br><a href="#" class="kc-pend" onclick="event.preventDefault();KCont.editar(${e.id},'kc-rt-nome')" title="${esc(e.pendencias.join('\n'))}">⚠ ${e.pendencias.length} pendência(s)</a>` : ''}</td>
        ${resp || temOp ? `<td><div class="kc-linha-btns">
          ${temOp ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.obrigacoesEmpresa(${e.id})"><i class="fa-solid fa-calendar-check"></i> Obrigações</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="KCont.portalEmpresa(${e.id})"><i class="fa-solid fa-door-open"></i> Portal e docs</button>` : ''}
          ${resp ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.editar(${e.id})"><i class="fa-solid fa-pen"></i> Editar</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="KCont.ativar(this,${e.id},${!e.ativa})">${e.ativa ? '<i class="fa-solid fa-box-archive"></i> Desativar' : '<i class="fa-solid fa-rotate-left"></i> Reativar'}</button>` : ''}
        </div></td>` : ''}</tr>`).join('');
    corpo(`<div class="card" style="padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <b>${K.empresas.length} empresa(s)</b>
        <button type="button" class="btn btn-outline btn-sm" onclick="KCont.empVista('enq')"><i class="fa-solid fa-compass"></i> Enquadramento ECD/ECF</button>
        <label style="font-weight:400"><input type="checkbox" ${K.inativas ? 'checked' : ''} onchange="KCont.inativas(this.checked)"> mostrar desativadas</label>
      </div>
      ${K.empresas.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Razão social</th><th>CNPJ</th><th>Regime</th><th>SPED</th><th>UF</th><th>Situação</th>${resp || temOp ? '<th></th>' : ''}</tr></thead><tbody>${linhas}</tbody></table></div>`
        : `<div class="kc-vazio">Nenhuma empresa ${resp ? 'cadastrada ainda.' : 'liberada para você.'}</div>`}
      ${resp ? '<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.editar(0)"><i class="fa-solid fa-plus"></i> Nova empresa</button><button type="button" class="btn btn-outline" onclick="KCont.importar()"><i class="fa-solid fa-file-csv"></i> Importar planilha</button></div>' : ''}
    </div>`);
  }

  function modal(titulo, html) {
    document.getElementById('kc-modal-titulo').innerHTML = titulo;
    document.getElementById('kc-modal-corpo').innerHTML = html;
    document.getElementById('kc-modal').classList.remove('hidden');
  }
  function fechar() { document.getElementById('kc-modal').classList.add('hidden'); }
  /* 🔒 recarregar o modal DEPOIS de um tempo só se ele ainda estiver aberto — senão "Fechar" reabria sozinho (achado no teste de tela) */
  /* 🔒 …e só se ainda for O MESMO modal: salvar a régua e abrir logo a NFS-e fazia a régua pintar POR CIMA da NFS-e (achado no teste de tela, F2) */
  const seAberto = (fn) => {
    const titulo = (document.getElementById('kc-modal-titulo') || {}).innerHTML;
    return () => { const m = document.getElementById('kc-modal'); if (m && !m.classList.contains('hidden') && document.getElementById('kc-modal-titulo').innerHTML === titulo) fn(); };
  };

  function editar(id, focar) {
    const e = K.empresas.find((x) => x.id === id) || {};
    if (!id) K.consultaNova = null;   // consulta da Receita de um cadastro novo anterior não vale para este
    const v = (k) => esc(e[k] || '');
    const rt = e.responsavelTecnico || {}, ce = e.contadorExterno || {};
    const modo = e.modoContabil || 'interna';
    const modos = Object.entries(K.eu.modos || {}).map(([k, t]) => `<option value="${k}" ${modo === k ? 'selected' : ''}>${esc(t)}</option>`).join('');
    const pend = (e.pendencias || []).map((p) => `<div class="kc-aviso">⚠ ${esc(p)}</div>`).join('');
    const regimes = Object.entries(K.eu.regimes || {}).map(([k, t]) => `<option value="${k}" ${e.regime === k ? 'selected' : ''}>${esc(t)}</option>`).join('');
    modal(id ? '<i class="fa-solid fa-pen"></i> Editar empresa' : '<i class="fa-solid fa-plus"></i> Nova empresa', `
      <div class="form-row">
        <div class="form-group"><label>CNPJ <span class="required">*</span></label><input id="kc-cnpj" value="${esc(fmtCnpj(e.cnpj))}" placeholder="00.000.000/0000-00 ou alfanumérico" autocomplete="off"></div>
        <div class="form-group"><label>Regime tributário <span class="required">*</span></label><select id="kc-regime"><option value="">— escolha —</option>${regimes}</select></div>
      </div>
      ${K.eu.responsavel ? `<div class="kc-acoes" style="margin-top:0"><button type="button" class="btn btn-outline" id="kc-buscar" onclick="KCont.buscarReceita(this,${id || 0})"><i class="fa-solid fa-magnifying-glass"></i> Buscar na Receita (completa o que estiver vazio)</button></div>` : ''}
      <div id="kc-receita-msg" class="form-msg kc-msg"></div>
      <div id="kc-receita">${caixaReceita(e.consultaReceita, e.regime)}</div>
      <div class="form-group"><label>Razão social <span class="required">*</span></label><input id="kc-razao" value="${v('razaoSocial')}"></div>
      <div class="form-group"><label>Nome fantasia</label><input id="kc-fantasia" value="${v('nomeFantasia')}"></div>
      <div class="form-row">
        <div class="form-group"><label>Inscrição estadual</label><input id="kc-ie" value="${v('inscricaoEstadual')}"></div>
        <div class="form-group"><label>Inscrição municipal</label><input id="kc-im" value="${v('inscricaoMunicipal')}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>CNAE principal</label><input id="kc-cnae" value="${v('cnaePrincipal')}"></div>
        <div class="form-group"><label>UF</label><input id="kc-uf" maxlength="2" value="${v('uf')}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Natureza jurídica (código)</label><input id="kc-natj" maxlength="5" inputmode="numeric" value="${esc(e.naturezaJuridica ? e.naturezaJuridica.slice(0, 3) + '-' + e.naturezaJuridica.slice(3) : '')}" placeholder="ex.: 206-2 Ltda · 308-5 condomínio"></div>
        <div class="form-group"><label>Natureza jurídica</label><input id="kc-natj-nome" value="${v('naturezaJuridicaNome')}" placeholder="vem da Receita"></div>
      </div>
      <div class="form-group"><label>Endereço (rua, número)</label><input id="kc-end" value="${v('endereco')}" placeholder="exigido para boleto registrado"></div>
      <div class="form-row">
        <div class="form-group"><label>Bairro</label><input id="kc-bairro" value="${v('bairro')}"></div>
        <div class="form-group"><label>CEP</label><input id="kc-cep" value="${v('cep')}" inputmode="numeric" maxlength="9"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Município</label><input id="kc-mun" value="${v('municipio')}"></div>
        <div class="form-group"><label>Código IBGE</label><input id="kc-ibge" maxlength="7" value="${v('codMunicipioIbge')}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>E-mail</label><input id="kc-email" type="email" value="${v('email')}"></div>
        <div class="form-group"><label>Telefone</label><input id="kc-tel" value="${v('telefone')}"></div>
      </div>
      <div class="form-group"><label>Responsável no cliente</label><input id="kc-resp" value="${v('responsavel')}"></div>
      <div class="form-group"><label>Observações</label><textarea id="kc-obs" rows="2">${v('observacoes')}</textarea></div>
      <h4 class="kc-sub">⚖️ Contabilidade</h4>
      ${pend}
      ${e.sped ? caixaSped(e.sped) : ''}
      <div class="form-group"><label>Quem faz a contabilidade</label><select id="kc-modo" onchange="KCont.modoMudou()">${modos}</select></div>
      <label class="kc-check"><input type="checkbox" id="kc-anjo" ${e.investidorAnjo ? 'checked' : ''}> Simples com aporte de investidor-anjo (passa a ter ECD)</label>
      <label class="kc-check"><input type="checkbox" id="kc-lcaixa" ${e.livroCaixa ? 'checked' : ''}> Lucro Presumido que optou pelo livro caixa (fica sem ECD)</label>
      <label class="kc-check"><input type="checkbox" id="kc-distrib" ${e.distribuiLucroAcima ? 'checked' : ''}> …e distribuiu lucro isento acima da base presumida menos os tributos (volta a ter ECD — IN 2.003, art. 3º §3º)</label>
      <label class="kc-check"><input type="checkbox" id="kc-obrecd" ${e.obrigadaEcd ? 'checked' : ''}> Imune/isenta com receitas, doações e subvenções de R$ 4,8 mi ou mais no ano (obrigada à ECD)</label>
      <label class="kc-check"><input type="checkbox" id="kc-inativa" ${e.inativa ? 'checked' : ''}> Inativa o ano inteiro — sem nenhuma atividade, nem aplicação financeira (dispensa ECD e ECF)</label>
      <label class="kc-check"><input type="checkbox" id="kc-emp" ${e.temEmpregados ? 'checked' : ''}> Tem empregados (eSocial, FGTS, DCTFWeb)</label>
      <label class="kc-check"><input type="checkbox" id="kc-icms" ${e.contribuinteIcms ? 'checked' : ''}> Contribuinte do ICMS (fora do Simples: guia e EFD ICMS/IPI)</label>
      <label class="kc-check"><input type="checkbox" id="kc-iss" ${e.prestaServicoIss ? 'checked' : ''}> Presta serviço com ISS próprio (fora do Simples: guia municipal)</label>
      <p class="kc-ajuda">O Kronos faz tudo sozinho. O contador só é exigido nos atos que a lei reserva a ele: escrituração e balanço/DRE (CC arts. 1.182 e 1.184), ECD e ECF conforme o regime (IN RFB 2.003 e 2.004/2021) e a DECORE (Res. CFC 1.777/2025). O MEI é dispensado. O responsável técnico pode ser o próprio contador externo.</p>
      <div class="form-row">
        <div class="form-group"><label>Responsável técnico (contador)</label><input id="kc-rt-nome" value="${esc(rt.nome || '')}" placeholder="nome"></div>
        <div class="form-group"><label>CRC</label><input id="kc-rt-crc" value="${esc(rt.crc || '')}" placeholder="1SP123456/O-5"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>CPF do RT</label><input id="kc-rt-cpf" value="${esc(rt.cpf || '')}"></div>
        <div class="form-group"><label>E-mail do RT</label><input id="kc-rt-email" type="email" value="${esc(rt.email || '')}"></div>
      </div>
      <label class="kc-check"><input type="checkbox" id="kc-rt-cert" ${rt.temCertificado ? 'checked' : ''}> O RT tem certificado digital (e-CPF) — necessário para ECD e ECF</label>
      <label class="kc-check"><input type="checkbox" id="kc-rt-ext" ${rt.externo ? 'checked' : ''}> O RT é do escritório externo</label>
      <div id="kc-externo" style="${modo === 'interna' ? 'display:none' : ''}">
        <div class="form-row">
          <div class="form-group"><label>Escritório contábil externo</label><input id="kc-ce-nome" value="${esc(ce.escritorio || '')}"></div>
          <div class="form-group"><label>E-mail que recebe as exportações</label><input id="kc-ce-email" type="email" value="${esc(ce.email || '')}"></div>
        </div>
        <div class="form-group"><label>Telefone do escritório</label><input id="kc-ce-tel" value="${esc(ce.telefone || '')}"></div>
      </div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" id="kc-salvar" onclick="KCont.salvar(this,${id || 0})"><i class="fa-solid fa-floppy-disk"></i> Salvar</button>
      </div>`);
    setTimeout(() => {
      const c = document.getElementById(focar || 'kc-cnpj');
      const jaDigitando = document.activeElement && document.getElementById('kc-modal').contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
      if (c && (focar || !jaDigitando)) { c.scrollIntoView({ block: 'center' }); c.focus(); }   // não rouba o foco de quem já começou a digitar
    }, 50);
  }
  function modoMudou() {
    const m = (document.getElementById('kc-modo') || {}).value;
    const b = document.getElementById('kc-externo'); if (b) b.style.display = m === 'interna' ? 'none' : '';
  }

  /* 🧭 0.20.0 — enquadramento (quem entrega ECD/ECF) e consulta do CNPJ na Receita (BrasilAPI) */
  const SIT_SPED = { obrigada: ['#1E7B34', '✓ entrega'], dispensada: ['#5F6368', '— dispensada'], nao_se_aplica: ['#5F6368', '— não se aplica'] };
  function caixaSped(s) {
    const lin = (nome, x) => `<div style="margin:4px 0"><b>${nome}:</b> <span style="color:${SIT_SPED[x.situacao][0]};font-weight:700">${SIT_SPED[x.situacao][1]}</span> — ${esc(x.motivo)} <small style="color:#5F6368">(${esc(x.base)})</small></div>`;
    return `<div class="kc-aviso" style="background:#F1F5FB;border-color:#C9D6EA;color:#1F2937">${lin('ECD', s.ecd)}${lin('ECF', s.ecf)}
      <small>Decidido pelo regime, pela natureza jurídica e pelas marcações abaixo (IN RFB 2.003 e 2.004/2021). Prazos: ECD último dia útil de junho; ECF último dia útil de julho.</small></div>`;
  }
  function caixaReceita(c, regime) {
    if (!c || !c.em) return '';
    const reg = (K.eu.regimes || {});
    const d = (x) => (x ? String(x).slice(0, 10).split('-').reverse().join('/') : '');
    const sug = c.regimeSugerido && c.regimeSugerido !== regime ? `<br>👉 Regime sugerido pela Receita: <b>${esc(reg[c.regimeSugerido] || c.regimeSugerido)}</b>${c.regimeSugerido === 'presumido' || c.regimeSugerido === 'real' ? ' (pela última ECF entregue — confirme se não mudou)' : ''}` : '';
    return `<div class="kc-aviso" style="background:#F6FAF4;border-color:#CFE3C6;color:#1F2937">🔎 <b>Receita</b> (consulta de ${d(c.em)}): ${esc(c.situacao || '—')}${c.situacao && c.situacao.toUpperCase() !== 'ATIVA' ? ' ⚠' : ''}
      · ${c.mei ? 'MEI (SIMEI)' : c.simples ? `optante do Simples desde ${d(c.dataOpcaoSimples)}` : `não optante do Simples${c.dataExclusaoSimples ? ` (excluída em ${d(c.dataExclusaoSimples)})` : ''}`}
      ${c.naturezaJuridica ? ` · natureza ${esc(c.naturezaJuridica.slice(0, 3) + '-' + c.naturezaJuridica.slice(3))} ${esc(c.naturezaJuridicaNome || '')}` : ''}
      ${c.ultimaEcf ? ` · última ECF entregue (${c.ultimaEcf.ano}): ${esc(c.ultimaEcf.forma)}` : ''}${sug}</div>`;
  }
  async function buscarReceita(btn, id) {
    const put = (campo, valor) => { const el = document.getElementById(campo); if (el && valor && !String(el.value || '').trim()) { el.value = valor; return 1; } return 0; };
    try {
      await drgSubmit(btn, async () => {
        let c, msg, n = 0;
        if (id) {
          const r = await req('POST', `/empresas/${id}/receita`);
          c = r.consulta; msg = r.mensagem;
          const i = K.empresas.findIndex((x) => x.id === id); if (i >= 0) K.empresas[i] = r.empresa;
        } else {
          const cnpj = (document.getElementById('kc-cnpj') || {}).value || '';
          if (!cnpj.trim()) throw new Error('Digite o CNPJ primeiro.');
          c = (await req('GET', `/cnpj/${encodeURIComponent(cnpj.trim())}`)).consulta;
          K.consultaNova = c;
        }
        // completa na tela só o que está VAZIO (o que você digitou fica)
        n += put('kc-razao', c.razaoSocial) + put('kc-fantasia', c.nomeFantasia) + put('kc-cnae', c.cnaePrincipal) + put('kc-uf', c.uf) + put('kc-end', c.endereco)
          + put('kc-bairro', c.bairro) + put('kc-cep', c.cep) + put('kc-mun', c.municipio) + put('kc-ibge', c.codMunicipioIbge) + put('kc-email', c.email) + put('kc-tel', c.telefone)
          + put('kc-natj', c.naturezaJuridica ? c.naturezaJuridica.slice(0, 3) + '-' + c.naturezaJuridica.slice(3) : '') + put('kc-natj-nome', c.naturezaJuridicaNome);
        const sel = document.getElementById('kc-regime');
        if (sel && !sel.value && c.regimeSugerido) { sel.value = c.regimeSugerido; n++; }
        const box = document.getElementById('kc-receita'); if (box) box.innerHTML = caixaReceita(c, sel ? sel.value : '');
        return msg || `✓ Encontrado na Receita: ${c.razaoSocial} — ${c.situacao}. ${n ? `Completei ${n} campo(s) vazio(s); confira e salve.` : 'Nada vazio para completar.'}`;
      }, { msg: 'kc-receita-msg', texto: '⏳ Consultando a Receita... aguarde' });
    } catch (_) { /* a mensagem real já está na tela */ }
  }

  /* relatório: quem entrega ECD/ECF em todas as empresas, o que mudou na 0.20.0 e as divergências com a Receita */
  async function telaEnquadramento() {
    if (!naAba('empresas')) return;
    corpo('<div class="kc-vazio">⏳ Carregando… aguarde</div>');
    let r; try { r = await req('GET', '/enquadramento'); } catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('empresas') || K.empVista !== 'enq') return;
    const resp = K.eu.responsavel, reg = K.eu.regimes || {};
    const cel = (x) => `<span style="color:${SIT_SPED[x.situacao][0]};font-weight:700">${SIT_SPED[x.situacao][1]}</span><br><small>${esc(x.motivo)}</small>`;
    const ecd = r.empresas.filter((e) => e.ecd.entrega).length, ecf = r.empresas.filter((e) => e.ecf.entrega).length;
    const mud = r.empresas.filter((e) => e.mudou.length).length, div = r.empresas.filter((e) => e.divergencias.length).length;
    const lin = r.empresas.map((e) => `<tr>
        <td>${resp ? `<a href="#" onclick="event.preventDefault();KCont.editar(${e.id},'kc-cnpj')"><b>${esc(e.razaoSocial)}</b></a>` : `<b>${esc(e.razaoSocial)}</b>`}<br><small>${esc(fmtCnpj(e.cnpj))} · ${esc(reg[e.regime] || e.regime)}</small></td>
        <td>${cel(e.ecd)}</td><td>${cel(e.ecf)}</td>
        <td>${e.mudou.map((t) => `<div style="color:#8A4B00">🔄 ${esc(t)}</div>`).join('')}
          ${e.divergencias.map((t) => resp ? `<div><a href="#" style="color:#B3261E" onclick="event.preventDefault();KCont.editar(${e.id},'kc-regime')">⚠ ${esc(t)}</a></div>` : `<div style="color:#B3261E">⚠ ${esc(t)}</div>`).join('')}
          ${!e.consulta ? '<small style="color:#5F6368">ainda não consultada na Receita</small>' : ''}</td></tr>`).join('');
    corpo(`<div class="card" style="padding:16px">
      <div class="kc-acoes" style="margin-top:0"><button type="button" class="btn btn-outline" onclick="KCont.empVista('')"><i class="fa-solid fa-arrow-left"></i> Voltar às empresas</button>
        ${resp ? `<button type="button" class="btn btn-primary" onclick="KCont.consultarTodas(this,${r.empresas.length})"><i class="fa-solid fa-magnifying-glass"></i> Consultar todas na Receita</button>` : ''}</div>
      <h3 style="margin:14px 0 6px">🧭 Enquadramento no SPED — quem entrega ECD e ECF</h3>
      <p class="kc-ajuda">Decidido automaticamente pelo regime, pela natureza jurídica do CNPJ e pelas marcações do cadastro (IN RFB 2.003/2021 art. 3º; IN RFB 2.004/2021 art. 1º; condomínio: Perguntas e Respostas PJ da Receita).
        A consulta à Receita <b>completa só campos vazios e nunca troca o regime</b>: diferença vira alerta para você decidir.</p>
      <div class="kc-kpis">${[['Entregam ECD', ecd], ['Entregam ECF', ecf], ['Mudaram com a revisão da base legal', mud, mud ? '#8A4B00' : ''], ['Divergência com a Receita', div, div ? '#B3261E' : '']]
        .map(([t, n, cor]) => `<div class="card kc-kpi"><small>${t}</small><b style="${cor ? 'color:' + cor : ''}">${n}</b></div>`).join('')}</div>
      <div id="kc-enq-msg" class="form-msg kc-msg"></div>
      ${r.empresas.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Empresa</th><th>ECD</th><th>ECF</th><th>Mudanças e alertas</th></tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nenhuma empresa ativa.</div>'}
    </div>`);
  }
  function empVista(v) { K.empVista = v; if (window.scrollTo) window.scrollTo(0, 0); return v === 'enq' ? telaEnquadramento() : telaEmpresas(); }
  async function consultarTodas(btn, n) {
    try {
      const m = await drgSubmit(btn, async () => (await req('POST', '/enquadramento/consultar')).mensagem,
        { msg: 'kc-enq-msg', texto: `⏳ Consultando ${n} empresa(s) na Receita... aguarde ~${Math.max(5, Math.ceil(Math.min(n, 60) * 1.2))}s` });
      // recarrega o relatório com as fotos novas e devolve a mensagem (o recarregar apagaria a resposta — regra nº 1)
      setTimeout(async () => { await telaEnquadramento(); if (document.getElementById('kc-enq-msg') && window.drgMsg) window.drgMsg('kc-enq-msg', 'ok', m); }, 1500);
    } catch (_) {}
  }

  async function salvar(btn, id) {
    const g = (i) => (document.getElementById(i) || {}).value || '';
    const corpoReq = { cnpj: g('kc-cnpj'), regime: g('kc-regime'), razaoSocial: g('kc-razao'), nomeFantasia: g('kc-fantasia'),
      inscricaoEstadual: g('kc-ie'), inscricaoMunicipal: g('kc-im'), cnaePrincipal: g('kc-cnae'), uf: g('kc-uf'), municipio: g('kc-mun'), endereco: g('kc-end'), bairro: g('kc-bairro'), cep: g('kc-cep'),
      codMunicipioIbge: g('kc-ibge'), email: g('kc-email'), telefone: g('kc-tel'), responsavel: g('kc-resp'), observacoes: g('kc-obs'),
      modoContabil: g('kc-modo') || 'interna',
      investidorAnjo: !!(document.getElementById('kc-anjo') || {}).checked, livroCaixa: !!(document.getElementById('kc-lcaixa') || {}).checked, obrigadaEcd: !!(document.getElementById('kc-obrecd') || {}).checked,
      distribuiLucroAcima: !!(document.getElementById('kc-distrib') || {}).checked, inativa: !!(document.getElementById('kc-inativa') || {}).checked,
      naturezaJuridica: g('kc-natj'), naturezaJuridicaNome: g('kc-natj-nome'), consultaReceita: id ? undefined : (K.consultaNova || undefined),
      temEmpregados: !!(document.getElementById('kc-emp') || {}).checked, contribuinteIcms: !!(document.getElementById('kc-icms') || {}).checked, prestaServicoIss: !!(document.getElementById('kc-iss') || {}).checked,
      responsavelTecnico: { nome: g('kc-rt-nome'), crc: g('kc-rt-crc'), cpf: g('kc-rt-cpf'), email: g('kc-rt-email'),
        temCertificado: !!(document.getElementById('kc-rt-cert') || {}).checked, externo: !!(document.getElementById('kc-rt-ext') || {}).checked },
      contadorExterno: { escritorio: g('kc-ce-nome'), email: g('kc-ce-email'), telefone: g('kc-ce-tel') } };
    try {
      await drgSubmit(btn, async () => (await req(id ? 'PUT' : 'POST', id ? `/empresas/${id}` : '/empresas', corpoReq)).mensagem,
        { msg: 'kc-msg', depois: () => { fechar(); telaEmpresas(); }, espera: 1200 });
      btn.disabled = true;   // sucesso: continua travado até o modal fechar
    } catch (_) { /* a mensagem real já está na tela; o botão destravou */ }
  }

  async function ativar(btn, id, reativar) {
    const e = K.empresas.find((x) => x.id === id) || {};
    if (!reativar && !(await drgConfirmar(`Desativar ${e.razaoSocial}?\nEla sai das listas, mas nada é apagado — o histórico contábil e fiscal fica guardado e dá para reativar.`, { ok: 'Desativar' }))) return;
    try { await drgSubmit(btn, async () => { await req('POST', `/empresas/${id}/${reativar ? 'reativar' : 'desativar'}`); }); await telaEmpresas(); }
    catch (err) { corpo(erroCard(err.message)); }
  }

  /* ── acessos: quem do escritório vê quais empresas e o que pode em cada área ── */
  const AREA_NOME = { honorarios: 'Honorários', financeiro: 'Financeiro', operacional: 'Operacional', contabil: 'Contábil', fiscal: 'Fiscal' };
  const uidDe = (u) => String(u.firebaseUid || u.id);
  async function telaAcessos() {
    if (!naAba('acessos')) return;
    try {
      K.acessos = (await req('GET', '/acessos')).acessos || [];
      K.empresas = (await req('GET', '/empresas')).empresas || [];
    } catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('acessos')) return;
    const arq = (gState() && gState().usuariosArquivados) || {};
    const users = ((gAuth() && gAuth().users) || []).filter((u) => u.role !== 'master' && !arq[u.id]);
    const linhas = users.map((u) => {
      const a = K.acessos.find((x) => x.uid === uidDe(u));
      const emp = !a ? '—' : (a.empresas === '*' ? 'todas' : `${(a.empresas || []).length} empresa(s)`);
      const ar = !a ? '<span class="kc-badge off">sem acesso</span>' : Object.entries(a.areas || {}).map(([k, v]) => `<span class="kc-badge">${AREA_NOME[k] || k}: ${v === 'editar' ? 'ver e editar' : 'só ver'}</span>`).join(' ') || '<span class="kc-badge off">nenhuma área</span>';
      return `<tr><td><b>${esc(u.name || u.username)}</b><br><small>${esc(u.username || '')}</small></td><td>${emp}</td><td>${ar}</td>
        <td><button type="button" class="btn btn-sm btn-outline" onclick="KCont.acesso('${esc(uidDe(u))}')"><i class="fa-solid fa-user-pen"></i> Definir</button></td></tr>`;
    }).join('');
    corpo(`<div class="card" style="padding:16px">
      <p style="margin:0 0 10px;color:var(--text-muted)">O master do Kronos é o responsável e vê tudo. Os demais usuários só entram no Contábil com o acesso definido aqui: quais empresas e, em cada área, <b>só ver</b> ou <b>ver e editar</b>.</p>
      ${users.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Usuário</th><th>Empresas</th><th>Áreas</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>` : '<div class="kc-vazio">Nenhum usuário além do master.</div>'}
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.chavesApi()"><i class="fa-solid fa-key"></i> Integrações (API)</button>
        <button type="button" class="btn btn-outline" onclick="KCont.exportarTudo(this)"><i class="fa-solid fa-file-zipper"></i> Exportação completa</button></div>
      <div id="kc-acessos-msg" class="form-msg kc-msg"></div>
    </div>`);
  }
  function acesso(uid) {
    const u = ((gAuth() && gAuth().users) || []).find((x) => uidDe(x) === uid) || {};
    const a = K.acessos.find((x) => x.uid === uid) || { empresas: [], areas: {} };
    const todas = a.empresas === '*';
    const emps = K.empresas.map((e) => `<label><input type="checkbox" class="kc-emp" value="${e.id}" ${todas || (a.empresas || []).includes(e.id) ? 'checked' : ''} ${todas ? 'disabled' : ''}> ${esc(e.razaoSocial)} <small>${esc(fmtCnpj(e.cnpj))}</small></label>`).join('') || '<div class="kc-vazio">Cadastre empresas primeiro.</div>';
    const areas = Object.keys(AREA_NOME).map((k) => `<div class="form-group"><label>${AREA_NOME[k]}</label><select class="kc-area" data-area="${k}">
        <option value="">sem acesso</option><option value="ver" ${a.areas[k] === 'ver' ? 'selected' : ''}>só ver</option><option value="editar" ${a.areas[k] === 'editar' ? 'selected' : ''}>ver e editar</option></select></div>`).join('');
    modal(`<i class="fa-solid fa-user-lock"></i> Acesso de ${esc(u.name || u.username || uid)}`, `
      <label style="font-weight:600"><input type="checkbox" id="kc-todas" ${todas ? 'checked' : ''} onchange="document.querySelectorAll('.kc-emp').forEach(c=>{c.disabled=this.checked;if(this.checked)c.checked=true})"> Todas as empresas (inclusive as que entrarem depois)</label>
      <div class="kc-emps" style="margin:8px 0 14px">${emps}</div>
      <div class="kc-areas">${areas}</div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">
        ${K.acessos.some((x) => x.uid === uid) ? `<button type="button" class="btn btn-outline" style="color:#C62828;border-color:#C62828" onclick="KCont.removerAcesso(this,'${esc(uid)}')"><i class="fa-solid fa-user-slash"></i> Tirar acesso</button>` : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarAcesso(this,'${esc(uid)}')"><i class="fa-solid fa-floppy-disk"></i> Salvar</button>
      </div>`);
  }
  async function salvarAcesso(btn, uid) {
    const u = ((gAuth() && gAuth().users) || []).find((x) => uidDe(x) === uid) || {};
    const todas = document.getElementById('kc-todas').checked;
    const empresas = todas ? '*' : [...document.querySelectorAll('.kc-emp:checked')].map((c) => Number(c.value));
    const areas = {}; document.querySelectorAll('.kc-area').forEach((s) => { if (s.value) areas[s.dataset.area] = s.value; });
    try {
      await drgSubmit(btn, async () => (await req('PUT', `/acessos/${encodeURIComponent(uid)}`, { nome: u.name || u.username || '', empresas, areas })).mensagem,
        { msg: 'kc-msg', depois: () => { fechar(); telaAcessos(); }, espera: 1000 });
      btn.disabled = true;
    } catch (_) {}
  }
  async function removerAcesso(btn, uid) {
    if (!(await drgConfirmar('Tirar o acesso desta pessoa ao Kronos Contábil?', { ok: 'Tirar acesso', perigo: true }))) return;
    try {
      await drgSubmit(btn, async () => (await req('DELETE', `/acessos/${encodeURIComponent(uid)}`)).mensagem,
        { msg: 'kc-msg', depois: () => { fechar(); telaAcessos(); }, espera: 1000 });
      btn.disabled = true;
    } catch (_) {}
  }

  /* ── auditoria encadeada ── */
  const ACAO_NOME = { 'empresa.criar': 'Empresa cadastrada', 'empresa.alterar': 'Empresa alterada', 'empresa.desativar': 'Empresa desativada',
    'empresa.reativar': 'Empresa reativada', 'acesso.gravar': 'Acesso definido', 'acesso.remover': 'Acesso removido' };
  async function telaAuditoria() {
    if (!naAba('auditoria')) return;
    let regs, conf;
    try { [regs, conf] = await Promise.all([req('GET', '/auditoria'), req('GET', '/auditoria/conferir')]); }
    catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('auditoria')) return;
    const nomeUid = (uid) => { const u = ((gAuth() && gAuth().users) || []).find((x) => uidDe(x) === uid); return u ? (u.name || u.username) : uid; };
    const linhas = (regs.registros || []).map((r) => `<tr><td style="white-space:nowrap">${esc(new Date(r.quando).toLocaleString('pt-BR'))}</td>
      <td>${esc(nomeUid(r.uid))}</td><td>${esc(ACAO_NOME[r.acao] || r.acao)}</td><td><small>${esc(r.dados && (r.dados.razaoSocial || r.dados.nome || (r.dados.depois && r.dados.depois.razaoSocial)) || r.alvo)}</small></td></tr>`).join('');
    corpo(`<div class="card" style="padding:16px">
      <div style="padding:10px 12px;border-radius:8px;margin-bottom:12px;font-weight:600;${conf.integro ? 'background:#E8F5E9;color:#1B5E20' : 'background:#FFEBEE;color:#B71C1C'}">
        ${conf.integro ? `✓ Corrente íntegra — ${conf.total} registro(s), cada um preso ao anterior por hash.` : `⚠ Corrente QUEBRADA no registro nº ${conf.quebraEm}: alguém alterou o histórico direto no banco.`}</div>
      ${linhas ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th><th>Alvo</th></tr></thead><tbody>${linhas}</tbody></table></div>` : '<div class="kc-vazio">Nada registrado ainda.</div>'}
    </div>`);
  }

  /* ══════════ F1a — HONORÁRIOS E FINANCEIRO DO ESCRITÓRIO ══════════ */
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
  const cBR = (c) => (c ? String(c).split('-').reverse().join('/') : '');
  const pode = (area) => !!(K.eu && K.eu.acesso && K.eu.acesso.areas && K.eu.acesso.areas[area] === 'editar');
  const compHoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const hojeISO = () => { const d = new Date(); return `${compHoje()}-${String(d.getDate()).padStart(2, '0')}`; };
  const SIT = { aberto: ['em aberto', ''], vencido: ['vencido', 'off'], pago: ['pago', ''], cancelado: ['cancelado', 'off'] };
  const sitBadge = (l) => { const s = SIT[l.situacao] || [l.situacao, '']; return `<span class="kc-badge ${s[1]}">${s[0]}</span>`; };
  K.fin = { de: null, ate: null, tipo: '' };

  async function telaHonorarios() {
    if (!naAba('honorarios')) return;
    let ks, avs, inad;
    try { [ks, avs, inad] = await Promise.all([req('GET', '/honorarios/contratos'), req('GET', '/honorarios/avulsos'), req('GET', '/honorarios/inadimplencia')]); }
    catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('honorarios')) return;
    K.contratos = ks.contratos || []; K.indices = ks.indices || {}; K.avulsos = avs.avulsos || []; K.inad = inad;
    if (!K.empresas || !K.empresas.length) { try { K.empresas = (await req('GET', '/empresas')).empresas || []; } catch (_) {} }
    const ed = pode('honorarios');
    const lk = K.contratos.map((k) => `<tr>
      <td><b>${esc(k.empresa)}</b><br><small>${esc(k.descricao)}</small></td>
      <td style="white-space:nowrap"><b>${brl(k.valorC)}</b>${k.decimoTerceiro ? '<br><small>+ 13º em dezembro</small>' : ''}</td>
      <td>dia ${k.diaVencimento}<br><small>${k.mesVencimento === 'mesmo' ? 'do mesmo mês' : 'do mês seguinte'}</small></td>
      <td>${esc(K.indices[k.indiceReajuste] || k.indiceReajuste)}<br><small>aniversário: mês ${k.mesAniversario}</small>
        ${k.reajusteDevido ? `<br><a href="#" class="kc-pend" onclick="event.preventDefault();KCont.reajustar(${k.id})">⚠ reajuste devido este mês</a>` : ''}</td>
      <td>${cBR(k.inicio)}${k.fim ? ' → ' + cBR(k.fim) : ''}</td>
      ${ed ? `<td><div class="kc-linha-btns">
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.contrato(${k.id})"><i class="fa-solid fa-pen"></i> Editar</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.reajustar(${k.id})"><i class="fa-solid fa-arrow-trend-up"></i> Reajustar</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.encerrar(this,${k.id})"><i class="fa-solid fa-flag-checkered"></i> Encerrar</button></div></td>` : ''}</tr>`).join('');
    const la = K.avulsos.map((a) => `<tr><td>${esc(a.empresa)}</td><td>${esc(a.descricao)}</td><td>${brl(a.valorC)}</td><td>${cBR(a.competencia)}</td>
      <td>${a.cobrancaRef ? '<span class="kc-badge">na cobrança</span>' : '<span class="kc-badge off">aguardando geração</span>'}</td>
      ${ed ? `<td>${a.cobrancaRef ? '' : `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.cancelarAvulso(this,${a.id})">Cancelar</button>`}</td>` : ''}</tr>`).join('');
    const li = (inad.empresas || []).map((g) => `<tr><td><b>${esc(g.empresa)}</b><br><small>${g.titulos.length} título(s)</small></td>
      <td>${g.maiorAtrasoDias} dia(s)</td><td>${brl(g.valorC)}</td><td><b style="color:#B71C1C">${brl(g.atualizadoC)}</b></td>
      <td>${g.titulos.map((t) => `<div style="white-space:nowrap"><small>${dBR(t.vencimento)} · ${brl(t.atualizado.totalC)}</small>
        ${pode('financeiro') ? ` <button type="button" class="btn btn-sm btn-outline" onclick="KCont.baixar(${t.id},'honorarios')">Baixar</button>` : ''}</div>`).join('')}</td></tr>`).join('');
    corpo(`
      ${ed ? `<div class="card" style="padding:16px;margin-bottom:14px">
        <b>Gerar as cobranças do mês</b>
        <p class="kc-ajuda">Cria no financeiro as mensalidades dos contratos vigentes, o 13º (em dezembro) e os avulsos da competência. Gerar de novo não duplica.</p>
        <div class="kc-acoes" style="margin-top:6px"><input type="month" id="kc-gerar-comp" value="${compHoje()}" style="min-height:40px">
          <button type="button" class="btn btn-primary" onclick="KCont.gerar(this)"><i class="fa-solid fa-gears"></i> Gerar cobranças</button></div>
        <div id="kc-gerar-msg" class="form-msg kc-msg"></div></div>` : ''}
      <div class="card" style="padding:16px;margin-bottom:14px">
        <b>${K.contratos.length} contrato(s) de honorários</b>
        ${lk ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Empresa</th><th>Valor</th><th>Vencimento</th><th>Reajuste</th><th>Vigência</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${lk}</tbody></table></div>` : '<div class="kc-vazio">Nenhum contrato ainda.</div>'}
        ${ed ? '<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.contrato(0)"><i class="fa-solid fa-plus"></i> Novo contrato</button><button type="button" class="btn btn-outline" onclick="KCont.avulso()"><i class="fa-solid fa-plus"></i> Serviço avulso</button></div>' : ''}
      </div>
      <div class="card" style="padding:16px;margin-bottom:14px"><b>Serviços avulsos</b>
        ${la ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Empresa</th><th>Serviço</th><th>Valor</th><th>Competência</th><th>Situação</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${la}</tbody></table></div>` : '<div class="kc-vazio">Nenhum avulso.</div>'}</div>
      <div class="card" style="padding:16px"><b>Inadimplência</b> — ${brl(inad.totalC)} em atraso, <b style="color:#B71C1C">${brl(inad.totalAtualizadoC)}</b> com multa e juros
        ${li ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Empresa</th><th>Maior atraso</th><th>Original</th><th>Atualizado</th><th>Títulos</th></tr></thead><tbody>${li}</tbody></table></div>` : '<div class="kc-vazio">✓ Ninguém em atraso.</div>'}</div>`);
  }

  async function gerar(btn) {
    const comp = document.getElementById('kc-gerar-comp').value;
    let m;
    try { m = await drgSubmit(btn, async () => (await req('POST', '/honorarios/gerar', { competencia: comp })).mensagem, { msg: 'kc-gerar-msg' }); } catch (_) { return; }
    await telaHonorarios();                               // a lista já mostra os avulsos "na cobrança"…
    const v = document.getElementById('kc-gerar-comp'); if (v) v.value = comp;
    drgMsg('kc-gerar-msg', 'ok', m);                      // …e o ✓ continua na tela depois do recarregamento
  }

  function contrato(id) {
    const k = (K.contratos || []).find((x) => x.id === id) || { diaVencimento: 10, mesVencimento: 'seguinte', multaPct: 2, jurosPctMes: 1, indiceReajuste: 'IPCA', inicio: compHoje() };
    const emps = (K.empresas || []).filter((e) => e.ativa !== false).map((e) => `<option value="${e.id}" ${k.empresaId === e.id ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('');
    const ind = Object.entries(K.indices || {}).map(([c, t]) => `<option value="${c}" ${k.indiceReajuste === c ? 'selected' : ''}>${esc(t)}</option>`).join('');
    modal(id ? '<i class="fa-solid fa-pen"></i> Editar contrato' : '<i class="fa-solid fa-plus"></i> Novo contrato de honorários', `
      <div class="form-group"><label>Empresa <span class="required">*</span></label><select id="kh-emp"><option value="">— escolha —</option>${emps}</select></div>
      <div class="form-group"><label>Descrição</label><input id="kh-desc" value="${esc(k.descricao || 'Honorários contábeis')}"></div>
      <div class="form-row">
        <div class="form-group"><label>Valor mensal (R$) <span class="required">*</span></label><input id="kh-valor" inputmode="decimal" value="${k.valorC ? (k.valorC / 100).toFixed(2).replace('.', ',') : ''}"></div>
        <div class="form-group"><label>Dia do vencimento <span class="required">*</span></label><input id="kh-dia" type="number" min="1" max="31" value="${k.diaVencimento}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Vence no</label><select id="kh-mesv"><option value="seguinte" ${k.mesVencimento !== 'mesmo' ? 'selected' : ''}>mês seguinte ao serviço</option><option value="mesmo" ${k.mesVencimento === 'mesmo' ? 'selected' : ''}>mesmo mês do serviço</option></select></div>
        <div class="form-group"><label class="kc-check" style="margin-top:28px"><input type="checkbox" id="kh-13" ${k.decimoTerceiro ? 'checked' : ''}> Cobra 13º honorário em dezembro</label></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Início <span class="required">*</span></label><input id="kh-ini" type="month" value="${k.inicio || ''}"></div>
        <div class="form-group"><label>Fim (opcional)</label><input id="kh-fim" type="month" value="${k.fim || ''}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Multa por atraso (%)</label><input id="kh-multa" inputmode="decimal" value="${k.multaPct}"></div>
        <div class="form-group"><label>Juros ao mês (%)</label><input id="kh-juros" inputmode="decimal" value="${k.jurosPctMes}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Índice de reajuste</label><select id="kh-ind">${ind}</select></div>
        <div class="form-group"><label>Mês de aniversário</label><input id="kh-aniv" type="number" min="1" max="12" value="${k.mesAniversario || ''}" placeholder="mês do início"></div>
      </div>
      <div class="form-group"><label>Serviços incluídos</label><textarea id="kh-serv" rows="2" placeholder="fiscal, contábil, folha até 10 funcionários…">${esc(k.servicos || '')}</textarea></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarContrato(this,${id || 0})"><i class="fa-solid fa-floppy-disk"></i> Salvar</button></div>`);
  }
  async function salvarContrato(btn, id) {
    const g = (i) => (document.getElementById(i) || {}).value || '';
    const c = { empresaId: Number(g('kh-emp')), descricao: g('kh-desc'), valorMensal: g('kh-valor'), diaVencimento: Number(g('kh-dia')), mesVencimento: g('kh-mesv'),
      decimoTerceiro: document.getElementById('kh-13').checked, inicio: g('kh-ini'), fim: g('kh-fim') || null, multaPct: g('kh-multa').replace(',', '.'),
      jurosPctMes: g('kh-juros').replace(',', '.'), indiceReajuste: g('kh-ind'), mesAniversario: g('kh-aniv') ? Number(g('kh-aniv')) : undefined, servicos: g('kh-serv') };
    try {
      await drgSubmit(btn, async () => (await req(id ? 'PUT' : 'POST', id ? `/honorarios/contratos/${id}` : '/honorarios/contratos', c)).mensagem,
        { msg: 'kc-msg', depois: () => { fechar(); telaHonorarios(); }, espera: 1200 });
      btn.disabled = true;
    } catch (_) {}
  }
  function reajustar(id) {
    const k = (K.contratos || []).find((x) => x.id === id); if (!k) return;
    const ult = (k.reajustes || []).slice(-3).reverse().map((r) => `<div><small>${cBR(r.vigencia)} · ${esc(K.indices[r.indice] || r.indice)} ${String(r.percentual).replace('.', ',')}% · ${brl(r.deC)} → ${brl(r.paraC)}</small></div>`).join('');
    const ind = Object.entries(K.indices || {}).filter(([c]) => c !== 'NENHUM').map(([c, t]) => `<option value="${c}" ${k.indiceReajuste === c ? 'selected' : ''}>${esc(t)}</option>`).join('');
    modal(`<i class="fa-solid fa-arrow-trend-up"></i> Reajustar — ${esc(k.empresa)}`, `
      <p>Valor atual: <b>${brl(k.valorC)}</b>. O reajuste vale para as cobranças geradas <b>a partir</b> da vigência — o que já foi gerado não muda.</p>
      <div class="form-row">
        <div class="form-group"><label>Índice</label><select id="kr-ind">${ind}</select></div>
        <div class="form-group"><label>Percentual acumulado (%) <span class="required">*</span></label><input id="kr-pct" inputmode="decimal" placeholder="ex.: 4,5" oninput="KCont.previaReajuste(${k.valorC})"></div>
      </div>
      <div class="form-group"><label>Vale a partir de</label><input id="kr-vig" type="month" value="${compHoje()}"></div>
      <div id="kr-previa" class="kc-ajuda"></div>
      ${ult ? `<div class="kc-ajuda"><b>Últimos reajustes:</b>${ult}</div>` : ''}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarReajuste(this,${id})"><i class="fa-solid fa-check"></i> Aplicar reajuste</button></div>`);
  }
  function previaReajuste(valorC) {
    const p = Number(String(document.getElementById('kr-pct').value).replace(',', '.'));
    document.getElementById('kr-previa').innerHTML = Number.isFinite(p) && p ? `Novo valor: <b>${brl(Math.round(valorC * (1 + p / 100)))}</b>` : '';
  }
  async function salvarReajuste(btn, id) {
    const body = { indice: document.getElementById('kr-ind').value, percentual: document.getElementById('kr-pct').value, vigencia: document.getElementById('kr-vig').value };
    try { await drgSubmit(btn, async () => (await req('POST', `/honorarios/contratos/${id}/reajustar`, body)).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaHonorarios(); }, espera: 1800 }); btn.disabled = true; } catch (_) {}
  }
  async function encerrar(btn, id) {
    const k = (K.contratos || []).find((x) => x.id === id) || {};
    if (!(await drgConfirmar(`Encerrar o contrato de ${k.empresa}?\nAs cobranças já geradas continuam no financeiro; as próximas param de ser geradas.`, { ok: 'Encerrar' }))) return;
    try { await drgSubmit(btn, async () => { await req('POST', `/honorarios/contratos/${id}/encerrar`, {}); }); await telaHonorarios(); } catch (e) { corpo(erroCard(e.message)); }
  }
  function avulso() {
    const emps = (K.empresas || []).filter((e) => e.ativa !== false).map((e) => `<option value="${e.id}">${esc(e.razaoSocial)}</option>`).join('');
    modal('<i class="fa-solid fa-plus"></i> Serviço avulso', `
      <div class="form-group"><label>Empresa <span class="required">*</span></label><select id="ka-emp"><option value="">— escolha —</option>${emps}</select></div>
      <div class="form-group"><label>Serviço <span class="required">*</span></label><input id="ka-desc" placeholder="ex.: IRPF do sócio, abertura de filial, alteração contratual"></div>
      <div class="form-row">
        <div class="form-group"><label>Valor (R$) <span class="required">*</span></label><input id="ka-valor" inputmode="decimal"></div>
        <div class="form-group"><label>Entra na cobrança de</label><input id="ka-comp" type="month" value="${compHoje()}"></div>
      </div>
      <div class="form-group"><label>Vencimento próprio (opcional)</label><input id="ka-venc" type="date"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarAvulso(this)"><i class="fa-solid fa-floppy-disk"></i> Lançar</button></div>`);
  }
  async function salvarAvulso(btn) {
    const g = (i) => document.getElementById(i).value;
    const b = { empresaId: Number(g('ka-emp')), descricao: g('ka-desc'), valor: g('ka-valor'), competencia: g('ka-comp'), vencimento: g('ka-venc') || null };
    try { await drgSubmit(btn, async () => (await req('POST', '/honorarios/avulsos', b)).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaHonorarios(); }, espera: 1400 }); btn.disabled = true; } catch (_) {}
  }
  async function cancelarAvulso(btn, id) {
    if (!(await drgConfirmar('Cancelar este serviço avulso? Ele não entra mais na cobrança.', { ok: 'Cancelar avulso', perigo: true }))) return;
    try { await drgSubmit(btn, async () => { await req('POST', `/honorarios/avulsos/${id}/cancelar`, {}); }); await telaHonorarios(); } catch (e) { corpo(erroCard(e.message)); }
  }

  /* ── financeiro do escritório ── */
  async function telaFinanceiro() {
    if (!naAba('financeiro')) return;
    const c = compHoje();
    if (!K.fin.de) { const d = new Date(); d.setMonth(d.getMonth() - 1); K.fin.de = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
    if (!K.fin.ate) { const d = new Date(); d.setMonth(d.getMonth() + 2); K.fin.ate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
    let pn, ls, fl;
    try {
      [pn, ls, fl] = await Promise.all([req('GET', '/financeiro/painel'),
        req('GET', `/financeiro/lancamentos?de=${K.fin.de}&ate=${K.fin.ate}${K.fin.tipo ? '&tipo=' + K.fin.tipo : ''}`),
        req('GET', `/financeiro/fluxo?de=${K.fin.de}&ate=${K.fin.ate}`)]);
    } catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('financeiro')) return;
    K.lanc = ls.lancamentos || []; K.categorias = ls.categorias;
    const ed = pode('financeiro');
    const card = (t, v, sub, cor, click) => `<div class="card kc-kpi" ${click ? `style="cursor:pointer" onclick="${click}"` : ''}><small>${t}</small><b style="${cor ? 'color:' + cor : ''}">${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const kpis = [
      card('Recebido no mês', brl(pn.receitaMesC), cBR(pn.competencia)),
      card('Pago no mês', brl(pn.despesaMesC)),
      card('Resultado do mês', brl(pn.resultadoMesC), pn.margemMes == null ? '' : `margem ${String(pn.margemMes).replace('.', ',')}%`, pn.resultadoMesC < 0 ? '#B71C1C' : '#1B5E20'),
      card('Honorários recorrentes', brl(pn.honorariosRecorrentesC), `${pn.clientesAtivos} cliente(s) · ticket ${brl(pn.ticketMedioC)}`),
      card('Meta do mês', pn.metaMensalC ? `${String(pn.metaAtingida).replace('.', ',')}%` : 'definir', pn.metaMensalC ? `${brl(pn.faturadoMesC)} de ${brl(pn.metaMensalC)}` : 'clique para definir', '', ed ? 'KCont.configFin()' : ''),
      card('Inadimplência', brl(pn.inadimplenciaC), `${pn.titulosVencidos} título(s) · ${String(pn.inadimplenciaPct).replace('.', ',')}%`, pn.inadimplenciaC ? '#B71C1C' : '', "KCont.aba('honorarios')"),
      card('A receber em 30 dias', brl(pn.aReceber30C)),
      card('A pagar em 30 dias', brl(pn.aPagar30C)),
    ].join('');
    const reaj = (pn.reajustesDoMes || []).length ? `<div class="kc-aviso" style="cursor:pointer" onclick="KCont.aba('honorarios')">⚠ ${pn.reajustesDoMes.length} contrato(s) com reajuste devido este mês: ${pn.reajustesDoMes.map((r) => esc(r.empresa)).join(', ')} — clique para reajustar</div>` : '';
    const linhas = K.lanc.map((l) => `<tr>
      <td style="white-space:nowrap">${dBR(l.vencimento)}</td>
      <td>${l.tipo === 'receber' ? '<span class="kc-badge">receber</span>' : '<span class="kc-badge off">pagar</span>'}</td>
      <td>${esc(l.descricao)}<br><small>${esc(l.categoria)}${l.fornecedor ? ' · ' + esc(l.fornecedor) : ''}</small></td>
      <td style="white-space:nowrap">${brl(l.valorC)}${l.situacao === 'vencido' && l.tipo === 'receber' ? `<br><small style="color:#B71C1C">${brl(l.atualizado.totalC)} hoje</small>` : ''}</td>
      <td>${sitBadge(l)}${l.pagoEm ? `<br><small>${dBR(l.pagoEm)} · ${brl(l.valorPagoC)}${l.forma ? ' · ' + esc(l.forma) : ''}</small>` : ''}
        ${l.cobranca ? `<br><a href="#" class="kc-cob" onclick="event.preventDefault();KCont.verCobranca(${l.id})">🧾 cobrança ${esc({ emitido: 'emitida', pago: 'paga', vencido: 'vencida', cancelado: 'cancelada', estornado: 'estornada', aguardando_remessa: 'aguardando remessa', remetido: 'enviada ao banco', registrado: 'registrada no banco', rejeitado: 'rejeitada pelo banco' }[l.cobranca.status] || l.cobranca.status)}</a>` : ''}
        ${l.nfse ? `<br><a href="#" class="kc-cob" onclick="event.preventDefault();KCont.verNfse(${l.id})" style="${['rejeitada', 'erro'].includes(l.nfse.status) ? 'color:#B71C1C' : ''}">🧾 NFS-e ${l.nfse.status === 'autorizada' ? (l.nfse.numero ? 'nº ' + esc(l.nfse.numero) : 'autorizada') : esc({ rejeitada: 'rejeitada — ver motivo', erro: 'sem resposta — ver', enviando: 'transmitindo', cancelada: 'cancelada' }[l.nfse.status] || l.nfse.status)}${l.nfse.tpAmb === 2 ? ' (teste)' : ''}</a>` : ''}</td>
      ${ed ? `<td><div class="kc-linha-btns">${l.tipo === 'receber' && l.empresaId && !l.canceladoEm && (!l.nfse || ['rejeitada', 'erro', 'cancelada'].includes(l.nfse.status)) ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.emitirNfse(this,${l.id})">🧾 ${l.nfse && l.nfse.status === 'erro' ? 'Tentar NFS-e de novo' : 'Emitir NFS-e'}</button>` : ''}${l.pagoEm ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.motivo(${l.id},'estornar')">Estornar</button>`
        : `${l.tipo === 'receber' && l.empresaId && !l.cobranca ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.cobrar(this,${l.id})"><i class="fa-solid fa-paper-plane"></i> Cobrar</button>` : ''}
           <button type="button" class="btn btn-sm btn-primary" onclick="KCont.baixar(${l.id},'financeiro')">Baixar</button>
           <button type="button" class="btn btn-sm btn-outline" onclick="KCont.motivo(${l.id},'cancelar')">Cancelar</button>`}</div></td>` : ''}</tr>`).join('');
    const fluxo = (fl.meses || []).map((m) => `<tr><td>${cBR(m.competencia)}</td>
      <td>${brl(m.entradasRealizadasC)}</td><td>${brl(m.entradasPrevistasC + m.honorariosAGerarC)}</td>
      <td>${brl(m.saidasRealizadasC)}</td><td>${brl(m.saidasPrevistasC)}</td>
      <td style="${m.resultadoC < 0 ? 'color:#B71C1C' : ''}">${brl(m.resultadoC)}</td><td><b style="${m.saldoC < 0 ? 'color:#B71C1C' : ''}">${brl(m.saldoC)}</b></td></tr>`).join('');
    corpo(`${reaj}<div class="kc-kpis">${kpis}</div>
      <div class="card" style="padding:16px;margin:14px 0">
        <div class="kc-filtros">
          <label>De <input type="month" id="kf-de" value="${K.fin.de}"></label>
          <label>Até <input type="month" id="kf-ate" value="${K.fin.ate}"></label>
          <label>Tipo <select id="kf-tipo"><option value="">todos</option><option value="receber" ${K.fin.tipo === 'receber' ? 'selected' : ''}>a receber</option><option value="pagar" ${K.fin.tipo === 'pagar' ? 'selected' : ''}>a pagar</option></select></label>
          <button type="button" class="btn btn-outline" onclick="KCont.filtrarFin()"><i class="fa-solid fa-filter"></i> Filtrar</button>
        </div>
        ${linhas ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Vencimento</th><th>Tipo</th><th>Descrição</th><th>Valor</th><th>Situação</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${linhas}</tbody></table></div>` : '<div class="kc-vazio">Nada no período.</div>'}
        <div class="kc-acoes">
          ${ed ? '<button type="button" class="btn btn-primary" onclick="KCont.lancamento()"><i class="fa-solid fa-plus"></i> Novo lançamento</button>' : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.exportar(this)"><i class="fa-solid fa-file-csv"></i> Exportar p/ contador</button>
          ${ed ? '<button type="button" class="btn btn-outline" onclick="KCont.configFin()"><i class="fa-solid fa-sliders"></i> Saldo inicial e meta</button>' : ''}
        </div>
        <div id="kf-msg" class="form-msg kc-msg"></div>
      </div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <b>🧾 Cobrança</b> <small>— boleto e Pix pelo banco que o escritório escolher</small>
        <div class="kc-acoes">
          ${ed ? `<input type="month" id="kf-lote-comp" value="${compHoje()}" style="min-height:40px">
          <button type="button" class="btn btn-primary" onclick="KCont.emitirLote(this)"><i class="fa-solid fa-paper-plane"></i> Emitir cobranças do mês</button>
          <button type="button" class="btn btn-outline" onclick="KCont.sincronizar(this)"><i class="fa-solid fa-rotate"></i> Consultar bancos agora</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.contasCobranca()"><i class="fa-solid fa-building-columns"></i> Contas de cobrança</button>
          <button type="button" class="btn btn-outline" onclick="KCont.regua()"><i class="fa-solid fa-bell"></i> Régua de lembretes</button>
        </div>
        <div id="kf-cob-msg" class="form-msg kc-msg"></div>
      </div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <b>🧾 NFS-e do honorário</b> <small>— pelo Emissor Nacional, assinada com o certificado A1 do escritório</small>
        <div class="kc-acoes">
          ${ed ? `<input type="month" id="kf-nf-comp" value="${compHoje()}" style="min-height:40px">
          <button type="button" class="btn btn-primary" onclick="KCont.loteNfse(this)"><i class="fa-solid fa-file-invoice"></i> Emitir NFS-e do mês</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.configNfse()"><i class="fa-solid fa-gear"></i> Configurar NFS-e</button>
        </div>
        <div id="kf-nf-msg" class="form-msg kc-msg"></div>
      </div>
      <div class="card" style="padding:16px"><b>Fluxo de caixa</b> <small>— realizado até hoje; previsto = em aberto + honorários ainda não gerados</small>
        ${fl.saldoInicialData ? '' : '<div class="kc-aviso" style="margin-top:8px">Informe o saldo inicial do caixa para o saldo acumulado ficar certo.</div>'}
        <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Mês</th><th>Recebido</th><th>A receber</th><th>Pago</th><th>A pagar</th><th>Resultado</th><th>Saldo</th></tr></thead><tbody>${fluxo}</tbody></table></div></div>`);
  }
  function filtrarFin() {
    K.fin.de = document.getElementById('kf-de').value; K.fin.ate = document.getElementById('kf-ate').value; K.fin.tipo = document.getElementById('kf-tipo').value;
    telaFinanceiro();
  }
  function baixar(id, volta) {
    const todos = [...(K.lanc || []), ...((K.inad && K.inad.empresas) || []).flatMap((g) => g.titulos)];
    const l = todos.find((x) => x.id === id); if (!l) return;
    const desc = l.descricao;
    const sugeridoC = l.tipo === 'receber' && l.situacao === 'vencido' ? l.atualizado.totalC : l.valorC;
    modal('<i class="fa-solid fa-check"></i> Baixar pagamento', `
      <p><b>${esc(desc)}</b></p>
      <div class="form-row">
        <div class="form-group"><label>Data do pagamento</label><input id="kb-data" type="date" value="${hojeISO()}"></div>
        <div class="form-group"><label>Valor pago (R$)</label><input id="kb-valor" inputmode="decimal" value="${(sugeridoC / 100).toFixed(2).replace('.', ',')}"></div>
      </div>
      <div class="form-group"><label>Forma</label><select id="kb-forma"><option>pix</option><option>boleto</option><option>transferência</option><option>dinheiro</option><option>cartão</option><option>débito automático</option></select></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarBaixa(this,${id},'${volta}')"><i class="fa-solid fa-check"></i> Confirmar baixa</button></div>`);
  }
  async function salvarBaixa(btn, id, volta) {
    const b = { pagoEm: document.getElementById('kb-data').value, valorPago: document.getElementById('kb-valor').value, forma: document.getElementById('kb-forma').value };
    try { await drgSubmit(btn, async () => (await req('POST', `/financeiro/lancamentos/${id}/baixar`, b)).mensagem, { msg: 'kc-msg', depois: () => { fechar(); (volta === 'honorarios' ? telaHonorarios : telaFinanceiro)(); }, espera: 1400 }); btn.disabled = true; } catch (_) {}
  }
  function motivo(id, acao) {
    const l = (K.lanc || []).find((x) => x.id === id) || {};
    const t = acao === 'estornar' ? 'Estornar a baixa' : 'Cancelar lançamento';
    modal(`<i class="fa-solid fa-rotate-left"></i> ${t}`, `
      <p><b>${esc(l.descricao)}</b> — ${brl(l.valorC)}</p>
      <p class="kc-ajuda">${acao === 'estornar' ? 'O título volta a ficar em aberto.' : 'O lançamento sai das contas, mas continua no histórico e na auditoria. Cobrança cancelada não volta ao gerar o mês de novo.'}</p>
      <div class="form-group"><label>Motivo <span class="required">*</span></label><input id="km-motivo" placeholder="fica registrado na auditoria"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Voltar</button>
        <button type="button" class="btn btn-primary" style="background:#C62828;border-color:#C62828" onclick="KCont.salvarMotivo(this,${id},'${acao}')">${t}</button></div>`);
  }
  async function salvarMotivo(btn, id, acao) {
    try { await drgSubmit(btn, async () => (await req('POST', `/financeiro/lancamentos/${id}/${acao}`, { motivo: document.getElementById('km-motivo').value })).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaFinanceiro(); }, espera: 1400 }); btn.disabled = true; } catch (_) {}
  }
  function lancamento() {
    const cat = (t) => ((K.categorias || {})[t] || []).map((c) => `<option>${esc(c)}</option>`).join('');
    modal('<i class="fa-solid fa-plus"></i> Novo lançamento', `
      <div class="form-row">
        <div class="form-group"><label>Tipo</label><select id="kl-tipo" onchange="document.getElementById('kl-cat').innerHTML=this.value==='pagar'?KCont._cat('pagar'):KCont._cat('receber')"><option value="pagar">a pagar</option><option value="receber">a receber</option></select></div>
        <div class="form-group"><label>Categoria</label><select id="kl-cat">${cat('pagar')}</select></div>
      </div>
      <div class="form-group"><label>Descrição <span class="required">*</span></label><input id="kl-desc"></div>
      <div class="form-group"><label>Fornecedor / pagador</label><input id="kl-forn"></div>
      <div class="form-row">
        <div class="form-group"><label>Valor (R$) <span class="required">*</span></label><input id="kl-valor" inputmode="decimal"></div>
        <div class="form-group"><label>Vencimento <span class="required">*</span></label><input id="kl-venc" type="date" value="${hojeISO()}"></div>
      </div>
      <div class="form-group"><label>Repetir por quantos meses</label><input id="kl-rep" type="number" min="1" max="60" value="1"><small class="kc-ajuda">Aluguel, sistema, pró-labore: crie os meses de uma vez (mesmo dia; dia 31 vira o último dia do mês).</small></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarLancamento(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar</button></div>`);
  }
  async function salvarLancamento(btn) {
    const g = (i) => document.getElementById(i).value;
    const b = { tipo: g('kl-tipo'), categoria: g('kl-cat'), descricao: g('kl-desc'), fornecedor: g('kl-forn'), valor: g('kl-valor'), vencimento: g('kl-venc'), repetirMeses: Number(g('kl-rep') || 1) };
    try { await drgSubmit(btn, async () => (await req('POST', '/financeiro/lancamentos', b)).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaFinanceiro(); }, espera: 1400 }); btn.disabled = true; } catch (_) {}
  }
  function configFin() {
    modal('<i class="fa-solid fa-sliders"></i> Saldo inicial e meta', `
      <p class="kc-ajuda">O saldo inicial é o dinheiro em caixa/banco numa data. Daí em diante o fluxo soma o que entra e sai.</p>
      <div class="form-row">
        <div class="form-group"><label>Saldo inicial (R$)</label><input id="kg-saldo" inputmode="decimal"></div>
        <div class="form-group"><label>Na data</label><input id="kg-data" type="date" value="${hojeISO()}"></div>
      </div>
      <div class="form-group"><label>Meta de faturamento mensal (R$)</label><input id="kg-meta" inputmode="decimal"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarConfigFin(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar</button></div>`);
  }
  async function salvarConfigFin(btn) {
    const b = { saldoInicial: document.getElementById('kg-saldo').value, saldoInicialData: document.getElementById('kg-data').value, metaMensal: document.getElementById('kg-meta').value };
    if (!b.saldoInicial && !b.metaMensal) { drgMsg('kc-msg', 'erro', 'Preencha o saldo inicial, a meta, ou os dois.'); return; }
    try { await drgSubmit(btn, async () => (await req('PUT', '/financeiro/config', b)).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaFinanceiro(); }, espera: 1200 }); btn.disabled = true; } catch (_) {}
  }
  /* CSV com o token (o navegador não manda Authorization num link comum) */
  async function exportar(btn) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api/financeiro/exportar.csv?de=${K.fin.de}&ate=${K.fin.ate}`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const blob = await r.blob();
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `financeiro_${K.fin.de}_${K.fin.ate}.csv`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        return 'CSV baixado (abre no Excel; separador ponto e vírgula).';
      }, { msg: 'kf-msg' });
    } catch (_) {}
  }

  /* ══════════ F1b — COBRANÇA COM O BANCO QUE O ESCRITÓRIO QUISER ══════════ */
  async function cobrar(btn, id) {
    try {
      let r; await drgSubmit(btn, async () => { r = await req('POST', `/financeiro/lancamentos/${id}/cobrar`, {}); return r.mensagem; }, { msg: 'kf-cob-msg' });
      await telaFinanceiro(); drgMsg('kf-cob-msg', 'ok', r.mensagem);
      verCobranca(id);
    } catch (_) { document.getElementById('kf-cob-msg') && document.getElementById('kf-cob-msg').scrollIntoView({ block: 'center' }); }
  }
  function copiar(id, btn) {
    const el = document.getElementById(id); if (!el) return;
    const ok = () => { const t = btn.textContent; btn.textContent = '✓ Copiado'; setTimeout(() => { btn.textContent = t; }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(ok, () => { el.select(); document.execCommand('copy'); ok(); });
    else { el.select(); document.execCommand('copy'); ok(); }
  }
  function verCobranca(id) {
    const l = (K.lanc || []).find((x) => x.id === id); if (!l || !l.cobranca) return;
    const c = l.cobranca;
    const campo = (rot, v, idc) => v ? `<div class="form-group"><label>${rot}</label><div class="kc-copia"><input id="${idc}" readonly value="${esc(v)}">
      <button type="button" class="btn btn-outline" onclick="KCont.copiar('${idc}',this)">Copiar</button></div></div>` : '';
    modal('🧾 Cobrança', `
      <p><b>${esc(l.descricao)}</b><br>${brl(l.valorC)} · vence ${dBR(l.vencimento)} · <span class="kc-badge">${esc(c.status)}</span> · ${esc(c.conector)}</p>
      ${campo('Linha digitável do boleto', c.linhaDigitavel, 'kc-cob-linha')}
      ${campo('Pix copia-e-cola', c.pixCopiaCola, 'kc-cob-pix')}
      ${c.url ? `<p><a href="${esc(c.url)}" target="_blank" rel="noopener">Abrir a fatura do banco ↗</a></p>` : ''}
      ${c.instrucoes ? `<div class="kc-aviso">${esc(c.instrucoes)}</div>` : ''}
      ${!c.linhaDigitavel && !c.pixCopiaCola && !c.url ? '<p class="kc-ajuda">Conta "banco por fora": emita o boleto/Pix no seu banco. A baixa é aqui (ou pelo extrato).</p>' : ''}
      <div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  async function emitirLote(btn) {
    const comp = document.getElementById('kf-lote-comp').value;
    if (!(await drgConfirmar(`Emitir a cobrança de todos os títulos a receber de ${cBR(comp)} que ainda não têm cobrança, pela conta padrão?`, { ok: 'Emitir' }))) return;
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', '/cobranca/emitir-lote', { competencia: comp }); return r.mensagem; }, { msg: 'kf-cob-msg' }); } catch (_) { return; }
    await telaFinanceiro();
    drgMsg('kf-cob-msg', r.erros && r.erros.length ? 'erro' : 'ok', r.mensagem + (r.erros && r.erros.length ? ' ' + r.erros.join(' | ') : ''));
  }
  async function sincronizar(btn) {
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', '/cobranca/sincronizar', {}); return r.mensagem; }, { msg: 'kf-cob-msg' }); } catch (_) { return; }
    await telaFinanceiro();
    drgMsg('kf-cob-msg', r.erros && r.erros.length ? 'erro' : 'ok', r.mensagem + (r.erros && r.erros.length ? ' ' + r.erros.join(' | ') : ''));
  }

  /* contas de cobrança (só o responsável cadastra; segredo nunca volta para a tela) */
  async function contasCobranca() {
    let r;
    try { r = await req('GET', '/cobranca/contas'); } catch (e) { return modal('Contas de cobrança', erroCard(e.message)); }
    K.cobContas = r.contas || []; K.conectores = r.conectores || [];
    const resp = K.eu && K.eu.responsavel;
    const nomeCon = (id) => (K.conectores.find((c) => c.id === id) || {}).nome || id;
    const linhas = K.cobContas.map((c) => `<div class="kc-conta ${c.ativa ? '' : 'off'}">
      <div><b>${esc(c.nome)}</b> ${c.padrao ? '<span class="kc-badge">padrão</span>' : ''}
        ${c.ambiente === 'producao' ? '<span class="kc-badge" style="background:#E8F5E9;color:#1B5E20">PRODUÇÃO</span>' : '<span class="kc-badge off">TESTE</span>'}
        ${c.ativa ? '' : '<span class="kc-badge off">desativada</span>'}<br><small>${esc(nomeCon(c.conector))}${c.config.banco ? ' · ' + esc(c.config.banco) : ''}</small></div>
      ${c.ativa ? `<div class="kc-linha-btns">
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.testarConta(this,${c.id})">Testar</button>
        ${c.conector === 'cnab240' ? `<button type="button" class="btn btn-sm btn-primary" onclick="KCont.remessa(this,${c.id})"><i class="fa-solid fa-file-export"></i> Gerar remessa</button>
        <label class="btn btn-sm btn-outline" style="margin:0"><i class="fa-solid fa-file-import"></i> Importar retorno<input type="file" hidden onchange="KCont.retorno(this,${c.id})"></label>
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.arquivos(${c.id})">Arquivos</button>` : ''}
        ${resp && !c.padrao ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.acaoConta(this,${c.id},'padrao')">Tornar padrão</button>` : ''}
        ${resp ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.ambienteConta(${c.id},'${c.ambiente === 'producao' ? 'teste' : 'producao'}')">${c.ambiente === 'producao' ? 'Voltar a teste' : 'Ligar produção'}</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.acaoConta(this,${c.id},'desativar')">Desativar</button>` : ''}</div>` : ''}</div>`).join('');
    modal('<i class="fa-solid fa-building-columns"></i> Contas de cobrança', `
      <p class="kc-ajuda">A cobrança sai da conta <b>do escritório</b>, no banco que você escolher. Conta nova nasce em <b>TESTE</b> (não cobra de verdade); produção só com a sua confirmação.</p>
      ${linhas || '<div class="kc-vazio">Nenhuma conta ainda.</div>'}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">${resp ? '<button type="button" class="btn btn-primary" onclick="KCont.novaConta()"><i class="fa-solid fa-plus"></i> Nova conta de cobrança</button>' : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  function novaConta() {
    const ops = (K.conectores || []).map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
    modal('<i class="fa-solid fa-plus"></i> Nova conta de cobrança', `
      <div class="form-group"><label>Tipo</label><select id="kn-con" onchange="KCont.camposConta()">${ops}</select></div>
      <div class="form-group"><label>Nome da conta <span class="required">*</span></label><input id="kn-nome" placeholder='ex.: "Itaú — conta 1234"'></div>
      <div id="kn-campos"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.contasCobranca()">Voltar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarConta(this)"><i class="fa-solid fa-floppy-disk"></i> Cadastrar em TESTE</button></div>`);
    camposConta();
  }
  function camposConta() {
    const c = (K.conectores || []).find((x) => x.id === document.getElementById('kn-con').value); if (!c) return;
    const cfg = c.camposConfig.map((f) => `<div class="form-group"><label>${esc(f.rotulo)}${f.obrigatorio ? ' <span class="required">*</span>' : ''}</label><input data-cfg="${f.id}"></div>`).join('');
    const seg = c.camposSegredo.map((f) => `<div class="form-group"><label>🔐 ${esc(f.rotulo)}${f.obrigatorio ? ' <span class="required">*</span>' : ''}</label>
      ${f.arquivo ? `<input type="file" data-seg="${f.id}" accept=".pfx,.p12">` : `<input type="password" autocomplete="new-password" data-seg="${f.id}">`}</div>`).join('');
    document.getElementById('kn-campos').innerHTML = cfg + (seg ? `<p class="kc-ajuda">🔐 Credenciais vão cifradas para o cofre do servidor e nunca voltam para a tela.</p>${seg}` : '');
  }
  const lerArquivo64 = (f) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => erro(new Error('Não consegui ler o arquivo do certificado.')); r.readAsDataURL(f); });
  async function salvarConta(btn) {
    const corpoReq = { conector: document.getElementById('kn-con').value, nome: document.getElementById('kn-nome').value, config: {}, segredo: {} };
    document.querySelectorAll('#kn-campos [data-cfg]').forEach((i) => { corpoReq.config[i.dataset.cfg] = i.value; });
    let r;
    try {
      await drgSubmit(btn, async () => {
        for (const i of document.querySelectorAll('#kn-campos [data-seg]')) {
          if (i.type === 'file') { if (i.files[0]) corpoReq.segredo[i.dataset.seg] = await lerArquivo64(i.files[0]); }
          else if (i.value) corpoReq.segredo[i.dataset.seg] = i.value;
        }
        r = await req('POST', '/cobranca/contas', corpoReq);
        return r.mensagem;
      }, { msg: 'kc-msg' });
    } catch (_) { return; }
    const urlWh = api() + r.webhookCaminho;
    const temWh = (K.conectores.find((c) => c.id === corpoReq.conector) || {}).capacidades.webhook;
    modal('✓ Conta cadastrada', `
      <p>${esc(r.mensagem.replace(/^✓\s*/, ''))}</p>
      ${temWh ? `<div class="kc-aviso">Copie AGORA o endereço do webhook e cadastre no painel do banco/Asaas — ele não aparece de novo (por segurança). Sem ele, a baixa continua automática pela consulta a cada 30 minutos.</div>
      <div class="kc-copia"><input id="kc-wh" readonly value="${esc(urlWh)}"><button type="button" class="btn btn-outline" onclick="KCont.copiar('kc-wh',this)">Copiar</button></div>` : ''}
      <div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.contasCobranca()">Ver as contas</button></div>`);
  }
  async function testarConta(btn, id) {
    try { await drgSubmit(btn, async () => (await req('POST', `/cobranca/contas/${id}/testar`, {})).mensagem, { msg: 'kc-msg' }); } catch (_) {}
  }
  async function acaoConta(btn, id, acao) {
    if (acao === 'desativar' && !(await drgConfirmar('Desativar esta conta de cobrança? As cobranças já emitidas continuam valendo.', { ok: 'Desativar', perigo: true }))) return;
    try { await drgSubmit(btn, async () => (await req('POST', `/cobranca/contas/${id}/${acao}`, {})).mensagem, { msg: 'kc-msg' }); await contasCobranca(); } catch (_) {}
  }
  function ambienteConta(id, ambiente) {
    const c = (K.cobContas || []).find((x) => x.id === id) || {};
    if (ambiente === 'teste') {
      return (async () => { try { await req('POST', `/cobranca/contas/${id}/ambiente`, { ambiente: 'teste' }); } catch (e) { drgMsg('kc-msg', 'erro', e.message); return; } contasCobranca(); })();
    }
    modal('💰 Ligar PRODUÇÃO', `
      <p>A partir daqui, as cobranças emitidas pela conta <b>${esc(c.nome)}</b> são <b>reais</b>: os clientes recebem boleto/Pix de verdade.</p>
      <p class="kc-ajuda">Antes: teste a conexão, emita uma cobrança de teste e confira no painel do banco.</p>
      <div class="form-group"><label>Digite <b>PRODUCAO</b> para confirmar</label><input id="kp-conf" autocomplete="off"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.contasCobranca()">Voltar</button>
        <button type="button" class="btn btn-primary" style="background:#C62828;border-color:#C62828" onclick="KCont.confirmarProducao(this,${id})">Ligar produção</button></div>`);
  }
  async function confirmarProducao(btn, id) {
    try {
      await drgSubmit(btn, async () => (await req('POST', `/cobranca/contas/${id}/ambiente`, { ambiente: 'producao', confirmacao: document.getElementById('kp-conf').value })).mensagem,
        { msg: 'kc-msg', depois: seAberto(contasCobranca), espera: 1500 });
      btn.disabled = true;
    } catch (_) {}
  }

  /* ── CNAB 240: remessa (download), retorno (upload), histórico ── */
  function baixarTexto(nome, conteudo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([conteudo], { type: 'text/plain' })); a.download = nome;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function remessa(btn, id) {
    try {
      await drgSubmit(btn, async () => { const r = await req('POST', `/cobranca/contas/${id}/remessa`, {}); baixarTexto(r.nome, r.conteudo); return r.mensagem; }, { msg: 'kc-msg' });
    } catch (_) {}
  }
  async function retorno(input, id) {
    const f = input.files && input.files[0]; if (!f) return;
    const lbl = input.closest('label'); const original = lbl.innerHTML;
    lbl.classList.add('disabled'); lbl.style.pointerEvents = 'none'; lbl.firstChild && (lbl.childNodes[1].textContent = ' ⏳ Lendo… aguarde');
    try {
      const conteudo = await f.text();
      const r = await req('POST', `/cobranca/contas/${id}/retorno`, { conteudo, nome: f.name });
      drgMsg('kc-msg', r.rejeitados ? 'erro' : 'ok', r.mensagem + (r.avisos && r.avisos.length ? ' ' + r.avisos.join(' | ') : ''));
    } catch (e) { drgMsg('kc-msg', 'erro', e.message); }
    finally { lbl.innerHTML = original; lbl.style.pointerEvents = ''; lbl.classList.remove('disabled'); }
  }
  async function arquivos(id) {
    let r; try { r = await req('GET', `/cobranca/contas/${id}/arquivos`); } catch (e) { return drgMsg('kc-msg', 'erro', e.message); }
    const linhas = (r.arquivos || []).map((a) => `<tr><td>${a.tipo === 'remessa' ? '📤 remessa' : '📥 retorno'}${a.sequencial ? ' nº ' + a.sequencial : ''}</td><td>${dBR(a.criado_em)}</td>
      <td><small>${a.tipo === 'remessa' ? `${a.resumo.titulos} título(s) · ${brl(a.resumo.totalC)}` : `${a.resumo.itens} item(ns) · ${a.resumo.pagos} pago(s) · ${a.resumo.rejeitados} rejeitado(s)`}</small></td>
      <td><button type="button" class="btn btn-sm btn-outline" onclick="KCont.baixarArquivo(this,${a.id})">Baixar</button></td></tr>`).join('');
    modal('📄 Arquivos CNAB', `${linhas ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Arquivo</th><th>Data</th><th>Resumo</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>` : '<div class="kc-vazio">Nenhum arquivo ainda.</div>'}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.contasCobranca()">Voltar</button></div>`);
  }
  async function baixarArquivo(btn, id) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api/cobranca/arquivos/${id}`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const nome = (/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '') || [])[1] || `cnab_${id}.txt`;
        baixarTexto(nome, await r.text()); return 'Arquivo baixado.';
      }, { msg: 'kc-msg' });
    } catch (_) {}
  }

  /* ══════════ RÉGUA DE LEMBRETES ══════════ */
  async function regua() {
    let r, pv;
    try { [r, pv] = await Promise.all([req('GET', '/regua'), req('GET', '/regua/previa')]); } catch (e) { return modal('Régua de lembretes', erroCard(e.message)); }
    K.regua = r;
    const resp = K.eu && K.eu.responsavel, ed = pode('financeiro');
    const g = r.regua, c = r.canal;
    const etapas = g.etapas.map((e, i) => `<div class="kc-etapa" data-i="${i}">
      <div class="form-row"><div class="form-group"><label>Quando (dias; negativo = antes do vencimento)</label><input class="kr-dias" type="number" value="${e.dias}"></div>
        <div class="form-group"><label>Assunto</label><input class="kr-assunto" value="${esc(e.assunto)}"></div></div>
      <div class="form-group"><label>Texto</label><textarea class="kr-texto" rows="4">${esc(e.texto)}</textarea></div><input type="hidden" class="kr-id" value="${esc(e.id)}"></div>`).join('');
    const prev = (pv.avisos || []).map((a) => `<li><b>${esc(a.empresa)}</b> &lt;${esc(a.para)}&gt; — ${esc(a.assunto)}</li>`).join('');
    modal('<i class="fa-solid fa-bell"></i> Régua de lembretes', `
      <div class="kc-aviso" style="${g.ligada ? 'background:#E8F5E9;color:#1B5E20;border-left-color:#2E7D32' : ''}">${g.ligada ? '✓ LIGADA — os lembretes saem todo dia às 9h, um por título e etapa.' : 'Desligada — nada é enviado. Configure o e-mail, mande um teste, confira a prévia e ligue.'}</div>
      <h4 class="kc-sub">1. E-mail de envio (o do próprio escritório)</h4>
      ${c ? `<p class="kc-ajuda">Configurado: <b>${esc(c.remetente)}</b> via ${esc(c.host)}:${c.porta} ${c.senhaConfigurada ? '· senha no cofre 🔐' : '· sem senha'}</p>` : '<p class="kc-ajuda">Ainda não configurado.</p>'}
      ${resp ? `<div class="form-row"><div class="form-group"><label>Servidor SMTP</label><input id="kr-host" value="${esc((c && c.host) || '')}" placeholder="smtp.gmail.com / smtp.office365.com"></div>
        <div class="form-group"><label>Porta</label><input id="kr-porta" type="number" value="${(c && c.porta) || 587}"></div></div>
      <div class="form-row"><div class="form-group"><label>Usuário (e-mail)</label><input id="kr-user" value="${esc((c && c.usuario) || '')}"></div>
        <div class="form-group"><label>🔐 Senha / senha de app</label><input id="kr-senha" type="password" autocomplete="new-password" placeholder="${c && c.senhaConfigurada ? '(mantida — preencha só para trocar)' : ''}"></div></div>
      <div class="form-row"><div class="form-group"><label>Remetente</label><input id="kr-rem" value="${esc((c && c.remetente) || '')}"></div>
        <div class="form-group"><label>Nome do remetente</label><input id="kr-nome" value="${esc((c && c.nomeRemetente) || '')}" placeholder="Escritório Modelo"></div></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.salvarCanalRegua(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar e-mail de envio</button></div>` : '<p class="kc-ajuda">Só o responsável configura o e-mail de envio.</p>'}
      ${ed && c ? `<div class="kc-acoes"><input id="kr-teste" type="email" placeholder="mandar teste para…" style="min-height:40px"><button type="button" class="btn btn-outline" onclick="KCont.testarRegua(this)"><i class="fa-solid fa-paper-plane"></i> Enviar teste</button></div>` : ''}
      <h4 class="kc-sub">2. Etapas e textos</h4>
      <p class="kc-ajuda">Variáveis: ${r.variaveis.map((v) => `<code>{${v}}</code>`).join(' ')} — {pagamento} traz o link/boleto/Pix da cobrança.</p>
      <div id="kr-etapas">${etapas}</div>
      <div class="form-group"><label>Assinatura ({escritorio})</label><input id="kr-assin" value="${esc(g.assinatura || '')}" placeholder="Escritório Modelo — (11) 4000-0000"></div>
      <div class="form-group"><label>Cópia de cada lembrete para (opcional)</label><input id="kr-copia" type="email" value="${esc(g.copiaPara || '')}"></div>
      <h4 class="kc-sub">3. Prévia de hoje (${dBR(pv.hoje)})</h4>
      ${prev ? `<ul class="kc-previa">${prev}</ul>` : '<p class="kc-ajuda">Ninguém receberia lembrete hoje.</p>'}
      ${(pv.semEmail || []).length ? `<div class="kc-aviso" style="cursor:pointer" onclick="KCont.fechar();KCont.aba('empresas')" title="Abrir o cadastro das empresas">Sem e-mail no cadastro (não recebem): ${pv.semEmail.map(esc).join(', ')} — clique para completar</div>` : ''}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">
        ${ed ? `<button type="button" class="btn ${g.ligada ? 'btn-outline' : 'btn-primary'}" onclick="KCont.salvarRegua(this,${!g.ligada})">${g.ligada ? '⏸ Desligar e salvar' : '▶ Salvar e LIGAR'}</button>
        <button type="button" class="btn btn-outline" onclick="KCont.salvarRegua(this,${g.ligada})"><i class="fa-solid fa-floppy-disk"></i> Só salvar</button>
        ${g.ligada ? '<button type="button" class="btn btn-outline" onclick="KCont.rodarRegua(this)"><i class="fa-solid fa-play"></i> Rodar agora</button>' : ''}` : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.historicoRegua()">Histórico</button>
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button>
      </div>`);
  }
  async function salvarCanalRegua(btn) {
    const g = (i) => document.getElementById(i).value;
    try { await drgSubmit(btn, async () => (await req('PUT', '/regua/canal', { host: g('kr-host'), porta: Number(g('kr-porta')), usuario: g('kr-user'), senha: g('kr-senha'), remetente: g('kr-rem') || g('kr-user'), nomeRemetente: g('kr-nome') })).mensagem, { msg: 'kc-msg', depois: seAberto(regua), espera: 1500 }); } catch (_) {}
  }
  async function testarRegua(btn) {
    try { await drgSubmit(btn, async () => (await req('POST', '/regua/testar', { para: document.getElementById('kr-teste').value })).mensagem, { msg: 'kc-msg' }); } catch (_) {}
  }
  async function salvarRegua(btn, ligada) {
    const etapas = [...document.querySelectorAll('#kr-etapas .kc-etapa')].map((d) => ({ id: d.querySelector('.kr-id').value, dias: Number(d.querySelector('.kr-dias').value),
      assunto: d.querySelector('.kr-assunto').value, texto: d.querySelector('.kr-texto').value }));
    if (ligada && !(K.regua && K.regua.regua.ligada) && !(await drgConfirmar('Ligar a régua? A partir de hoje, às 9h, os clientes da prévia recebem lembretes por e-mail.', { ok: 'Ligar' }))) return;
    try { await drgSubmit(btn, async () => (await req('PUT', '/regua', { ligada, etapas, assinatura: document.getElementById('kr-assin').value, copiaPara: document.getElementById('kr-copia').value })).mensagem, { msg: 'kc-msg', depois: seAberto(regua), espera: 1500 }); } catch (_) {}
  }
  async function rodarRegua(btn) {
    if (!(await drgConfirmar('Enviar agora os lembretes da prévia de hoje?', { ok: 'Enviar' }))) return;
    try { await drgSubmit(btn, async () => (await req('POST', '/regua/rodar', {})).mensagem, { msg: 'kc-msg' }); } catch (_) {}
  }
  async function historicoRegua() {
    let r; try { r = await req('GET', '/regua/historico'); } catch (e) { return drgMsg('kc-msg', 'erro', e.message); }
    const lin = (r.envios || []).map((e) => `<tr><td>${dBR(e.criado_em)}</td><td>${esc(e.para)}</td><td>${esc(e.assunto)}</td>
      <td>${e.status === 'enviado' ? '<span class="kc-badge">enviado</span>' : `<span class="kc-badge off">${esc(e.status)}</span>${e.erro ? `<br><small>${esc(e.erro)}</small>` : ''}`}</td></tr>`).join('');
    modal('📣 Histórico da régua', `${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Data</th><th>Para</th><th>Assunto</th><th>Situação</th></tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nenhum lembrete enviado ainda.</div>'}
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.regua()">Voltar</button></div>`);
  }


  /* ══════════ NFS-e DO HONORÁRIO (Emissor Nacional) ══════════ */
  const AMB = (tp) => (tp === 1 ? '<span class="kc-badge" style="background:#FFEBEE;color:#B71C1C">PRODUÇÃO</span>' : '<span class="kc-badge off">TESTE — sem valor fiscal</span>');
  async function configNfse() {
    let r; try { r = await req('GET', '/nfse/config'); } catch (e) { return modal('NFS-e', erroCard(e.message)); }
    K.nfse = r;
    const n = r.nfse, resp = K.eu && K.eu.responsavel, ib = n.ibscbs || {};
    const ck = r.checklist.itens.map((i) => `<li style="color:${i.ok ? '#1B5E20' : '#B71C1C'}">${i.ok ? '✓' : '✗'} ${esc(i.texto)}${i.detalhe ? `<br><small>${esc(i.detalhe)}</small>` : ''}</li>`).join('');
    const sel = (id, ops, v) => `<select id="${id}">${Object.entries(ops).map(([k, t]) => `<option value="${k}" ${String(v) === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    const dis = resp ? '' : 'disabled';
    modal('<i class="fa-solid fa-file-invoice"></i> NFS-e do honorário', `
      <p>Ambiente: ${AMB(n.tpAmb)}</p>
      <ul class="kc-previa" style="list-style:none;padding-left:0">${ck}</ul>
      ${resp ? '' : '<p class="kc-ajuda">Só o responsável altera a configuração da NFS-e.</p>'}
      <h4 class="kc-sub">1. Certificado A1 do escritório (e-CNPJ)</h4>
      ${n.certificado ? `<p class="kc-ajuda">No cofre 🔐: <b>${esc(n.certificado.titular)}</b> — válido até ${dBR(n.certificado.validade)}</p>` : '<p class="kc-ajuda">Ainda não enviado. A Sefin exige que a nota seja assinada pelo próprio escritório (procuração não serve na API).</p>'}
      ${resp ? `<div class="form-row"><div class="form-group"><label>Arquivo .pfx / .p12</label><input type="file" id="kn-pfx" accept=".pfx,.p12"></div>
        <div class="form-group"><label>🔐 Senha do certificado</label><input type="password" id="kn-pfx-senha" autocomplete="new-password"></div></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.salvarCertNfse(this)"><i class="fa-solid fa-lock"></i> Guardar certificado no cofre</button></div>` : ''}
      <h4 class="kc-sub">2. Dados do emitente</h4>
      <div class="form-row"><div class="form-group"><label>CNPJ do escritório</label><input id="kn-cnpj" value="${esc(n.cnpj)}" ${dis} placeholder="vem do certificado"></div>
        <div class="form-group"><label>Inscrição municipal</label><input id="kn-im" value="${esc(n.im)}" ${dis}></div></div>
      <div class="form-row"><div class="form-group"><label>Município — código IBGE (7 dígitos)</label><input id="kn-cmun" value="${esc(n.cMun)}" ${dis} placeholder="ex.: 3550308 São Paulo"></div>
        <div class="form-group"><label>Regime no Simples</label>${sel('kn-simples', { '': '— escolha —', ...r.simples }, n.simples)}</div></div>
      <div class="form-row"><div class="form-group"><label>% aproximado de tributos do Simples (ME/EPP)</label><input id="kn-ptot" value="${n.pTotTribSN == null ? '' : String(n.pTotTribSN).replace('.', ',')}" ${dis} placeholder="alíquota efetiva do DAS, ex.: 6,5"></div>
        <div class="form-group"><label>Apuração no Simples</label>${sel('kn-regsn', { 1: 'Tributos federais e municipal pelo Simples', 2: 'Federais pelo Simples, ISS fora', 3: 'Federais e municipal fora do Simples' }, n.regimeSN)}</div></div>
      <h4 class="kc-sub">3. Serviço</h4>
      <div class="form-row"><div class="form-group"><label>Código nacional do serviço (cTribNac)</label><input id="kn-cod" value="${esc(n.codServico)}" ${dis}><small>171901 = contabilidade (LC 116, item 17.19)</small></div>
        <div class="form-group"><label>NBS (opcional)</label><input id="kn-nbs" value="${esc(n.nbs)}" ${dis}></div></div>
      <div class="form-group"><label>Descrição padrão (vai antes da descrição do lançamento)</label><input id="kn-desc" value="${esc(n.descricaoPadrao)}" ${dis}></div>
      <div class="form-row"><div class="form-group"><label>Série da DPS</label><input id="kn-serie" value="${esc(n.serie)}" ${dis}></div>
        <div class="form-group"><label>Próximo número da DPS (${n.tpAmb === 1 ? 'produção' : 'teste'})</label><input id="kn-prox" type="number" min="1" value="${n.proximoNumero}" ${dis}><small>Só sobe. Ajuste se o escritório já emitiu DPS nesta série por outro sistema.</small></div></div>
      <details><summary class="kc-ajuda">IBS/CBS (reforma tributária) — opcional; confira com a tabela oficial antes de preencher</summary>
        <div class="form-row"><div class="form-group"><label>cIndOp</label><input id="kn-indop" value="${esc(ib.indOp)}" ${dis}></div>
          <div class="form-group"><label>CST</label><input id="kn-cst" value="${esc(ib.cst)}" ${dis}></div>
          <div class="form-group"><label>cClassTrib</label><input id="kn-cct" value="${esc(ib.cClassTrib)}" ${dis}></div></div></details>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">
        ${resp ? `<button type="button" class="btn btn-primary" onclick="KCont.salvarConfigNfse(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar</button>
        ${n.tpAmb === 1 ? '<button type="button" class="btn btn-outline" onclick="KCont.ambienteNfse(this,\'teste\')">Voltar para TESTE</button>'
          : '<button type="button" class="btn btn-outline" style="color:#C62828;border-color:#C62828" onclick="KCont.producaoNfse()">Ligar PRODUÇÃO</button>'}` : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button>
      </div>`);
  }
  async function salvarCertNfse(btn) {
    const f = document.getElementById('kn-pfx').files[0];
    try {
      await drgSubmit(btn, async () => {
        if (!f) throw new Error('Escolha o arquivo do certificado (.pfx ou .p12).');
        return (await req('PUT', '/nfse/certificado', { pfx: await lerArquivo64(f), senha: document.getElementById('kn-pfx-senha').value })).mensagem;
      }, { msg: 'kc-msg', depois: seAberto(configNfse), espera: 1500 });
    } catch (_) {}
  }
  async function salvarConfigNfse(btn) {
    const g = (i) => document.getElementById(i).value;
    const corpoReq = { cnpj: g('kn-cnpj'), im: g('kn-im'), cMun: g('kn-cmun'), simples: g('kn-simples'), pTotTribSN: g('kn-ptot'), regimeSN: g('kn-regsn'),
      codServico: g('kn-cod'), nbs: g('kn-nbs'), descricaoPadrao: g('kn-desc'), serie: g('kn-serie'), ibscbs: { indOp: g('kn-indop'), cst: g('kn-cst'), cClassTrib: g('kn-cct') } };
    if (Number(g('kn-prox')) !== (K.nfse && K.nfse.nfse.proximoNumero)) corpoReq.proximoNumero = Number(g('kn-prox'));
    try { await drgSubmit(btn, async () => (await req('PUT', '/nfse/config', corpoReq)).mensagem, { msg: 'kc-msg', depois: seAberto(configNfse), espera: 1500 }); } catch (_) {}
  }
  async function ambienteNfse(btn, ambiente) {
    try { await drgSubmit(btn, async () => (await req('PUT', '/nfse/ambiente', { ambiente, confirmacao: ambiente === 'producao' ? document.getElementById('knp-conf').value : '' })).mensagem,
      { msg: 'kc-msg', depois: seAberto(configNfse), espera: 1500 }); btn.disabled = true; } catch (_) {}
  }
  function producaoNfse() {
    modal('💰 NFS-e em PRODUÇÃO', `
      <p>A partir daqui, as notas emitidas são <b>reais</b>: têm valor fiscal, geram ISS e vão para o cliente.</p>
      <p class="kc-ajuda">O checklist exige ao menos uma nota autorizada no ambiente de teste.</p>
      <div class="form-group"><label>Digite <b>PRODUCAO</b> para confirmar</label><input id="knp-conf" autocomplete="off"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.configNfse()">Voltar</button>
        <button type="button" class="btn btn-primary" style="background:#C62828;border-color:#C62828" onclick="KCont.ambienteNfse(this,'producao')">Ligar produção</button></div>`);
  }
  async function emitirNfse(btn, id) {
    const l = (K.lanc || []).find((x) => x.id === id) || {};
    if (!(await drgConfirmar(`Emitir a NFS-e de ${esc(l.descricao || '')} (${brl(l.valorC)}) para ${esc(l.empresa || 'o cliente')}?`, { ok: 'Emitir' }))) return;
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', '/nfse/emitir', { lancamentoId: id }); return r.mensagem; }, { msg: 'kf-nf-msg', texto: '⏳ Transmitindo à Sefin... aguarde ~15s' }); }
    catch (e) { await telaFinanceiro(); drgMsg('kf-nf-msg', 'erro', e.message); const m = document.getElementById('kf-nf-msg'); if (m) m.scrollIntoView({ block: 'center' }); return; }
    await telaFinanceiro(); drgMsg('kf-nf-msg', 'ok', r.mensagem); verNfse(id);
  }
  async function loteNfse(btn) {
    const comp = document.getElementById('kf-nf-comp').value;
    if (!(await drgConfirmar(`Emitir a NFS-e de todos os títulos a receber de ${cBR(comp)} que ainda não têm nota?`, { ok: 'Emitir' }))) return;
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', '/nfse/lote', { competencia: comp }); return r.mensagem; }, { msg: 'kf-nf-msg', texto: '⏳ Emitindo... aguarde (~10s por nota)' }); } catch (_) { return; }
    await telaFinanceiro();
    drgMsg('kf-nf-msg', r.rejeitadas.length || r.erros.length ? 'erro' : 'ok', r.mensagem);
  }
  function verNfse(id) {
    const l = (K.lanc || []).find((x) => x.id === id); if (!l || !l.nfse) return;
    const n = l.nfse, ed = pode('financeiro');
    const erros = (n.erros || []).map((e) => `<li>${esc(e.codigo)} ${esc(e.descricao)}${e.complemento ? ` <small>(${esc(e.complemento)})</small>` : ''}</li>`).join('');
    modal('🧾 NFS-e', `
      <p><b>${esc(n.tomador)}</b> · ${brl(n.valorC)} · competência ${cBR(n.competencia)}<br>${AMB(n.tpAmb)} <span class="kc-badge ${n.status === 'autorizada' ? '' : 'off'}">${esc(n.status)}</span></p>
      ${n.numero ? `<p>Número: <b>${esc(n.numero)}</b> · DPS série ${esc(n.serie)} nº ${n.nDps}</p>` : `<p class="kc-ajuda">DPS série ${esc(n.serie)} nº ${n.nDps}</p>`}
      ${n.chave ? `<div class="form-group"><label>Chave de acesso</label><div class="kc-copia"><input id="kc-nf-chave" readonly value="${esc(n.chave)}"><button type="button" class="btn btn-outline" onclick="KCont.copiar('kc-nf-chave',this)">Copiar</button></div></div>` : ''}
      <p class="kc-ajuda">${esc(n.descricao)}</p>
      ${erros ? `<div class="kc-aviso" style="background:#FFEBEE;color:#B71C1C;border-left-color:#C62828">${n.status === 'erro' ? 'A Sefin não confirmou a resposta. Ao tentar de novo, o sistema consulta antes de reenviar — não duplica.' : 'Motivo da recusa (corrija o cadastro e emita de novo):'}<ul>${erros}</ul></div>` : ''}
      ${n.status === 'cancelada' ? `<div class="kc-aviso">Cancelada ${dBR(n.canceladaEm)} — ${esc(n.motivoCancelamento)}</div>` : ''}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">
        ${n.chave ? `<button type="button" class="btn btn-outline" onclick="KCont.baixarNfse(this,${n.id},'danfse')"><i class="fa-solid fa-file-pdf"></i> DANFSe (PDF)</button>
        <button type="button" class="btn btn-outline" onclick="KCont.baixarNfse(this,${n.id},'xml')"><i class="fa-solid fa-file-code"></i> XML</button>` : ''}
        ${ed && n.status === 'autorizada' ? `<button type="button" class="btn btn-outline" style="color:#C62828;border-color:#C62828" onclick="KCont.cancelarNfse(${l.id})">Cancelar nota</button>` : ''}
        <button type="button" class="btn btn-primary" onclick="KCont.fechar()">Fechar</button>
      </div>`);
  }
  function cancelarNfse(lid) {
    const l = (K.lanc || []).find((x) => x.id === lid); if (!l || !l.nfse) return;
    const mot = (K.nfse && K.nfse.motivos) || { 1: 'Erro na emissão', 2: 'Serviço não prestado', 9: 'Outros' };
    modal('Cancelar NFS-e', `
      <p>Nota <b>${esc(l.nfse.numero || l.nfse.nDps)}</b> de ${esc(l.nfse.tomador)} — ${brl(l.nfse.valorC)}.</p>
      <div class="form-group"><label>Motivo</label><select id="knc-mot">${Object.entries(mot).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select></div>
      <div class="form-group"><label>Explique (mínimo 15 caracteres)</label><textarea id="knc-txt" rows="3" maxlength="255"></textarea></div>
      <p class="kc-ajuda">O título a receber continua como está — cancele ou ajuste o lançamento à parte, se for o caso.</p>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.verNfse(${lid})">Voltar</button>
        <button type="button" class="btn btn-primary" style="background:#C62828;border-color:#C62828" onclick="KCont.confirmarCancNfse(this,${l.nfse.id})">Cancelar na Sefin</button></div>`);
  }
  async function confirmarCancNfse(btn, id) {
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', `/nfse/${id}/cancelar`, { cMotivo: document.getElementById('knc-mot').value, xMotivo: document.getElementById('knc-txt').value }); return r.mensagem; }, { msg: 'kc-msg', texto: '⏳ Cancelando na Sefin... aguarde' }); } catch (_) { return; }
    fechar(); await telaFinanceiro(); drgMsg('kf-nf-msg', 'ok', r.mensagem);
  }
  async function baixarNfse(btn, id, tipo) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api/nfse/${id}/${tipo}`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const nome = (/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '') || [])[1] || `nfse_${id}.${tipo === 'xml' ? 'xml' : 'pdf'}`;
        const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = nome;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        return 'Arquivo baixado.';
      }, { msg: 'kc-msg', texto: tipo === 'danfse' ? '⏳ Buscando o PDF oficial... aguarde' : undefined });
    } catch (_) {}
  }


  /* ══════════ F2 — OPERACIONAL: tarefas, calendário de obrigações, documentos, portal ══════════ */
  K.op = { de: null, ate: null, status: 'aberta', responsavel: '', empresa: '' };
  const nomeDe = (uid) => {
    if (!uid) return '—';
    const e = (K.equipe || []).find((x) => x.uid === uid);
    const u = ((gAuth() && gAuth().users) || []).find((x) => String(x.id) === uid || x.username === uid);
    return (e && e.nome) || (u && (u.name || u.username)) || uid;
  };
  async function carregarEquipe() {
    if (K.equipe) return;
    try { K.equipe = (await req('GET', '/equipe')).equipe || []; } catch (_) { K.equipe = []; }
    for (const u of ((gAuth() && gAuth().users) || [])) { const id = String(u.id || u.username); if (!K.equipe.some((x) => x.uid === id)) K.equipe.push({ uid: id, nome: u.name || u.username }); }
  }
  const selResp = (id, atual) => `<select id="${id}"><option value="">— ninguém —</option>${(K.equipe || []).map((u) => `<option value="${esc(u.uid)}" ${u.uid === atual ? 'selected' : ''}>${esc(u.nome || u.uid)}</option>`).join('')}</select>`;
  const selEmp = (id, atual, vazio) => `<select id="${id}"><option value="">${vazio || '— geral do escritório —'}</option>${(K.empresas || []).map((e) => `<option value="${e.id}" ${String(e.id) === String(atual) ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select>`;
  const somaDiasISO = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

  async function telaOperacional() {
    if (!naAba('operacional')) return;
    const h = hojeISO();
    if (!K.op.de) { K.op.de = h.slice(0, 8) + '01'; K.op.ate = somaDiasISO(h, 45); }
    let pn, ls;
    try {
      await carregarEquipe();
      if (!K.empresas.length) K.empresas = (await req('GET', '/empresas')).empresas || [];
      const q = `?de=${K.op.de}&ate=${K.op.ate}${K.op.status ? '&status=' + K.op.status : ''}${K.op.responsavel ? '&responsavel=' + encodeURIComponent(K.op.responsavel) : ''}${K.op.empresa ? '&empresa=' + K.op.empresa : ''}`;
      [pn, ls] = await Promise.all([req('GET', '/operacional/painel'), req('GET', '/tarefas' + q)]);
    } catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('operacional')) return;
    K.tarefas = ls.tarefas || [];
    const ed = pode('operacional');
    const card = (t, v, sub, cor, click) => `<div class="card kc-kpi" ${click ? `style="cursor:pointer" onclick="${click}" title="clique para ver"` : ''}><small>${t}</small><b style="${cor ? 'color:' + cor : ''}">${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const kpis = [
      card('Atrasadas', pn.atrasadas, pn.atrasadas ? 'clique para ver' : 'nenhuma 👍', pn.atrasadas ? '#B71C1C' : '#1B5E20', pn.atrasadas ? 'KCont.filtroOp(\'atrasadas\')' : ''),
      card('Vencem hoje', pn.hoje, dBR(h), pn.hoje ? '#E65100' : '', pn.hoje ? 'KCont.filtroOp(\'hoje\')' : ''),
      card('Próximos 7 dias', pn.semana, '', '', pn.semana ? 'KCont.filtroOp(\'semana\')' : ''),
      card('Em aberto', pn.abertas, (pn.porResponsavel || []).slice(0, 3).map((r) => `${esc(r.responsavel ? nomeDe(r.responsavel) : "sem responsável")}: ${r.abertas}${r.atrasadas ? ` (${r.atrasadas} atras.)` : ''}`).join(' · ')),
      card('Arquivos novos do cliente', pn.documentosNovos, pn.documentosNovos ? 'clique para abrir' : 'pelo portal', pn.documentosNovos ? '#0D47A1' : '', pn.documentosNovos ? 'KCont.caixaEntrada()' : ''),
    ].join('');
    const st = { aberta: 'em aberto', feita: 'feita', dispensada: 'dispensada' };
    const linhas = K.tarefas.map((t) => {
      const atras = t.status === 'aberta' && t.vencimento < h;
      return `<tr>
      <td style="white-space:nowrap;${atras ? 'color:#B71C1C;font-weight:700' : t.vencimento === h && t.status === 'aberta' ? 'color:#E65100;font-weight:700' : ''}">${dBR(t.vencimento)}${atras ? '<br><small>atrasada</small>' : ''}</td>
      <td>${esc(t.empresa || 'Escritório')}</td>
      <td>${esc(t.titulo)}${t.descricao ? `<br><small>${esc(t.descricao)}</small>` : ''}${t.documentos ? `<br><small>📎 ${t.documentos} anexo(s)</small>` : ''}${t.protocolo ? `<br><small>protocolo ${esc(t.protocolo)}</small>` : ''}${t.status === 'dispensada' && t.observacao ? `<br><small>${esc(t.observacao)}</small>` : ''}</td>
      <td>${esc(nomeDe(t.responsavel))}</td>
      <td><span class="kc-badge ${t.status === 'aberta' ? '' : 'off'}">${st[t.status]}</span></td>
      ${ed ? `<td><div class="kc-linha-btns">${t.status === 'aberta'
        ? `<button type="button" class="btn btn-sm btn-primary" onclick="KCont.concluirTarefa(${t.id})">✓ Concluir</button>
           <button type="button" class="btn btn-sm btn-outline" onclick="KCont.editarTarefa(${t.id})">Editar</button>
           <button type="button" class="btn btn-sm btn-outline" onclick="KCont.dispensarTarefa(${t.id})">Dispensar</button>`
        : `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.reabrirTarefa(this,${t.id})">Reabrir</button>`}</div></td>` : ''}</tr>`;
    }).join('');
    corpo(`<div class="kc-kpis">${kpis}</div>
      <div class="card" style="padding:16px;margin:14px 0">
        <div class="kc-filtros">
          <label>De <input type="date" id="ko-de" value="${K.op.de}"></label>
          <label>Até <input type="date" id="ko-ate" value="${K.op.ate}"></label>
          <label>Situação <select id="ko-st"><option value="">todas</option>${Object.entries(st).map(([k, v]) => `<option value="${k}" ${K.op.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label>Responsável ${selResp('ko-resp', K.op.responsavel).replace('— ninguém —', 'todos')}</label>
          <label>Empresa ${selEmp('ko-emp', K.op.empresa, 'todas')}</label>
          <button type="button" class="btn btn-outline" onclick="KCont.filtrarOp()"><i class="fa-solid fa-filter"></i> Filtrar</button>
        </div>
        ${linhas ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Prazo</th><th>Empresa</th><th>Tarefa</th><th>Responsável</th><th>Situação</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${linhas}</tbody></table></div>`
          : '<div class="kc-vazio">Nenhuma tarefa no filtro. Gere as obrigações do mês abaixo.</div>'}
        <div id="ko-msg" class="form-msg kc-msg"></div>
      </div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <b>📅 Calendário de obrigações</b> <small>— cada empresa recebe as obrigações do regime dela (ajuste em Empresas → Obrigações); recorrentes entram junto</small>
        <div class="kc-acoes">
          ${ed ? `<input type="month" id="ko-mes" value="${compHoje()}" style="min-height:40px">
          <button type="button" class="btn btn-primary" onclick="KCont.gerarTarefas(this)"><i class="fa-solid fa-calendar-plus"></i> Gerar tarefas do mês</button>
          <button type="button" class="btn btn-outline" onclick="KCont.novaTarefa()"><i class="fa-solid fa-plus"></i> Nova tarefa</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.modelos()"><i class="fa-solid fa-repeat"></i> Tarefas recorrentes</button>
          <button type="button" class="btn btn-outline" onclick="KCont.caixaEntrada()"><i class="fa-solid fa-inbox"></i> Arquivos do cliente</button>
        </div>
        <p class="kc-ajuda">Depois da primeira geração, o servidor gera sozinho todo dia (sem duplicar). Mês de trabalho = o mês em que as guias vencem.</p>
        <div id="ko-ger-msg" class="form-msg kc-msg"></div>
      </div>`);
  }
  function filtroOp(tipo) {
    const h = hojeISO();
    K.op.status = 'aberta';
    if (tipo === 'atrasadas') { K.op.de = '2000-01-01'; K.op.ate = somaDiasISO(h, -1); }
    if (tipo === 'hoje') { K.op.de = h; K.op.ate = h; }
    if (tipo === 'semana') { K.op.de = somaDiasISO(h, 1); K.op.ate = somaDiasISO(h, 7); }
    telaOperacional();
  }
  function filtrarOp() {
    const g = (i) => document.getElementById(i).value;
    Object.assign(K.op, { de: g('ko-de'), ate: g('ko-ate'), status: g('ko-st'), responsavel: g('ko-resp'), empresa: g('ko-emp') });
    telaOperacional();
  }
  async function gerarTarefas(btn) {
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', '/tarefas/gerar', { mes: document.getElementById('ko-mes').value }); return r.mensagem; }, { msg: 'ko-ger-msg' }); } catch (_) { return; }
    await telaOperacional(); drgMsg('ko-ger-msg', 'ok', r.mensagem);
  }
  function tarefaDe(id) { return (K.tarefas || []).find((t) => t.id === id) || {}; }
  function novaTarefa() { editarTarefa(0); }
  function editarTarefa(id) {
    const t = id ? tarefaDe(id) : { vencimento: hojeISO() };
    modal(id ? 'Editar tarefa' : 'Nova tarefa', `
      <div class="form-group"><label>Tarefa <span class="required">*</span></label><input id="kt-tit" value="${esc(t.titulo || '')}" ${id && t.tipo === 'obrigacao' ? 'readonly' : ''}></div>
      <div class="form-group"><label>Detalhes</label><textarea id="kt-desc" rows="2">${esc(t.descricao || '')}</textarea></div>
      <div class="form-row"><div class="form-group"><label>Prazo <span class="required">*</span></label><input type="date" id="kt-venc" value="${esc(t.vencimento || '')}"></div>
        <div class="form-group"><label>Responsável</label>${selResp('kt-resp', t.responsavel)}</div></div>
      ${id ? '' : `<div class="form-group"><label>Empresa</label>${selEmp('kt-emp', '')}</div>`}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.salvarTarefa(this,${id || 0})"><i class="fa-solid fa-floppy-disk"></i> Salvar</button></div>`);
  }
  async function salvarTarefa(btn, id) {
    const g = (i) => (document.getElementById(i) || {}).value || '';
    const c = { titulo: g('kt-tit'), descricao: g('kt-desc'), vencimento: g('kt-venc'), responsavel: g('kt-resp') };
    if (!id) c.empresaId = g('kt-emp') || null;
    try { await drgSubmit(btn, async () => (await req(id ? 'PUT' : 'POST', id ? `/tarefas/${id}` : '/tarefas', c)).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaOperacional(); }, espera: 1000 }); btn.disabled = true; } catch (_) {}
  }
  function concluirTarefa(id) {
    const t = tarefaDe(id);
    modal('✓ Concluir tarefa', `<p><b>${esc(t.titulo)}</b><br><small>${esc(t.empresa || 'Escritório')} · prazo ${dBR(t.vencimento)}</small></p>
      <div class="form-group"><label>Protocolo / recibo (opcional)</label><input id="kt-prot" placeholder="nº do recibo de entrega"></div>
      <div class="form-group"><label>Observação</label><input id="kt-obs"></div>
      ${t.empresaId ? `<div class="form-group"><label>📎 Anexar a guia/recibo (opcional)</label><input type="file" id="kt-arq"></div>
      <label class="kc-check"><input type="checkbox" id="kt-vis" checked> O cliente vê este arquivo no portal</label>` : ''}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.confirmarConclusao(this,${id})">✓ Concluir</button></div>`);
  }
  async function confirmarConclusao(btn, id) {
    const t = tarefaDe(id); const f = document.getElementById('kt-arq') && document.getElementById('kt-arq').files[0];
    try {
      await drgSubmit(btn, async () => {
        if (f) await req('POST', `/empresas/${t.empresaId}/documentos`, { nome: f.name, conteudo: await lerArquivo64(f), tarefaId: id, visivelCliente: document.getElementById('kt-vis').checked, descricao: t.titulo });
        return (await req('POST', `/tarefas/${id}/concluir`, { protocolo: document.getElementById('kt-prot').value, observacao: document.getElementById('kt-obs').value })).mensagem;
      }, { msg: 'kc-msg', depois: () => { fechar(); telaOperacional(); }, espera: 1000 });
      btn.disabled = true;
    } catch (_) {}
  }
  function dispensarTarefa(id) {
    const t = tarefaDe(id);
    modal('Dispensar tarefa', `<p><b>${esc(t.titulo)}</b> — ${esc(t.empresa || 'Escritório')}</p>
      <div class="form-group"><label>Por quê? <span class="required">*</span></label><input id="kt-mot" placeholder="ex.: sem movimento no mês; empresa dispensada"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.confirmarDispensa(this,${id})">Dispensar</button></div>`);
  }
  async function confirmarDispensa(btn, id) {
    try { await drgSubmit(btn, async () => (await req('POST', `/tarefas/${id}/dispensar`, { motivo: document.getElementById('kt-mot').value })).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaOperacional(); }, espera: 1000 }); btn.disabled = true; } catch (_) {}
  }
  async function reabrirTarefa(btn, id) {
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', `/tarefas/${id}/reabrir`, {}); return r.mensagem; }, { msg: 'ko-msg' }); } catch (_) { return; }
    await telaOperacional(); drgMsg('ko-msg', 'ok', r.mensagem);
  }

  /* recorrentes */
  async function modelos() {
    let r; try { await carregarEquipe(); r = await req('GET', '/modelos'); if (!K.empresas.length) K.empresas = (await req('GET', '/empresas')).empresas || []; } catch (e) { return modal('Tarefas recorrentes', erroCard(e.message)); }
    const ed = pode('operacional');
    const lin = (r.modelos || []).map((m) => `<tr><td>dia ${m.dia}</td><td>${esc(m.titulo)}</td><td>${esc(m.empresa || 'Escritório')}</td><td>${esc(nomeDe(m.responsavel))}</td>
      <td>${ed ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.ativarModelo(this,${m.id},${!m.ativo})">${m.ativo ? 'Desativar' : 'Reativar'}</button>` : (m.ativo ? 'ativa' : 'desativada')}</td></tr>`).join('');
    modal('<i class="fa-solid fa-repeat"></i> Tarefas recorrentes', `
      <p class="kc-ajuda">Entram todo mês na geração, no dia escolhido (ex.: fechar folha dia 25, conciliar banco dia 5).</p>
      ${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Quando</th><th>Tarefa</th><th>Empresa</th><th>Responsável</th><th></th></tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nenhuma ainda.</div>'}
      ${ed ? `<h4 class="kc-sub">Nova recorrente</h4>
      <div class="form-row"><div class="form-group"><label>Tarefa</label><input id="km-tit"></div><div class="form-group"><label>Dia do mês</label><input id="km-dia" type="number" min="1" max="31" value="5"></div></div>
      <div class="form-row"><div class="form-group"><label>Empresa</label>${selEmp('km-emp', '')}</div><div class="form-group"><label>Responsável</label>${selResp('km-resp', '')}</div></div>` : ''}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">${ed ? '<button type="button" class="btn btn-primary" onclick="KCont.salvarModelo(this)"><i class="fa-solid fa-plus"></i> Criar recorrente</button>' : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  async function salvarModelo(btn) {
    const g = (i) => document.getElementById(i).value;
    try { await drgSubmit(btn, async () => (await req('POST', '/modelos', { titulo: g('km-tit'), dia: Number(g('km-dia')), empresaId: g('km-emp') || null, responsavel: g('km-resp') })).mensagem, { msg: 'kc-msg', depois: seAberto(modelos), espera: 1200 }); } catch (_) {}
  }
  async function ativarModelo(btn, id, ativo) {
    try { await drgSubmit(btn, async () => (await req('POST', `/modelos/${id}/${ativo ? 'ativar' : 'desativar'}`, {})).mensagem, { msg: 'kc-msg', depois: seAberto(modelos), espera: 900 }); } catch (_) {}
  }

  /* obrigações da empresa */
  async function obrigacoesEmpresa(id) {
    let r; try { await carregarEquipe(); r = await req('GET', `/empresas/${id}/obrigacoes`); } catch (e) { return modal('Obrigações', erroCard(e.message)); }
    const e = (K.empresas || []).find((x) => x.id === id) || {};
    K.obrig = r.obrigacoes; const ed = pode('operacional');
    const lin = r.obrigacoes.map((o, i) => `<tr style="${o.ativa ? '' : 'opacity:.55'}">
      <td><label class="kc-check" style="margin:0"><input type="checkbox" data-ob="${i}" ${o.ativa ? 'checked' : ''} ${ed ? '' : 'disabled'}> <b>${esc(o.nome)}</b></label>
        <small>${esc(o.base)}${o.conferir ? ' · <span style="color:#E65100" title="prazo não confirmado em norma vigente — confira e ajuste o dia">⚠ conferir prazo</span>' : ''}${o.sugerida ? '' : ' · <i>não sugerida para o regime</i>'}</small></td>
      <td>${o.periodo}</td>
      <td>${o.diaAjustavel ? `<input type="number" min="1" max="31" data-dia="${i}" value="${o.dia || ''}" placeholder="${o.diaPadrao || ''}" style="width:70px" ${ed ? '' : 'disabled'}>` : '<small>regra fixa</small>'}</td>
      <td>${ed ? selResp('kob-r' + i, o.responsavel) : esc(nomeDe(o.responsavel))}</td></tr>`).join('');
    modal(`📅 Obrigações — ${esc(e.razaoSocial || '')}`, `
      <p class="kc-ajuda">Marcadas pela lei conforme o regime (${esc((K.eu.regimes || {})[e.regime] || e.regime || '')}) e os dados do cadastro (empregados, ICMS, ISS). Desmarque o que não se aplica, ajuste o dia das obrigações municipais/estaduais e escolha o responsável.</p>
      ${e.sped ? caixaSped(e.sped) : ''}
      <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Obrigação</th><th>Período</th><th>Dia</th><th>Responsável</th></tr></thead><tbody>${lin}</tbody></table></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes">${ed ? `<button type="button" class="btn btn-primary" onclick="KCont.salvarObrigacoes(this,${id})"><i class="fa-solid fa-floppy-disk"></i> Salvar</button>` : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  async function salvarObrigacoes(btn, id) {
    const lista = K.obrig.map((o, i) => {
      const ativa = document.querySelector(`[data-ob="${i}"]`).checked;
      const dia = document.querySelector(`[data-dia="${i}"]`);
      return { id: o.id, ativa: ativa === o.sugerida ? null : ativa, dia: dia && dia.value ? Number(dia.value) : null, responsavel: document.getElementById('kob-r' + i).value };
    });
    try { await drgSubmit(btn, async () => (await req('PUT', `/empresas/${id}/obrigacoes`, { obrigacoes: lista })).mensagem, { msg: 'kc-msg', depois: fechar, espera: 1400 }); btn.disabled = true; } catch (_) {}
  }

  /* portal e documentos da empresa */
  const PORTAL_URL = () => api() + '/contabil/portal';
  async function portalEmpresa(id) {
    let c, d;
    try { [c, d] = await Promise.all([req('GET', `/empresas/${id}/contatos`), req('GET', `/empresas/${id}/documentos`)]); } catch (e) { return modal('Portal e documentos', erroCard(e.message)); }
    const e = (K.empresas || []).find((x) => x.id === id) || {};
    const ed = pode('operacional');
    const cts = (c.contatos || []).map((x) => `<tr style="${x.ativo ? '' : 'opacity:.5'}"><td>${esc(x.nome || '—')}</td><td>${esc(x.email)}</td>
      <td>${ed && x.ativo ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.removerContato(this,${x.id},${id})">Retirar acesso</button>` : (x.ativo ? 'ativo' : 'retirado')}</td></tr>`).join('');
    const docs = (d.documentos || []).map((x) => `<tr><td>${x.origem === 'cliente' ? `📥 <b>${esc(x.nome)}</b>${x.vistoEm ? '' : ' <span class="kc-badge">novo</span>'}` : `📤 ${esc(x.nome)}`}${x.descricao ? `<br><small>${esc(x.descricao)}</small>` : ''}</td>
      <td>${dBR(x.criadoEm)}</td><td>${x.origem === 'cliente' ? 'do cliente' : x.visivelCliente ? '👁 cliente vê' : '🔒 interno'}</td>
      <td><div class="kc-linha-btns"><button type="button" class="btn btn-sm btn-outline" onclick="KCont.baixarDoc(this,${x.id},${id})">Baixar</button>
        ${ed && x.origem === 'escritorio' ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.visibilidadeDoc(this,${x.id},${!x.visivelCliente},${id})">${x.visivelCliente ? 'Ocultar do cliente' : 'Mostrar ao cliente'}</button>` : ''}</div></td></tr>`).join('');
    modal(`🚪 Portal e documentos — ${esc(e.razaoSocial || '')}`, `
      <h4 class="kc-sub">Quem do cliente entra no portal</h4>
      <p class="kc-ajuda">Sem senha: a pessoa abre <b>${esc(PORTAL_URL())}</b>, digita o e-mail e recebe um link de acesso (vale 15 min, uso único) — enviado pelo e-mail do escritório configurado na Régua de lembretes.
        <button type="button" class="btn btn-sm btn-outline" onclick="navigator.clipboard&&navigator.clipboard.writeText('${esc(PORTAL_URL())}');this.textContent='✓ Copiado'">Copiar endereço</button></p>
      ${cts ? `<div class="table-responsive"><table class="data-table kc-tabela"><tbody>${cts}</tbody></table></div>` : '<div class="kc-vazio">Ninguém liberado ainda.</div>'}
      ${ed ? `<div class="form-row"><div class="form-group"><label>Nome</label><input id="kp-nome"></div><div class="form-group"><label>E-mail</label><input id="kp-email" type="email" value="${esc(c.contatos && c.contatos.length ? '' : (e.email || ''))}"></div></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.addContato(this,${id})"><i class="fa-solid fa-user-plus"></i> Liberar no portal</button></div>` : ''}
      <h4 class="kc-sub">Documentos</h4>
      ${docs ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Arquivo</th><th>Data</th><th>Quem vê</th><th></th></tr></thead><tbody>${docs}</tbody></table></div>` : '<div class="kc-vazio">Nenhum documento.</div>'}
      ${ed ? `<div class="form-row"><div class="form-group"><label>Enviar arquivo (até 6 MB)</label><input type="file" id="kd-arq"></div><div class="form-group"><label>Descrição</label><input id="kd-desc"></div></div>
      <label class="kc-check"><input type="checkbox" id="kd-vis"> O cliente vê no portal</label>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.enviarDoc(this,${id})"><i class="fa-solid fa-upload"></i> Enviar</button></div>` : ''}
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  async function addContato(btn, id) {
    try { await drgSubmit(btn, async () => (await req('POST', `/empresas/${id}/contatos`, { nome: document.getElementById('kp-nome').value, email: document.getElementById('kp-email').value })).mensagem, { msg: 'kc-msg', depois: seAberto(() => portalEmpresa(id)), espera: 1400 }); } catch (_) {}
  }
  async function removerContato(btn, cid, id) {
    if (!(await drgConfirmar('Retirar o acesso desta pessoa ao portal? Vale na hora, mesmo se ela estiver com o portal aberto.', { ok: 'Retirar', perigo: true }))) return;
    try { await drgSubmit(btn, async () => (await req('DELETE', `/contatos/${cid}`)).mensagem, { msg: 'kc-msg', depois: seAberto(() => portalEmpresa(id)), espera: 1200 }); } catch (_) {}
  }
  async function enviarDoc(btn, id) {
    const f = document.getElementById('kd-arq').files[0];
    try {
      await drgSubmit(btn, async () => {
        if (!f) throw new Error('Escolha o arquivo.');
        return (await req('POST', `/empresas/${id}/documentos`, { nome: f.name, conteudo: await lerArquivo64(f), descricao: document.getElementById('kd-desc').value, visivelCliente: document.getElementById('kd-vis').checked })).mensagem;
      }, { msg: 'kc-msg', depois: seAberto(() => portalEmpresa(id)), espera: 1400, texto: '⏳ Enviando... aguarde' });
    } catch (_) {}
  }
  async function visibilidadeDoc(btn, did, vis, id) {
    try { await drgSubmit(btn, async () => (await req('PUT', `/documentos/${did}`, { visivelCliente: vis })).mensagem, { msg: 'kc-msg', depois: seAberto(() => portalEmpresa(id)), espera: 900 }); } catch (_) {}
  }
  async function baixarDoc(btn, did, idVolta) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api/documentos/${did}`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const nome = decodeURIComponent((/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '') || [])[1] || `documento_${did}`);
        const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = nome;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        await req('PUT', `/documentos/${did}`, { visto: true }).catch(() => {});
        return 'Arquivo baixado.';
      }, { msg: 'kc-msg' });
    } catch (_) {}
  }
  async function caixaEntrada() {
    let r; try { r = await req('GET', '/documentos/novos'); } catch (e) { return modal('Arquivos do cliente', erroCard(e.message)); }
    const lin = (r.documentos || []).map((x) => `<tr><td><b>${esc(x.empresa)}</b><br><small>${esc(x.enviadoPor)}</small></td><td>${esc(x.nome)}${x.descricao ? `<br><small>${esc(x.descricao)}</small>` : ''}</td><td>${dBR(x.criadoEm)}</td>
      <td><div class="kc-linha-btns"><button type="button" class="btn btn-sm btn-primary" onclick="KCont.baixarDoc(this,${x.id})">Baixar</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="KCont.vistoDoc(this,${x.id})">Marcar como visto</button></div></td></tr>`).join('');
    modal('📥 Arquivos novos do cliente', `${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Empresa</th><th>Arquivo</th><th>Enviado</th><th></th></tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nada novo. 👍</div>'}
      <div id="kc-msg" class="form-msg kc-msg"></div><div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar();KCont.aba('operacional')">Fechar</button></div>`);
  }
  async function vistoDoc(btn, did) {
    try { await drgSubmit(btn, async () => (await req('PUT', `/documentos/${did}`, { visto: true })).mensagem, { msg: 'kc-msg', depois: seAberto(caixaEntrada), espera: 800 }); } catch (_) {}
  }

  /* importação por planilha */
  function importar() {
    modal('📥 Importar empresas de planilha', `
      <p class="kc-ajuda">Salve a planilha como <b>CSV</b>. Colunas reconhecidas: <b>CNPJ</b>, <b>Razão social</b>, Regime (Simples, Presumido, Real, MEI…), E-mail, Telefone, Município, UF, CEP, Endereço, Bairro, IBGE, IE, IM, CNAE, Empregados (sim/não), ICMS (sim/não), ISS (sim/não). A primeira linha é o cabeçalho.</p>
      <div class="form-group"><label>Arquivo CSV</label><input type="file" id="ki-arq" accept=".csv,text/csv"></div>
      <div id="ki-res"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button>
        <button type="button" class="btn btn-primary" id="ki-prev" onclick="KCont.importarPrevia(this,false)"><i class="fa-solid fa-eye"></i> Ver prévia</button></div>`);
  }
  async function importarPrevia(btn, gravar) {
    let r;
    try {
      await drgSubmit(btn, async () => {
        const f = document.getElementById('ki-arq').files[0];
        if (!f && !K.csv) throw new Error('Escolha o arquivo CSV.');
        if (f) { const buf = await f.arrayBuffer(); let t = new TextDecoder('utf-8', { fatal: false }).decode(buf); if (t.includes('�')) t = new TextDecoder('windows-1252').decode(buf); K.csv = t; }
        r = await req('POST', '/empresas/importar', { csv: K.csv, gravar });
        return r.mensagem;
      }, { msg: 'kc-msg', texto: gravar ? '⏳ Cadastrando... aguarde' : '⏳ Lendo a planilha...' });
    } catch (_) { return; }
    const cor = { nova: '#0D47A1', criada: '#1B5E20', existe: '#757575', erro: '#B71C1C' };
    const nome = { nova: 'nova', criada: '✓ cadastrada', existe: 'já existe', erro: 'erro' };
    document.getElementById('ki-res').innerHTML = `<div class="table-responsive" style="max-height:320px;overflow:auto"><table class="data-table kc-tabela"><thead><tr><th>Linha</th><th>Empresa</th><th>Situação</th></tr></thead><tbody>
      ${r.linhas.map((l) => `<tr><td>${l.linha}</td><td>${esc(l.razaoSocial || '')}<br><small>${esc(fmtCnpj(l.cnpj || ''))}</small></td><td style="color:${cor[l.situacao]}">${nome[l.situacao]}${l.erro ? `<br><small>${esc(l.erro)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>
      ${!gravar && r.novas ? `<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.importarPrevia(this,true)"><i class="fa-solid fa-check"></i> Cadastrar ${r.novas} empresa(s)</button></div>` : ''}`;
    if (gravar) { K.csv = null; telaEmpresas(); }
  }

  /* chaves de API (integração) */
  async function chavesApi() {
    let r; try { r = await req('GET', '/api-chaves'); } catch (e) { return modal('Integrações', erroCard(e.message)); }
    const lin = (r.chaves || []).map((c) => `<tr style="${c.revogadaEm ? 'opacity:.5' : ''}"><td><b>${esc(c.nome)}</b><br><small><code>${esc(c.prefixo)}…</code></small></td><td>${dBR(c.criadoEm)}</td><td>${c.revogadaEm ? 'revogada' : c.ultimoUso ? 'usada ' + dBR(c.ultimoUso) : 'nunca usada'}</td>
      <td>${c.revogadaEm ? '' : `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.revogarChave(this,${c.id})">Revogar</button>`}</td></tr>`).join('');
    modal('🔑 Integrações (API)', `
      <p class="kc-ajuda">Chave para outro sistema do escritório (ERP, BI, planilha) <b>ler</b> empresas, tarefas, lançamentos e notas. Só leitura — nunca grava. Use no cabeçalho <code>Authorization: Bearer kc_…</code> em <code>${esc(api())}/contabil/api/…</code>.</p>
      ${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><tbody>${lin}</tbody></table></div>` : ''}
      <div class="form-group"><label>Nome da nova chave</label><input id="ka-nome" placeholder="ex.: ERP do escritório"></div>
      <div id="ka-nova"></div><div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.criarChave(this)"><i class="fa-solid fa-key"></i> Criar chave</button>
        <button type="button" class="btn btn-outline" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  async function criarChave(btn) {
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', '/api-chaves', { nome: document.getElementById('ka-nome').value }); return r.mensagem; }, { msg: 'kc-msg' }); } catch (_) { return; }
    btn.disabled = true;
    document.getElementById('ka-nova').innerHTML = `<div class="kc-aviso">Copie agora — esta chave não aparece de novo.</div><div class="kc-copia"><input id="ka-chave" readonly value="${esc(r.chave)}"><button type="button" class="btn btn-outline" onclick="KCont.copiar('ka-chave',this)">Copiar</button></div>`;
  }
  async function revogarChave(btn, id) {
    if (!(await drgConfirmar('Revogar esta chave? O sistema que a usa para de funcionar na hora.', { ok: 'Revogar', perigo: true }))) return;
    try { await drgSubmit(btn, async () => (await req('DELETE', `/api-chaves/${id}`)).mensagem, { msg: 'kc-msg', depois: seAberto(chavesApi), espera: 1200 }); } catch (_) {}
  }


  /* ══════════ F3 — CONTÁBIL: lançamentos, relatórios, conciliação, plano, períodos ══════════ */
  K.ct = { empresa: null, sub: 'lancamentos', de: null, ate: null, contas: [], conta: null };
  const centDe = (s) => { const t = String(s || '').trim().replace(/\s/g, ''); if (!t) return 0; const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
  const v2 = (c) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sdc = (c) => (c ? `${v2(Math.abs(c))} ${c > 0 ? 'D' : 'C'}` : '—');
  const analiticas = () => (K.ct.contas || []).filter((c) => c.analitica && c.ativa);
  const optConta = (sel, filtro) => analiticas().filter(filtro || (() => true)).map((c) => `<option value="${c.id}" ${String(c.id) === String(sel) ? 'selected' : ''}>${esc(c.codigo)} ${esc(c.nome)}</option>`).join('');
  const urlCt = (s) => `/empresas/${K.ct.empresa}${s}`;

  async function telaContabil() {
    if (!naAba('contabil')) return;
    try { if (!K.empresas.length) K.empresas = (await req('GET', '/empresas')).empresas || []; } catch (e) { return corpo(erroCard(e.message)); }
    if (!K.empresas.length) return corpo('<div class="kc-vazio">Cadastre uma empresa primeiro.</div>');
    if (!K.ct.empresa || !K.empresas.some((e) => e.id === K.ct.empresa)) K.ct.empresa = K.empresas[0].id;
    const h = hojeISO();
    if (!K.ct.de) { K.ct.de = h.slice(0, 4) + '-01-01'; K.ct.ate = h; }
    try { K.ct.contas = (await req('GET', urlCt('/contas'))).contas || []; } catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('contabil')) return;
    const subs = [['lancamentos', 'Lançamentos'], ['relatorios', 'Balancete · DRE · Balanço'], ['conciliacao', 'Conciliação bancária'], ['plano', 'Plano de contas'], ['referencial', 'Plano referencial (SPED)'], ['periodos', 'Períodos'], ['ecd', 'SPED — ECD'], ['ecf', 'SPED — ECF']];
    corpo(`<div class="card" style="padding:16px;margin:0 0 14px">
        <div class="kc-filtros"><label>Empresa <select id="kct-emp" onchange="KCont.ctEmpresa(this.value)">${K.empresas.map((e) => `<option value="${e.id}" ${e.id === K.ct.empresa ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select></label>
          <label>De <input type="date" id="kct-de" value="${K.ct.de}"></label><label>Até <input type="date" id="kct-ate" value="${K.ct.ate}"></label>
          <button type="button" class="btn btn-outline" onclick="KCont.ctFiltrar()"><i class="fa-solid fa-filter"></i> Aplicar</button></div>
        <div class="kc-acoes">${subs.map(([k, t]) => `<button type="button" class="btn ${K.ct.sub === k ? 'btn-primary' : 'btn-outline'}" onclick="KCont.ctSub('${k}')">${t}</button>`).join('')}</div>
      </div><div id="kct-corpo"><div class="kc-vazio">⏳ Carregando…</div></div>`);
    ({ lancamentos: ctLancamentos, relatorios: ctRelatorios, conciliacao: ctConciliacao, plano: ctPlano, referencial: ctReferencial, periodos: ctPeriodos, ecd: ctEcd, ecf: ctEcf })[K.ct.sub]();
  }
  const ctCorpo = (html) => { const el = document.getElementById('kct-corpo'); if (el) el.innerHTML = html; };
  const ctErro = (e) => ctCorpo(erroCard(e.message));
  function ctEmpresa(v) { K.ct.empresa = Number(v); K.ct.conta = null; telaContabil(); }
  function ctFiltrar() { K.ct.de = document.getElementById('kct-de').value; K.ct.ate = document.getElementById('kct-ate').value; telaContabil(); }
  function ctSub(k) { K.ct.sub = k; telaContabil(); }

  /* lançamentos */
  async function ctLancamentos() {
    let r; try { r = await req('GET', urlCt(`/lancamentos?de=${K.ct.de}&ate=${K.ct.ate}`)); } catch (e) { return ctErro(e); }
    K.ct.lanc = r.lancamentos || [];
    const ed = pode('contabil');
    const tipo = { abertura: 'abertura', encerramento: 'encerramento', estorno: 'estorno', normal: '' };
    const lin = K.ct.lanc.map((l) => `<tr style="${l.estornadoPor ? 'opacity:.55' : ''}"><td>${l.numero}</td><td style="white-space:nowrap">${dBR(l.data)}</td>
      <td>${esc(l.historico)} ${tipo[l.tipo] ? `<span class="kc-badge off">${tipo[l.tipo]}</span>` : ''}${l.estornadoPor ? ' <span class="kc-badge off">estornado</span>' : ''}
        <br><small>${l.partidas.map((p) => `${p.debitoC ? 'D' : 'C'} ${esc(p.codigo)} ${esc(p.nome)} ${v2(p.debitoC || p.creditoC)}`).join(' · ')}</small></td>
      <td style="white-space:nowrap">${v2(l.totalC)}</td>
      ${ed ? `<td>${!l.estornadoPor && l.tipo !== 'estorno' ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.ctEstornar(${l.id})">Estornar</button>` : ''}</td>` : ''}</tr>`).join('');
    ctCorpo(`<div class="card" style="padding:16px">
      ${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Nº</th><th>Data</th><th>Histórico e partidas</th><th>Valor</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nenhum lançamento no período.</div>'}
      <div class="kc-acoes">${ed ? `<button type="button" class="btn btn-primary" onclick="KCont.ctNovo()"><i class="fa-solid fa-plus"></i> Novo lançamento</button>
        <button type="button" class="btn btn-outline" onclick="KCont.ctAbertura()"><i class="fa-solid fa-flag"></i> Saldos de abertura</button>
        <button type="button" class="btn btn-outline" onclick="KCont.ctFolha()"><i class="fa-solid fa-users"></i> Trazer a folha do Kronos</button>` : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.ctBaixar(this,'/diario.csv')"><i class="fa-solid fa-file-csv"></i> Livro diário (CSV)</button></div>
      <div id="kct-msg" class="form-msg kc-msg"></div></div>`);
  }
  function linhaPartida(i, p) {
    return `<div class="form-row kct-part" data-i="${i}"><div class="form-group" style="flex:3"><label>Conta</label><select class="kp-conta"><option value="">— escolha —</option>${optConta(p && p.contaId)}</select></div>
      <div class="form-group"><label>Débito</label><input class="kp-d" inputmode="decimal" value="${p && p.d ? esc(p.d) : ''}" oninput="KCont.ctSomar()"></div>
      <div class="form-group"><label>Crédito</label><input class="kp-c" inputmode="decimal" value="${p && p.c ? esc(p.c) : ''}" oninput="KCont.ctSomar()"></div></div>`;
  }
  function ctNovo() {
    modal('Novo lançamento', `
      <div class="form-row"><div class="form-group"><label>Data <span class="required">*</span></label><input type="date" id="kl-data" value="${hojeISO()}"></div>
        <div class="form-group" style="flex:3"><label>Histórico <span class="required">*</span></label><input id="kl-hist" placeholder="ex.: Pagamento do aluguel de janeiro"></div></div>
      <div id="kl-partes">${linhaPartida(0)}${linhaPartida(1)}</div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.ctMaisPartida()"><i class="fa-solid fa-plus"></i> Mais uma partida</button></div>
      <p id="kl-soma" class="kc-ajuda">Débitos 0,00 · Créditos 0,00</p>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.ctSalvar(this)"><i class="fa-solid fa-floppy-disk"></i> Lançar</button></div>`);
  }
  function ctMaisPartida() { const d = document.getElementById('kl-partes'); d.insertAdjacentHTML('beforeend', linhaPartida(d.children.length)); }
  function partidasDoForm() {
    return [...document.querySelectorAll('#kl-partes .kct-part')].map((r) => ({ contaId: r.querySelector('.kp-conta').value, debitoC: centDe(r.querySelector('.kp-d').value), creditoC: centDe(r.querySelector('.kp-c').value) }))
      .filter((p) => p.contaId || p.debitoC || p.creditoC);
  }
  function ctSomar() {
    const ps = partidasDoForm(); const d = ps.reduce((s, p) => s + (p.debitoC || 0), 0), c = ps.reduce((s, p) => s + (p.creditoC || 0), 0);
    const el = document.getElementById('kl-soma');
    el.innerHTML = `Débitos <b>${v2(d)}</b> · Créditos <b>${v2(c)}</b> ${d === c && d ? '<span style="color:#1B5E20">✓ batem</span>' : d || c ? `<span style="color:#B71C1C">diferença ${v2(Math.abs(d - c))}</span>` : ''}`;
  }
  async function ctSalvar(btn) {
    const ps = partidasDoForm();
    try {
      await drgSubmit(btn, async () => {
        if (ps.some((p) => Number.isNaN(p.debitoC) || Number.isNaN(p.creditoC))) throw new Error('Valor inválido — use 1.234,56.');
        return (await req('POST', urlCt('/lancamentos'), { data: document.getElementById('kl-data').value, historico: document.getElementById('kl-hist').value, partidas: ps })).mensagem;
      }, { msg: 'kc-msg', depois: () => { fechar(); telaContabil(); }, espera: 1000 });
      btn.disabled = true;
    } catch (_) {}
  }
  /* 👥→📒 folha do Kronos → lançamento contábil (servidor 0.12.0). O resumo sai do MESMO cálculo da tela
     Contabilidade do Kronos (_resumoEncargosCompetencia): bruto, INSS, IRRF, líquido, FGTS e INSS patronal. #folha-contabil */
  function ctFolhaResumo(comp) {
    if (typeof window._resumoEncargosCompetencia !== 'function' && typeof _resumoEncargosCompetencia !== 'function') return null;
    const [a, m] = comp.split('-').map(Number);
    const r = (window._resumoEncargosCompetencia || _resumoEncargosCompetencia)(m, a);
    const cc = (x) => Math.round((Number(x) || 0) * 100);
    return { competencia: comp, baseC: cc(r.base), inssC: cc(r.inssRetido), irrfC: cc(r.irrfRetido), liquidoC: cc(r.liquido), fgtsC: cc(r.fgts),
      patronalC: cc((r.inssPatronal || 0) + (r.rat || 0) + (r.terceiros || 0)), headcount: r.headcount || 0, semValores: r.semValores || 0 };
  }
  function ctFolha() {
    const h = hojeISO(); const d = new Date(Number(h.slice(0, 4)), Number(h.slice(5, 7)) - 2, 1);
    const comp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const emp = K.empresas.find((e) => e.id === K.ct.empresa) || {};
    const cnpjKronos = String(((typeof State !== 'undefined' && State.empresa) || {}).cnpj || '').replace(/\D/g, '');
    const outra = cnpjKronos && String(emp.cnpj || '').replace(/\D/g, '') !== cnpjKronos;
    modal('Trazer a folha do Kronos', `
      <p class="kc-ajuda">Lança a folha da competência na contabilidade de <b>${esc(emp.razaoSocial || '')}</b>: a apropriação (salários, INSS e IRRF retidos, líquido a pagar) e os encargos (FGTS e, fora do Simples, INSS patronal). Se a folha mudar depois, é só trazer de novo: o lançamento antigo é estornado e o novo entra no lugar.</p>
      ${outra ? '<p class="kc-ajuda" style="color:#B71C1C"><b>⚠ Atenção:</b> o CNPJ desta empresa não é o da empresa do Kronos — confira se escolheu a empresa certa no filtro.</p>' : ''}
      <div class="form-row"><div class="form-group"><label>Competência da folha</label><input type="month" id="kf-comp" value="${comp}" onchange="KCont.ctFolhaVer()"></div></div>
      <div id="kf-resumo"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" id="kf-lancar" onclick="KCont.ctFolhaLancar(this)"><i class="fa-solid fa-file-import"></i> Lançar no contábil</button></div>`);
    ctFolhaVer();
  }
  function ctFolhaVer() {
    const el = document.getElementById('kf-resumo'); if (!el) return;
    const r = ctFolhaResumo(document.getElementById('kf-comp').value);
    const bt = document.getElementById('kf-lancar');
    if (!r) { el.innerHTML = '<p class="kc-ajuda" style="color:#B71C1C">As folhas do Kronos não estão carregadas nesta tela — abra a Contabilidade do Kronos uma vez e volte.</p>'; if (bt) bt.disabled = true; return; }
    const outros = r.baseC - r.inssC - r.irrfC - r.liquidoC;
    const li = (t, c) => `<tr><td>${t}</td><td style="text-align:right">${v2(c)}</td></tr>`;
    el.innerHTML = `<table class="data-table kc-tabela"><tbody>${li('Total bruto (salários e adicionais)', r.baseC)}${li('INSS retido dos empregados', r.inssC)}${li('IRRF retido', r.irrfC)}${li('Outros descontos (adiantamento, VT, consignado…)', Math.max(0, outros))}${li('Líquido a pagar', r.liquidoC)}${li('FGTS', r.fgtsC)}${r.patronalC ? li('INSS patronal + RAT + terceiros', r.patronalC) : ''}</tbody></table>
      <p class="kc-ajuda">${r.headcount} colaborador(es)${r.semValores ? ` · <b style="color:#B71C1C">${r.semValores} folha(s) ainda sem valores</b> — feche-as no Kronos antes de lançar` : ''}</p>`;
    if (bt) bt.disabled = !(r.baseC > 0);
  }
  async function ctFolhaLancar(btn) {
    const r = ctFolhaResumo(document.getElementById('kf-comp').value);
    try {
      await drgSubmit(btn, async () => {
        if (!r || !(r.baseC > 0)) throw new Error('A folha desta competência está sem valores no Kronos.');
        try { return (await req('POST', urlCt('/integracao/folha'), r)).mensagem; }
        catch (e) { if (/404|não encontrad/i.test(e.message) && !/Empresa/.test(e.message)) throw new Error('O servidor do Kronos Contábil ainda está na versão anterior — a integração da folha entra com a publicação da 0.12.0.'); throw e; }
      }, { msg: 'kc-msg', depois: () => { fechar(); telaContabil(); }, espera: 1800 });
      btn.disabled = true;
    } catch (_) {}
  }
  function ctEstornar(id) {
    const l = (K.ct.lanc || []).find((x) => x.id === id) || {};
    modal('Estornar lançamento', `<p>Lançamento <b>nº ${l.numero}</b> de ${dBR(l.data)} — ${esc(l.historico)} (${v2(l.totalC)})</p>
      <p class="kc-ajuda">Lançamento contábil não se apaga: o estorno grava o lançamento inverso e os dois ficam no livro.</p>
      <div class="form-row"><div class="form-group"><label>Data do estorno</label><input type="date" id="ke-data" value="${hojeISO()}"></div>
        <div class="form-group" style="flex:3"><label>Motivo <span class="required">*</span></label><input id="ke-mot"></div></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" style="background:#C62828;border-color:#C62828" onclick="KCont.ctConfEstorno(this,${id})">Estornar</button></div>`);
  }
  async function ctConfEstorno(btn, id) {
    try { await drgSubmit(btn, async () => (await req('POST', `/lancamentos/${id}/estornar`, { motivo: document.getElementById('ke-mot').value, data: document.getElementById('ke-data').value })).mensagem, { msg: 'kc-msg', depois: () => { fechar(); telaContabil(); }, espera: 1000 }); btn.disabled = true; } catch (_) {}
  }
  function ctAbertura() {
    modal('Saldos de abertura', `<p class="kc-ajuda">Cole o balancete de abertura, uma conta por linha: <code>código;débito;crédito</code> (só contas 1 e 2 — ativo, passivo e PL). Ex.:<br><code>1.1.1.01;1.000,00;</code><br><code>2.3.1.01;;1.000,00</code></p>
      <div class="form-group"><label>Data da abertura</label><input type="date" id="ka-data" value="${hojeISO().slice(0, 4)}-01-01"></div>
      <div class="form-group"><label>Saldos</label><textarea id="ka-txt" rows="8" placeholder="código;débito;crédito"></textarea></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.ctSalvarAbertura(this)">Lançar abertura</button></div>`);
  }
  async function ctSalvarAbertura(btn) {
    const linhas = document.getElementById('ka-txt').value.split(/\r?\n/).map((l) => l.split(/[;\t]/)).filter((c) => c[0] && c[0].trim())
      .map((c) => ({ codigo: c[0].trim(), debitoC: centDe(c[1]), creditoC: centDe(c[2]) }));
    try {
      await drgSubmit(btn, async () => {
        if (linhas.some((l) => Number.isNaN(l.debitoC) || Number.isNaN(l.creditoC))) throw new Error('Há valor inválido — use 1.234,56.');
        return (await req('POST', urlCt('/abertura'), { data: document.getElementById('ka-data').value, linhas })).mensagem;
      }, { msg: 'kc-msg', depois: () => { fechar(); telaContabil(); }, espera: 1200 });
      btn.disabled = true;
    } catch (_) {}
  }

  /* relatórios */
  async function ctRelatorios() {
    let bl, dre, bp;
    try { [bl, dre, bp] = await Promise.all([req('GET', urlCt(`/balancete?de=${K.ct.de}&ate=${K.ct.ate}`)), req('GET', urlCt(`/dre?de=${K.ct.de}&ate=${K.ct.ate}`)), req('GET', urlCt(`/balanco?ate=${K.ct.ate}`))]); } catch (e) { return ctErro(e); }
    const lb = bl.linhas.filter((l) => l.anteriorC || l.debitoC || l.creditoC).map((l) => `<tr style="${l.analitica ? '' : 'font-weight:700'}">
      <td style="padding-left:${(l.nivel - 1) * 14 + 8}px;white-space:nowrap">${esc(l.codigo)}</td><td>${l.analitica ? `<a href="#" onclick="event.preventDefault();KCont.ctRazao(${l.id})">${esc(l.nome)}</a>` : esc(l.nome)}</td>
      <td style="white-space:nowrap">${sdc(l.anteriorC)}</td><td>${v2(l.debitoC)}</td><td>${v2(l.creditoC)}</td><td style="white-space:nowrap">${sdc(l.atualC)}</td></tr>`).join('');
    const ld = (t, c, forte, neg) => `<tr style="${forte ? 'font-weight:700' : ''}"><td>${t}</td><td style="text-align:right;${c < 0 ? 'color:#B71C1C' : ''}">${neg && c ? '(' + v2(c) + ')' : v2(c)}</td></tr>`;
    ctCorpo(`<div class="card" style="padding:16px;margin:0 0 14px"><b>Balancete de verificação</b> <small>${dBR(bl.de)} a ${dBR(bl.ate)}</small> ${bl.fecha ? '<span class="kc-badge">✓ fecha</span>' : '<span class="kc-badge off" style="color:#B71C1C">⚠ não fecha</span>'}
        ${lb ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Código</th><th>Conta</th><th>Saldo anterior</th><th>Débitos</th><th>Créditos</th><th>Saldo atual</th></tr></thead><tbody>${lb}</tbody></table></div>` : '<div class="kc-vazio">Sem movimento.</div>'}
        <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.ctBaixar(this,'/balancete.csv')"><i class="fa-solid fa-file-csv"></i> Balancete (CSV)</button>
          ${pode('contabil') ? `<input type="number" id="kct-ano" value="${Number(K.ct.ate.slice(0, 4))}" style="min-height:40px;max-width:110px"><button type="button" class="btn btn-outline" onclick="KCont.ctEncerrar(this)"><i class="fa-solid fa-lock"></i> Encerrar o exercício</button>` : ''}</div>
        <div id="kct-msg" class="form-msg kc-msg"></div></div>
      <div class="kc-kpis" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
        <div class="card" style="padding:16px"><b>DRE</b> <small>${dBR(dre.de)} a ${dBR(dre.ate)}</small><table class="data-table kc-tabela"><tbody>
          ${ld('Receita bruta', dre.receitaBrutaC)}${ld('(-) Deduções', dre.deducoesC, false, true)}${ld('= Receita líquida', dre.receitaLiquidaC, true)}${ld('(-) Custos', dre.custosC, false, true)}${ld('= Lucro bruto', dre.lucroBrutoC, true)}
          ${ld('(-) Pessoal', dre.despesasC.pessoal, false, true)}${ld('(-) Administrativas', dre.despesasC.administrativas, false, true)}${ld('(-) Tributárias', dre.despesasC.tributarias, false, true)}${ld('(-) Financeiras', dre.despesasC.financeiras, false, true)}
          ${ld('+ Outras receitas', dre.outrasReceitasC)}${ld('= Resultado antes do IR/CSLL', dre.resultadoAntesIrC, true)}${ld('(-) IRPJ e CSLL', dre.irpjCsllC, false, true)}${ld('= RESULTADO LÍQUIDO', dre.resultadoLiquidoC, true)}</tbody></table></div>
        <div class="card" style="padding:16px"><b>Balanço patrimonial</b> <small>em ${dBR(bp.ate)}</small> ${bp.fecha ? '<span class="kc-badge">✓ ativo = passivo + PL</span>' : '<span class="kc-badge off" style="color:#B71C1C">⚠ não fecha</span>'}<table class="data-table kc-tabela"><tbody>
          ${ld('Ativo circulante', bp.ativo.circulanteC)}${ld('Ativo não circulante', bp.ativo.naoCirculanteC)}${ld('TOTAL DO ATIVO', bp.ativoTotalC, true)}
          ${ld('Passivo circulante', bp.passivo.circulanteC)}${ld('Passivo não circulante', bp.passivo.naoCirculanteC)}${ld('Capital social', bp.pl.capitalC)}${ld('Reservas', bp.pl.reservasC)}
          ${ld('Lucros/prejuízos acumulados', bp.pl.lucrosAcumuladosC)}${ld('Resultado do período (não encerrado)', bp.pl.resultadoDoPeriodoC)}${ld('TOTAL DO PASSIVO + PL', bp.passivoPlTotalC, true)}</tbody></table></div>
      </div>
      <p class="kc-ajuda">⚖ Escrituração e balanço exigem contador habilitado (CC arts. 1.182 e 1.184) — veja o responsável técnico no cadastro da empresa.</p>`);
  }
  async function ctRazao(contaId) {
    let r; try { r = await req('GET', urlCt(`/razao?conta=${contaId}&de=${K.ct.de}&ate=${K.ct.ate}`)); } catch (e) { return modal('Razão', erroCard(e.message)); }
    modal(`Razão — ${esc(r.conta.codigo)} ${esc(r.conta.nome)}`, `<p class="kc-ajuda">${dBR(r.de)} a ${dBR(r.ate)} · saldo anterior <b>${sdc(r.anteriorC)}</b></p>
      ${r.movimentos.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Data</th><th>Nº</th><th>Histórico</th><th>Débito</th><th>Crédito</th><th>Saldo</th></tr></thead><tbody>
      ${r.movimentos.map((m) => `<tr><td>${dBR(m.data)}</td><td>${m.numero}</td><td>${esc(m.historico)}</td><td>${m.debitoC ? v2(m.debitoC) : ''}</td><td>${m.creditoC ? v2(m.creditoC) : ''}</td><td style="white-space:nowrap">${sdc(m.saldoC)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="kc-vazio">Sem movimento no período.</div>'}
      <p>Saldo final: <b>${sdc(r.atualC)}</b></p><div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.fechar()">Fechar</button></div>`);
  }
  async function ctEncerrar(btn) {
    const ano = document.getElementById('kct-ano').value;
    if (!(await drgConfirmar(`Encerrar o exercício de ${ano}? As receitas, custos e despesas do ano são zeradas contra lucros ou prejuízos acumulados (dá para estornar depois).`, { ok: 'Encerrar' }))) return;
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', urlCt('/encerrar'), { ano: Number(ano) }); return r.mensagem; }, { msg: 'kct-msg' }); } catch (_) { return; }
    await ctRelatorios(); drgMsg('kct-msg', 'ok', r.mensagem);
  }
  async function ctBaixar(btn, caminho) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api${urlCt(caminho)}?de=${K.ct.de}&ate=${K.ct.ate}`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const nome = (/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '') || [])[1] || 'relatorio.csv';
        const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = nome;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        return 'Arquivo baixado.';
      }, { msg: 'kct-msg' });
    } catch (_) {}
  }

  /* ══ 🧾 FISCAL (F4a) — Simples Nacional: receitas e folha por mês, anexo/fator R, apuração e DAS ══ */
  K.fs = { empresa: null, comp: null };
  const compAnt = (comp, n) => { const [a, m] = comp.split('-').map(Number); const d = new Date(a, m - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  async function telaFiscal() {
    if (!naAba('fiscal')) return;
    try { if (!K.empresas.length) K.empresas = (await req('GET', '/empresas')).empresas || []; } catch (e) { return corpo(erroCard(e.message)); }
    if (K.fs.sub === 'notas') return telaNotas();
    if (K.fs.sub === 'presumido') return telaPresumido();
    if (K.fs.sub === 'efd') return telaEfd();
    if (K.fs.sub === 'real') return telaReal();
    const simples = K.empresas.filter((e) => e.regime === 'simples');
    if (!simples.length) return corpo(fsSubBar() + '<div class="kc-vazio">Nenhuma empresa do Simples Nacional. O regime fica no cadastro da empresa (aba Empresas).</div>');
    if (!K.fs.empresa || !simples.some((e) => e.id === K.fs.empresa)) K.fs.empresa = simples[0].id;
    if (!K.fs.comp) K.fs.comp = compAnt(hojeISO().slice(0, 7), 1);
    let p; try { p = await req('GET', `/empresas/${K.fs.empresa}/simples`); } catch (e) { return corpo(erroCard(e.message)); }
    if (!naAba('fiscal')) return;
    if (!naAba('fiscal') || K.fs.sub === 'notas' || K.fs.sub === 'presumido' || K.fs.sub === 'efd' || K.fs.sub === 'real') return;
    K.fs.p = p;
    const ed = pode('fiscal');
    const cfg = p.config || {};
    const porComp = Object.fromEntries((p.meses || []).map((m) => [m.competencia, m]));
    const lin = []; for (let i = 12; i >= 0; i--) lin.push(compAnt(K.fs.comp, i));
    const inp = (c, k, v, at) => `<input class="kfs-${k}" data-comp="${c}"${at ? ` data-at="${at}"` : ''} inputmode="decimal" value="${v ? esc(v2(v)) : ''}" ${ed ? '' : 'disabled'}${at ? ' oninput="KCont.fsTot(this)"' : ''} style="width:100%;min-width:90px;text-align:right">`;
    const ats = cfg.atividades || [];
    const varias = ats.length > 1;
    const rotAt = (k) => (k === 'R' ? 'Fator R' : 'Anexo ' + k);
    const chk = (k, n) => `<label style="display:flex;flex-direction:row;gap:8px;align-items:center;text-align:left;cursor:pointer;min-height:40px"><input type="checkbox" class="kfs-at" value="${k}" style="width:20px;height:20px;flex:0 0 20px;margin:0" ${ats.includes(k) ? 'checked' : ''} ${ed ? '' : 'disabled'}><span>${esc(n)}</span></label>`;
    const ap = (p.apuracoes || []).find((a) => a.competencia === K.fs.comp);
    corpo(`${fsSubBar()}<div class="card" style="padding:16px;margin:0 0 14px">
        <div class="kc-filtros"><label>Empresa <select onchange="KCont.fsEmpresa(this.value)">${simples.map((e) => `<option value="${e.id}" ${e.id === K.fs.empresa ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select></label>
          <label>Competência <input type="month" value="${K.fs.comp}" onchange="KCont.fsComp(this.value)"></label></div>
        <h3 style="margin:12px 0 6px">Simples Nacional — configuração</h3>
        <div class="kc-filtros">
          <div style="flex:1 1 100%"><b style="font-size:14px">Atividades da empresa</b> <span class="kc-ajuda">(marque todas que ela exerce — cada receita é tributada no anexo dela)</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:0 14px">${Object.entries(p.atividades || p.anexos || {}).map(([k, n]) => chk(k, n)).join('')}</div></div>
          <label>Início de atividade <input type="month" id="kfs-inicio" value="${esc(cfg.inicio || '')}" ${ed ? '' : 'disabled'}></label>
          ${ed ? '<button type="button" class="btn btn-outline" onclick="KCont.fsConfig(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar configuração</button>' : ''}</div>
        <p class="kc-ajuda">Início de atividade só para empresa com menos de 12 meses (o RBT12 vira média × 12). Fator R: folha dos 12 meses anteriores ÷ RBT12 — 28% ou mais = Anexo III; abaixo = Anexo V. Mais de uma atividade: a faixa sai da receita TOTAL dos 12 meses, e cada parcela paga a alíquota do seu anexo. Anexo IV (limpeza, conservação, vigilância, obras): o INSS patronal fica fora do DAS.</p>
        <div id="kfs-msg-cfg" class="form-msg kc-msg"></div></div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <h3 style="margin:0 0 6px">Receitas e folha — 12 meses anteriores e a competência</h3>
        <p class="kc-ajuda">${varias ? 'Receita de cada atividade no mês — nos meses passados basta o total em qualquer coluna se você não tiver a separação (só a competência apurada precisa estar separada). ' : 'Receita bruta do mês (vendas e serviços). '} Folha para o fator R = salários + pró-labore + INSS patronal + FGTS — a folha do Kronos entra sozinha quando você usa "Trazer a folha do Kronos" (marcada "Kronos"); pró-labore some à mão.</p>
        <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Competência</th>${varias ? ats.map((k) => `<th style="text-align:right">Receita ${rotAt(k)}</th>`).join('') + '<th style="text-align:right">Total</th>' : '<th style="text-align:right">Receita bruta</th>'}<th style="text-align:right">Folha (fator R)</th><th>Origem da folha</th></tr></thead>
        <tbody>${lin.map((c) => { const m = porComp[c] || {}; return `<tr${c === K.fs.comp ? ' style="background:var(--primary-light,#E3F2FD)"' : ''}><td>${c.split('-').reverse().join('/')}${c === K.fs.comp ? ' <b>(apuração)</b>' : ''}</td>
          ${varias ? ats.map((k) => `<td>${inp(c, 'rec', (m.porAtividade || {})[k], k)}</td>`).join('') + `<td style="text-align:right;white-space:nowrap" class="kfs-tot" data-comp="${c}">${m.receitaC ? v2(m.receitaC) : ''}</td>` : `<td>${inp(c, 'rec', m.receitaC)}</td>`}<td>${inp(c, 'fol', m.folhaC)}</td><td>${m.origemFolha === 'kronos' ? '<span class="kc-badge">Kronos</span>' : m.folhaC ? 'manual' : ''}</td></tr>`; }).join('')}</tbody></table></div>
        <div class="kc-acoes">${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.fsMeses(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar receitas e folha</button>
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="kfs-lancar" checked> lançar o DAS na contabilidade</label>
          <button type="button" class="btn btn-primary" onclick="KCont.fsApurar(this)"><i class="fa-solid fa-calculator"></i> Apurar ${K.fs.comp.split('-').reverse().join('/')}</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.fsCsv(this)"><i class="fa-solid fa-file-csv"></i> Apurações (CSV)</button></div>
        <div id="kfs-msg" class="form-msg kc-msg"></div></div>
      <div class="card" style="padding:16px" id="kfs-ap">${ap ? apuracaoHtml(ap) : '<div class="kc-vazio">Esta competência ainda não foi apurada.</div>'}</div>`);
  }
  function apuracaoHtml(a) {
    return `<h3 style="margin:0 0 6px">Apuração ${a.competencia.split('-').reverse().join('/')}: DAS <span style="color:var(--primary,#1565C0)">R$ ${v2(a.dasC)}</span></h3>
      <div class="kc-filtros"><span>${(a.segmentos || []).length > 1 ? 'Anexos' : 'Anexo'} <b>${esc(a.anexo)}</b> · ${a.faixa}ª faixa</span><span>RBT12 R$ ${v2(a.rbt12C)}</span><span>Alíquota efetiva${(a.segmentos || []).length > 1 ? ' média' : ''} <b>${(a.aliqEfetiva * 100).toFixed(4).replace('.', ',')}%</b></span>${a.fatorR != null ? `<span>Fator R ${(a.fatorR * 100).toFixed(2).replace('.', ',')}%</span>` : ''}${a.lancamentoId ? '<span class="kc-badge">lançado na contabilidade</span>' : ''}</div>
      <ol style="margin:8px 0 0 18px">${(a.memoria || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      ${(a.avisos || []).length ? `<p class="kc-ajuda" style="color:#8A4B00">⚠ ${(a.avisos || []).map(esc).join(' · ')}</p>` : ''}
      <p class="kc-ajuda">Tabela: ${esc(a.vigencia || '')}. O valor é o total do DAS; a declaração (PGDAS-D) e a guia continuam sendo feitas no portal do Simples Nacional.</p>`;
  }
  function fsEmpresa(v) { K.fs.empresa = Number(v); telaFiscal(); }
  function fsComp(v) { if (v) { K.fs.comp = v; telaFiscal(); } }
  async function fsConfig(btn) {
    try {
      await drgSubmit(btn, async () => (await req('PUT', `/empresas/${K.fs.empresa}/simples/config`, { atividades: [...document.querySelectorAll('.kfs-at:checked')].map((i) => i.value), inicio: document.getElementById('kfs-inicio').value })).mensagem,
        { msg: 'kfs-msg-cfg', depois: telaFiscal, espera: 900 });
    } catch (_) {}
  }
  function fsLinhas() {
    const out = {};
    document.querySelectorAll('.kfs-rec,.kfs-fol').forEach((i) => {
      const c = i.dataset.comp; const k = i.classList.contains('kfs-rec') ? 'receitaC' : 'folhaC';
      const v = String(i.value || '').trim(); if (!v) return;
      const n = centDe(v); if (Number.isNaN(n)) throw new Error(`Valor inválido em ${c.split('-').reverse().join('/')} — use 12.345,67.`);
      const o = (out[c] = out[c] || { competencia: c });
      if (k === 'receitaC' && i.dataset.at) (o.porAtividade = o.porAtividade || {})[i.dataset.at] = n; else o[k] = n;
    });
    return Object.values(out);
  }
  /* total da linha ao vivo (várias atividades): soma as colunas enquanto digita; valor inválido → "?" até corrigir */
  function fsTot(inp) {
    const c = inp.dataset.comp; const td = document.querySelector(`.kfs-tot[data-comp="${c}"]`); if (!td) return;
    let soma = 0, ruim = false, algum = false;
    document.querySelectorAll(`.kfs-rec[data-comp="${c}"]`).forEach((i) => { if (!String(i.value || '').trim()) return; algum = true; const n = centDe(i.value); if (Number.isNaN(n)) ruim = true; else soma += n; });
    td.textContent = ruim ? '?' : algum ? v2(soma) : '';
    td.title = ruim ? 'Valor inválido numa coluna — use 12.345,67' : '';
  }
  async function fsMeses(btn) {
    try { await drgSubmit(btn, async () => { const ms = fsLinhas(); if (!ms.length) throw new Error('Preencha ao menos um mês.'); return (await req('PUT', `/empresas/${K.fs.empresa}/simples/meses`, { meses: ms })).mensagem; }, { msg: 'kfs-msg', depois: telaFiscal, espera: 900 }); } catch (_) {}
  }
  async function fsApurar(btn) {
    try {
      await drgSubmit(btn, async () => {
        const ms = fsLinhas(); if (ms.length) await req('PUT', `/empresas/${K.fs.empresa}/simples/meses`, { meses: ms });   // salva o que foi digitado antes de apurar
        const r = await req('POST', `/empresas/${K.fs.empresa}/simples/apurar`, { competencia: K.fs.comp, lancar: document.getElementById('kfs-lancar').checked });
        const box = document.getElementById('kfs-ap'); if (box) box.innerHTML = apuracaoHtml({ ...r.apuracao, lancamentoId: r.apuracao.lancamento ? r.apuracao.lancamento.id : null });
        return r.mensagem;
      }, { msg: 'kfs-msg', texto: '⏳ Apurando... aguarde' });
    } catch (_) {}
  }
  async function fsCsv(btn) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api/empresas/${K.fs.empresa}/simples.csv`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = `simples_${K.fs.empresa}.csv`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        return 'Arquivo baixado.';
      }, { msg: 'kfs-msg' });
    } catch (_) {}
  }

  /* ── F5: Lucro Presumido — receitas por atividade, IRPJ/CSLL do trimestre, PIS/COFINS do mês ── */
  K.pr = { empresa: null, ano: null, tri: null };
  async function telaPresumido() {
    const pres = K.empresas.filter((e) => e.regime === 'presumido');
    if (!pres.length) return corpo(fsSubBar() + '<div class="kc-vazio">Nenhuma empresa no Lucro Presumido. O regime fica no cadastro da empresa (aba Empresas).</div>');
    if (!K.pr.empresa || !pres.some((e) => e.id === K.pr.empresa)) K.pr.empresa = pres[0].id;
    if (!K.pr.ano) { const h = hojeISO(); const mm = Number(h.slice(5, 7)); const t = Math.ceil(mm / 3) - 1; K.pr.ano = t ? Number(h.slice(0, 4)) : Number(h.slice(0, 4)) - 1; K.pr.tri = t || 4; }
    let p; try { p = await req('GET', `/empresas/${K.pr.empresa}/presumido?ano=${K.pr.ano}`); } catch (e) { return corpo(fsSubBar() + erroCard(e.message)); }
    if (!naAba('fiscal') || K.fs.sub !== 'presumido') return;
    K.pr.p = p;
    const ed = pode('fiscal');
    const ats = p.config.atividades || [];
    const nomeAt = (k) => (p.atividades[k] || {}).nome || k;
    const meses = [1, 2, 3].map((i) => `${K.pr.ano}-${String((K.pr.tri - 1) * 3 + i).padStart(2, '0')}`);
    const inp = (cls, c, v, extra) => `<input class="${cls}" data-comp="${c}"${extra || ''} inputmode="decimal" value="${v ? esc(v2(v)) : ''}" ${ed ? '' : 'disabled'} style="width:100%;min-width:90px;text-align:right">`;
    const RET = [['irpjC', 'IRPJ retido'], ['csllC', 'CSLL retida'], ['pisC', 'PIS retido'], ['cofinsC', 'COFINS retida']];
    const chk = (k) => `<label style="display:flex;gap:8px;align-items:center;text-align:left;cursor:pointer;min-height:40px"><input type="checkbox" class="kpr-at" value="${k}" style="width:20px;height:20px;flex:0 0 20px;margin:0" ${ats.includes(k) ? 'checked' : ''} ${ed ? '' : 'disabled'}><span>${esc(p.atividades[k].nome)} <small>(IRPJ ${String(p.atividades[k].irpj).replace('.', ',')}% · CSLL ${String(p.atividades[k].csll).replace('.', ',')}%)</small></span></label>`;
    const ap = (p.apuracoes || []).find((a) => a.tipo === 'irpj_csll' && a.periodo === `${K.pr.ano}-T${K.pr.tri}`);
    const pcs = (p.apuracoes || []).filter((a) => a.tipo === 'pis_cofins' && meses.includes(a.periodo));
    const anos = []; for (let a = Number(hojeISO().slice(0, 4)) + 1; a >= 2024; a--) anos.push(a);
    corpo(`${fsSubBar()}<div class="card" style="padding:16px;margin:0 0 14px">
        <div class="kc-filtros"><label>Empresa <select onchange="KCont.prEmpresa(this.value)">${pres.map((e) => `<option value="${e.id}" ${e.id === K.pr.empresa ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select></label>
          <label>Ano <select onchange="KCont.prPeriodo(this.value, null)">${anos.map((a) => `<option ${a === K.pr.ano ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
          <label>Trimestre <select onchange="KCont.prPeriodo(null, this.value)">${[1, 2, 3, 4].map((t) => `<option value="${t}" ${t === K.pr.tri ? 'selected' : ''}>${t}º trimestre</option>`).join('')}</select></label></div>
        <h3 style="margin:12px 0 6px">Lucro Presumido — atividades da empresa</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:0 14px">${Object.keys(p.atividades).map(chk).join('')}</div>
        <div class="kc-filtros" style="margin-top:8px"><label>Início das atividades <input type="month" id="kpr-ini" value="${esc(p.config.inicioAtividade || '')}" ${ed ? '' : 'disabled'}></label>
          <label>Encerramento <input type="month" id="kpr-fim" value="${esc(p.config.fimAtividade || '')}" ${ed ? '' : 'disabled'}></label></div>
        <p class="kc-ajuda">Só se a empresa começou ou encerrou no meio do ano: o limite de R$ 5 milhões fica proporcional aos trimestres em atividade (IN RFB 2.305/2025, art. 15 §9º) e o adicional do IRPJ conta só os meses em atividade.</p>
        ${ed ? '<div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.prConfig(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar atividades</button></div>' : ''}
        <div id="kpr-msg-cfg" class="form-msg kc-msg"></div></div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <h3 style="margin:0 0 6px">Receitas do ${K.pr.tri}º trimestre de ${K.pr.ano}</h3>
        <p class="kc-ajuda">Receita bruta já sem devoluções, vendas canceladas e descontos incondicionais, separada por atividade (cada uma tem o seu percentual). "Outras receitas" = rendimentos financeiros, ganhos de capital e demais receitas — entram inteiras na base (Lei 9.430, art. 25 II).
          Desde 2026 a receita acima de R$ 1,25 milhão por trimestre (R$ 5 milhões no ano; o que um trimestre não usa passa para o seguinte) tem acréscimo na presunção (LC 224/2025: 10%; LC 239/2026: 20% a partir de 2027), com ajuste anual no 4º trimestre (IN RFB 2.305/2025, art. 15) — por isso preencha também os trimestres anteriores do ano.</p>
        ${ats.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Mês</th>${ats.map((k) => `<th style="text-align:right" title="${esc(nomeAt(k))}">${esc(nomeAt(k).split(/[,(]/)[0])}</th>`).join('')}<th style="text-align:right">Outras receitas</th>${RET.map(([, n]) => `<th style="text-align:right">${n}</th>`).join('')}</tr></thead>
          <tbody>${meses.map((c) => { const m = p.meses[c] || {}; return `<tr><td>${c.split('-').reverse().join('/')}</td>${ats.map((k) => `<td>${inp('kpr-rec', c, (m.receitas || {})[k], ` data-at="${k}"`)}</td>`).join('')}
            <td>${inp('kpr-out', c, m.outrasC)}</td>${RET.map(([k]) => `<td>${inp('kpr-ret', c, (m.retencoes || {})[k], ` data-k="${k}"`)}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
        <div class="kc-acoes">${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.prMeses(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar receitas</button>
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="kpr-lancar" checked> lançar na contabilidade</label>
          <button type="button" class="btn btn-primary" onclick="KCont.prApurar(this)"><i class="fa-solid fa-calculator"></i> Apurar IRPJ e CSLL do ${K.pr.tri}º tri</button>
          <button type="button" class="btn btn-primary" onclick="KCont.prPisCofins(this)"><i class="fa-solid fa-calculator"></i> Apurar PIS/COFINS</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.prCsv(this)"><i class="fa-solid fa-file-csv"></i> Apurações (CSV)</button></div>`
        : '<div class="kc-vazio">Marque e salve as atividades da empresa para lançar as receitas.</div>'}
        <div id="kpr-msg" class="form-msg kc-msg"></div></div>
      <div class="card" style="padding:16px;margin:0 0 14px" id="kpr-ap">${ap ? presumidoHtml(ap) : '<div class="kc-vazio">IRPJ e CSLL deste trimestre ainda não foram apurados.</div>'}</div>
      <div class="card" style="padding:16px" id="kpr-pc">${pisCofinsHtml(pcs)}</div>`);
  }
  function presumidoHtml(a) {
    const q = (x, nome) => `<li><b>${nome} (DARF ${x.darf}):</b> R$ ${v2(x.totalC)} — quota única até ${x.quotaUnica.vencimento.split('-').reverse().join('/')}${x.emTres ? ` · ou 3 quotas: ${x.emTres.map((y) => `R$ ${v2(y.valorC)} até ${y.vencimento.split('-').reverse().join('/')}${y.juros ? ' + juros' : ''}`).join(' · ')}` : ''}</li>`;
    return `<h3 style="margin:0 0 6px">${a.periodo.replace('-T', ' — ')}º trimestre: IRPJ <span style="color:var(--primary,#1565C0)">R$ ${v2(a.irpjDevidoC)}</span> · CSLL <span style="color:var(--primary,#1565C0)">R$ ${v2(a.csllDevidoC)}</span></h3>
      <div class="kc-filtros"><span>Receita R$ ${v2(a.receitaC)}</span><span>Base IRPJ R$ ${v2(a.baseIrpjC)}</span><span>Base CSLL R$ ${v2(a.baseCsllC)}</span>${a.adicionalC ? `<span>Adicional R$ ${v2(a.adicionalC)}</span>` : ''}${a.excedenteC ? `<span>Receita com acréscimo: R$ ${v2(a.excedenteC)}</span>` : ''}${a.ajuste ? `<span>Ajuste anual: −IRPJ R$ ${v2(a.ajuste.irpjC)} · −CSLL R$ ${v2(a.ajuste.csllC)}</span>` : ''}${a.restituirIrpjC || a.restituirCsllC ? `<span style="color:#1B5E20">A restituir/compensar: IRPJ R$ ${v2(a.restituirIrpjC || 0)} · CSLL R$ ${v2(a.restituirCsllC || 0)}</span>` : ''}${a.lancamentoId || a.lancamento ? '<span class="kc-badge">lançado na contabilidade</span>' : ''}</div>
      <ul style="margin:8px 0 0 18px">${q(a.quotas.irpj, 'IRPJ')}${q(a.quotas.csll, 'CSLL')}</ul>
      <ol style="margin:8px 0 0 18px">${(a.memoria || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      ${(a.avisos || []).length ? `<p class="kc-ajuda" style="color:#8A4B00">⚠ ${(a.avisos || []).map(esc).join(' · ')}</p>` : ''}
      <p class="kc-ajuda">Os DARFs e a DCTFWeb continuam sendo gerados no portal da Receita; a 2ª e a 3ª quotas levam juros Selic + 1% calculados lá.</p>`;
  }
  function pisCofinsHtml(lst) {
    if (!lst.length) return '<div class="kc-vazio">PIS/COFINS destes meses ainda não foram apurados.</div>';
    return `<h3 style="margin:0 0 6px">PIS e COFINS cumulativos</h3><div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Mês</th><th style="text-align:right">Receita</th><th style="text-align:right">PIS (8109)</th><th style="text-align:right">COFINS (2172)</th><th>Vencimento</th></tr></thead>
      <tbody>${lst.map((a) => `<tr><td>${a.periodo.split('-').reverse().join('/')}</td><td style="text-align:right">${v2(a.receitaC)}</td><td style="text-align:right">${v2(a.pisDevidoC)}</td><td style="text-align:right">${v2(a.cofinsDevidoC)}</td><td>${a.vencimento.split('-').reverse().join('/')}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function prEmpresa(v) { K.pr.empresa = Number(v); telaPresumido(); }
  function prPeriodo(ano, tri) { if (ano) K.pr.ano = Number(ano); if (tri) K.pr.tri = Number(tri); telaPresumido(); }
  async function prConfig(btn) {
    try { await drgSubmit(btn, async () => { await req('PUT', `/empresas/${K.pr.empresa}/presumido/config`, { atividades: [...document.querySelectorAll('.kpr-at:checked')].map((i) => i.value), inicioAtividade: (document.getElementById('kpr-ini') || {}).value || '', fimAtividade: (document.getElementById('kpr-fim') || {}).value || '' }); return '✓ Atividades do Lucro Presumido salvas.'; }, { msg: 'kpr-msg-cfg', depois: telaPresumido, espera: 900 }); } catch (_) {}
  }
  function prLinhas() {
    const out = {};
    const val = (i) => { const v = String(i.value || '').trim(); if (!v) return 0; const n = centDe(v); if (Number.isNaN(n)) throw new Error(`Valor inválido em ${i.dataset.comp.split('-').reverse().join('/')} — use 12.345,67.`); return n; };
    document.querySelectorAll('.kpr-rec,.kpr-out,.kpr-ret').forEach((i) => {
      const o = (out[i.dataset.comp] = out[i.dataset.comp] || { competencia: i.dataset.comp, porAtividade: {}, outrasC: 0, retencoes: {} });
      if (i.classList.contains('kpr-rec')) o.porAtividade[i.dataset.at] = val(i);
      else if (i.classList.contains('kpr-out')) o.outrasC = val(i);
      else o.retencoes[i.dataset.k] = val(i);
    });
    return Object.values(out);
  }
  async function prMeses(btn) {
    try { await drgSubmit(btn, async () => (await req('PUT', `/empresas/${K.pr.empresa}/presumido/meses`, { meses: prLinhas() })).mensagem, { msg: 'kpr-msg', depois: telaPresumido, espera: 900 }); } catch (_) {}
  }
  async function prApurar(btn) {
    try {
      await drgSubmit(btn, async () => {
        await req('PUT', `/empresas/${K.pr.empresa}/presumido/meses`, { meses: prLinhas() });   // salva o que foi digitado antes de apurar
        const r = await req('POST', `/empresas/${K.pr.empresa}/presumido/apurar`, { ano: K.pr.ano, trimestre: K.pr.tri, lancar: document.getElementById('kpr-lancar').checked });
        const box = document.getElementById('kpr-ap'); if (box) box.innerHTML = presumidoHtml(r.apuracao);
        return r.mensagem;
      }, { msg: 'kpr-msg', texto: '⏳ Apurando... aguarde' });
    } catch (_) {}
  }
  async function prPisCofins(btn) {
    try {
      await drgSubmit(btn, async () => {
        await req('PUT', `/empresas/${K.pr.empresa}/presumido/meses`, { meses: prLinhas() });
        const lancar = document.getElementById('kpr-lancar').checked, feitos = [];
        for (let i = 1; i <= 3; i++) {
          const comp = `${K.pr.ano}-${String((K.pr.tri - 1) * 3 + i).padStart(2, '0')}`;
          feitos.push((await req('POST', `/empresas/${K.pr.empresa}/presumido/pis-cofins`, { competencia: comp, lancar })).apuracao);
        }
        const box = document.getElementById('kpr-pc'); if (box) box.innerHTML = pisCofinsHtml(feitos.map((a) => ({ ...a, periodo: a.competencia })));
        return `✓ PIS/COFINS de ${feitos.length} meses apurados.`;
      }, { msg: 'kpr-msg', texto: '⏳ Apurando... aguarde' });
    } catch (_) {}
  }
  async function prCsv(btn) {
    try { await drgSubmit(btn, async () => baixarArq(`/empresas/${K.pr.empresa}/presumido.csv`, `presumido_${K.pr.empresa}.csv`), { msg: 'kpr-msg' }); } catch (_) {}
  }

  /* ── F4b: notas fiscais (NF-e) da empresa — A1 da empresa, busca na SEFAZ, importação de XML, receita para o Simples ── */
  const fsSubBar = () => `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin:0 0 12px">
      <button type="button" class="btn ${!['notas', 'presumido', 'real', 'efd'].includes(K.fs.sub) ? 'btn-primary' : 'btn-outline'}" onclick="KCont.fsSub('simples')"><i class="fa-solid fa-calculator"></i> Simples Nacional</button>
      <button type="button" class="btn ${K.fs.sub === 'presumido' ? 'btn-primary' : 'btn-outline'}" onclick="KCont.fsSub('presumido')"><i class="fa-solid fa-scale-balanced"></i> Lucro Presumido</button>
      <button type="button" class="btn ${K.fs.sub === 'real' ? 'btn-primary' : 'btn-outline'}" onclick="KCont.fsSub('real')"><i class="fa-solid fa-book"></i> Lucro Real</button>
      <button type="button" class="btn ${K.fs.sub === 'notas' ? 'btn-primary' : 'btn-outline'}" onclick="KCont.fsSub('notas')"><i class="fa-solid fa-file-invoice"></i> Notas fiscais</button>
      <button type="button" class="btn ${K.fs.sub === 'efd' ? 'btn-primary' : 'btn-outline'}" onclick="KCont.fsSub('efd')"><i class="fa-solid fa-file-export"></i> SPED — EFD-Contribuições</button></div>`;
  function fsSub(s) { K.fs.sub = s; if (window.scrollTo) window.scrollTo(0, 0); telaFiscal(); }
  async function baixarArq(caminho, nome, msgId) {
    const fu = firebase.auth().currentUser;
    const r = await fetch(`${api()}/contabil/api${caminho}`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
    if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = nome;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return 'Arquivo baixado.';
  }
  async function telaNotas() {
    if (!naAba('fiscal')) return;
    const ativas = K.empresas.filter((e) => e.ativa !== false);
    if (!ativas.length) return corpo(fsSubBar() + '<div class="kc-vazio">Nenhuma empresa cadastrada.</div>');
    if (!K.fs.empresa || !ativas.some((e) => e.id === K.fs.empresa)) K.fs.empresa = ativas[0].id;
    if (!K.fs.comp) K.fs.comp = compAnt(hojeISO().slice(0, 7), 1);
    let p; try { p = await req('GET', `/empresas/${K.fs.empresa}/nfe?competencia=${K.fs.comp}`); } catch (e) { return corpo(fsSubBar() + erroCard(e.message)); }
    if (!naAba('fiscal') || K.fs.sub !== 'notas') return;
    K.fs.n = p;
    const ed = pode('fiscal');
    const emp = ativas.find((e) => e.id === K.fs.empresa) || {};
    const c = p.certificado;
    const certHtml = c ? `<div class="kc-filtros"><span>🔐 <b>${esc(c.titular)}</b></span><span>válido até ${esc(String(c.validade || '').split('-').reverse().join('/'))}</span>${c.vencido ? '<span class="kc-badge" style="background:#FFEBEE;color:#C62828">vencido</span>' : '<span class="kc-badge">no cofre</span>'}</div>`
      : '<div class="kc-aviso">Sem certificado: a busca na SEFAZ precisa do A1 da PRÓPRIA empresa (a SEFAZ só entrega a nota a quem é parte dela). A importação de XML funciona sem ele.</div>';
    const cur = p.cursor;
    const espera = cur && cur.liberadoEm && new Date(cur.liberadoEm) > new Date() ? Math.ceil((new Date(cur.liberadoEm) - new Date()) / 60000) : 0;
    const rc = p.receita || {};
    const MOD = { nfce: 'NFC-e', nfse: 'NFS-e' };
    const linha = (d) => `<tr${d.cancelada ? ' style="opacity:.55;text-decoration:line-through"' : ''}><td>${esc(String(d.dhEmi || '').slice(0, 10).split('-').reverse().join('/'))}</td>
      <td>${d.direcao === 'saida' ? '⬆️ saída' : '⬇️ entrada'}${MOD[d.modelo] ? ` <span class="kc-badge">${MOD[d.modelo]}</span>` : ''}${d.tipo === 'resumo' ? ` <span class="kc-badge" title="A SEFAZ entrega só o resumo até a ciência da operação">resumo${d.cienciaEm ? ' · ciência dada' : ''}</span>` : ''}${d.cancelada ? ' <span class="kc-badge" style="background:#FFEBEE;color:#C62828">cancelada</span>' : ''}</td>
      <td>${esc(d.direcao === 'saida' || d.emitCnpj === emp.cnpj ? (d.destNome || d.destDoc) : (d.emitNome || d.emitCnpj))}<div class="kc-ajuda" style="margin:0;font-size:11px;word-break:break-all">${esc(d.chave)}</div></td>
      <td style="text-align:right;white-space:nowrap">${v2(d.valorC)}</td>
      <td style="text-align:right;white-space:nowrap">${d.vendaC || d.servicoC ? v2((d.vendaC || 0) + (d.servicoC || 0)) + (d.servicoC ? '<div class="kc-ajuda" style="margin:0;font-size:11px">serviço ' + v2(d.servicoC) + '</div>' : '') : d.devolucaoC ? '−' + v2(d.devolucaoC) : '—'}</td>
      <td>${d.tipo === 'resumo' && !d.cienciaEm && !d.cancelada && ed && c && !c.vencido ? `<button type="button" class="btn btn-sm btn-outline" title="Registra na SEFAZ que a empresa sabe da nota (não confirma nem recusa) e baixa o XML completo" onclick="KCont.nfCiencia(this,'${esc(d.chave)}')"><i class="fa-solid fa-eye"></i> Ciência</button>` : ''}${d.tipo === 'nfe' || d.tipo === 'nfse' ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.nfXml(this,${d.id},'${esc(d.chave)}')"><i class="fa-solid fa-file-code"></i> XML</button>` : ''}</td></tr>`;
    corpo(`${fsSubBar()}<div class="card" style="padding:16px;margin:0 0 14px">
        <div class="kc-filtros"><label>Empresa <select onchange="KCont.fsEmpresa(this.value)">${ativas.map((e) => `<option value="${e.id}" ${e.id === K.fs.empresa ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select></label>
          <label>Competência <input type="month" value="${K.fs.comp}" onchange="KCont.fsComp(this.value)"></label></div>
        <h3 style="margin:12px 0 6px">Certificado A1 da empresa</h3>${certHtml}
        ${ed ? `<div class="form-row"><div class="form-group"><label>Arquivo .pfx / .p12</label><input type="file" id="knf-pfx" accept=".pfx,.p12"></div>
          <div class="form-group"><label>🔐 Senha do certificado</label><input type="password" id="knf-senha" autocomplete="new-password"></div></div>
          <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.nfCert(this)"><i class="fa-solid fa-lock"></i> ${c ? 'Trocar certificado' : 'Guardar certificado no cofre'}</button>
          ${c ? '<button type="button" class="btn btn-outline" onclick="KCont.nfCertRemover(this)"><i class="fa-solid fa-trash"></i> Remover certificado</button>' : ''}</div>` : ''}
        <div id="knf-msg-cert" class="form-msg kc-msg"></div></div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <h3 style="margin:0 0 6px">Buscar e importar notas</h3>
        <p class="kc-ajuda"><b>Buscar NF-e na SEFAZ</b> traz as NF-e que fornecedores emitiram CONTRA a empresa (compras) e os cancelamentos — ambiente de ${esc(p.ambiente)}. Compra que chega só como <b>resumo</b> precisa de <b>ciência da operação</b> para liberar o XML completo (a ciência não confirma nem recusa a compra). <b>Buscar NFS-e</b> consulta o Ambiente Nacional e traz as notas de serviço que a empresa PRESTOU (receita) e TOMOU. As NF-e/NFC-e que a empresa EMITIU (vendas de mercadoria) não vêm da SEFAZ: importe os XMLs do sistema emissor dela. ${emp.uf ? '' : '<b style="color:#C62828">Falta a UF no cadastro da empresa — a SEFAZ exige.</b>'}</p>
        ${cur ? `<p class="kc-ajuda">Última consulta: ${esc(new Date(cur.em).toLocaleString('pt-BR'))} — ${esc(cur.cStat || '')} ${esc(cur.motivo || '')}${espera ? ` · próxima liberada em ${espera} min (regra da SEFAZ: 1 hora sem nota nova)` : ''}</p>` : ''}
        ${cur && cur.nfseEm ? `<p class="kc-ajuda">NFS-e: última consulta ao Ambiente Nacional em ${esc(new Date(cur.nfseEm).toLocaleString('pt-BR'))} — ${esc(cur.nfseStatus || '')}</p>` : ''}
        ${ed ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px">
          <button type="button" class="btn btn-primary" ${c && !c.vencido ? '' : 'disabled title="Guarde o A1 da empresa antes"'} onclick="KCont.nfCapturar(this)"><i class="fa-solid fa-cloud-arrow-down"></i> Buscar NF-e na SEFAZ</button>
          <button type="button" class="btn btn-primary" ${c && !c.vencido ? '' : 'disabled title="Guarde o A1 da empresa antes"'} onclick="KCont.nfNfse(this)"><i class="fa-solid fa-cloud-arrow-down"></i> Buscar NFS-e (Ambiente Nacional)</button>
          ${p.semCiencia ? `<button type="button" class="btn btn-outline" ${c && !c.vencido ? '' : 'disabled title="Guarde o A1 da empresa antes"'} onclick="KCont.nfCiencia(this)"><i class="fa-solid fa-eye"></i> Dar ciência e baixar XML (${p.semCiencia})</button>` : ''}
          <label class="btn btn-outline" style="margin:0;cursor:pointer"><i class="fa-solid fa-file-import"></i> Importar XMLs (vendas e outras)<input type="file" hidden multiple accept=".xml,text/xml,application/xml" onchange="KCont.nfImportar(this)"></label></div>` : ''}
        <div id="knf-msg" class="form-msg kc-msg"></div><div id="knf-res"></div></div>
      <div class="card" style="padding:16px;margin:0 0 14px">
        <h3 style="margin:0 0 6px">${K.fs.comp.split('-').reverse().join('/')}: receita pelas notas</h3>
        <div class="kc-filtros"><span>Vendas <b>R$ ${v2(rc.vendaC || 0)}</b></span><span>Devoluções <b>− R$ ${v2(rc.devolucaoC || 0)}</b></span><span>Mercadorias <b>R$ ${v2(rc.mercadoriasC || 0)}</b></span><span>Serviços <b>R$ ${v2(rc.servicoC || 0)}</b></span><span>Receita <b style="color:var(--primary,#1565C0)">R$ ${v2(rc.receitaC || 0)}</b></span>
          <span>Entradas: ${p.entradas.quantidade} nota(s), R$ ${v2(p.entradas.valorC)}</span>${rc.outrasC ? `<span title="remessas, transferências, bonificações — não são receita">Outras saídas R$ ${v2(rc.outrasC)} (fora da receita)</span>` : ''}</div>
        <p class="kc-ajuda">Mercadorias = itens de NF-e/NFC-e com CFOP de venda (vendas, com ST, exportação), pelo valor do produto menos desconto, menos as devoluções de venda. Serviços = NFS-e prestadas (valor do serviço menos desconto incondicionado) + serviço em nota conjugada (CFOP x.933). Canceladas ficam de fora. Ao levar ao Simples, mercadorias vão para o Anexo I/II e serviços para o anexo de serviço configurado.</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px">
          ${ed && emp.regime === 'simples' ? `<button type="button" class="btn btn-primary" onclick="KCont.nfSimples(this)"><i class="fa-solid fa-share"></i> Levar a receita ao Simples</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.nfCsv(this)"><i class="fa-solid fa-file-csv"></i> Notas do mês (CSV)</button></div>
        <div id="knf-msg-rec" class="form-msg kc-msg"></div></div>
      <div class="card" style="padding:16px">${p.docs.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Emissão</th><th>Tipo</th><th>Quem</th><th style="text-align:right">Valor</th><th style="text-align:right">Na receita</th><th></th></tr></thead>
        <tbody>${p.docs.map(linha).join('')}</tbody></table></div>` : '<div class="kc-vazio">Nenhuma nota nesta competência.</div>'}</div>`);
  }
  async function nfCert(btn) {
    try {
      await drgSubmit(btn, async () => {
        const f = (document.getElementById('knf-pfx').files || [])[0];
        if (!f) throw new Error('Escolha o arquivo do certificado (.pfx ou .p12).');
        const pfx = await lerArquivo64(f);
        return (await req('PUT', `/empresas/${K.fs.empresa}/nfe/certificado`, { pfx, senha: document.getElementById('knf-senha').value })).mensagem;
      }, { msg: 'knf-msg-cert', texto: '⏳ Conferindo o certificado... aguarde', depois: telaNotas, espera: 1200 });
    } catch (_) {}
  }
  async function nfCertRemover(btn) {
    try { await drgSubmit(btn, async () => (await req('DELETE', `/empresas/${K.fs.empresa}/nfe/certificado`)).mensagem, { msg: 'knf-msg-cert', depois: telaNotas, espera: 900 }); } catch (_) {}
  }
  async function nfCapturar(btn) {
    try { await drgSubmit(btn, async () => (await req('POST', `/empresas/${K.fs.empresa}/nfe/capturar`, {})).mensagem, { msg: 'knf-msg', texto: '⏳ Consultando a SEFAZ... aguarde ~30s', depois: telaNotas, espera: 2500 }); } catch (_) {}
  }
  async function nfNfse(btn) {
    try { await drgSubmit(btn, async () => (await req('POST', `/empresas/${K.fs.empresa}/nfse/capturar`, {})).mensagem, { msg: 'knf-msg', texto: '⏳ Consultando o Ambiente Nacional... aguarde ~30s', depois: telaNotas, espera: 2500 }); } catch (_) {}
  }
  async function nfCiencia(btn, chave) {
    const corpo = chave ? { chaves: [chave] } : { competencia: K.fs.comp };
    try { await drgSubmit(btn, async () => (await req('POST', `/empresas/${K.fs.empresa}/nfe/ciencia`, corpo)).mensagem, { msg: 'knf-msg', texto: '⏳ Registrando a ciência e baixando o XML... aguarde ~30s', depois: telaNotas, espera: 3000 }); } catch (_) {}
  }
  async function nfImportar(inp) {
    const fs = [...(inp.files || [])]; if (!fs.length) return;
    const lbl = inp.closest('label');
    const msg = document.getElementById('knf-msg');
    lbl.style.pointerEvents = 'none'; lbl.style.opacity = '.6';   // trava antes de ler (regra nº 1: sem envio duplicado)
    msg.className = 'form-msg kc-msg'; msg.textContent = `⏳ Lendo ${fs.length} arquivo(s)... aguarde`;
    try {
      const arquivos = []; for (const f of fs) arquivos.push({ nome: f.name, xml: await f.text() });
      const r = await req('POST', `/empresas/${K.fs.empresa}/nfe/importar`, { arquivos });
      msg.className = 'form-msg kc-msg ok'; msg.style.color = '#2E7D32'; msg.textContent = '✓ ' + r.mensagem;
      const ruins = (r.resultado || []).filter((x) => !x.ok || x.aviso);
      setTimeout(async () => { await telaNotas(); const box = document.getElementById('knf-res');
        if (box && ruins.length) box.innerHTML = `<div class="kc-aviso" style="margin-top:8px"><b>Atenção em ${ruins.length} arquivo(s):</b><ul style="margin:4px 0 0 18px">${ruins.map((x) => `<li>${esc(x.nome)}: ${esc(x.msg || x.aviso)}</li>`).join('')}</ul></div>`;
        const m2 = document.getElementById('knf-msg'); if (m2) { m2.style.color = '#2E7D32'; m2.textContent = '✓ ' + r.mensagem; } }, 600);
    } catch (e) { msg.className = 'form-msg kc-msg erro'; msg.style.color = '#C62828'; msg.textContent = e.message; lbl.style.pointerEvents = ''; lbl.style.opacity = ''; inp.value = ''; }
  }
  async function nfSimples(btn) {
    try { await drgSubmit(btn, async () => (await req('POST', `/empresas/${K.fs.empresa}/nfe/levar-ao-simples`, { competencia: K.fs.comp })).mensagem, { msg: 'knf-msg-rec' }); } catch (_) {}
  }
  async function nfCsv(btn) {
    try { await drgSubmit(btn, () => baixarArq(`/empresas/${K.fs.empresa}/nfe.csv?competencia=${K.fs.comp}`, `notas_${K.fs.empresa}_${K.fs.comp}.csv`), { msg: 'knf-msg-rec' }); } catch (_) {}
  }
  async function nfXml(btn, id, chave) {
    try { await drgSubmit(btn, () => baixarArq(`/empresas/${K.fs.empresa}/nfe/${id}/xml`, `${chave}.xml`), { msg: 'knf-msg' }); } catch (_) {}
  }

  /* conciliação */
  async function ctConciliacao() {
    const bancos = analiticas().filter((c) => c.banco);
    if (!bancos.length) return ctCorpo('<div class="card" style="padding:16px"><div class="kc-aviso" style="cursor:pointer" onclick="KCont.ctSub(\'plano\')">Nenhuma conta marcada como BANCO no plano — clique para marcar.</div></div>');
    if (!K.ct.conta || !bancos.some((b) => b.id === K.ct.conta)) K.ct.conta = bancos[0].id;
    let r, docs;
    try { [r, docs] = await Promise.all([req('GET', urlCt(`/extratos?conta=${K.ct.conta}`)), req('GET', urlCt('/documentos')).catch(() => ({ documentos: [] }))]); } catch (e) { return ctErro(e); }
    K.ct.ext = r.extratos || [];
    const ed = pode('contabil');
    const ofxs = (docs.documentos || []).filter((d) => /\.ofx$/i.test(d.nome));
    const lin = K.ct.ext.map((e) => `<tr><td style="white-space:nowrap">${dBR(e.data)}</td><td>${esc(e.memo)}</td><td style="white-space:nowrap;${e.valorC < 0 ? 'color:#B71C1C' : 'color:#1B5E20'}">${v2(e.valorC)}</td>
      <td>${!ed ? '' : e.sugestao && e.sugestao.tipo === 'lancamento'
        ? `<small>casa com o lançamento nº ${e.sugestao.numero} de ${dBR(e.sugestao.data)}</small><br><button type="button" class="btn btn-sm btn-primary" onclick="KCont.ctConciliar(this,${e.id},${e.sugestao.lancamentoId})">✓ Conciliar</button>`
        : `<select id="kx-c${e.id}" style="max-width:260px"><option value="">— conta —</option>${optConta(e.sugestao && e.sugestao.contaId, (c) => !c.banco)}</select>
           <label class="kc-check" style="margin:4px 0"><input type="checkbox" id="kx-l${e.id}" ${e.sugestao ? '' : 'checked'}> lembrar para os próximos</label>
           <div class="kc-linha-btns"><button type="button" class="btn btn-sm btn-primary" onclick="KCont.ctClassificar(this,${e.id})">Lançar</button>
           <button type="button" class="btn btn-sm btn-outline" onclick="KCont.ctIgnorar(this,${e.id})">Fora da contabilidade</button></div>`}</td></tr>`).join('');
    ctCorpo(`<div class="card" style="padding:16px">
      <div class="kc-filtros"><label>Conta banco <select onchange="KCont.ctConta(this.value)">${bancos.map((b) => `<option value="${b.id}" ${b.id === K.ct.conta ? 'selected' : ''}>${esc(b.codigo)} ${esc(b.nome)}</option>`).join('')}</select></label></div>
      ${ed ? `<div class="form-row"><div class="form-group"><label>Importar extrato OFX</label><input type="file" id="kx-ofx" accept=".ofx"></div>
        ${ofxs.length ? `<div class="form-group"><label>…ou um extrato que o cliente mandou pelo portal</label><select id="kx-doc"><option value="">— escolha —</option>${ofxs.map((d) => `<option value="${d.id}">${esc(d.nome)} (${dBR(d.criadoEm)})</option>`).join('')}</select></div>` : ''}</div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.ctImportar(this)"><i class="fa-solid fa-file-import"></i> Importar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.ctAuto(this)"><i class="fa-solid fa-wand-magic-sparkles"></i> Conciliar automático</button></div>` : ''}
      <div id="kct-msg" class="form-msg kc-msg"></div>
      ${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Data</th><th>Histórico do banco</th><th>Valor</th><th></th></tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nada pendente nesta conta. 👍</div>'}</div>`);
  }
  function ctConta(v) { K.ct.conta = Number(v); ctConciliacao(); }
  async function ctImportar(btn) {
    const f = document.getElementById('kx-ofx').files[0]; const doc = document.getElementById('kx-doc') && document.getElementById('kx-doc').value;
    let r;
    try {
      await drgSubmit(btn, async () => {
        if (!f && !doc) throw new Error('Escolha o arquivo OFX (ou um extrato do portal).');
        r = await req('POST', urlCt('/extratos'), f ? { contaId: K.ct.conta, ofx: await lerArquivo64(f), base64: true } : { contaId: K.ct.conta, documentoId: Number(doc) });
        return r.mensagem;
      }, { msg: 'kct-msg', texto: '⏳ Lendo o extrato...' });
    } catch (_) { return; }
    await ctConciliacao(); drgMsg('kct-msg', 'ok', r.mensagem);
  }
  async function ctAuto(btn) {
    let r;
    try { await drgSubmit(btn, async () => { r = await req('POST', urlCt('/conciliacao-automatica'), { contaId: K.ct.conta }); return r.mensagem; }, { msg: 'kct-msg', texto: '⏳ Conciliando... aguarde' }); } catch (_) { return; }
    await ctConciliacao(); drgMsg('kct-msg', r.erros && r.erros.length ? 'erro' : 'ok', r.mensagem);
  }
  async function ctConciliar(btn, id, lid) {
    let r; try { await drgSubmit(btn, async () => { r = await req('POST', `/extratos/${id}/conciliar`, { lancamentoId: lid }); return r.mensagem; }, { msg: 'kct-msg' }); } catch (_) { return; }
    await ctConciliacao(); drgMsg('kct-msg', 'ok', r.mensagem);
  }
  async function ctClassificar(btn, id) {
    const e = (K.ct.ext || []).find((x) => x.id === id) || {};
    let r;
    try {
      await drgSubmit(btn, async () => {
        const contaId = document.getElementById('kx-c' + id).value; if (!contaId) throw new Error('Escolha a conta de contrapartida.');
        r = await req('POST', `/extratos/${id}/classificar`, { contaId: Number(contaId), historico: e.memo, lembrar: document.getElementById('kx-l' + id).checked });
        return r.mensagem;
      }, { msg: 'kct-msg' });
    } catch (_) { return; }
    await ctConciliacao(); drgMsg('kct-msg', 'ok', r.mensagem);
  }
  function ctIgnorar(btn, id) {
    const e = (K.ct.ext || []).find((x) => x.id === id) || {};
    modal('Deixar fora da contabilidade', `<p>${dBR(e.data)} — ${esc(e.memo)} (${v2(e.valorC || 0)})</p>
      <div class="form-group"><label>Por quê? <span class="required">*</span></label><input id="kx-mot" placeholder="ex.: transferência entre contas da própria empresa"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.ctConfIgnorar(this,${id})">Confirmar</button></div>`);
  }
  async function ctConfIgnorar(btn, id) {
    try { await drgSubmit(btn, async () => (await req('POST', `/extratos/${id}/ignorar`, { motivo: document.getElementById('kx-mot').value })).mensagem, { msg: 'kc-msg', depois: () => { fechar(); ctConciliacao(); }, espera: 900 }); btn.disabled = true; } catch (_) {}
  }

  /* plano de contas */
  function ctPlano() {
    const ed = pode('contabil');
    const lin = K.ct.contas.map((c) => `<tr style="${c.analitica ? '' : 'font-weight:700'};${c.ativa ? '' : 'opacity:.5'}"><td style="padding-left:${(c.codigo.split('.').length - 1) * 14 + 8}px;white-space:nowrap">${esc(c.codigo)}</td>
      <td>${esc(c.nome)}${c.banco ? ' <span class="kc-badge">banco</span>' : ''}${c.ativa ? '' : ' <span class="kc-badge off">inativa</span>'}</td><td>${c.analitica ? 'analítica' : 'sintética'}</td><td>${c.natureza === 'D' ? 'devedora' : 'credora'}</td>
      <td>${ed && c.analitica ? `<div class="kc-linha-btns"><button type="button" class="btn btn-sm btn-outline" onclick="KCont.ctAltConta(this,${c.id},{ativa:${!c.ativa}})">${c.ativa ? 'Inativar' : 'Reativar'}</button>
        ${/^1\.1\.1/.test(c.codigo) ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.ctAltConta(this,${c.id},{banco:${!c.banco}})">${c.banco ? 'Não é banco' : 'É banco'}</button>` : ''}</div>` : ''}</td></tr>`).join('');
    ctCorpo(`<div class="card" style="padding:16px">
      ${ed ? `<div class="form-row"><div class="form-group"><label>Código (embaixo de uma sintética)</label><input id="kpc-cod" placeholder="ex.: 1.1.1.04"></div>
        <div class="form-group" style="flex:2"><label>Nome</label><input id="kpc-nome" placeholder="ex.: Banco do Brasil c/c 1234"></div></div>
      <label class="kc-check"><input type="checkbox" id="kpc-banco"> É conta bancária (aparece na conciliação)</label>
      <div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.ctNovaConta(this)"><i class="fa-solid fa-plus"></i> Criar conta</button></div>` : ''}
      <div id="kct-msg" class="form-msg kc-msg"></div>
      <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Código</th><th>Conta</th><th>Tipo</th><th>Natureza</th><th></th></tr></thead><tbody>${lin}</tbody></table></div></div>`);
  }
  /* 🗂️ F5 — plano referencial da Receita (ECD/ECF): cada conta analítica → uma conta do L100A/L300A (Real) ou P100/P150 (Presumido) */
  async function ctReferencial() {
    let r; try { r = await req('GET', urlCt('/referencial')); } catch (e) { return ctErro(e); }
    if (!r.tabelas) return ctCorpo('<div class="card" style="padding:16px"><div class="kc-vazio">O regime desta empresa não usa o plano referencial do Lucro Real/Presumido (imune/isenta usa as tabelas U; MEI não escritura).</div></div>');
    const ed = pode('contabil');
    K.ct.ref = r;
    const ops = K.ct.refOps = K.ct.refOps || {};
    const chave = (g) => `${r.regime}:${g}`;
    try { for (const g of ['1', '2', '3']) if (!ops[chave(g)]) ops[chave(g)] = (await req('GET', urlCt(`/referencial/opcoes?grupo=${g}`))).opcoes || []; } catch (e) { return ctErro(e); }
    if (K.ct.sub !== 'referencial') return;
    const grupo = (cod) => { const g = cod.split('.')[0]; return g === '1' ? '1' : g === '2' ? '2' : '3'; };
    const dl = ['1', '2', '3'].map((g) => `<datalist id="kref-dl${g}">${ops[chave(g)].map((o) => `<option value="${o.codigo}">${esc(o.nome)}</option>`).join('')}</datalist>`).join('');
    const lin = r.contas.map((c) => `<tr><td style="white-space:nowrap">${esc(c.codigo)}</td><td>${esc(c.nome)}</td>
      <td><input class="kref-cod" data-id="${c.id}" data-orig="${esc(c.referencial)}" list="kref-dl${grupo(c.codigo)}" value="${esc(c.efetivo)}" ${ed ? '' : 'disabled'} placeholder="ex.: 1.01.01.01.01" style="width:100%;min-width:150px"></td>
      <td>${c.erro ? `<span style="color:#B3261E">⚠ ${esc(c.erro)}</span>` : c.efetivo ? esc(c.refNome) : '<span style="color:#B3261E">sem mapeamento</span>'}
        ${c.origem === 'padrao' ? ' <span class="kc-badge off">sugestão</span>' : c.origem === 'escritorio' ? ' <span class="kc-badge">escolhida</span>' : ''}
        ${c.junta ? `<br><small style="color:#8A4B00">⚠ ${esc(c.junta)}</small>` : ''}</td></tr>`).join('');
    ctCorpo(`<div class="card" style="padding:16px">${dl}
      <p class="kc-ajuda">Cada conta analítica aponta para uma conta do plano referencial da Receita — é o de-para do bloco J da ECF e dos demonstrativos ${esc(r.tabelas.balanco.split(' — ')[0])}/${esc(r.tabelas.resultado.split(' — ')[0])}.
        Tabelas: ${esc(r.tabelas.balanco)} · ${esc(r.tabelas.resultado)} (${esc(r.fonte)}). As contas do plano padrão já vêm com uma <b>sugestão</b>; troque onde a empresa for diferente. Campo vazio volta à sugestão.</p>
      <p style="font-weight:700;margin:6px 0">${r.pendentes ? `<span style="color:#B3261E">⚠ ${r.pendentes} conta(s) sem mapeamento válido</span>` : '✓ Todas as contas analíticas estão mapeadas.'}</p>
      <div class="kc-acoes">${ed ? '<button type="button" class="btn btn-primary" onclick="KCont.ctRefSalvar(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar mapeamento</button>' : ''}
        <button type="button" class="btn btn-outline" onclick="KCont.ctRefCsv(this)"><i class="fa-solid fa-file-csv"></i> De-para (CSV) para o contador externo</button></div>
      <div id="kct-msg" class="form-msg kc-msg"></div>
      <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Conta</th><th>Nome</th><th>Conta referencial</th><th>Na Receita</th></tr></thead><tbody>${lin}</tbody></table></div></div>`);
  }
  async function ctRefSalvar(btn) {
    try {
      await drgSubmit(btn, async () => {
        const mapa = [...document.querySelectorAll('.kref-cod')].filter((i) => {
          const c = (K.ct.ref.contas || []).find((x) => String(x.id) === i.dataset.id) || {};
          return i.value.trim() !== (c.efetivo || '') || (i.value.trim() === '' && c.referencial);
        }).map((i) => ({ contaId: Number(i.dataset.id), referencial: i.value.trim() }));
        if (!mapa.length) throw new Error('Nada mudou — altere ao menos uma conta referencial.');
        return (await req('PUT', urlCt('/referencial'), { mapa })).mensagem;
      }, { msg: 'kct-msg', depois: telaContabil, espera: 1000 });
    } catch (_) {}
  }
  async function ctRefCsv(btn) {
    try { await drgSubmit(btn, async () => { await baixarArq(urlCt('/referencial.csv'), `plano_referencial_${K.ct.empresa}.csv`); return 'Arquivo baixado.'; }, { msg: 'kct-msg' }); } catch (_) {}
  }
  async function ctNovaConta(btn) {
    try { await drgSubmit(btn, async () => (await req('POST', urlCt('/contas'), { codigo: document.getElementById('kpc-cod').value, nome: document.getElementById('kpc-nome').value, banco: document.getElementById('kpc-banco').checked })).mensagem, { msg: 'kct-msg', depois: telaContabil, espera: 1000 }); } catch (_) {}
  }
  async function ctAltConta(btn, id, x) {
    try { await drgSubmit(btn, async () => (await req('PUT', urlCt(`/contas/${id}`), x)).mensagem, { msg: 'kct-msg', depois: telaContabil, espera: 800 }); } catch (_) {}
  }

  /* períodos */
  async function ctPeriodos() {
    let r; try { r = await req('GET', urlCt('/periodos')); } catch (e) { return ctErro(e); }
    const resp = K.eu && K.eu.responsavel, ed = pode('contabil');
    const lin = (r.fechados || []).map((p) => `<tr><td>${cBR(p.competencia)}</td><td>${dBR(p.fechado_em)}</td><td>${esc(nomeDe(p.uid))}</td>
      <td>${resp ? `<button type="button" class="btn btn-sm btn-outline" onclick="KCont.ctReabrir(this,'${p.competencia}')">Reabrir</button>` : ''}</td></tr>`).join('');
    ctCorpo(`<div class="card" style="padding:16px">
      <p class="kc-ajuda">Mês fechado não aceita lançamento nem estorno — protege o que já foi entregue (balancete, guias, ECD). Só o responsável reabre, com motivo na auditoria.</p>
      ${ed ? `<div class="kc-acoes"><input type="month" id="kpe-comp" value="${compHoje()}" style="min-height:40px"><button type="button" class="btn btn-primary" onclick="KCont.ctFecharMes(this)"><i class="fa-solid fa-lock"></i> Fechar o mês</button></div>` : ''}
      <div id="kct-msg" class="form-msg kc-msg"></div>
      ${lin ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Mês</th><th>Fechado em</th><th>Por</th><th></th></tr></thead><tbody>${lin}</tbody></table></div>` : '<div class="kc-vazio">Nenhum mês fechado.</div>'}</div>`);
  }
  async function ctFecharMes(btn) {
    const comp = document.getElementById('kpe-comp').value;
    if (!(await drgConfirmar(`Fechar ${cBR(comp)}? Depois disso o mês não aceita lançamento nem estorno.`, { ok: 'Fechar o mês' }))) return;
    try { await drgSubmit(btn, async () => (await req('POST', urlCt('/periodos'), { competencia: comp })).mensagem, { msg: 'kct-msg', depois: ctPeriodos, espera: 1000 }); } catch (_) {}
  }
  function ctReabrir(btn, comp) {
    modal(`Reabrir ${cBR(comp)}`, `<p class="kc-ajuda">O mês volta a aceitar lançamentos e estornos. O motivo fica na auditoria.</p>
      <div class="form-group"><label>Motivo <span class="required">*</span></label><input id="kpe-mot"></div>
      <div id="kc-msg" class="form-msg kc-msg"></div>
      <div class="kc-acoes"><button type="button" class="btn btn-outline" onclick="KCont.fechar()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="KCont.ctConfReabrir(this,'${comp}')">Reabrir</button></div>`);
  }
  async function ctConfReabrir(btn, comp) {
    try { await drgSubmit(btn, async () => (await req('POST', urlCt(`/periodos/${comp}/reabrir`), { motivo: document.getElementById('kpe-mot').value })).mensagem, { msg: 'kc-msg', depois: () => { fechar(); ctPeriodos(); }, espera: 1000 }); btn.disabled = true; } catch (_) {}
  }

  /* exportação completa (responsável) */
  async function exportarTudo(btn) {
    try {
      await drgSubmit(btn, async () => {
        const fu = firebase.auth().currentUser;
        const r = await fetch(`${api()}/contabil/api/exportar/completo`, { headers: { Authorization: 'Bearer ' + (await fu.getIdToken()) } });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && j.erro) || 'Erro ' + r.status); }
        const nome = (/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '') || [])[1] || 'kronos-contabil.json.gz';
        const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = nome;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        return 'Exportação completa baixada (JSON compactado, sem senhas nem certificados).';
      }, { msg: 'kc-acessos-msg', texto: '⏳ Montando a exportação... aguarde' });
    } catch (_) {}
  }

  /* 📚 F5b — SPED ECD: configuração do livro, prévia validada e o arquivo .txt para o PGE (o sistema não assina nem transmite) */
  const ASSIN = [['001', 'A própria empresa (e-CNPJ)'], ['205', 'Administrador'], ['203', 'Diretor'], ['801', 'Empresário'], ['401', 'Titular – PF – EIRELI'], ['309', 'Procurador'], ['313', 'Liquidante'], ['312', 'Inventariante'], ['999', 'Outros']];
  /* para onde cada alerta da prévia da ECD leva (alerta é clicável) */
  function ecdDestino(t) {
    if (/telefone/i.test(t)) return "KCont.ecfIr('kecd-dados')";                       // o fone do contador fica nos dados do livro
    if (/CNPJ da empresa|Razão social|UF da empresa|IBGE|Encerramento de atividade|Responsável técnico|^Contador/.test(t)) return `KCont.editar(${K.ct.empresa})`;
    if (/NIRE|número de ordem|natureza do livro|assina|Responsável pela assinatura|responsável legal|substituta/i.test(t)) return "KCont.ecfIr('kecd-dados')";
    if (/referencial/i.test(t)) return "KCont.ctSub('referencial')";
    if (/encerramento|Encerrar|resultado com saldo/i.test(t)) return "KCont.ctSub('relatorios')";
    if (/plano de contas|sintética|analítica|conta superior/i.test(t)) return "KCont.ctSub('plano')";
    if (/[Ll]ançamento|saldo nem lançamento/.test(t)) return "KCont.ctSub('lancamentos')";
    return '';
  }
  async function ctEcd() {
    const ano = K.ct.ecdAno = K.ct.ecdAno || new Date().getFullYear() - 1;
    let r; try { r = await req('GET', urlCt(`/ecd?ano=${ano}`)); } catch (e) { return ctErro(e); }
    if (K.ct.sub !== 'ecd') return;
    const ed = pode('contabil'), c = r.config || {}, rp = c.responsavel || {}, ct = c.contador || {}, pv = r.previa || {}, rs = pv.resumo;
    const dis = ed ? '' : 'disabled';
    const lista = (xs, cor) => xs.map((x) => { const d = ecdDestino(x); return `<li style="color:${cor};margin:3px 0">${d ? `<a href="javascript:void 0" onclick="${d}" style="color:inherit;text-decoration:underline">${esc(x)}</a>` : esc(x)}</li>`; }).join('');
    ctCorpo(`<div class="card" style="padding:16px">
      <p class="kc-ajuda">A ECD (SPED Contábil, leiaute 9) é o Livro Diário digital do ano. O Kronos monta o arquivo inteiro a partir do plano, dos saldos e dos lançamentos;
        <b>quem valida, assina (e-CPF do contador e certificado de quem responde pela empresa) e transmite é você, no PGE da Receita</b>.</p>
      <p style="font-weight:700;margin:6px 0">${r.obrigacao && r.obrigacao.obrigada ? '📌 ' : 'ℹ️ '}${esc((r.obrigacao || {}).texto || '')}${r.prazo ? ` · prazo: ${dBR(r.prazo)}` : ''}</p>
      <div class="kc-filtros"><label>Ano-calendário <input type="number" id="kecd-ano" value="${ano}" min="2000" max="2100" style="width:110px"></label>
        <label>Nº de ordem do livro <input type="number" id="kecd-num" value="${r.numOrd || 1}" min="1" style="width:110px"></label>
        <button type="button" class="btn btn-outline" onclick="KCont.ctEcdAno()"><i class="fa-solid fa-rotate"></i> Ver o ano</button></div>
    </div>
    <div class="card" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Prévia ${pv.dtIni ? `(${dBR(pv.dtIni)} a ${dBR(pv.dtFin)})` : ''}</h3>
      ${pv.ok ? `<p style="color:#1E7B34;font-weight:700">✓ O arquivo passa nas regras do validador que o Kronos replica — pronto para o PGE.</p>` : `<p style="color:#B3261E;font-weight:700">⚠ Falta resolver antes de gerar (toque no item para ir até ele):</p><ul>${lista(pv.erros || [], '#B3261E')}</ul>`}
      ${(pv.avisos || []).length ? `<p style="font-weight:700;margin:8px 0 2px">Avisos (não impedem o arquivo):</p><ul>${lista(pv.avisos, '#8A4B00')}</ul>` : ''}
      ${rs ? `<p class="kc-ajuda">${rs.lancamentos} lançamento(s) · ${rs.contas} conta(s) no plano do arquivo · ${pv.linhas} linhas · Ativo no fim: ${brl(rs.ativoC)} · Resultado: ${brl(rs.resultadoC)} · Plano referencial: ${esc(rs.referencial)}</p>` : ''}
      <div id="kct-msg" class="form-msg kc-msg"></div>
      ${ed ? `<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.ctEcdBaixar(this)" ${pv.ok ? '' : 'disabled'}><i class="fa-solid fa-download"></i> Baixar ECD (.txt)</button></div>` : ''}
    </div>
    <div class="card" id="kecd-dados" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Dados do livro e dos signatários</h3>
      <p class="kc-ajuda">O contador (signatário 900) vem do <b>responsável técnico</b> do cadastro do escritório: nome, CPF, CRC e e-mail. Aqui entram só o telefone e, se houver, a certidão de regularidade do CRC.</p>
      <div class="kc-filtros">
        <div class="form-group"><label>NIRE (Junta Comercial)</label><input id="kecd-nire" value="${esc(c.nire)}" ${dis} placeholder="11 dígitos — vazio para sociedade simples/cartório"></div>
        <div class="form-group"><label>Natureza do livro</label><input id="kecd-nat" value="${esc(c.natureza)}" ${dis}></div>
        <div class="form-group"><label>Arquivamento dos atos constitutivos</label><input type="date" id="kecd-dtarq" value="${esc(c.dtArq)}" ${dis}></div>
        <div class="form-group"><label>Arquivamento da conversão (se houve)</label><input type="date" id="kecd-dtconv" value="${esc(c.dtArqConv)}" ${dis}></div>
        <div class="form-group"><label>Quem assina pela empresa</label><select id="kecd-cod" ${dis} onchange="document.getElementById('kecd-pf').style.display=this.value==='001'?'none':''">${ASSIN.map(([k, t]) => `<option value="${k}" ${String(rp.codAssin || '001') === k ? 'selected' : ''}>${k} — ${esc(t)}</option>`).join('')}</select></div>
        <div class="form-group" style="align-self:end"><label style="display:flex;gap:8px;align-items:center;min-height:40px;text-align:left"><input type="checkbox" id="kecd-gp" ${c.grandePorte ? 'checked' : ''} ${dis} style="width:auto;min-height:0"> Sociedade de grande porte (Lei 11.638/2007)</label></div>
      </div>
      <div id="kecd-pf" class="kc-filtros" style="${String(rp.codAssin || '001') === '001' ? 'display:none' : ''}">
        <div class="form-group"><label>Nome de quem assina</label><input id="kecd-rnome" value="${esc(rp.nome)}" ${dis}></div>
        <div class="form-group"><label>CPF</label><input id="kecd-rcpf" value="${esc(rp.cpf)}" ${dis} inputmode="numeric"></div>
        <div class="form-group"><label>E-mail</label><input id="kecd-remail" value="${esc(rp.email)}" ${dis}></div>
        <div class="form-group"><label>Telefone</label><input id="kecd-rfone" value="${esc(rp.fone)}" ${dis} inputmode="tel"></div>
      </div>
      <div class="kc-filtros">
        <div class="form-group"><label>Telefone do contador (com DDD)</label><input id="kecd-cfone" value="${esc(ct.fone)}" ${dis} inputmode="tel"></div>
        <div class="form-group"><label>Nº da certidão de regularidade do CRC</label><input id="kecd-cseq" value="${esc(ct.numSeqCrc)}" ${dis}></div>
        <div class="form-group"><label>Validade da certidão</label><input type="date" id="kecd-cdt" value="${esc(ct.dtCrc)}" ${dis}></div>
      </div>
      <div id="kecd-msg" class="form-msg kc-msg"></div>
      ${ed ? '<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.ctEcdSalvar(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar dados da ECD</button></div>' : ''}
    </div>`);
  }
  function ctEcdAno() { K.ct.ecdAno = Number(document.getElementById('kecd-ano').value) || K.ct.ecdAno; ctEcd(); }
  async function ctEcdSalvar(btn) {
    const v = (id) => document.getElementById(id).value.trim();
    try {
      await drgSubmit(btn, async () => (await req('PUT', urlCt('/ecd/config'), { nire: v('kecd-nire'), natureza: v('kecd-nat'), dtArq: v('kecd-dtarq'), dtArqConv: v('kecd-dtconv'),
        grandePorte: document.getElementById('kecd-gp').checked,
        responsavel: { codAssin: v('kecd-cod'), nome: v('kecd-rnome'), cpf: v('kecd-rcpf'), email: v('kecd-remail'), fone: v('kecd-rfone') },
        contador: { fone: v('kecd-cfone'), numSeqCrc: v('kecd-cseq'), dtCrc: v('kecd-cdt') } })).mensagem, { msg: 'kecd-msg', depois: ctEcd, espera: 1000 });
    } catch (_) {}
  }
  async function ctEcdBaixar(btn) {
    const ano = Number(document.getElementById('kecd-ano').value) || K.ct.ecdAno, n = Number(document.getElementById('kecd-num').value) || 1;
    const emp = K.empresas.find((e) => e.id === K.ct.empresa) || {};
    try {
      await drgSubmit(btn, async () => { await baixarArq(urlCt(`/ecd.txt?ano=${ano}&numOrd=${n}`), `ECD_${String(emp.cnpj || '').replace(/\D/g, '')}_${ano}_livro${n}.txt`); return '✓ ECD baixada — agora é validar, assinar e transmitir no PGE.'; }, { msg: 'kct-msg', texto: '⏳ Gerando a ECD... aguarde' });
    } catch (_) {}
  }

  /* 📑 F5d — SPED ECF (Lucro Presumido): prévia com o cálculo que o PGE vai fazer, dados próprios da ECF e o arquivo de importação */
  const Q0930 = [['205', 'Administrador'], ['203', 'Diretor'], ['801', 'Empresário'], ['401', 'Titular PF – SLU'], ['309', 'Procurador'], ['204', 'Conselheiro de Administração'], ['313', 'Liquidante'], ['312', 'Inventariante'], ['999', 'Outros']];
  const rsC = (c) => (c ? (Number(c) / 100).toFixed(2).replace('.', ',') : '');
  const Y672C = [['capitalAnt', 'Capital — fim do ano anterior'], ['capital', 'Capital — fim do ano'], ['estoqueAnt', 'Estoques — ano anterior'], ['estoque', 'Estoques — fim do ano'],
    ['caixaAnt', 'Caixa e bancos — ano anterior'], ['caixa', 'Caixa e bancos — fim do ano'], ['aplicAnt', 'Aplicações — ano anterior'], ['aplic', 'Aplicações — fim do ano'],
    ['receberAnt', 'A receber — ano anterior'], ['receber', 'A receber — fim do ano'], ['pagarAnt', 'A pagar — ano anterior'], ['pagar', 'A pagar — fim do ano'],
    ['comprasMerc', 'Compras de mercadorias no ano'], ['comprasAtivo', 'Compras de ativo não circulante'], ['receitasNaoTrib', 'Receitas não tributáveis / só na fonte'], ['totalAtivo', 'Total do ativo — fim do ano']];
  /* para onde cada alerta leva (alerta é clicável) */
  function ecfDestino(t) {
    if (/cadastro|Razão social|CNPJ da empresa/.test(t)) return `KCont.editar(${K.ct.empresa})`;
    if (/Responsável técnico|CRC do contador|E-mail do contador/.test(t)) return `KCont.editar(${K.ct.empresa})`;
    if (/apurado no Kronos|Nenhuma receita|PGE vai calcular|demais receitas/.test(t)) return `KCont.ecfPresumido()`;
    if (/[Ss]ócio|Y600/.test(t)) return "KCont.ecfIr('kecf-socios')";
    if (/[Ff]onte|Y570|retid/.test(t)) return "KCont.ecfIr('kecf-fontes')";
    if (/Y672/.test(t)) return "KCont.ecfIr('kecf-y672')";
    if (/assina|Telefone do contador|Critério|competência|COMPETÊNCIA/.test(t)) return "KCont.ecfIr('kecf-dados')";
    return '';
  }
  async function ctEcf() {
    const ano = K.ct.ecfAno = K.ct.ecfAno || new Date().getFullYear() - 1;
    let r; try { r = await req('GET', urlCt(`/ecf?ano=${ano}`)); } catch (e) { return ctErro(e); }
    if (K.ct.sub !== 'ecf') return;
    K.ct.ecf = { socios: (r.config.socios || []).map((x) => ({ ...x })), fontes: (r.config.fontes || []).map((x) => ({ ...x })), r };
    ctEcfDesenhar();
  }
  function ctEcfDesenhar() {
    const r = K.ct.ecf.r, ed = pode('contabil'), c = r.config || {}, rp = c.responsavel || {}, pv = r.previa || {}, rs = pv.resumo, dis = ed ? '' : 'disabled';
    const lista = (xs, cor) => xs.map((x) => { const d = ecfDestino(x); return `<li style="color:${cor};margin:3px 0">${d ? `<a href="javascript:void 0" onclick="${d}" style="color:inherit;text-decoration:underline">${esc(x)}</a>` : esc(x)}</li>`; }).join('');
    const presumido = !!r.presumido;
    const tri = rs ? `<div style="overflow-x:auto"><table class="data-table kc-tabela" style="min-width:640px"><thead><tr><th>Trim.</th><th>Receita bruta</th><th>Base IRPJ</th><th>IRPJ + adicional</th><th>IRRF</th><th>IRPJ a pagar</th><th>Base CSLL</th><th>CSLL</th><th>CSLL a pagar</th></tr></thead><tbody>
      ${rs.trimestres.map((t) => `<tr><td>${t.per}</td><td>${brl(t.receitaIrpjC)}</td><td>${brl(t.baseIrpjC)}</td><td>${brl(t.irpjC + t.adicionalC)}</td><td>${brl(t.retIrpjC)}</td><td><b>${brl(t.irpjPagarC)}</b></td><td>${brl(t.baseCsllC)}</td><td>${brl(t.csllC)}</td><td><b>${brl(t.csllPagarC)}</b></td></tr>`).join('')}
      </tbody></table></div>${rs.trimestres.some((t) => t.ajusteLc224.irpjC || t.ajusteLc224.csllC) ? `<p class="kc-ajuda">Ajuste anual da LC 224/2025 no último trimestre (pago a maior nos anteriores): IRPJ ${brl(rs.trimestres[rs.trimestres.length - 1].ajusteLc224.irpjC)} · CSLL ${brl(rs.trimestres[rs.trimestres.length - 1].ajusteLc224.csllC)}.</p>` : ''}` : '';
    const socio = (s, i) => `<div class="kc-ecf-item" style="border:1px solid #ddd;border-radius:8px;padding:10px;margin:8px 0">
      <div class="kc-filtros">
        <div class="form-group"><label>Nome</label><input data-s="${i}" data-k="nome" value="${esc(s.nome || '')}" ${dis}></div>
        <div class="form-group"><label>Tipo</label><select data-s="${i}" data-k="tipo" ${dis} onchange="KCont.ecfLer();KCont.ecfRedesenhar()"><option value="PF" ${s.tipo !== 'PJ' ? 'selected' : ''}>Pessoa física</option><option value="PJ" ${s.tipo === 'PJ' ? 'selected' : ''}>Pessoa jurídica</option></select></div>
        <div class="form-group"><label>${s.tipo === 'PJ' ? 'CNPJ' : 'CPF'}</label><input data-s="${i}" data-k="doc" value="${esc(s.doc || '')}" inputmode="numeric" ${dis}></div>
        <div class="form-group"><label>Qualificação</label><select data-s="${i}" data-k="qualif" ${dis}>${Object.entries((r.qualificacoes || {}).y600 ? r.qualificacoes.y600[s.tipo === 'PJ' ? 'PJ' : 'PF'] : {}).map(([k, t]) => `<option value="${k}" ${s.qualif === k ? 'selected' : ''}>${k} — ${esc(t)}</option>`).join('')}</select></div>
        <div class="form-group"><label>% do capital</label><input data-s="${i}" data-k="percCap" value="${s.percCap == null ? '' : esc(String(s.percCap).replace('.', ','))}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>Entrada / última alteração</label><input type="date" data-s="${i}" data-k="dtAlt" value="${esc(s.dtAlt || '')}" ${dis}></div>
        <div class="form-group"><label>Saída (se saiu no ano)</label><input type="date" data-s="${i}" data-k="dtFim" value="${esc(s.dtFim || '')}" ${dis}></div>
        <div class="form-group"><label>Pró-labore / remuneração (R$)</label><input data-s="${i}" data-k="remTrabC" data-m="1" value="${rsC(s.remTrabC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>Lucros/dividendos pagos (R$)</label><input data-s="${i}" data-k="lucDivC" data-m="1" value="${rsC(s.lucDivC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>Juros s/ capital próprio (R$)</label><input data-s="${i}" data-k="jurCapC" data-m="1" value="${rsC(s.jurCapC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>Demais rendimentos (R$)</label><input data-s="${i}" data-k="demRendC" data-m="1" value="${rsC(s.demRendC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>IR retido (R$)</label><input data-s="${i}" data-k="irRetC" data-m="1" value="${rsC(s.irRetC)}" inputmode="decimal" ${dis}></div>
      </div>${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.ecfRemover('socios',${i})"><i class="fa-solid fa-trash"></i> Remover</button>` : ''}</div>`;
    const fonte = (f, i) => `<div class="kc-ecf-item" style="border:1px solid #ddd;border-radius:8px;padding:10px;margin:8px 0">
      <div class="kc-filtros">
        <div class="form-group"><label>CNPJ da fonte pagadora</label><input data-f="${i}" data-k="cnpj" value="${esc(f.cnpj || '')}" inputmode="numeric" ${dis}></div>
        <div class="form-group"><label>Nome</label><input data-f="${i}" data-k="nome" value="${esc(f.nome || '')}" ${dis}></div>
        <div class="form-group"><label>Código da retenção</label><input data-f="${i}" data-k="codRec" value="${esc(f.codRec || '')}" inputmode="numeric" maxlength="4" placeholder="ex.: 1708, 5952" ${dis}></div>
        <div class="form-group" style="align-self:end"><label style="display:flex;gap:8px;align-items:center;min-height:40px;text-align:left"><input type="checkbox" data-f="${i}" data-k="orgPub" ${f.orgPub ? 'checked' : ''} ${dis} style="width:auto;min-height:0"> Órgão público</label></div>
        <div class="form-group"><label>Rendimento bruto (R$)</label><input data-f="${i}" data-k="rendimentoC" data-m="1" value="${rsC(f.rendimentoC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>IR retido (R$)</label><input data-f="${i}" data-k="irC" data-m="1" value="${rsC(f.irC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>CSLL retida (R$)</label><input data-f="${i}" data-k="csllC" data-m="1" value="${rsC(f.csllC)}" inputmode="decimal" ${dis}></div>
      </div>${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.ecfRemover('fontes',${i})"><i class="fa-solid fa-trash"></i> Remover</button>` : ''}</div>`;
    const y = c.y672 || {};
    ctCorpo(`<div class="card" style="padding:16px">
      <p class="kc-ajuda">A ECF (leiaute 12) do <b>Lucro Presumido</b>. O Kronos monta o arquivo de importação com as receitas e retenções do Lucro Presumido, o cadastro, os sócios e — no livro caixa — o movimento de Caixa/Bancos.
        <b>No PGE da Receita você importa, ${r.tipEscPre === 'C' ? 'recupera a ECD do ano, ' : ''}confere, assina (e-CPF do contador + certificado de quem responde pela empresa) e transmite.</b> O Kronos não assina nem transmite.</p>
      <p style="font-weight:700;margin:6px 0">${r.obrigacao && r.obrigacao.obrigada ? '📌 ' : 'ℹ️ '}${esc((r.obrigacao || {}).texto || '')}${r.prazo ? ` · prazo: ${dBR(r.prazo)}` : ''}</p>
      <div class="kc-filtros"><label>Ano-calendário <input type="number" id="kecf-ano" value="${K.ct.ecfAno}" min="2025" max="2100" style="width:110px"></label>
        <button type="button" class="btn btn-outline" onclick="KCont.ctEcfAno()"><i class="fa-solid fa-rotate"></i> Ver o ano</button></div>
    </div>
    <div class="card" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Prévia ${rs ? `(${dBR(rs.periodo.dtIni)} a ${dBR(rs.periodo.dtFin)})` : ''}</h3>
      ${pv.ok ? `<p style="color:#1E7B34;font-weight:700">✓ O arquivo passa nas regras do manual que o Kronos confere — pronto para importar no PGE.</p>` : `<p style="color:#B3261E;font-weight:700">⚠ Falta resolver antes de gerar (toque no item para ir até ele):</p><ul>${lista(pv.erros || [], '#B3261E')}</ul>`}
      ${(pv.avisos || []).length ? `<p style="font-weight:700;margin:8px 0 2px">Avisos (não impedem o arquivo):</p><ul>${lista(pv.avisos, '#8A4B00')}</ul>` : ''}
      ${rs ? `<p class="kc-ajuda">${rs.tipEscPre === 'L' ? '📒 Livro caixa (sem ECD) — o arquivo leva o bloco Q' + (r.caixa ? ` (${r.caixa.movimentos} movimento(s) de Caixa/Bancos; saldo anterior ${brl(r.caixa.saldoAnteriorC)})` : '') + ' e o Y672.' : '📚 Escrituração contábil — no PGE, recupere a ECD do ano depois de importar (blocos C, E, J, K e o balanço vêm dela).'}
        Receitas por ${rs.indRecReceita === '1' ? 'caixa' : 'competência'} · trimestres ${esc(rs.formaTribPer)} · ${pv.linhas ? pv.linhas + ' linhas' : ''}</p>
        <p style="font-weight:700;margin:8px 0 4px">O que o PGE vai calcular (espelho das fórmulas da Receita):</p>${tri}
        <p class="kc-ajuda">ℹ️ Os indicadores do registro 0020 vão todos "Não" (sem operações com o exterior, incentivos, atividade rural, comércio eletrônico, royalties…). Se a empresa tiver algum, marque no PGE.</p>` : ''}
      <div id="kct-msg" class="form-msg kc-msg"></div>
      ${ed ? `<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.ctEcfBaixar(this)" ${pv.ok ? '' : 'disabled'}><i class="fa-solid fa-download"></i> Baixar ECF (.txt)</button></div>` : ''}
    </div>
    ${presumido ? `<div class="card" id="kecf-dados" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Quem assina</h3>
      <p class="kc-ajuda">O contador (900) vem do <b>responsável técnico</b> do cadastro (nome, CPF, CRC, e-mail). A ECF aceita só 2 signatários: o contador e quem responde pela empresa.</p>
      <div class="kc-filtros">
        <div class="form-group"><label>Quem assina pela empresa</label><select id="kecf-qualif" ${dis}>${Q0930.map(([k, t]) => `<option value="${k}" ${String(rp.qualif || '205') === k ? 'selected' : ''}>${k} — ${esc(t)}</option>`).join('')}</select></div>
        <div class="form-group"><label>Nome</label><input id="kecf-rnome" value="${esc(rp.nome || '')}" ${dis}></div>
        <div class="form-group"><label>CPF</label><input id="kecf-rcpf" value="${esc(rp.cpf || '')}" inputmode="numeric" ${dis}></div>
        <div class="form-group"><label>E-mail</label><input id="kecf-remail" value="${esc(rp.email || '')}" ${dis}></div>
        <div class="form-group"><label>Telefone</label><input id="kecf-rfone" value="${esc(rp.fone || '')}" inputmode="tel" ${dis}></div>
        <div class="form-group"><label>Telefone do contador</label><input id="kecf-cfone" value="${esc(c.contadorFone || '')}" inputmode="tel" ${dis}></div>
        <div class="form-group"><label>Receitas reconhecidas por</label><select id="kecf-ind" ${dis}><option value="" ${!c.indRecReceita ? 'selected' : ''}>Automático (${r.tipEscPre === 'C' ? 'competência' : 'caixa'})</option><option value="1" ${c.indRecReceita === '1' ? 'selected' : ''}>Regime de caixa</option><option value="2" ${c.indRecReceita === '2' ? 'selected' : ''}>Regime de competência</option></select></div>
      </div>
    </div>
    <div class="card" id="kecf-socios" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Sócios, titular e dirigentes (Y600)</h3>
      <p class="kc-ajuda">Obrigatório no Lucro Presumido. Valores do ano (pró-labore, lucros pagos…) — informe mesmo quando zero.${c.sociosHerdados ? ' <b>Trazidos do ano anterior com os valores zerados: confira.</b>' : ''}</p>
      <div id="kecf-socios-lista">${K.ct.ecf.socios.map(socio).join('') || '<p class="kc-ajuda">Nenhum sócio informado.</p>'}</div>
      ${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.ecfMais('socios')"><i class="fa-solid fa-plus"></i> Sócio ou dirigente</button>` : ''}
    </div>
    <div class="card" id="kecf-fontes" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Fontes pagadoras com retenção (Y570)</h3>
      <p class="kc-ajuda">Obrigatório quando houve IR ou CSLL retidos no ano (as retenções dos meses estão no Lucro Presumido). Uma linha por fonte e código de retenção.</p>
      <div>${K.ct.ecf.fontes.map(fonte).join('') || '<p class="kc-ajuda">Nenhuma fonte informada.</p>'}</div>
      ${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.ecfMais('fontes')"><i class="fa-solid fa-plus"></i> Fonte pagadora</button>` : ''}
    </div>
    ${r.tipEscPre === 'L' ? `<div class="card" id="kecf-y672" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Outras informações do livro caixa (Y672)</h3>
      <p class="kc-ajuda">Saldos do fim do ano anterior e do fim do ano — ao menos um valor. Deixe em branco o que não houver.</p>
      <div class="kc-filtros">${Y672C.map(([k, t]) => `<div class="form-group"><label>${esc(t)} (R$)</label><input data-y="${k}" value="${rsC(y[k])}" inputmode="decimal" ${dis}></div>`).join('')}
        <div class="form-group"><label>Avaliação dos estoques</label><select id="kecf-estoq" ${dis}><option value="">—</option>${Object.entries((r.qualificacoes || {}).estoque || {}).map(([k, t]) => `<option value="${k}" ${String(y.avalEstoque || '') === k ? 'selected' : ''}>${k} — ${esc(t)}</option>`).join('')}</select></div>
      </div></div>` : ''}
    <div class="card" style="padding:16px;margin-top:14px">
      <div id="kecf-msg" class="form-msg kc-msg"></div>
      ${ed ? `<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.ctEcfSalvar(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar dados da ECF de ${K.ct.ecfAno}</button></div>` : ''}
    </div>` : ''}`);
  }
  /* lê o que está digitado nos blocos de sócios/fontes para o estado (antes de redesenhar, para não perder nada) */
  function ecfLer() {
    const E = K.ct.ecf; if (!E) return;
    const c = E.r.config || (E.r.config = {}), g = (id) => document.getElementById(id);
    if (g('kecf-rnome')) {
      c.responsavel = { qualif: g('kecf-qualif').value, nome: g('kecf-rnome').value, cpf: g('kecf-rcpf').value, email: g('kecf-remail').value, fone: g('kecf-rfone').value };
      c.contadorFone = g('kecf-cfone').value; c.indRecReceita = g('kecf-ind').value;
    }
    if (g('kecf-estoq')) {
      const y = { avalEstoque: g('kecf-estoq').value };
      document.querySelectorAll('[data-y]').forEach((el) => { const v = centDe(el.value); y[el.dataset.y] = Number.isNaN(v) ? 0 : v; });
      c.y672 = y;
    }
    document.querySelectorAll('[data-s]').forEach((el) => { const s = E.socios[Number(el.dataset.s)]; if (!s) return; s[el.dataset.k] = el.dataset.m ? centDe(el.value) : el.value.trim(); });
    const Q = (E.r.qualificacoes || {}).y600 || {};
    E.socios.forEach((s) => { const t = s.tipo === 'PJ' ? 'PJ' : 'PF'; if (Q[t] && !Q[t][s.qualif]) s.qualif = t === 'PJ' ? '04' : '02'; });
    document.querySelectorAll('[data-f]').forEach((el) => { const f = E.fontes[Number(el.dataset.f)]; if (!f) return; f[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.dataset.m ? centDe(el.value) : el.value.trim(); });
  }
  function ecfRedesenhar() { const y = window.scrollY; ctEcfDesenhar(); window.scrollTo(0, y); }
  function ecfMais(lista) {
    ecfLer();
    K.ct.ecf[lista].push(lista === 'socios' ? { tipo: 'PF', qualif: '02', percCap: '' } : { orgPub: false });
    ecfRedesenhar();
  }
  function ecfRemover(lista, i) { ecfLer(); K.ct.ecf[lista].splice(i, 1); ecfRedesenhar(); }
  function ecfIr(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  function ecfPresumido() { K.aba = 'fiscal'; K.fs.sub = 'presumido'; K.pr.empresa = K.ct.empresa; K.pr.ano = K.ct.ecfAno; K.pr.tri = 1; if (window.scrollTo) window.scrollTo(0, 0); abrir(); }
  function ctEcfAno() { K.ct.ecfAno = Number(document.getElementById('kecf-ano').value) || K.ct.ecfAno; ctEcf(); }
  async function ctEcfSalvar(btn) {
    ecfLer();
    const v = (id) => (document.getElementById(id) || { value: '' }).value.trim();
    const bad = [...K.ct.ecf.socios, ...K.ct.ecf.fontes].some((x) => Object.entries(x).some(([k, val]) => /C$/.test(k) && Number.isNaN(val)));
    const y672 = {}; let yBad = false;
    document.querySelectorAll('[data-y]').forEach((el) => { const c = centDe(el.value); if (Number.isNaN(c)) yBad = true; y672[el.dataset.y] = c; });
    y672.avalEstoque = v('kecf-estoq');
    try {
      await drgSubmit(btn, async () => {
        if (bad || yBad) throw new Error('Há um valor em reais que não é número (use 1234,56).');
        const corpo = { ano: K.ct.ecfAno, contadorFone: v('kecf-cfone'), indRecReceita: v('kecf-ind'),
          responsavel: { qualif: v('kecf-qualif'), nome: v('kecf-rnome'), cpf: v('kecf-rcpf'), email: v('kecf-remail'), fone: v('kecf-rfone') },
          socios: K.ct.ecf.socios.map((s) => ({ ...s, percCap: String(s.percCap == null ? '' : s.percCap).replace(',', '.') })), fontes: K.ct.ecf.fontes, y672 };
        return (await req('PUT', urlCt('/ecf/config'), corpo)).mensagem;
      }, { msg: 'kecf-msg', depois: ctEcf, espera: 1000 });
    } catch (_) {}
  }
  async function ctEcfBaixar(btn) {
    const ano = K.ct.ecfAno;
    const emp = K.empresas.find((e) => e.id === K.ct.empresa) || {};
    try {
      await drgSubmit(btn, async () => { await baixarArq(urlCt(`/ecf.txt?ano=${ano}`), `ECF_${String(emp.cnpj || '').replace(/\D/g, '')}_${ano}.txt`); return '✓ ECF baixada — agora é importar no PGE, conferir, assinar e transmitir.'; }, { msg: 'kct-msg', texto: '⏳ Gerando a ECF... aguarde' });
    } catch (_) {}
  }

  /* 📑 F5e — SPED EFD-Contribuições (Lucro Presumido, cumulativo, consolidada): prévia do mês, dados próprios (retenções por
   * fonte pagadora, modelo de documento e conta por atividade, emitido no caixa) e o arquivo para o PVA */
  K.ef = { comp: null };
  function efdDestino(t) {
    if (/F600|fonte pagadora|Retenção \d|retenções por fonte|retido maior|retida/.test(t)) return "KCont.efdIr('kefd-fontes')";
    if (/EMITIDOS/.test(t)) return "KCont.efdIr('kefd-emitidos')";
    if (/Conta contábil|Critério/.test(t)) return "KCont.efdIr('kefd-dados')";
    if (/cadastro|CNPJ da empresa|Razão social|IBGE|UF da empresa|0100|Responsável técnico|encerrou|começou/.test(t)) return `KCont.editar(${K.pr.empresa})`;
    if (/apura|Fiscal › Lucro Presumido|sem receita|dispensad/.test(t)) return 'KCont.efdPresumido()';
    return '';
  }
  async function telaEfd() {
    const pres = K.empresas.filter((e) => e.regime === 'presumido');
    if (!pres.length) return corpo(fsSubBar() + '<div class="kc-vazio">Nenhuma empresa no Lucro Presumido. A EFD-Contribuições pelo Kronos cobre, por enquanto, o Lucro Presumido (o regime fica no cadastro da empresa).</div>');
    if (!K.pr.empresa || !pres.some((e) => e.id === K.pr.empresa)) K.pr.empresa = pres[0].id;
    if (!K.ef.comp) K.ef.comp = compAnt(hojeISO().slice(0, 7), 1);
    let r; try { r = await req('GET', `/empresas/${K.pr.empresa}/efd-contrib?competencia=${K.ef.comp}`); } catch (e) { return corpo(fsSubBar() + erroCard(e.message)); }
    if (!naAba('fiscal') || K.fs.sub !== 'efd') return;
    K.ef.r = r; K.ef.fontes = ((r.config || {}).fontes || []).map((x) => ({ ...x }));
    efdDesenhar(pres);
  }
  function efdDesenhar(pres) {
    pres = pres || K.empresas.filter((e) => e.regime === 'presumido');
    const r = K.ef.r, ed = pode('fiscal'), dis = ed ? '' : 'disabled', c = r.config || {}, pv = r.previa || {}, rs = pv.resumo, tb = r.tabelas || {};
    const lista = (xs, cor) => xs.map((x) => { const d = efdDestino(x); return `<li style="color:${cor};margin:3px 0">${d ? `<a href="javascript:void 0" onclick="${d}" style="color:inherit;text-decoration:underline">${esc(x)}</a>` : esc(x)}</li>`; }).join('');
    const nomeAt = { comercio: 'Comércio / indústria', combustiveis: 'Revenda de combustíveis', hospitalar: 'Serviços hospitalares', passageiros: 'Transporte de passageiros', servicos: 'Serviços em geral', esc: 'Empresa Simples de Crédito' };
    const ats = r.atividades || [];
    const caixa = c.indRecReceita === '1';
    const m = r.mes || {};
    const resumo = rs ? `<div style="overflow-x:auto"><table class="data-table kc-tabela" style="min-width:560px"><thead><tr><th></th><th>Receita bruta</th><th>Contribuição</th><th>Retido (F600)</th><th>A recolher</th><th>Código DCTF</th></tr></thead><tbody>
      <tr><td>PIS 0,65%</td><td>${brl(rs.receitaC)}</td><td>${brl(rs.pis.contC)}</td><td>${brl(rs.pis.retidoC)}</td><td><b>${brl(rs.pis.recolherC)}</b></td><td>${rs.pis.codigo}</td></tr>
      <tr><td>Cofins 3%</td><td>${brl(rs.receitaC)}</td><td>${brl(rs.cofins.contC)}</td><td>${brl(rs.cofins.retidoC)}</td><td><b>${brl(rs.cofins.recolherC)}</b></td><td>${rs.cofins.codigo}</td></tr>
      </tbody></table></div><p class="kc-ajuda">Critério: ${esc(rs.criterio)}${rs.outrasC ? ` · outras receitas ${brl(rs.outrasC)} (CST 08, natureza 901 — fora da receita bruta)` : ''} · conta contábil: ${esc(rs.contaContabil)} · ${pv.linhas} linhas</p>` : '';
    const fonte = (f, i) => `<div style="border:1px solid #ddd;border-radius:8px;padding:10px;margin:8px 0">
      <div class="kc-filtros">
        <div class="form-group"><label>CNPJ da fonte pagadora</label><input data-ef="${i}" data-k="cnpj" value="${esc(f.cnpj || '')}" ${dis}></div>
        <div class="form-group"><label>Natureza da retenção</label><select data-ef="${i}" data-k="natureza" ${dis}><option value="">—</option>${Object.entries(tb.naturezas || {}).map(([k, t]) => `<option value="${k}" ${f.natureza === k ? 'selected' : ''}>${k} — ${esc(t)}</option>`).join('')}</select></div>
        <div class="form-group"><label>Data da retenção (opcional)</label><input type="date" data-ef="${i}" data-k="data" value="${esc(f.data || '')}" ${dis}></div>
        <div class="form-group"><label>Base — valor bruto do serviço (R$)</label><input data-ef="${i}" data-k="baseC" data-m="1" value="${rsC(f.baseC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>PIS retido (R$)</label><input data-ef="${i}" data-k="pisC" data-m="1" value="${rsC(f.pisC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>Cofins retida (R$)</label><input data-ef="${i}" data-k="cofinsC" data-m="1" value="${rsC(f.cofinsC)}" inputmode="decimal" ${dis}></div>
        <div class="form-group"><label>Código do DARF (opcional)</label><input data-ef="${i}" data-k="codRec" value="${esc(f.codRec || '')}" inputmode="numeric" maxlength="4" placeholder="ex.: 5952" ${dis}></div>
      </div>${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.efdRemover(${i})"><i class="fa-solid fa-trash"></i> Remover</button>` : ''}</div>`;
    const selModelo = (k) => `<select data-mod="${k}" ${dis}>${Object.entries(tb.modelos || {}).map(([mm, t]) => `<option value="${mm}" ${String((c.modelos || {})[k] || (tb.modeloPadrao || {})[k]) === mm ? 'selected' : ''}>${mm} — ${esc(t)}</option>`).join('')}</select>`;
    const selConta = (k) => `<select data-cta="${k}" ${dis}>${(r.contas || []).map((cc) => `<option ${String((c.contas || {})[k] || (tb.contaPadrao || {})[k]) === cc ? 'selected' : ''}>${esc(cc)}</option>`).join('')}</select>`;
    corpo(`${fsSubBar()}<div class="card" style="padding:16px">
      <p class="kc-ajuda">A EFD-Contribuições do <b>Lucro Presumido</b> (PIS/Cofins cumulativos, escrituração consolidada — leiaute 006). O Kronos monta o arquivo com as receitas e retenções do mês digitadas em <b>Fiscal › Lucro Presumido</b>.
        <b>No PVA da Receita você importa, confere, assina (certificado da empresa ou procurador) e transmite.</b> O Kronos não assina nem transmite. Vale até a competência 12/2026 — depois vem a CBS.</p>
      <div class="kc-filtros"><label>Empresa <select onchange="KCont.efdEmpresa(this.value)">${pres.map((e) => `<option value="${e.id}" ${e.id === K.pr.empresa ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select></label>
        <label>Competência <input type="month" id="kefd-comp" value="${esc(K.ef.comp)}" min="2025-01" max="2026-12"></label>
        <button type="button" class="btn btn-outline" onclick="KCont.efdComp()"><i class="fa-solid fa-rotate"></i> Ver o mês</button></div>
      <p style="font-weight:700;margin:6px 0">📌 Prazo de entrega: ${r.prazo ? dBR(r.prazo) : '—'} (10º dia útil do 2º mês seguinte)</p>
    </div>
    <div class="card" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Prévia de ${esc(K.ef.comp.split('-').reverse().join('/'))}</h3>
      ${pv.ok ? `<p style="color:#1E7B34;font-weight:700">✓ O arquivo passa nas regras do Guia Prático que o Kronos confere — pronto para importar no PVA.</p>`
        : pv.dispensada ? `<p style="color:#8A4B00;font-weight:700">ℹ️ Mês dispensado:</p><ul>${lista(pv.erros || [], '#8A4B00')}</ul>`
        : `<p style="color:#B3261E;font-weight:700">⚠ Falta resolver antes de gerar (toque no item para ir até ele):</p><ul>${lista(pv.erros || [], '#B3261E')}</ul>`}
      ${(pv.avisos || []).length ? `<p style="font-weight:700;margin:8px 0 2px">Avisos (não impedem o arquivo):</p><ul>${lista(pv.avisos, '#8A4B00')}</ul>` : ''}
      ${resumo}
      ${r.presumido && ed ? `<div class="kc-filtros"><div class="form-group"><label>Retificadora? Nº do recibo da escrituração anterior (deixe vazio para a original)</label><input id="kefd-recibo" maxlength="41" placeholder="41 caracteres, como no recibo" style="text-transform:uppercase"></div></div>` : ''}
      <div id="kefd-msg-arq" class="form-msg kc-msg"></div>
      ${ed && r.presumido ? `<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.efdBaixar(this)" ${pv.ok ? '' : 'disabled'}><i class="fa-solid fa-download"></i> Baixar EFD-Contribuições (.txt)</button></div>` : ''}
    </div>
    ${r.presumido ? `<div class="card" id="kefd-dados" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Critério, documentos e contas</h3>
      <div class="kc-filtros"><div class="form-group"><label>Receitas reconhecidas por (o mesmo da ECF)</label><select id="kefd-ind" ${dis}><option value="2" ${!caixa ? 'selected' : ''}>Regime de competência (F550)</option><option value="1" ${caixa ? 'selected' : ''}>Regime de caixa (F500/F525)</option></select></div></div>
      ${ats.length ? `<p class="kc-ajuda">Modelo do documento que cada atividade emite (registro 1900)${r.comConta ? ' e a conta contábil da receita (a empresa entrega ECD: o arquivo leva a conta e o 0500)' : ' — sem ECD, o campo da conta vai com "Dispensa de ECD - IN RFB nº 1.774/2017"'}.</p>
      <div style="overflow-x:auto"><table class="data-table kc-tabela"><thead><tr><th>Atividade</th><th>Documento emitido</th>${r.comConta ? '<th>Conta da receita</th>' : ''}</tr></thead><tbody>
        ${ats.map((k) => `<tr><td>${esc(nomeAt[k] || k)}</td><td>${selModelo(k)}</td>${r.comConta ? `<td>${selConta(k)}</td>` : ''}</tr>`).join('')}
        ${r.comConta ? `<tr><td>Outras receitas (financeiras…)</td><td>—</td><td>${selConta('outras')}</td></tr>` : ''}</tbody></table></div>`
        : '<p class="kc-ajuda"><a href="javascript:void 0" onclick="KCont.efdPresumido()">Marque as atividades da empresa em Fiscal › Lucro Presumido.</a></p>'}
    </div>
    <div class="card" id="kefd-fontes" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Retenções de PIS/Cofins do mês (F600)</h3>
      <p class="kc-ajuda">Digitado no Lucro Presumido para o mês: PIS retido <b>${brl(m.retPisC || 0)}</b> · Cofins retida <b>${brl(m.retCofinsC || 0)}</b>. Diga de quem foi cada retenção — a soma tem de bater.</p>
      <div>${K.ef.fontes.map(fonte).join('') || '<p class="kc-ajuda">Nenhuma fonte informada.</p>'}</div>
      ${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.efdMais()"><i class="fa-solid fa-plus"></i> Fonte pagadora</button>` : ''}
    </div>
    ${caixa ? `<div class="card" id="kefd-emitidos" style="padding:16px;margin-top:14px"><h3 style="margin:0 0 8px">Documentos emitidos no mês (regime de caixa)</h3>
      <p class="kc-ajuda">No caixa a receita do arquivo é a RECEBIDA (a do Lucro Presumido), mas o registro 1900 pede o total das notas EMITIDAS no mês, recebidas ou não.</p>
      <div class="kc-filtros">${ats.map((k) => `<div class="form-group"><label>${esc(nomeAt[k] || k)} — emitido (R$)</label><input data-emit="${k}" value="${rsC((c.emitidos || {})[k])}" inputmode="decimal" ${dis}></div>`).join('')}</div></div>` : ''}
    <div class="card" style="padding:16px;margin-top:14px">
      <div id="kefd-msg" class="form-msg kc-msg"></div>
      ${ed ? `<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.efdSalvar(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar dados da EFD de ${esc(K.ef.comp.split('-').reverse().join('/'))}</button></div>` : ''}
    </div>` : ''}`);
  }
  function efdLer() {
    document.querySelectorAll('[data-ef]').forEach((el) => { const f = K.ef.fontes[Number(el.dataset.ef)]; if (!f) return; f[el.dataset.k] = el.dataset.m ? centDe(el.value) : el.value.trim(); });
    const g = document.getElementById('kefd-ind'); if (g && K.ef.r.config) K.ef.r.config.indRecReceita = g.value;
  }
  function efdRedesenhar() { const y = window.scrollY; efdDesenhar(); window.scrollTo(0, y); }
  function efdMais() { efdLer(); K.ef.fontes.push({ natureza: '03' }); efdRedesenhar(); }
  function efdRemover(i) { efdLer(); K.ef.fontes.splice(i, 1); efdRedesenhar(); }
  function efdIr(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  function efdEmpresa(id) { K.pr.empresa = Number(id); telaEfd(); }
  function efdComp() { const v = (document.getElementById('kefd-comp') || {}).value; if (/^\d{4}-\d{2}$/.test(v || '')) K.ef.comp = v; telaEfd(); }
  function efdPresumido() { const [a, mm] = K.ef.comp.split('-').map(Number); K.fs.sub = 'presumido'; K.pr.ano = a; K.pr.tri = Math.ceil(mm / 3); if (window.scrollTo) window.scrollTo(0, 0); telaFiscal(); }
  async function efdSalvar(btn) {
    efdLer();
    const modelos = {}, contas = {}, emitidos = {}; let bad = K.ef.fontes.some((f) => Object.entries(f).some(([k, v]) => /C$/.test(k) && Number.isNaN(v)));
    document.querySelectorAll('[data-mod]').forEach((el) => { modelos[el.dataset.mod] = el.value; });
    document.querySelectorAll('[data-cta]').forEach((el) => { contas[el.dataset.cta] = el.value; });
    document.querySelectorAll('[data-emit]').forEach((el) => { if (el.value.trim() === '') return; const c = centDe(el.value); if (Number.isNaN(c)) bad = true; emitidos[el.dataset.emit] = c; });
    try {
      await drgSubmit(btn, async () => {
        if (bad) throw new Error('Há um valor em reais que não é número (use 1234,56).');
        return (await req('PUT', `/empresas/${K.pr.empresa}/efd-contrib/config`, { competencia: K.ef.comp, indRecReceita: (document.getElementById('kefd-ind') || {}).value || '2', modelos, contas, fontes: K.ef.fontes, emitidos })).mensagem;
      }, { msg: 'kefd-msg', depois: telaEfd, espera: 1000 });
    } catch (_) {}
  }
  async function efdBaixar(btn) {
    const emp = K.empresas.find((e) => e.id === K.pr.empresa) || {};
    const rec = ((document.getElementById('kefd-recibo') || {}).value || '').trim().toUpperCase();
    try {
      await drgSubmit(btn, async () => {
        await baixarArq(`/empresas/${K.pr.empresa}/efd-contrib.txt?competencia=${K.ef.comp}${rec ? `&recibo=${encodeURIComponent(rec)}` : ''}`, `EFDCONTRIB_${String(emp.cnpj || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()}_${K.ef.comp.replace('-', '')}${rec ? '_RETIF' : ''}.txt`);
        return '✓ EFD-Contribuições baixada — agora é importar no PVA, conferir, assinar e transmitir.';
      }, { msg: 'kefd-msg-arq', texto: '⏳ Gerando a EFD-Contribuições... aguarde' });
    } catch (_) {}
  }

  /* ── ligação com o Kronos ── */

  /* ── F6a: Lucro Real — cadastro (obrigada/optante, forma do ano, parte B), LALUR/LACS por período, estimativas com balancete, ajuste anual ── */
  K.rl = { empresa: null, ano: null, per: null };
  const MESN = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const rlNome = (x) => { const [a, k] = x.split('-'); return k === 'AN' ? `Ajuste anual de ${a}` : k[0] === 'T' ? `${k[1]}º trimestre de ${a}` : `${MESN[Number(k) - 1]} de ${a}`; };
  const rlVal = (c) => (c < 0 ? `<span style="color:#1B5E20">saldo negativo R$ ${v2(-c)}</span>` : `R$ ${v2(c)}`);
  async function telaReal() {
    const reais = K.empresas.filter((e) => e.regime === 'real');
    if (!reais.length) return corpo(fsSubBar() + '<div class="kc-vazio">Nenhuma empresa no Lucro Real. O regime fica no cadastro da empresa (aba Empresas).</div>');
    if (!K.rl.empresa || !reais.some((e) => e.id === K.rl.empresa)) K.rl.empresa = reais[0].id;
    if (!K.rl.ano) K.rl.ano = Math.min(2026, Number(hojeISO().slice(0, 4)));
    let p; try { p = await req('GET', `/empresas/${K.rl.empresa}/real?ano=${K.rl.ano}`); } catch (e) { return corpo(fsSubBar() + erroCard(e.message)); }
    if (!naAba('fiscal') || K.fs.sub !== 'real') return;
    K.rl.p = p;
    if (!p.periodos.some((x) => x.periodo === K.rl.per)) K.rl.per = ((p.periodos.find((x) => !x.apuracao && x.mesesAtivos) || p.periodos[0]) || {}).periodo || null;
    K.rl.d = JSON.parse(JSON.stringify((p.periodos.find((x) => x.periodo === K.rl.per) || {}).dados || {}));
    rlDesenhar();
  }
  function rlAjustes(onde, lst, ed) {
    const cat = K.rl.p.catalogo.ajustes, ano = String(K.rl.ano), dis = ed ? '' : 'disabled';
    const opts = (sel) => ['A', 'E'].map((t) => `<optgroup label="${t === 'A' ? 'Adições' : 'Exclusões'}">${Object.entries(cat).filter(([, x]) => x.tipo === t && (!x.desde || ano >= x.desde)).map(([k, x]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(k)} — ${esc(x.nome)}</option>`).join('')}</optgroup>`).join('');
    const linha = (a, i) => { const def = cat[a.codigo] || {}; const ir = a.ir === undefined ? def.ir : a.ir, cs = a.cs === undefined ? def.cs : a.cs;
      return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end;border-bottom:1px solid #eee;padding:6px 0">
        <div class="form-group" style="grid-column:1/-1;margin:0"><label>Linha do LALUR/LACS</label><select data-aj="${onde}" data-i="${i}" data-k="codigo" onchange="KCont.rlLinha(this)" ${dis} style="width:100%">${opts(a.codigo)}</select></div>
        <div class="form-group" style="margin:0"><label>Valor (R$)</label><input data-aj="${onde}" data-i="${i}" data-k="valorC" value="${rsC(a.valorC)}" inputmode="decimal" ${dis}></div>
        <label style="display:flex;gap:6px;align-items:center;min-height:40px"><input type="checkbox" data-aj="${onde}" data-i="${i}" data-k="ir" ${ir ? 'checked' : ''} ${dis} style="width:20px;height:20px"> IRPJ</label>
        <label style="display:flex;gap:6px;align-items:center;min-height:40px"><input type="checkbox" data-aj="${onde}" data-i="${i}" data-k="cs" ${cs ? 'checked' : ''} ${dis} style="width:20px;height:20px"> CSLL</label>
        ${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.rlRemover('${onde}',${i})"><i class="fa-solid fa-trash"></i> Remover</button>` : ''}</div>`; };
    return `<div>${(lst || []).map(linha).join('') || '<p class="kc-ajuda">Nenhuma adição ou exclusão.</p>'}</div>
      ${ed ? `<button type="button" class="btn btn-outline" style="margin-top:6px" onclick="KCont.rlMais('${onde}')"><i class="fa-solid fa-plus"></i> Adição ou exclusão</button>` : ''}`;
  }
  function rlDesenhar() {
    const p = K.rl.p, d = K.rl.d, cfg = p.config, cat = p.catalogo, ed = pode('fiscal'), dis = ed ? '' : 'disabled';
    const reais = K.empresas.filter((e) => e.regime === 'real');
    const per = p.periodos.find((x) => x.periodo === K.rl.per);
    const k = per ? per.periodo.split('-')[1] : '';
    const mensal = per && /^\d\d$/.test(k);
    const campo = (rot, path, v, extra) => `<div class="form-group" style="margin:0"><label>${rot}</label><input data-rl="${path}" value="${v === undefined || v === null || v === '' ? '' : rsC(v) || '0,00'}" inputmode="decimal" ${dis} ${extra || ''}></div>`;
    const grade = (html) => `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:6px 0 10px">${html}</div>`;
    const g = (o, kk) => (o || {})[kk];
    const fora = p.periodos.filter((x) => x.desatualizada.length);
    const status = (x) => !x.mesesAtivos ? 'fora de atividade' : x.desatualizada.length ? '⚠ refazer' : x.apuracao ? '✓ apurado' : 'a apurar';
    const incs = Object.entries(cat.incentivos).filter(([, x]) => (!mensal || x.estimativa) && (!x.ate || String(K.rl.ano) <= x.ate));
    corpo(`${fsSubBar()}<div class="card" style="padding:16px;margin:0 0 14px">
        <div class="kc-filtros"><label>Empresa <select onchange="KCont.rlEmpresa(this.value)">${reais.map((e) => `<option value="${e.id}" ${e.id === K.rl.empresa ? 'selected' : ''}>${esc(e.razaoSocial)}</option>`).join('')}</select></label>
          <label>Ano <select onchange="KCont.rlAno(this.value)">${p.anosCobertos.slice().reverse().map((a) => `<option ${Number(a) === K.rl.ano ? 'selected' : ''}>${a}</option>`).join('')}</select></label></div>
        <h3 style="margin:12px 0 6px">Lucro Real — cadastro</h3>
        ${grade(`<div class="form-group" style="margin:0"><label>Obrigada ou optante</label><select id="krl-obr" ${dis}><option value="">— escolha —</option><option value="sim" ${cfg.obrigada === true ? 'selected' : ''}>Obrigada ao Lucro Real</option><option value="nao" ${cfg.obrigada === false ? 'selected' : ''}>Optante pelo Lucro Real</option></select></div>
          <div class="form-group" style="margin:0"><label>Forma de apuração de ${K.rl.ano}</label><select id="krl-forma" ${dis}><option value="">— escolha —</option><option value="T" ${p.forma === 'T' ? 'selected' : ''}>Trimestral</option><option value="A" ${p.forma === 'A' ? 'selected' : ''}>Anual (estimativas mensais)</option></select></div>
          <div class="form-group" style="margin:0"><label>Início das atividades</label><input type="month" id="krl-ini" value="${esc(cfg.inicioAtividade)}" ${dis}></div>
          <div class="form-group" style="margin:0"><label>Encerramento</label><input type="month" id="krl-fim" value="${esc(cfg.fimAtividade)}" ${dis}></div>`)}
        <p class="kc-ajuda">Obrigada × optante só muda o código do DARF do IRPJ (2362/0220/2430 × 5993/3373/2456 — P&R PJ 2026). A forma do ano é irretratável depois da primeira apuração (Lei 9.430/96, art. 3º).</p>
        <h4 style="margin:10px 0 4px">Parte B — saldo inicial</h4>
        ${grade(`<div class="form-group" style="margin:0"><label>Vale a partir de 1º de janeiro de</label><input id="krl-pbano" inputmode="numeric" value="${cfg.parteB ? cfg.parteB.ano : ''}" placeholder="${K.rl.ano}" ${dis}></div>
          ${['prejOpC', 'prejNopC', 'bcNegC'].map((kk, i) => `<div class="form-group" style="margin:0"><label>${['Prejuízo fiscal (atividades em geral)', 'Prejuízo fiscal não operacional', 'Base negativa da CSLL'][i]} (R$)</label><input id="krl-pb-${kk}" value="${cfg.parteB ? rsC(cfg.parteB[kk]) || '0,00' : ''}" inputmode="decimal" ${dis}></div>`).join('')}`)}
        <p class="kc-ajuda">Os saldos que vêm de antes do Kronos (ECF do ano anterior, parte B). Mesmo sem prejuízo, informe 0 — daí em diante o Kronos leva o saldo de um período para o seguinte.</p>
        <h4 style="margin:10px 0 4px">Atividades (só para a estimativa mensal pela receita bruta)</h4>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:0 14px">${Object.entries(cat.atividades).map(([kk, x]) => `<label style="display:flex;gap:8px;align-items:center;cursor:pointer;min-height:40px"><input type="checkbox" class="krl-at" value="${kk}" style="width:20px;height:20px;flex:0 0 20px;margin:0" ${cfg.atividades.includes(kk) ? 'checked' : ''} ${dis}><span>${esc(x.nome)} <small>(IRPJ ${String(x.irpj).replace('.', ',')}% · CSLL ${String(x.csll).replace('.', ',')}%)</small></span></label>`).join('')}</div>
        ${ed ? '<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.rlConfig(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar cadastro</button></div>' : ''}
        <div id="krl-msg-cfg" class="form-msg kc-msg"></div></div>
      ${!p.forma ? `<div class="kc-vazio"><a href="javascript:void 0" onclick="KCont.rlIr('krl-forma')">Escolha a forma de apuração de ${K.rl.ano} (trimestral ou anual) no cadastro acima.</a></div>` : `
      <div class="card" style="padding:16px;margin:0 0 14px"><h3 style="margin:0 0 8px">Períodos de ${K.rl.ano} — ${p.forma === 'T' ? 'trimestral' : 'anual com estimativas'}</h3>
        ${fora.length ? `<ul class="kc-ajuda" style="color:#8A4B00;margin:0 0 8px 18px">${fora.map((x) => `<li><a href="javascript:void 0" onclick="KCont.rlPer('${x.periodo}')">⚠ ${esc(rlNome(x.periodo))}: ${esc(x.desatualizada.join('; '))} — refaça a apuração</a></li>`).join('')}</ul>` : ''}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px">${p.periodos.map((x) => `<button type="button" class="btn ${x.periodo === K.rl.per ? 'btn-primary' : 'btn-outline'}" style="min-height:52px;display:flex;flex-direction:column;align-items:center;justify-content:center" onclick="KCont.rlPer('${x.periodo}')" ${x.mesesAtivos ? '' : 'disabled'}><span>${esc(rlNome(x.periodo).replace(/ de \d{4}$/, ''))}</span><small>${status(x)}</small></button>`).join('')}</div>
        ${p.saldoInicioAno ? `<p class="kc-ajuda" style="margin-top:8px">Parte B em 1º/1/${K.rl.ano}: prejuízo fiscal R$ ${v2(p.saldoInicioAno.prejOpC)}${p.saldoInicioAno.prejNopC ? ` (+ não operacional R$ ${v2(p.saldoInicioAno.prejNopC)})` : ''} · base negativa R$ ${v2(p.saldoInicioAno.bcNegC)}</p>` : ''}</div>
      ${per ? `<div class="card" style="padding:16px;margin:0 0 14px" id="krl-per"><h3 style="margin:0 0 6px">${esc(rlNome(per.periodo))}</h3>
        ${per.desatualizada.length ? `<p class="kc-ajuda" style="color:#8A4B00"><a href="javascript:void 0" onclick="KCont.rlIr('krl-apurar')">⚠ Apuração desatualizada: ${esc(per.desatualizada.join('; '))}. Apure de novo.</a></p>` : ''}
        <p class="kc-ajuda">${mensal ? `Lucro antes do IRPJ e da CSLL acumulado de janeiro a ${MESN[Number(k) - 1].toLowerCase()} (contabilidade): <b>${rlVal(per.lairC || 0)}</b> — usado só no balancete de suspensão/redução.` : `Lucro antes do IRPJ e da CSLL do período (contabilidade, sem o encerramento): <b>${rlVal(per.lairC || 0)}</b>. Para mudar, lance na contabilidade.`}</p>
        ${mensal ? `<h4 style="margin:10px 0 4px">Estimativa pela receita bruta</h4>
          ${cfg.atividades.length ? grade(cfg.atividades.map((at) => campo(`${esc(cat.atividades[at].nome.split(/[,(]/)[0])} — receita (R$)`, `receitas.${at}`, g(d.receitas, at))).join('')
            + campo('Ganhos de capital e demais receitas (R$)', 'acrescimosC', d.acrescimosC) + campo('Aplicações financeiras com IR retido — só CSLL (R$)', 'aplicCsC', d.aplicCsC))
            : `<p class="kc-ajuda"><a href="javascript:void 0" onclick="KCont.rlIr('krl-obr')">Marque as atividades da empresa no cadastro acima (cada uma tem o seu percentual).</a></p>`}
          <p class="kc-ajuda">Receita bruta sem devoluções, vendas canceladas e descontos incondicionais. Percentuais do P&R PJ 2026 (XV P.013), sem o acréscimo da LC 224.</p>
          <label style="display:flex;gap:8px;align-items:center;min-height:40px"><input type="checkbox" id="krl-bal" ${g(d.balancete, 'usar') ? 'checked' : ''} ${dis} onchange="KCont.rlBal()" style="width:20px;height:20px"> Levantar balancete de suspensão/redução (janeiro até este mês, transcrito no Diário)</label>
          ${g(d.balancete, 'usar') ? `<div style="border-left:3px solid var(--primary,#1565C0);padding-left:10px"><h4 style="margin:6px 0 4px">Balancete — adições e exclusões acumuladas no ano</h4>${rlAjustes('bal', d.balancete.ajustes, ed)}
            ${grade(campo('Resultado não operacional acumulado (R$, pode ser negativo)', 'balancete.rnoC', d.balancete.rnoC) + campo('Compensar prejuízo até (R$; vazio = o máximo)', 'balancete.compensar.irC', g(d.balancete.compensar, 'irC')) + campo('Compensar base negativa até (R$; vazio = o máximo)', 'balancete.compensar.csC', g(d.balancete.compensar, 'csC')))}</div>` : ''}
          <h4 style="margin:10px 0 4px">Pago de fato (para o ajuste anual)</h4>
          ${grade(campo('IRPJ pago no DARF (R$; vazio = o calculado)', 'pago.irC', g(d.pago, 'irC')) + campo('CSLL paga no DARF (R$; vazio = a calculada)', 'pago.csC', g(d.pago, 'csC')))}`
        : `<h4 style="margin:10px 0 4px">LALUR / LACS — adições e exclusões</h4>${rlAjustes('aj', d.ajustes, ed)}
          ${grade(campo('Resultado não operacional (venda de imobilizado/investimento/intangível; R$, pode ser negativo)', 'rnoC', d.rnoC) + campo('Compensar prejuízo até (R$; vazio = o máximo de 30%)', 'compensar.irC', g(d.compensar, 'irC')) + campo('Compensar base negativa até (R$; vazio = o máximo de 30%)', 'compensar.csC', g(d.compensar, 'csC')))}`}
        <h4 style="margin:10px 0 4px">Incentivos deduzidos do IRPJ</h4>
        ${grade(incs.map(([kk, x]) => campo(`${esc(x.nome)}${x.pct ? ` (até ${x.pct}%)` : ''} (R$)`, `incentivos.${kk}`, g(d.incentivos, kk))).join(''))}
        <h4 style="margin:10px 0 4px">Retenções${p.forma === 'A' && k === 'AN' ? ' que não passaram pelas estimativas' : ''}</h4>
        ${grade(Object.entries(cat.retIr).concat(Object.entries(cat.retCs)).map(([kk, n]) => campo(`${esc(n.replace(/ \(N630\/\d+\)/, ''))} (R$)`, `retencoes.${kk}`, g(d.retencoes, kk))).join(''))}
        ${p.forma === 'A' && k === 'AN' ? '<p class="kc-ajuda">As retenções que sobraram nas estimativas e o que foi pago em cada mês entram sozinhos no ajuste.</p>' : ''}
        <div id="krl-msg" class="form-msg kc-msg"></div>
        <div class="kc-acoes">${ed ? `<button type="button" class="btn btn-outline" onclick="KCont.rlSalvar(this)"><i class="fa-solid fa-floppy-disk"></i> Salvar dados</button>
          <label style="display:flex;gap:6px;align-items:center;min-height:40px"><input type="checkbox" id="krl-lancar" checked style="width:20px;height:20px"> lançar na contabilidade</label>
          <button type="button" class="btn btn-primary" id="krl-apurar" onclick="KCont.rlApurar(this)"><i class="fa-solid fa-calculator"></i> Apurar ${esc(rlNome(per.periodo).replace(/ de \d{4}$/, '').toLowerCase())}</button>` : ''}
          <button type="button" class="btn btn-outline" onclick="KCont.rlCsv(this)"><i class="fa-solid fa-file-csv"></i> Apurações (CSV)</button></div></div>
      <div class="card" style="padding:16px" id="krl-ap">${per.apuracao ? rlHtml(per.apuracao) : '<div class="kc-vazio">Este período ainda não foi apurado.</div>'}</div>` : ''}`}`);
  }
  function rlHtml(a) {
    const L = (rot, v, forte) => `<tr><td>${rot}</td><td style="text-align:right;white-space:nowrap">${forte ? '<b>' : ''}${rlVal(v)}${forte ? '</b>' : ''}</td></tr>`;
    const memo = `<ol style="margin:8px 0 0 18px">${(a.memoria || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      ${(a.avisos || []).length ? `<ul class="kc-ajuda" style="color:#8A4B00;margin:8px 0 0 18px">${a.avisos.map((x) => `<li>⚠ ${esc(x)}</li>`).join('')}</ul>` : ''}
      ${a.lancamentoId || a.lancamento ? '<p><span class="kc-badge">lançado na contabilidade</span></p>' : ''}`;
    if (a.tipo === 'estimativa') {
      const sit = a.balancete ? { suspensao: 'SUSPENSA pelo balancete', reducao: 'REDUZIDA pelo balancete', 'sem efeito': 'pela receita bruta (o balancete não reduziu)' } : null;
      return `<h3 style="margin:0 0 6px">${esc(rlNome(a.periodo))}: IRPJ ${rlVal(a.irpj.aPagarC)} (DARF ${a.darf.irpj}) · CSLL ${rlVal(a.csll.aPagarC)} (DARF ${a.darf.csll})</h3>
        <div class="kc-filtros"><span>Vence ${a.vencimento.split('-').reverse().join('/')}</span>${a.balancete ? `<span>IRPJ: ${sit[a.balancete.irpj.situacao]}</span><span>CSLL: ${sit[a.balancete.csll.situacao]}</span>` : '<span>pela receita bruta</span>'}${a.irpj.retencaoSobraC || a.csll.retencaoSobraC ? `<span>Retenção para o ajuste: R$ ${v2(a.irpj.retencaoSobraC + a.csll.retencaoSobraC)}</span>` : ''}</div>${memo}`;
    }
    const ir = a.irpj, cs = a.csll;
    const q = a.quotas ? `<ul style="margin:8px 0 0 18px">${[[a.quotas.irpj, 'IRPJ'], [a.quotas.csll, 'CSLL']].filter(([x]) => x.totalC > 0).map(([x, n]) => `<li><b>${n} (DARF ${x.darf}):</b> R$ ${v2(x.totalC)} — quota única até ${x.quotaUnica.vencimento.split('-').reverse().join('/')}${x.emTres ? ` · ou 3 quotas: ${x.emTres.map((y) => `R$ ${v2(y.valorC)} até ${y.vencimento.split('-').reverse().join('/')}${y.juros ? ' + juros' : ''}`).join(' · ')}` : ''}</li>`).join('')}</ul>`
      : `<p class="kc-ajuda">Saldo positivo: quota única até ${a.vencimento.split('-').reverse().join('/')} (DARF ${a.darf.irpj} / ${a.darf.csll}), com Selic desde 1º de fevereiro + 1% no mês do pagamento.</p>`;
    return `<h3 style="margin:0 0 6px">${esc(rlNome(a.periodo))}: IRPJ ${rlVal(ir.aPagarC)} · CSLL ${rlVal(cs.aPagarC)}</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px">
        <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>LALUR — IRPJ</th><th style="text-align:right">R$</th></tr></thead><tbody>
          ${L('Lucro antes do IRPJ (M300/2)', ir.m300.l2)}${L('+ Adições, com a CSLL (M300/93)', ir.m300.l93)}${L('− Exclusões (M300/168)', ir.m300.l168)}${L('= Antes da compensação (M300/169)', ir.m300.l169)}${L('− Compensação de prejuízo (M300/173)', ir.m300.l173)}${L('= Lucro real (M300/175)', ir.m300.l175, 1)}
          ${L('IRPJ 15% (N630/3)', ir.ir15C)}${L('Adicional 10% (N630/4)', ir.adicionalC)}${ir.incentivosC ? L('− Incentivos', ir.incentivosC) : ''}${L('− Retenções', ir.retencoesC)}${ir.estimativasC != null ? L('− Estimativas pagas (N630/24)', ir.estimativasC) : ''}${L('= A pagar (N630/26)', ir.aPagarC, 1)}</tbody></table></div>
        <div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>LACS — CSLL</th><th style="text-align:right">R$</th></tr></thead><tbody>
          ${L('Lucro antes da CSLL (M350/2)', cs.m350.l2)}${L('+ Adições (M350/93)', cs.m350.l93)}${L('− Exclusões (M350/168)', cs.m350.l168)}${L('= Antes da compensação (M350/169)', cs.m350.l169)}${L('− Base negativa compensada (M350/173)', cs.m350.l173)}${L('= Base da CSLL (M350/175)', cs.m350.l175, 1)}
          ${L('CSLL 9% (N670/2)', cs.csllC)}${L('− Retenções', cs.retencoesC)}${cs.estimativasC != null ? L('− Estimativas pagas (N670/19)', cs.estimativasC) : ''}${L('= A pagar (N670/21)', cs.aPagarC, 1)}</tbody></table></div></div>
      <p class="kc-ajuda" style="margin-top:8px">Parte B: prejuízo fiscal R$ ${v2(a.parteB.antes.prejOpC + a.parteB.antes.prejNopC)} → <b>R$ ${v2(a.parteB.depois.prejOpC + a.parteB.depois.prejNopC)}</b> · base negativa R$ ${v2(a.parteB.antes.bcNegC)} → <b>R$ ${v2(a.parteB.depois.bcNegC)}</b></p>
      ${q}${memo}
      <p class="kc-ajuda">Os DARFs e a DCTFWeb continuam sendo gerados no portal da Receita.</p>`;
  }
  /* lê o que está na tela para K.rl.d (antes de redesenhar ou salvar). Devolve true se algum valor não é número. */
  function rlLer() {
    const d = K.rl.d; let ruim = false;
    const porEm = (path, v) => { const ps = path.split('.'); let o = d; for (const x of ps.slice(0, -1)) o = o[x] = o[x] || {}; if (v === undefined) delete o[ps[ps.length - 1]]; else o[ps[ps.length - 1]] = v; };
    document.querySelectorAll('[data-rl]').forEach((el) => { const t = el.value.trim(); if (!t) return porEm(el.dataset.rl, undefined); const c = centDe(t); if (Number.isNaN(c)) ruim = true; porEm(el.dataset.rl, c); });
    document.querySelectorAll('[data-aj]').forEach((el) => {
      const lst = el.dataset.aj === 'bal' ? ((d.balancete = d.balancete || {}).ajustes = d.balancete.ajustes || []) : (d.ajustes = d.ajustes || []);
      const a = lst[Number(el.dataset.i)]; if (!a) return;
      if (el.type === 'checkbox') a[el.dataset.k] = el.checked;
      else if (el.dataset.k === 'valorC') { const c = centDe(el.value); if (Number.isNaN(c)) ruim = true; a.valorC = c; }
      else a[el.dataset.k] = el.value;
    });
    const b = document.getElementById('krl-bal'); if (b) { d.balancete = d.balancete || {}; d.balancete.usar = b.checked; }
    return ruim;
  }
  function rlRedesenhar() { const y = window.scrollY; rlDesenhar(); window.scrollTo(0, y); }
  function rlLista(onde) { const d = K.rl.d; if (onde === 'bal') { d.balancete = d.balancete || { usar: true }; return (d.balancete.ajustes = d.balancete.ajustes || []); } return (d.ajustes = d.ajustes || []); }
  function rlMais(onde) { rlLer(); rlLista(onde).push({ codigo: '92', valorC: 0 }); rlRedesenhar(); }
  function rlRemover(onde, i) { rlLer(); rlLista(onde).splice(i, 1); rlRedesenhar(); }
  function rlLinha(el) { rlLer(); const a = rlLista(el.dataset.aj)[Number(el.dataset.i)]; if (a) { delete a.ir; delete a.cs; } rlRedesenhar(); }   // linha nova → IRPJ/CSLL do catálogo
  function rlBal() { rlLer(); rlRedesenhar(); }
  function rlIr(id) { const el = document.getElementById(id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); if (el.focus) el.focus(); } }
  function rlEmpresa(v) { K.rl.empresa = Number(v); K.rl.per = null; telaReal(); }
  function rlAno(v) { K.rl.ano = Number(v); K.rl.per = null; telaReal(); }
  function rlPer(per) { K.rl.per = per; telaReal().then(() => rlIr('krl-per')); }
  async function rlConfig(btn) {
    const v = (id) => (document.getElementById(id) || {}).value || '';
    try {
      await drgSubmit(btn, async () => {
        const corpoCfg = { atividades: [...document.querySelectorAll('.krl-at:checked')].map((i) => i.value), inicioAtividade: v('krl-ini'), fimAtividade: v('krl-fim') };
        if (v('krl-obr')) corpoCfg.obrigada = v('krl-obr') === 'sim';
        corpoCfg.anos = { [K.rl.ano]: v('krl-forma') };
        if (v('krl-pbano').trim()) {
          const pb = { ano: Number(v('krl-pbano')) };
          for (const kk of ['prejOpC', 'prejNopC', 'bcNegC']) { const c = centDe(v(`krl-pb-${kk}`)); if (Number.isNaN(c)) throw new Error('Parte B: valor que não é número (use 1234,56).'); pb[kk] = c; }
          corpoCfg.parteB = pb;
        }
        return (await req('PUT', `/empresas/${K.rl.empresa}/real/config`, corpoCfg)).mensagem;
      }, { msg: 'krl-msg-cfg', depois: telaReal, espera: 900 });
    } catch (_) {}
  }
  async function rlGravar() {
    if (rlLer()) throw new Error('Há um valor em reais que não é número (use 1234,56).');
    return req('PUT', `/empresas/${K.rl.empresa}/real/periodo/${K.rl.per}`, K.rl.d);
  }
  async function rlSalvar(btn) {
    // redesenha DENTRO da ação: a mensagem cai na caixa nova e fica visível (regra nº 1)
    try { await drgSubmit(btn, async () => { const m = (await rlGravar()).mensagem; await telaReal(); return m; }, { msg: 'krl-msg' }); } catch (_) {}
  }
  async function rlApurar(btn) {
    try {
      await drgSubmit(btn, async () => {
        await rlGravar();   // grava o que foi digitado antes de apurar
        const r = await req('POST', `/empresas/${K.rl.empresa}/real/apurar`, { periodo: K.rl.per, lancar: document.getElementById('krl-lancar').checked });
        await telaReal();   // situação dos períodos e o resultado novo; a mensagem cai na caixa redesenhada
        return r.mensagem;
      }, { msg: 'krl-msg', texto: '⏳ Apurando... aguarde' });
    } catch (_) {}
  }
  async function rlCsv(btn) {
    try { await drgSubmit(btn, async () => baixarArq(`/empresas/${K.rl.empresa}/real.csv`, `lucro_real_${K.rl.empresa}.csv`), { msg: 'krl-msg' }); } catch (_) {}
  }

  window.KCont = {
    abrir, fechar, editar, modoMudou, salvar, ativar, acesso, salvarAcesso, removerAcesso, buscarReceita, empVista, consultarTodas,
    aba: (k) => { K.aba = k; abrir(); },
    inativas: (v) => { K.inativas = !!v; telaEmpresas(); },
    gerar, contrato, salvarContrato, reajustar, previaReajuste, salvarReajuste, encerrar, avulso, salvarAvulso, cancelarAvulso,
    filtrarFin, baixar, salvarBaixa, motivo, salvarMotivo, lancamento, salvarLancamento, configFin, salvarConfigFin, exportar,
    cobrar, copiar, verCobranca, emitirLote, sincronizar, contasCobranca, novaConta, camposConta, salvarConta, testarConta, acaoConta, ambienteConta, confirmarProducao,
    remessa, retorno, arquivos, baixarArquivo,
    regua, salvarCanalRegua, testarRegua, salvarRegua, rodarRegua, historicoRegua,
    filtroOp, filtrarOp, gerarTarefas, novaTarefa, editarTarefa, salvarTarefa, concluirTarefa, confirmarConclusao, dispensarTarefa, confirmarDispensa, reabrirTarefa,
    modelos, salvarModelo, ativarModelo, obrigacoesEmpresa, salvarObrigacoes, portalEmpresa, addContato, removerContato, enviarDoc, visibilidadeDoc, baixarDoc, caixaEntrada, vistoDoc,
    importar, importarPrevia, chavesApi, criarChave, revogarChave,
    fsEmpresa, fsComp, fsConfig, fsMeses, fsApurar, fsCsv, fsTot, fsSub, prEmpresa, prPeriodo, prConfig, prMeses, prApurar, prPisCofins, prCsv, ctRefSalvar, ctRefCsv, ctEcdAno, ctEcdSalvar, ctEcdBaixar, ctEcfAno, ctEcfSalvar, ctEcfBaixar, ecfLer, ecfRedesenhar, ecfMais, ecfRemover, ecfIr, ecfPresumido, efdEmpresa, efdComp, efdSalvar, efdBaixar, efdMais, efdRemover, efdIr, efdPresumido, rlEmpresa, rlAno, rlPer, rlConfig, rlSalvar, rlApurar, rlCsv, rlMais, rlRemover, rlLinha, rlBal, rlIr, nfCert, nfCertRemover, nfCapturar, nfNfse, nfCiencia, nfImportar, nfSimples, nfCsv, nfXml, ctEmpresa, ctFiltrar, ctSub, ctNovo, ctMaisPartida, ctSomar, ctSalvar, ctFolha, ctFolhaVer, ctFolhaLancar, ctEstornar, ctConfEstorno, ctAbertura, ctSalvarAbertura, ctRazao, ctEncerrar, ctBaixar,
    ctConta, ctImportar, ctAuto, ctConciliar, ctClassificar, ctIgnorar, ctConfIgnorar, ctNovaConta, ctAltConta, ctFecharMes, ctReabrir, ctConfReabrir, exportarTudo,
    configNfse, salvarCertNfse, salvarConfigNfse, ambienteNfse, producaoNfse, emitirNfse, loteNfse, verNfse, cancelarNfse, confirmarCancNfse, baixarNfse,
    _cat: (t) => ((K.categorias || {})[t] || []).map((c) => `<option>${esc(c)}</option>`).join(''),
  };
  const showOriginal = window.showSection;
  if (typeof showOriginal === 'function') {
    /* o showSection do Kronos faz o resto: topo da tela, ☰ fecha no celular, histórico do "voltar" */
    window.showSection = function (name) {
      if (name === 'kcontabil') montar();
      const r = showOriginal.apply(this, arguments);
      if (name === 'kcontabil' && gState() && gState().currentSection === 'kcontabil') abrir();
      return r;
    };
  }
  /* o item entra no grupo "Operação" do menu (o grupo abre sozinho quando a seção está ativa) */
  try { if (typeof NAV_GROUPS !== 'undefined' && NAV_GROUPS.operacao && !NAV_GROUPS.operacao.includes('kcontabil')) NAV_GROUPS.operacao.push('kcontabil'); } catch (_) {}
  montar();
  setInterval(checar, 3000);   // login/troca de usuário → confere se o Contábil aparece para ele
})();
