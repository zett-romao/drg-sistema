/* ============================================
   ❓ CENTRAL DE AJUDA & SUPORTE do Kronos (04/12/2026) #central-ajuda
   ============================================
   Dono: "quero um sistema de ajuda com ia, igual aos dos outros apps". Mesmo desenho do
   DRG-Jurídico/Check/Sign: um botão ❓ no topo abre 3 abas —
     🤖 Tira-dúvidas   conversa com a IA (mesmo cérebro e proxy do "Explicar isto" ✦; o
                       manual abaixo vai junto, então ela responde pelo que o Kronos FAZ)
     📨 Suporte        chamados para a DR Systems (fila única de todas as empresas, guardada
                       e lida só pelo Worker drg-aprovacao — rotas /suporte/*)
     📘 Central        manual pesquisável (KRONOS_FAQ — atualizar quando entrar recurso novo)
   + 🎧 Chamados recebidos: só o master da raiz (o suporte) — responde, resolve, define o e-mail
     que recebe o aviso de chamado novo.
   Arquivo à parte para não engordar o app.js; usa os globais dele (Auth, _aprovacaoReq,
   _ajudaChamarIA, AJUDA_IA_CEREBRO, _AJUDA_PIXEL, esc, toast, drgSubmit, abrirAjudaIA).
*/
'use strict';

