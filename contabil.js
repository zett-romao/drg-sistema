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
  const KC_API_URL = '';   // ⏸ preencher quando a hospedagem for decidida (ex.: https://contabil.drsystems.dev.br)
  const VERSAO_TELA = '0.2.0';
  const api = () => { try { return (localStorage.getItem('kc_api') || KC_API_URL || '').replace(/\/+$/, ''); } catch (_) { return KC_API_URL; } };

  const K = { eu: null, empresas: [], acessos: [], aba: 'empresas', inativas: false, checadoPara: null };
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
      <div class="page-header"><div><h2>Kronos Contábil</h2><p>Escritório → empresas-clientes · fase 0 (base) · tela ${VERSAO_TELA}</p></div></div>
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
      .kc-acoes{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:14px}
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
    const u = window.Auth && Auth.currentUser;
    const chave = u ? (u.id || u.username || '') + '|' + api() : null;
    if (!chave || chave === K.checadoPara) return;
    K.checadoPara = chave;
    const li = document.getElementById('nav-kcontabil-li');
    if (!api() || !li) { if (li) li.style.display = 'none'; return; }
    try { K.eu = await req('GET', '/eu'); li.style.display = ''; }
    catch (_) { K.eu = null; li.style.display = 'none'; }   // sem acesso = o item não aparece (o motivo aparece se abrir direto)
  }

  /* ── telas ── */
  function abas() {
    const lst = [['empresas', 'fa-building', 'Empresas']];
    if (K.eu && K.eu.responsavel) lst.push(['acessos', 'fa-user-lock', 'Acessos'], ['auditoria', 'fa-link', 'Auditoria']);
    document.getElementById('kc-abas').innerHTML = lst.map(([k, i, t]) =>
      `<button type="button" class="btn ${K.aba === k ? 'btn-primary' : 'btn-outline'}" onclick="KCont.aba('${k}')"><i class="fa-solid ${i}"></i> ${t}</button>`).join('');
  }
  function corpo(html) { document.getElementById('kc-corpo').innerHTML = html; }
  const erroCard = (m) => `<div class="card" style="padding:18px;border-left:4px solid #C62828"><b style="color:#C62828">⚠ ${esc(m)}</b></div>`;

  async function abrir() {
    montar();
    const t = document.getElementById('topbar-title'); if (t) t.textContent = 'Kronos Contábil';
    if (window.scrollTo) window.scrollTo(0, 0);
    corpo('<div class="kc-vazio">⏳ Carregando… aguarde</div>');
    try { K.eu = await req('GET', '/eu'); } catch (e) { abas(); return corpo(erroCard(e.message)); }
    if (!K.eu.responsavel && K.aba !== 'empresas') K.aba = 'empresas';
    abas();
    if (K.aba === 'empresas') return telaEmpresas();
    if (K.aba === 'acessos') return telaAcessos();
    return telaAuditoria();
  }

  async function telaEmpresas() {
    try { K.empresas = (await req('GET', '/empresas' + (K.inativas ? '?inativas=1' : ''))).empresas || []; }
    catch (e) { return corpo(erroCard(e.message)); }
    const resp = K.eu.responsavel;
    const linhas = K.empresas.map((e) => `<tr>
        <td><b>${esc(e.razaoSocial)}</b>${e.nomeFantasia ? `<br><small>${esc(e.nomeFantasia)}</small>` : ''}</td>
        <td style="white-space:nowrap">${esc(fmtCnpj(e.cnpj))}</td>
        <td>${esc((K.eu.regimes || {})[e.regime] || e.regime)}</td>
        <td>${esc(e.uf || '')}</td>
        <td>${e.ativa ? '<span class="kc-badge">ativa</span>' : '<span class="kc-badge off">desativada</span>'}
          <span class="kc-badge" title="${esc((K.eu.modos || {})[e.modoContabil] || '')}">${{ interna: 'contab. interna', externa: 'contab. externa', ambas: 'interna + externa' }[e.modoContabil] || 'contab. interna'}</span>
          ${(e.pendencias || []).length ? `<br><a href="#" class="kc-pend" onclick="event.preventDefault();KCont.editar(${e.id},'kc-rt-nome')" title="${esc(e.pendencias.join('\n'))}">⚠ ${e.pendencias.length} pendência(s)</a>` : ''}</td>
        ${resp ? `<td><div class="kc-linha-btns">
          <button type="button" class="btn btn-sm btn-outline" onclick="KCont.editar(${e.id})"><i class="fa-solid fa-pen"></i> Editar</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="KCont.ativar(this,${e.id},${!e.ativa})">${e.ativa ? '<i class="fa-solid fa-box-archive"></i> Desativar' : '<i class="fa-solid fa-rotate-left"></i> Reativar'}</button>
        </div></td>` : ''}</tr>`).join('');
    corpo(`<div class="card" style="padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <b>${K.empresas.length} empresa(s)</b>
        <label style="font-weight:400"><input type="checkbox" ${K.inativas ? 'checked' : ''} onchange="KCont.inativas(this.checked)"> mostrar desativadas</label>
      </div>
      ${K.empresas.length ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Razão social</th><th>CNPJ</th><th>Regime</th><th>UF</th><th>Situação</th>${resp ? '<th></th>' : ''}</tr></thead><tbody>${linhas}</tbody></table></div>`
        : `<div class="kc-vazio">Nenhuma empresa ${resp ? 'cadastrada ainda.' : 'liberada para você.'}</div>`}
      ${resp ? '<div class="kc-acoes"><button type="button" class="btn btn-primary" onclick="KCont.editar(0)"><i class="fa-solid fa-plus"></i> Nova empresa</button></div>' : ''}
    </div>`);
  }

  function modal(titulo, html) {
    document.getElementById('kc-modal-titulo').innerHTML = titulo;
    document.getElementById('kc-modal-corpo').innerHTML = html;
    document.getElementById('kc-modal').classList.remove('hidden');
  }
  function fechar() { document.getElementById('kc-modal').classList.add('hidden'); }

  function editar(id, focar) {
    const e = K.empresas.find((x) => x.id === id) || {};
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
      <div class="form-group"><label>Quem faz a contabilidade</label><select id="kc-modo" onchange="KCont.modoMudou()">${modos}</select></div>
      <p class="kc-ajuda">O Kronos faz tudo sozinho. O contador só é exigido nos atos que a lei reserva a ele (escrituração, balanço/DRE e, conforme o regime, ECD, ECF e DECORE). O responsável técnico pode ser o próprio contador externo.</p>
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
    setTimeout(() => { const c = document.getElementById(focar || 'kc-cnpj'); if (c) { c.scrollIntoView({ block: 'center' }); c.focus(); } }, 50);
  }
  function modoMudou() {
    const m = (document.getElementById('kc-modo') || {}).value;
    const b = document.getElementById('kc-externo'); if (b) b.style.display = m === 'interna' ? 'none' : '';
  }

  async function salvar(btn, id) {
    const g = (i) => (document.getElementById(i) || {}).value || '';
    const corpoReq = { cnpj: g('kc-cnpj'), regime: g('kc-regime'), razaoSocial: g('kc-razao'), nomeFantasia: g('kc-fantasia'),
      inscricaoEstadual: g('kc-ie'), inscricaoMunicipal: g('kc-im'), cnaePrincipal: g('kc-cnae'), uf: g('kc-uf'), municipio: g('kc-mun'),
      codMunicipioIbge: g('kc-ibge'), email: g('kc-email'), telefone: g('kc-tel'), responsavel: g('kc-resp'), observacoes: g('kc-obs'),
      modoContabil: g('kc-modo') || 'interna',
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
    try {
      K.acessos = (await req('GET', '/acessos')).acessos || [];
      K.empresas = (await req('GET', '/empresas')).empresas || [];
    } catch (e) { return corpo(erroCard(e.message)); }
    const arq = (window.State && State.usuariosArquivados) || {};
    const users = ((window.Auth && Auth.users) || []).filter((u) => u.role !== 'master' && !arq[u.id]);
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
    </div>`);
  }
  function acesso(uid) {
    const u = ((window.Auth && Auth.users) || []).find((x) => uidDe(x) === uid) || {};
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
    const u = ((window.Auth && Auth.users) || []).find((x) => uidDe(x) === uid) || {};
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
    let regs, conf;
    try { [regs, conf] = await Promise.all([req('GET', '/auditoria'), req('GET', '/auditoria/conferir')]); }
    catch (e) { return corpo(erroCard(e.message)); }
    const nomeUid = (uid) => { const u = ((window.Auth && Auth.users) || []).find((x) => uidDe(x) === uid); return u ? (u.name || u.username) : uid; };
    const linhas = (regs.registros || []).map((r) => `<tr><td style="white-space:nowrap">${esc(new Date(r.quando).toLocaleString('pt-BR'))}</td>
      <td>${esc(nomeUid(r.uid))}</td><td>${esc(ACAO_NOME[r.acao] || r.acao)}</td><td><small>${esc(r.dados && (r.dados.razaoSocial || r.dados.nome || (r.dados.depois && r.dados.depois.razaoSocial)) || r.alvo)}</small></td></tr>`).join('');
    corpo(`<div class="card" style="padding:16px">
      <div style="padding:10px 12px;border-radius:8px;margin-bottom:12px;font-weight:600;${conf.integro ? 'background:#E8F5E9;color:#1B5E20' : 'background:#FFEBEE;color:#B71C1C'}">
        ${conf.integro ? `✓ Corrente íntegra — ${conf.total} registro(s), cada um preso ao anterior por hash.` : `⚠ Corrente QUEBRADA no registro nº ${conf.quebraEm}: alguém alterou o histórico direto no banco.`}</div>
      ${linhas ? `<div class="table-responsive"><table class="data-table kc-tabela"><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th><th>Alvo</th></tr></thead><tbody>${linhas}</tbody></table></div>` : '<div class="kc-vazio">Nada registrado ainda.</div>'}
    </div>`);
  }

  /* ── ligação com o Kronos ── */
  window.KCont = {
    abrir, fechar, editar, modoMudou, salvar, ativar, acesso, salvarAcesso, removerAcesso,
    aba: (k) => { K.aba = k; abrir(); },
    inativas: (v) => { K.inativas = !!v; telaEmpresas(); },
  };
  const showOriginal = window.showSection;
  if (typeof showOriginal === 'function') {
    /* o showSection do Kronos faz o resto: topo da tela, ☰ fecha no celular, histórico do "voltar" */
    window.showSection = function (name) {
      if (name === 'kcontabil') montar();
      const r = showOriginal.apply(this, arguments);
      if (name === 'kcontabil' && window.State && State.currentSection === 'kcontabil') abrir();
      return r;
    };
  }
  /* o item entra no grupo "Operação" do menu (o grupo abre sozinho quando a seção está ativa) */
  try { if (typeof NAV_GROUPS !== 'undefined' && NAV_GROUPS.operacao && !NAV_GROUPS.operacao.includes('kcontabil')) NAV_GROUPS.operacao.push('kcontabil'); } catch (_) {}
  montar();
  setInterval(checar, 3000);   // login/troca de usuário → confere se o Contábil aparece para ele
})();