// ---- 📘 Manual (FAQ) — curto, prático e FIEL ao que existe. A IA também lê isto. ----
const KRONOS_FAQ = [
  { cat:'Primeiros passos', titulo:'Como o menu está organizado',
    corpo:'Pessoas: colaboradores, documentos, holerites importados e comunicação. Ponto & Jornada: folha de ponto, escalas, autorizações de batida e monitor de faltas. Pagamentos: pagamentos, benefícios, adiantamentos e aprovações. CLT Periódico: 13º salário, férias e rescisões. Operação: postos (ou locais) de trabalho, estoque/EPIs, contabilidade, rubricas e relatórios. Sistema: banco de dados, usuários & acessos, configurações e conformidade LGPD. O que aparece depende das permissões do seu usuário.' },
  { cat:'Primeiros passos', titulo:'Ramo de atividade e setores da empresa',
    corpo:'Em Sistema › Configurações › Dados da Empresa escolha o Ramo de atividade. Ele ajusta os nomes das telas (prestadora de serviço diz "Posto"; os outros ramos dizem "Local"), os setores sugeridos e os exemplos de cargo. Em "Setores da empresa" você pode digitar os seus, um por linha. Só muda texto e sugestão: nenhum dado gravado é alterado.' },
  { cat:'Primeiros passos', titulo:'Usuários, permissões e horário de acesso',
    corpo:'Em Sistema › Usuários & Acessos o master cria os usuários e marca, módulo por módulo, o que cada um pode ver e editar. Dá para limitar os dias e o horário em que o usuário consegue entrar. O master nunca é bloqueado. Supervisores podem ficar restritos aos postos/locais sob sua responsabilidade.' },
  { cat:'Colaboradores', titulo:'Cadastrar um colaborador',
    corpo:'Pessoas › Colaboradores › Novo. Preencha dados pessoais, contrato (cargo, salário, admissão), escala e horário, posto/local e setor. Ao digitar o cargo, o CBO é preenchido sozinho quando a função está na tabela; senão aparece o link para buscar no site oficial. A matrícula e o PIN dão acesso ao app do colaborador.' },
  { cat:'Colaboradores', titulo:'Transferência, mudança de escala ou de função',
    corpo:'Na ficha do colaborador use a transferência informando a data de vigência: o novo posto/local, escala, função e salário passam a valer a partir dela e o histórico de lotação guarda o anterior. A regra nova nunca cobra horário velho.' },
  { cat:'Colaboradores', titulo:'Desligar um colaborador',
    corpo:'Informe a data de demissão no cadastro. A folha da competência fecha automaticamente na data, o colaborador sai das listas de ativos e o valor vira saldo de salário na rescisão (CLT Periódico › Rescisões). O histórico continua guardado.' },
  { cat:'Colaboradores', titulo:'Dossiê / prontuário do colaborador',
    corpo:'Em Operação › Relatórios há o Dossiê do Colaborador: folhas de ponto, holerites, pagamentos e documentos em PDF separados por assunto, prontos para auditoria ou processo trabalhista.' },
  { cat:'Ponto', titulo:'Competência 26 a 25',
    corpo:'A folha de um mês vai do dia 26 do mês anterior ao dia 25 do mês. Exemplo: "Dezembro" = 26/11 a 25/12. Por isso os dias 26 a 31 aparecem na folha do mês seguinte.' },
  { cat:'Ponto', titulo:'Como o colaborador bate o ponto',
    corpo:'Pelo app do colaborador no celular (o link fica em Sistema › Configurações). Funciona mesmo sem internet e sincroniza depois. A batida só abre entre 5 minutos antes da entrada e 5 minutos depois da saída; fora disso o colaborador pede autorização e o supervisor libera.' },
  { cat:'Ponto', titulo:'Autorizar batida fora do horário',
    corpo:'O supervisor recebe o pedido no app de Supervisor (botão "Supervisor" no topo) ou em Ponto & Jornada › Autorizações. Ao aprovar, a batida é gravada na folha.' },
  { cat:'Ponto', titulo:'Hora extra e tolerância',
    corpo:'Até 5 minutos por batida e 10 minutos por dia são ignorados (Súmula 366 do TST). Acima disso o tempo inteiro vira pendência e só conta como hora extra depois que o gestor aprova — o card "Pendentes de revisar HE" do Dashboard leva até elas. Trabalho em dia de folga é hora extra inteira e também precisa de decisão.' },
  { cat:'Ponto', titulo:'Atestados, férias e cobertura por colega',
    corpo:'Atestado aprovado abona o dia (não é falta). Férias, afastamento INSS, licença, DSR e feriado nunca contam como falta. "Cobertura por colega" paga o dia, não gera falta e mantém a Boa Permanência.' },
  { cat:'Ponto', titulo:'Monitor de Faltas',
    corpo:'Ponto & Jornada › Monitor de Faltas mostra quem deveria ter batido a entrada e não bateu, e os atrasos do dia. Clicar no nome abre a folha daquela pessoa.' },
  { cat:'Folha e pagamentos', titulo:'Fechar e reabrir a folha',
    corpo:'Em Ponto & Jornada › Folha de Ponto, abra o colaborador e a competência e use Fechar folha. Fechada, ela fica travada para edição; o master pode reabrir. O sistema avisa se você tentar fechar antes do fim da competência.' },
  { cat:'Folha e pagamentos', titulo:'Pagar salário por Pix',
    corpo:'O pagamento sai amarrado à folha que está na tela: para pagar o salário de um mês, abra a folha DAQUELE mês. Quem não tem permissão de aprovar pede autorização ao master, que recebe o aviso no celular e por e-mail. "Pago" no sistema aparece como "Ordem enviada — aguardando autorização" até o banco confirmar.' },
  { cat:'Folha e pagamentos', titulo:'Salário pago fora da folha',
    corpo:'Na Folha de Ponto do colaborador (ou no ícone da lista de Colaboradores) clique em Pagamento Avulso, escolha "Salário pago fora da folha (abate na folha)" e o mês em que deve ser abatido. A folha daquele mês desconta o valor sozinha em "outros descontos" e mostra a nota.' },
  { cat:'Folha e pagamentos', titulo:'Adiantamento quinzenal',
    corpo:'Pagamentos › Adiantamentos. O adiantamento pode ser por percentual ou valor fixo e só é lançado para quem cumpre o prazo mínimo de casa definido em Configurações (ou está isento no contrato).' },
  { cat:'Contabilidade', titulo:'Importar os holerites do contador',
    corpo:'Pessoas › Importar Holerites: envie o PDF do contador. A IA separa página por página, encontra cada colaborador pelo nome e CPF e arquiva na pasta dele. O que não casar fica em pendências para você vincular. Depois dá para enviar para o colaborador assinar no app.' },
  { cat:'Contabilidade', titulo:'Planilha para o contador',
    corpo:'Operação › Contabilidade monta a planilha mensal no modelo do seu contador (os códigos das rubricas são editáveis) e mostra o motivo de cada folha que ainda não tem valor.' },
  { cat:'CLT', titulo:'Férias, 13º e rescisão',
    corpo:'CLT Periódico. Ao registrar férias o colaborador recebe o recibo para assinar no app. 13º salário e rescisões ficam no mesmo grupo, com os cálculos da CLT e os recibos.' },
  { cat:'Sistema', titulo:'Backup dos dados',
    corpo:'O botão "Mais" no pé do menu abre o painel Banco de Dados: o auto-backup fica ativo e mostra o último horário; também dá para exportar ou importar um backup e importar a CCT.' },
  { cat:'Sistema', titulo:'Explicar esta tela com IA (botão ✦)',
    corpo:'O botão ✦ ao lado do sino tira um print da tela que você está vendo e a IA explica o que aparece, com as regras do Kronos. Use quando um número parecer estranho: ela diz se é comportamento esperado ou erro de cadastro.' },
];

// ---- estado ----
let _cajAba = 'ia';
let _cajChat = [];                 // [{role:'user'|'assistant', content}]
let _cajEhSuporte = false;         // master da raiz = quem responde os chamados
let _cajCanal = null;              // null = não testado · true/false = rotas /suporte no Worker
let _cajNaoLidos = 0;
const _cajE = (s) => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c])));
const _cajData = (iso) => { try { return new Date(iso).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }); } catch (_) { return ''; } };
const _CAJ_TIPOS = { DUVIDA:'Dúvida', PROBLEMA:'Problema', SUGESTAO:'Sugestão', RECLAMACAO:'Reclamação' };
const _CAJ_STATUS = { aberto:['Aguardando suporte', '#E65100', '#FFF3E0'], respondido:['Respondido', '#1565C0', '#E3F2FD'], resolvido:['Resolvido', '#1B5E20', '#E8F5E9'] };

// Chamada às rotas /suporte do Worker. Rota inexistente = Worker ainda sem o código novo.
async function _cajReq(rota, body){
  try {
    const r = await _aprovacaoReq('/suporte/' + rota, body || {});
    _cajCanal = true;
    return r;
  } catch (e) {
    if (/rota desconhecida/i.test(String(e && e.message))) { _cajCanal = false; throw new Error('O canal de chamados ainda está sendo ativado. Enquanto isso use o Tira-dúvidas ou fale com a DR Systems pelo WhatsApp.'); }
    throw e;
  }
}

// ---- modal (montado uma vez) ----
function _cajMontar(){
  if (document.getElementById('modal-central-ajuda')) return;
  const el = document.createElement('div');
  el.className = 'modal-overlay hidden'; el.id = 'modal-central-ajuda';
  el.setAttribute('onclick', "closeModal('modal-central-ajuda', event)");
  el.innerHTML = `
  <div class="modal-dialog" style="max-width:760px;width:100%">
    <div class="modal-header">
      <h3><i class="fa-solid fa-circle-question" style="color:#1565C0"></i> Ajuda &amp; Suporte</h3>
      <button class="modal-close" onclick="closeModal('modal-central-ajuda')" title="Fechar"><i class="fa-solid fa-xmark"></i></button>
    </div>
    <div class="modal-body" style="padding-top:8px">
      <div id="caj-abas" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px;margin-bottom:12px"></div>
      <div id="caj-conteudo"></div>
    </div>
  </div>`;
  document.body.appendChild(el);
}
function _cajAbas(){
  const abas = [['ia', '🤖 Tira-dúvidas'], ['suporte', '📨 Falar com o suporte'], ['faq', '📘 Central de Ajuda']];
  if (_cajEhSuporte) abas.push(['recebidos', '🎧 Chamados recebidos']);
  const box = document.getElementById('caj-abas'); if (!box) return;
  box.innerHTML = abas.map(([v, l]) => `<button type="button" class="btn ${_cajAba === v ? 'btn-primary' : 'btn-outline'}" style="width:100%;min-height:40px" onclick="_cajIr('${v}')">${l}</button>`).join('');
}
function _cajIr(aba){
  _cajAba = aba; _cajAbas();
  if (aba === 'ia') _cajRenderIA();
  else if (aba === 'faq') _cajRenderFaq('');
  else if (aba === 'suporte') _cajRenderMeus();
  else if (aba === 'recebidos') _cajRenderRecebidos('pendentes');
}
async function abrirCentralAjuda(aba){
  if (!Auth || !Auth.currentUser) { toast('Faça login primeiro.', 'info'); return; }
  _cajMontar();
  document.getElementById('modal-central-ajuda').classList.remove('hidden');
  _cajIr(aba || _cajAba || 'ia');
  _cajChecarNaoLidos();
}

// ---- 🤖 Tira-dúvidas ----
function _cajRenderIA(){
  const c = document.getElementById('caj-conteudo'); if (!c) return;
  const msgs = _cajChat.length ? _cajChat.map(m => m.role === 'user'
      ? `<div style="align-self:flex-end;max-width:85%;background:#1565C0;color:#fff;padding:9px 12px;border-radius:12px 12px 2px 12px;white-space:pre-wrap;font-size:13px">${_cajE(m.content)}</div>`
      : `<div style="align-self:flex-start;max-width:90%;background:#F1F5F9;color:#1e293b;padding:9px 12px;border-radius:12px 12px 12px 2px;white-space:pre-wrap;font-size:13px;line-height:1.5">${_cajE(m.content)}</div>`).join('')
    : `<div style="color:#64748b;font-size:13px;line-height:1.6">Pergunte como fazer qualquer coisa no Kronos — por exemplo <i>"como pago o salário de um mês que já passou?"</i> ou <i>"por que a hora extra não entrou na folha?"</i>.<br>Para entender um número que está na tela, use o botão <b>📷 Explicar a tela</b>: a IA olha o print.</div>`;
  c.innerHTML = `
    <div id="caj-chat" style="display:flex;flex-direction:column;gap:8px;min-height:180px;max-height:46vh;overflow:auto;border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px">${msgs}</div>
    <div class="form-group" style="margin-bottom:8px"><textarea id="caj-pergunta" rows="2" placeholder="Escreva sua dúvida..." onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();_cajPerguntar(document.getElementById('caj-enviar'))}"></textarea></div>
    <p id="caj-ia-msg" class="form-msg" hidden></p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px">
      <button class="btn btn-primary" id="caj-enviar" style="min-height:40px" onclick="_cajPerguntar(this)"><i class="fa-solid fa-paper-plane"></i> Perguntar</button>
      <button class="btn btn-outline" style="min-height:40px" onclick="closeModal('modal-central-ajuda');abrirAjudaIA()"><i class="fa-solid fa-camera"></i> Explicar a tela</button>
      <button class="btn btn-outline" style="min-height:40px" onclick="_cajNovoChamado(true)" ${_cajChat.length ? '' : 'disabled'} title="Leva esta conversa para um chamado"><i class="fa-solid fa-headset"></i> Não resolveu? Chamar suporte</button>
    </div>`;
  const ch = document.getElementById('caj-chat'); if (ch) ch.scrollTop = ch.scrollHeight;
  setTimeout(() => { const t = document.getElementById('caj-pergunta'); if (t) t.focus(); }, 50);
}
async function _cajPerguntar(btn){
  const t = document.getElementById('caj-pergunta');
  const perg = (t && t.value || '').trim(); if (!perg) { if (t) t.focus(); return; }
  await drgSubmit(btn, async () => {
    _cajChat.push({ role:'user', content:perg });
    const manual = KRONOS_FAQ.map(f => `- ${f.titulo}: ${f.corpo}`).join('\n') + (await _cajManualTexto());
    const hist = _cajChat.slice(-10).map(m => (m.role === 'user' ? 'GESTOR: ' : 'VOCÊ: ') + m.content).join('\n');
    const prompt = `${AJUDA_IA_CEREBRO}\n\nATENÇÃO: nesta conversa NÃO há imagem da tela — responda pelo texto. Responda pelo que o Kronos FAZ (manual abaixo e as regras acima); se não souber ou o recurso não existir, diga isso claramente e sugira o botão "Não resolveu? Chamar suporte". Nunca invente botão, tela ou recurso.\n\nMANUAL DO KRONOS:\n${manual}\n\nCONVERSA ATÉ AGORA:\n${hist}\n\nResponda à última mensagem do GESTOR.`;
    try {
      const r = await _ajudaChamarIA(prompt, 'image/png', _AJUDA_PIXEL);
      try { _registrarUsoIA('ajuda-chat-' + r.provider, r.data); } catch (_) {}
      _cajChat.push({ role:'assistant', content:String(r.text || '').trim() || 'Não consegui responder agora. Tente reformular ou chame o suporte.' });
    } catch (e) {
      _cajChat.push({ role:'assistant', content:'Não consegui responder agora (' + (e.message || 'erro') + '). Tente de novo ou chame o suporte.' });
    }
    _cajRenderIA();
  }, {}).catch(() => {});
}

// 📖 O manual completo (manual.html) também vai para a IA — texto puro, lido uma vez por sessão. #manual-gestor
let _cajManualCache = null;
async function _cajManualTexto(){
  if (_cajManualCache !== null) return _cajManualCache;
  try {
    const r = await fetch('manual.html', { cache:'no-cache' });
    const d = new DOMParser().parseFromString(await r.text(), 'text/html');
    d.querySelectorAll('script,style,nav,header').forEach(x => x.remove());
    _cajManualCache = '\n\nMANUAL DO GESTOR (manual.html):\n' + d.body.textContent.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 24000);
  } catch (_) { _cajManualCache = ''; }
  return _cajManualCache;
}

// ---- 📘 Central de Ajuda ----
function _cajRenderFaq(busca){
  const c = document.getElementById('caj-conteudo'); if (!c) return;
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const q = norm(busca);
  const itens = KRONOS_FAQ.filter(f => !q || norm(f.titulo + ' ' + f.corpo + ' ' + f.cat).includes(q));
  const cats = [...new Set(itens.map(f => f.cat))];
  c.innerHTML = `
    <a class="btn btn-primary" href="manual.html" target="_blank" rel="noopener" style="display:flex;align-items:center;justify-content:center;gap:8px;min-height:42px;margin-bottom:10px;text-decoration:none"><i class="fa-solid fa-book-open"></i> Abrir o Manual do Gestor completo</a>
    <div class="form-group"><input type="text" id="caj-busca" placeholder="Buscar no manual (ex.: férias, hora extra, Pix)" value="${_cajE(busca)}" oninput="_cajRenderFaqBusca(this.value)"></div>
    <div style="max-height:52vh;overflow:auto">
      ${cats.map(cat => `<div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#1565C0;margin:12px 0 6px">${_cajE(cat)}</div>` +
        itens.filter(f => f.cat === cat).map(f => `<details style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:6px"><summary style="cursor:pointer;font-weight:600;font-size:13px">${_cajE(f.titulo)}</summary><div style="font-size:13px;line-height:1.6;color:#334155;margin-top:8px">${_cajE(f.corpo)}</div></details>`).join('')).join('')
      || '<p style="color:#64748b;font-size:13px">Nada encontrado. Pergunte no Tira-dúvidas ou abra um chamado.</p>'}
    </div>`;
}
let _cajBuscaT = null;
function _cajRenderFaqBusca(v){
  clearTimeout(_cajBuscaT);
  _cajBuscaT = setTimeout(() => { _cajRenderFaq(v); const i = document.getElementById('caj-busca'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 200);
}

// ---- 📨 Falar com o suporte (os MEUS chamados) ----
async function _cajRenderMeus(){
  const c = document.getElementById('caj-conteudo'); if (!c) return;
  c.innerHTML = '<p style="color:#64748b;font-size:13px"><i class="fa-solid fa-spinner fa-spin"></i> Carregando seus chamados...</p>';
  try {
    const r = await _cajReq('meus');
    if (r.ehSuporte !== undefined && r.ehSuporte !== _cajEhSuporte) { _cajEhSuporte = !!r.ehSuporte; _cajAbas(); }
    const lista = r.chamados || [];
    c.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-bottom:10px">
        <button class="btn btn-primary" style="min-height:40px" onclick="_cajNovoChamado(false)"><i class="fa-solid fa-plus"></i> Novo chamado</button>
      </div>
      ${lista.length ? _cajLista(lista, false) : '<p style="color:#64748b;font-size:13px">Você ainda não abriu chamados. Dúvida rápida? O Tira-dúvidas responde na hora.</p>'}`;
  } catch (e) {
    c.innerHTML = `<p style="color:#c62828;font-size:14px;font-weight:600"><i class="fa-solid fa-triangle-exclamation"></i> ${_cajE(e.message)}</p>`;
  }
}
function _cajLista(lista, ladoSuporte){
  return `<div style="display:flex;flex-direction:column;gap:6px;max-height:50vh;overflow:auto">` + lista.map(x => {
    const st = _CAJ_STATUS[x.status] || _CAJ_STATUS.aberto;
    return `<button type="button" onclick="_cajVer('${_cajE(x.id)}', ${ladoSuporte})" style="text-align:left;border:1px solid ${x.naoLido ? '#1565C0' : 'var(--border)'};background:${x.naoLido ? '#F5F9FF' : '#fff'};border-radius:10px;padding:10px 12px;cursor:pointer;display:flex;gap:10px;align-items:center">
      <div style="flex:1;min-width:0">
        <div style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${x.naoLido ? '🔵 ' : ''}${_cajE(x.assunto)}</div>
        <div style="font-size:11px;color:#64748b">${ladoSuporte ? _cajE((x.empresa || 'Empresa') + ' · ' + (x.autorNome || '')) + ' · ' : ''}${_CAJ_TIPOS[x.tipo] || x.tipo} · ${_cajData(x.atualizadoEm)} · ${x.total} msg</div>
      </div>
      <span style="font-size:11px;font-weight:700;color:${st[1]};background:${st[2]};padding:3px 9px;border-radius:999px;white-space:nowrap">${st[0]}</span>
    </button>`; }).join('') + `</div>`;
}
function _cajNovoChamado(daConversa){
  _cajAba = 'suporte'; _cajAbas();
  const c = document.getElementById('caj-conteudo'); if (!c) return;
  const conversa = daConversa && _cajChat.length
    ? 'Conversa com o Tira-dúvidas:\n' + _cajChat.map(m => (m.role === 'user' ? 'Eu: ' : 'IA: ') + m.content).join('\n') + '\n\nO que ainda preciso: '
    : '';
  const assunto = daConversa && _cajChat.length ? (_cajChat.find(m => m.role === 'user') || {}).content || '' : '';
  c.innerHTML = `
    <div class="form-group"><label>Tipo</label>
      <select id="caj-tipo">${Object.entries(_CAJ_TIPOS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
    <div class="form-group"><label>Assunto <span class="required">*</span></label>
      <input type="text" id="caj-assunto" maxlength="140" value="${_cajE(String(assunto).slice(0, 140))}" placeholder="Resumo em uma linha"></div>
    <div class="form-group"><label>Mensagem <span class="required">*</span></label>
      <textarea id="caj-mensagem" rows="6" placeholder="Conte o que aconteceu, em qual tela e o que você esperava.">${_cajE(conversa)}</textarea></div>
    <p id="caj-novo-msg" class="form-msg" hidden></p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px">
      <button class="btn btn-outline" style="min-height:40px" onclick="_cajRenderMeus()">Voltar</button>
      <button class="btn btn-primary" style="min-height:40px" onclick="_cajEnviarChamado(this)"><i class="fa-solid fa-paper-plane"></i> Enviar chamado</button>
    </div>`;
}
function _cajEmpresa(){ try { return (State.empresa && (State.empresa.nomeEmpresa || State.empresa.razaoSocial)) || ''; } catch (_) { return ''; } }
function _cajAutor(){ const u = Auth.currentUser || {}; return u.nome || u.username || ''; }
async function _cajEnviarChamado(btn){
  const assunto = (document.getElementById('caj-assunto').value || '').trim();
  const mensagem = (document.getElementById('caj-mensagem').value || '').trim();
  if (!assunto || !mensagem) { drgMsg('caj-novo-msg', 'erro', 'Preencha o assunto e a mensagem.'); return; }
  await drgSubmit(btn, async () => {
    const r = await _cajReq('abrir', { tipo:document.getElementById('caj-tipo').value, assunto, mensagem,
      empresa:_cajEmpresa(), autorNome:_cajAutor(), tela:(document.getElementById('topbar-title') || {}).textContent || '' });
    if (!r.ok) throw new Error(r.erro || 'Não foi possível abrir o chamado.');
    _cajChat = [];
    setTimeout(() => _cajRenderMeus(), 1500);
    return 'Chamado enviado à DR Systems. A resposta aparece aqui e o ❓ fica marcado quando chegar.';
  }, { msg:'caj-novo-msg', texto:'⏳ Enviando... aguarde' }).catch(() => {});
}
async function _cajVer(id, ladoSuporte){
  const c = document.getElementById('caj-conteudo'); if (!c) return;
  c.innerHTML = '<p style="color:#64748b;font-size:13px"><i class="fa-solid fa-spinner fa-spin"></i> Abrindo...</p>';
  try {
    const r = await _cajReq('ver', { id });
    if (!r.ok) throw new Error(r.erro || 'Chamado não encontrado.');
    const ch = r.chamado, st = _CAJ_STATUS[ch.status] || _CAJ_STATUS.aberto;
    const souSuporte = !!r.comoSuporte;
    const bolhas = (ch.mensagens || []).map(m => {
      const minha = souSuporte ? m.de === 'suporte' : m.de === 'cliente';
      return `<div style="align-self:${minha ? 'flex-end' : 'flex-start'};max-width:85%;background:${minha ? '#1565C0' : '#F1F5F9'};color:${minha ? '#fff' : '#1e293b'};padding:9px 12px;border-radius:12px;font-size:13px;line-height:1.5">
        <div style="font-size:10px;opacity:.75;margin-bottom:3px">${m.de === 'suporte' ? '🎧 Suporte DR Systems' : _cajE(m.autor || 'Cliente')} · ${_cajData(m.em)}</div>
        <div style="white-space:pre-wrap">${_cajE(m.texto)}</div></div>`; }).join('');
    const acoesSup = souSuporte ? `
        <button class="btn btn-outline" style="min-height:40px" onclick="_cajStatus(this,'${_cajE(ch.id)}','${ch.status === 'resolvido' ? 'aberto' : 'resolvido'}')">${ch.status === 'resolvido' ? '↺ Reabrir' : '✓ Marcar resolvido'}</button>` : '';
    c.innerHTML = `
      <div style="display:flex;gap:10px;align-items:flex-start;margin-bottom:8px">
        <div style="flex:1;min-width:0"><div style="font-weight:700;font-size:14px">${_cajE(ch.assunto)}</div>
          <div style="font-size:11px;color:#64748b">${souSuporte ? _cajE((ch.empresa || 'Empresa') + ' · ' + (ch.autorNome || '')) + ' · ' : ''}${_CAJ_TIPOS[ch.tipo] || ch.tipo}${ch.tela ? ' · tela: ' + _cajE(ch.tela) : ''}</div></div>
        <span style="font-size:11px;font-weight:700;color:${st[1]};background:${st[2]};padding:3px 9px;border-radius:999px;white-space:nowrap">${st[0]}</span>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:40vh;overflow:auto;border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px" id="caj-thread">${bolhas}</div>
      <div class="form-group" style="margin-bottom:8px"><textarea id="caj-resposta" rows="3" placeholder="${souSuporte ? 'Responder ao cliente...' : 'Escreva para o suporte...'}"></textarea></div>
      <p id="caj-resp-msg" class="form-msg" hidden></p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px">
        <button class="btn btn-outline" style="min-height:40px" onclick="${souSuporte ? "_cajRenderRecebidos('pendentes')" : '_cajRenderMeus()'}">Voltar</button>
        ${acoesSup}
        <button class="btn btn-primary" style="min-height:40px" onclick="_cajResponder(this,'${_cajE(ch.id)}',${ladoSuporte})"><i class="fa-solid fa-paper-plane"></i> Enviar</button>
      </div>`;
    const th = document.getElementById('caj-thread'); if (th) th.scrollTop = th.scrollHeight;
    _cajChecarNaoLidos();
  } catch (e) {
    c.innerHTML = `<p style="color:#c62828;font-size:14px;font-weight:600"><i class="fa-solid fa-triangle-exclamation"></i> ${_cajE(e.message)}</p>`;
  }
}
async function _cajResponder(btn, id, ladoSuporte){
  const texto = (document.getElementById('caj-resposta').value || '').trim();
  if (!texto) { drgMsg('caj-resp-msg', 'erro', 'Escreva a mensagem.'); return; }
  await drgSubmit(btn, async () => {
    const r = await _cajReq('mensagem', { id, texto, autorNome:_cajAutor() });
    if (!r.ok) throw new Error(r.erro || 'Não foi possível enviar.');
    setTimeout(() => _cajVer(id, ladoSuporte), 900);
    return 'Mensagem enviada.';
  }, { msg:'caj-resp-msg', texto:'⏳ Enviando... aguarde' }).catch(() => {});
}
async function _cajStatus(btn, id, status){
  await drgSubmit(btn, async () => {
    const r = await _cajReq('status', { id, status });
    if (!r.ok) throw new Error(r.erro || 'Não foi possível mudar a situação.');
    setTimeout(() => _cajVer(id, true), 700);
    return status === 'resolvido' ? 'Chamado resolvido.' : 'Chamado reaberto.';
  }, { msg:'caj-resp-msg' }).catch(() => {});
}

// ---- 🎧 Chamados recebidos (só o master da raiz) ----
async function _cajRenderRecebidos(filtro){
  const c = document.getElementById('caj-conteudo'); if (!c) return;
  c.innerHTML = '<p style="color:#64748b;font-size:13px"><i class="fa-solid fa-spinner fa-spin"></i> Carregando a fila...</p>';
  try {
    const [r, cfg] = await Promise.all([_cajReq('todos'), DB.getDoc('configuracoes', 'suporte').catch(() => null)]);
    if (!r.ok) throw new Error(r.erro || 'Fila indisponível.');
    const todos = r.chamados || [];
    const lista = filtro === 'todos' ? todos : todos.filter(x => x.status !== 'resolvido');
    const btnF = (v, l) => `<button class="btn ${filtro === v ? 'btn-primary' : 'btn-outline'}" style="min-height:38px" onclick="_cajRenderRecebidos('${v}')">${l}</button>`;
    c.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:10px">
        ${btnF('pendentes', 'Pendentes (' + todos.filter(x => x.status !== 'resolvido').length + ')')}${btnF('todos', 'Todos (' + todos.length + ')')}
      </div>
      ${lista.length ? _cajLista(lista, true) : '<p style="color:#64748b;font-size:13px">Nenhum chamado ' + (filtro === 'todos' ? '' : 'pendente') + '.</p>'}
      <details style="margin-top:14px;border:1px solid var(--border);border-radius:8px;padding:10px 12px">
        <summary style="cursor:pointer;font-weight:600;font-size:13px">⚙️ E-mail que recebe o aviso de chamado novo</summary>
        <div class="form-group" style="margin-top:8px"><input type="email" id="caj-cfg-email" value="${_cajE((cfg && cfg.email) || '')}" placeholder="suporte@seudominio.com.br"></div>
        <p id="caj-cfg-msg" class="form-msg" hidden></p>
        <button class="btn btn-primary" style="min-height:38px" onclick="_cajSalvarEmail(this)">Salvar e-mail</button>
        <div style="font-size:11px;color:#64748b;margin-top:6px">Sem e-mail o chamado chega só aqui (o ❓ fica marcado).</div>
      </details>`;
  } catch (e) {
    c.innerHTML = `<p style="color:#c62828;font-size:14px;font-weight:600"><i class="fa-solid fa-triangle-exclamation"></i> ${_cajE(e.message)}</p>`;
  }
}
async function _cajSalvarEmail(btn){
  const email = (document.getElementById('caj-cfg-email').value || '').trim();
  await drgSubmit(btn, async () => {
    const r = await _aprovacaoReq('/suporte/config', { email });
    if (!r.ok) throw new Error(r.erro || 'Não foi possível salvar.');
    return email ? 'Avisos de chamado novo irão para ' + email + '.' : 'Aviso por e-mail desligado.';
  }, { msg:'caj-cfg-msg' }).catch(() => {});
}

// ---- badge no ❓: respostas novas (cliente) ou chamados novos (suporte) ----
async function _cajChecarNaoLidos(){
  try {
    if (!Auth || !Auth.currentUser || _cajCanal === false) return;
    if (typeof firebase === 'undefined' || !firebase.auth || !firebase.auth().currentUser) return;
    const r = await _cajReq('meus');
    _cajEhSuporte = !!r.ehSuporte;
    let n = (r.chamados || []).filter(x => x.naoLido).length;
    if (_cajEhSuporte) {
      const t = await _cajReq('todos');
      n += (t.chamados || []).filter(x => x.naoLido).length;
    }
    _cajNaoLidos = n;
    const b = document.getElementById('caj-badge');
    if (b) { b.textContent = n > 9 ? '9+' : String(n); b.style.display = n ? 'inline-flex' : 'none'; }
  } catch (_) { /* silencioso: o badge é conveniência */ }
}
setTimeout(_cajChecarNaoLidos, 10000);
setInterval(_cajChecarNaoLidos, 5 * 60 * 1000);
