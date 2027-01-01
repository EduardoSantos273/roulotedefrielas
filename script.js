'use strict';

/* =====================================================================
   PRODUTOS DE ORIGEM  (os preços estão em cêntimos: 350 = 3,50€)
   No dia a dia muda-os no separador "Produtos" da app, não aqui.
   ===================================================================== */
const DEFAULT_MENU = {
    types: [
        { id: 'b', letter: 'B', name: 'Bifana', cents: 300, versions: true },
        { id: 'h', letter: 'H', name: 'Hambúrguer', cents: 300, versions: true },
        { id: 'e', letter: 'E', name: 'Entremeada', cents: 350, versions: true },
        { id: 'c', letter: 'C', name: 'Cachorro', cents: 300, versions: true },
        { id: 'v', letter: 'V', name: 'Vegetariana', cents: 200, versions: false }
    ],
    comps: [
        { id: 'queijo', name: 'Queijo', cents: 50 },
        { id: 'bacon', name: 'Bacon', cents: 50 },
        { id: 'ovo', name: 'Ovo', cents: 50 }
    ],
    others: [
        { id: 'latas', name: 'Latas', cents: 160 },
        { id: 'garrafas', name: 'Garrafas', cents: 150 },
        { id: 'mini', name: 'Mini', cents: 120 },
        { id: 'agua', name: 'Água', cents: 110 },
        { id: 'cafe', name: 'Café', cents: 50 }
    ]
};

// O preço de cada versão = preço da sandes simples + complementos
const VERSIONS = [
    { name: 'Simples', comps: [] },
    { name: 'Queijo', comps: ['queijo'] },
    { name: 'Queijo e Bacon', comps: ['queijo', 'bacon'] },
    { name: 'Especial', comps: ['queijo', 'bacon', 'ovo'] }
];
const FIXED_COMPS = ['queijo', 'bacon', 'ovo'];
const NOTE_TAGS = ['Sem cebola', 'Sem molho', 'Bem passado', 'Para levar'];
const COLORS = ['#a8431f', '#7a2e3a', '#8a5a00', '#1f5f8b', '#2f6b2f', '#5b3f8c', '#3d5558'];
const STORE_KEY = 'roulote-v2';

/* ---------- Utilitários ---------- */
const $ = id => document.getElementById(id);
const copy = x => JSON.parse(JSON.stringify(x));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const euro = c => (c / 100).toFixed(2).replace('.', ',') + '€';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = items => items.reduce((t, i) => t + i.cents * i.qty, 0);
const count = items => items.reduce((t, i) => t + i.qty, 0);

function parsePrice(text) {
    const clean = text.replace('€', '').trim().replace(',', '.');
    return /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(parseFloat(clean) * 100) : null;
}

/* ---------- Estado e gravação ---------- */
const newDraft = () => ({ uid: uid(), name: '', items: [], editingId: null });
const freshState = () => ({ menu: copy(DEFAULT_MENU), orders: [], next: 1, draft: newDraft() });

let state = load();
let history = [];            // para o botão Retroceder
let screen = 'main';
let filter = 'unpaid';
let activeType = null;
let custom = null;           // janela Personalizar
let pay = null;              // janela Receber
let split = null;            // ecrã Dividir conta
let saveFailed = false;

function load() {
    try {
        const s = JSON.parse(localStorage.getItem(STORE_KEY));
        if (s && s.menu && Array.isArray(s.orders) && s.draft) return s;
    } catch (e) { /* começa de novo */ }
    return freshState();
}

function save() {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(state));
        saveFailed = false;
    } catch (e) {
        if (!saveFailed) toast('Atenção: o tablet não está a guardar os pedidos');
        saveFailed = true;
    }
}

// Todas as alterações passam por aqui: guarda o "antes" para poder retroceder
function change(label, fn) {
    history.push({ label, before: JSON.stringify(state) });
    if (history.length > 60) history.shift();
    fn();
    save();
    render();
}

function undo() {
    // Ao dividir a conta, primeiro desfaz a última passagem de um lado para o outro
    if (screen === 'split' && split && split.log.length) {
        split.sel = JSON.parse(split.log.pop());
        split.given = 0;
        return render();
    }
    const last = history.pop();
    if (!last) return;
    const { uid: draftUid, name } = state.draft;
    state = JSON.parse(last.before);
    if (state.draft.uid === draftUid) state.draft.name = name; // não perde o nome já escrito
    if (split) {
        if (findOrder(split.id)) split = newSplit(split.id);
        else { split = null; screen = 'main'; }
    }
    $('clientName').value = state.draft.name;
    save();
    render();
    toast('Desfeito: ' + last.label);
}

/* ---------- Contas dos pedidos ---------- */
const findOrder = id => state.orders.find(o => o.id === id);
const paidQty = (order, key) => order.payments.reduce((t, p) => t + p.items.filter(i => i.key === key).reduce((n, i) => n + i.qty, 0), 0);
const remaining = order => order.items.map(i => ({ ...i, qty: i.qty - paidQty(order, i.key) })).filter(i => i.qty > 0);
const isPaid = order => remaining(order).length === 0;

function addTo(items, line, qty = 1) {
    const same = items.find(i => i.key === line.key);
    if (same) same.qty += qty;
    else items.push({ ...copy(line), qty });
}

function takeFrom(items, key, qty = 1) {
    const index = items.findIndex(i => i.key === key);
    if (index < 0) return;
    items[index].qty -= qty;
    if (items[index].qty <= 0) items.splice(index, 1);
}

/* ---------- Produtos -> linha do pedido ---------- */
const colorOf = type => COLORS[Math.max(0, state.menu.types.indexOf(type)) % COLORS.length];
const currentType = () => state.menu.types.find(t => t.id === activeType) || state.menu.types[0];
const toCounts = ids => ids.reduce((o, id) => ({ ...o, [id]: 1 }), {});

function listText(parts) {
    return parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' e ' + parts[parts.length - 1];
}

// Dá o nome certo sozinho: queijo + bacon + ovo = "Especial"
function sandwichName(type, comps) {
    const describe = counts => listText(state.menu.comps.filter(c => counts[c.id] > 0).map(c => (counts[c.id] > 1 ? counts[c.id] + '× ' : '') + c.name));
    const used = Object.keys(comps).filter(id => comps[id] > 0);
    if (type.versions) {
        const exact = VERSIONS.find(v => v.comps.length === used.length && v.comps.every(id => comps[id] === 1));
        if (exact) return type.name + ' ' + exact.name;
        if (FIXED_COMPS.every(id => comps[id] > 0)) {
            const extra = { ...comps };
            FIXED_COMPS.forEach(id => extra[id]--);
            return type.name + ' Especial + ' + describe(extra);
        }
    }
    return used.length ? type.name + ' com ' + describe(comps) : type.name;
}

function sandwichLine(type, comps, note = '') {
    const clean = {};
    let cents = type.cents;
    state.menu.comps.forEach(c => {
        if (comps[c.id] > 0) { clean[c.id] = comps[c.id]; cents += c.cents * comps[c.id]; }
    });
    const name = sandwichName(type, clean);
    return { key: [type.id, name, cents, note].join('|'), typeId: type.id, comps: clean, name, note, cents };
}

const otherLine = p => ({ key: [p.id, p.name, p.cents].join('|'), name: p.name, note: '', cents: p.cents });

function addLine(line) {
    change(line.name, () => addTo(state.draft.items, line));
}

/* ---------- Guardar / editar pedidos ---------- */
function storeDraft() {
    const d = state.draft;
    let order = d.editingId && findOrder(d.editingId);
    if (order) {
        // o que já foi pago nunca desaparece do pedido
        const items = copy(d.items);
        order.items.forEach(i => {
            const missing = paidQty(order, i.key) - ((items.find(x => x.key === i.key) || {}).qty || 0);
            if (missing > 0) addTo(items, i, missing);
        });
        order.items = items;
        order.name = d.name.trim() || order.name;
    } else {
        const num = state.next++;
        order = { id: uid(), num, name: d.name.trim() || 'Cliente ' + num, items: copy(d.items), payments: [], at: Date.now() };
        state.orders.push(order);
    }
    state.draft = newDraft();
    $('clientName').value = '';
    return order;
}

function payRest(order) {
    const items = remaining(order);
    if (items.length) order.payments.push({ id: uid(), items, cents: sum(items) });
}

function editOrder(id) {
    change('editar pedido', () => {
        if (state.draft.items.length && state.draft.editingId !== id) {
            storeDraft();
            toast('O pedido que estava aberto foi guardado');
        }
        const order = findOrder(id);
        state.draft = { uid: uid(), name: order.name, items: copy(order.items), editingId: id };
        $('clientName').value = order.name;
        screen = 'main';
    });
}

/* ---------- Dividir conta ---------- */
const newSplit = id => ({ id, sel: {}, log: [], given: 0 });

function splitParts() {
    const order = findOrder(split.id);
    const rest = remaining(order);
    return {
        order,
        left: rest.map(i => ({ ...i, qty: i.qty - (split.sel[i.key] || 0) })).filter(i => i.qty > 0),
        right: rest.map(i => ({ ...i, qty: split.sel[i.key] || 0 })).filter(i => i.qty > 0)
    };
}

function moveSplit(fn) {
    split.log.push(JSON.stringify(split.sel));
    fn(split.sel);
    split.given = 0;
    render();
}

/* ---------- Desenhar os ecrãs ---------- */
function render() {
    ['main', 'orders', 'split', 'menu'].forEach(s => { $(s).hidden = s !== screen; });
    document.querySelectorAll('.tabs button').forEach(b => {
        b.classList.toggle('on', b.dataset.screen === screen || (screen === 'split' && b.dataset.screen === 'orders'));
    });
    $('badge').textContent = state.orders.filter(o => !isPaid(o)).length || '';
    $('undoButton').disabled = !history.length && !(screen === 'split' && split && split.log.length);
    ({ main: renderMain, orders: renderOrders, split: renderSplit, menu: renderMenu })[screen]();
    renderSheet();
}

function noteHtml(i) { return i.note ? `<small>${esc(i.note)}</small>` : ''; }

function renderMain() {
    const type = currentType();
    $('main').style.setProperty('--type', type ? colorOf(type) : COLORS[0]);

    $('types').innerHTML = state.menu.types.map(t =>
        `<button data-act="type" data-id="${t.id}" class="${t === type ? 'on' : ''}" aria-pressed="${t === type}" style="--type:${colorOf(t)}"><b>${esc(t.letter)}</b>${esc(t.name)}</button>`).join('');

    $('versions').hidden = !type;
    if (type) {
        const versions = type.versions ? VERSIONS : [{ name: type.name, comps: [] }];
        $('versions').innerHTML = versions.map((v, n) =>
            `<button data-act="version" data-n="${n}" ${type.versions ? '' : 'style="grid-column:1/-1"'}>${esc(v.name)}<span>${euro(sandwichLine(type, toCounts(v.comps)).cents)}</span></button>`).join('') +
            `<button class="wide" data-act="custom">✎ Personalizar <span>só bacon, só ovo, extras, notas</span></button>`;
    }

    $('others').innerHTML = state.menu.others.map(p =>
        `<button data-act="other" data-id="${p.id}">${esc(p.name)}<span>${euro(p.cents)}</span></button>`).join('');

    const d = state.draft;
    const order = d.editingId && findOrder(d.editingId);
    $('editBanner').hidden = !order;
    if (order) $('editBanner').textContent = `A editar: #${order.num} ${order.name}`;

    $('orderList').innerHTML = d.items.map((i, n) => `
        <li>
            <button class="what" ${i.typeId ? `data-act="editLine" data-n="${n}"` : 'disabled style="opacity:1"'}>${esc(i.name)}<small>${euro(i.cents * i.qty)}${i.typeId ? ' · tocar para alterar' : ''}</small>${noteHtml(i)}</button>
            <button class="step" data-act="minus" data-n="${n}" aria-label="Tirar um">−</button>
            <span class="qty">${i.qty}</span>
            <button class="step" data-act="plus" data-n="${n}" aria-label="Juntar um">+</button>
        </li>`).join('') || '<li class="empty">Escolhe a sandes à esquerda. Cada toque junta uma ao pedido.</li>';

    const already = order ? order.payments.reduce((t, p) => t + p.cents, 0) : 0;
    const none = d.items.length ? '' : 'disabled';
    $('ticketFoot').innerHTML = `
        <div class="total"><span>${already ? 'Falta pagar' : 'Total'}</span><b>${euro(Math.max(0, sum(d.items) - already))}</b></div>
        <div class="row">
            <button class="green" data-act="payDraft" ${none}>Receber</button>
            <button class="amber" data-act="splitDraft" ${none}>Dividir conta</button>
        </div>
        <div class="row">
            <button class="dark" data-act="saveDraft" ${none}>${order ? 'Confirmar' : 'Guardar, paga depois'}</button>
            <button class="soft" data-act="clearDraft" ${d.items.length || order ? '' : 'disabled'} style="flex:.6">${order ? 'Cancelar' : 'Apagar'}</button>
        </div>`;
}

function when(at) {
    const d = new Date(at);
    const time = d.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' }) + ' ' + time;
}

function renderOrders() {
    const unpaid = state.orders.filter(o => !isPaid(o));
    const paid = state.orders.filter(isPaid);
    const list = { unpaid, paid, all: state.orders }[filter];
    const tab = (id, text) => `<button data-act="filter" data-id="${id}" class="${filter === id ? 'on' : ''}">${text}</button>`;

    $('orders').innerHTML = `
        <div class="bar">
            ${tab('unpaid', `Por pagar (${unpaid.length})`)}${tab('paid', `Pagos (${paid.length})`)}${tab('all', 'Todos')}
            <button class="push danger" data-act="clearPaid" ${paid.length ? '' : 'disabled'}>Limpar pagos</button>
        </div>
        ${list.length ? '' : `<p class="empty">${filter === 'unpaid' ? 'Está tudo pago.' : 'Ainda não há pedidos aqui.'}</p>`}
        <div class="cards">${list.map(o => {
            const rest = sum(remaining(o));
            const done = isPaid(o);
            const part = !done && o.payments.length > 0;
            return `
            <article class="card ${done ? 'paid' : part ? 'part' : ''}">
                <header><span>#${o.num} ${esc(o.name)}</span><span>${done ? 'PAGO' : part ? 'FALTA PARTE' : 'NÃO PAGO'}</span></header>
                <div class="body">
                    <div class="meta">${when(o.at)}</div>
                    <ul class="oitems">${o.items.map(i => `<li><b>${i.qty}×</b> ${esc(i.name)}${noteHtml(i)}</li>`).join('')}</ul>
                    <div class="total"><span>${part ? `Falta (de ${euro(sum(o.items))})` : 'Total'}</span><b>${euro(part ? rest : sum(o.items))}</b></div>
                    ${done
                        ? `<button class="soft" data-act="unpay" data-id="${o.id}">Marcar não pago</button>`
                        : `<div class="row"><button class="green" data-act="payOrder" data-id="${o.id}">Receber</button><button class="amber" data-act="splitOrder" data-id="${o.id}">Dividir</button></div>`}
                    <div class="row"><button class="soft" data-act="edit" data-id="${o.id}">Editar</button><button class="danger" data-act="remove" data-id="${o.id}">Excluir</button></div>
                </div>
            </article>`;
        }).join('')}</div>`;
}

function changeHtml(total, given) {
    const diff = given - total;
    return `
        <div class="money">${[50, 100, 200, 500, 1000, 2000, 5000].map(c => `<button data-act="money" data-c="${c}">${c < 100 ? '0,50' : c / 100}€</button>`).join('')}<button data-act="money" data-c="0">Limpar</button></div>
        <div class="change"><span>${given ? 'Entregou ' + euro(given) : 'Toca no dinheiro que o cliente deu'}</span>${given ? `<b class="${diff < 0 ? 'miss' : ''}">${diff < 0 ? 'Falta ' + euro(-diff) : 'Troco ' + euro(diff)}</b>` : ''}</div>`;
}

function renderSplit() {
    const { order, left, right } = splitParts();
    const person = order.payments.length + 1;
    const rows = (items, act) => items.map(i =>
        `<button data-act="${act}" data-key="${esc(i.key)}"><b class="n">${i.qty}×</b><span>${esc(i.name)}${i.note ? `<small> (${esc(i.note)})</small>` : ''}</span>${euro(i.cents)}</button>`).join('');

    const head = `
        <div class="split-head">
            <button data-act="go" data-screen="orders">← Voltar</button>
            <h1>#${order.num} ${esc(order.name)}</h1>
            <div class="chips">${order.payments.map((p, n) => `<button data-act="unpayOne" data-id="${p.id}" aria-label="Anular o pagamento ${n + 1}">✓ Pessoa ${n + 1}: ${euro(p.cents)} ✕</button>`).join('')}</div>
        </div>`;

    if (isPaid(order)) {
        $('split').innerHTML = head + `<div class="done"><h1>Conta toda paga</h1><p>${euro(sum(order.items))} em ${order.payments.length} ${order.payments.length === 1 ? 'pagamento' : 'pagamentos'}</p><button class="green" data-act="go" data-screen="main">Novo pedido</button></div>`;
        return;
    }

    $('split').innerHTML = head + `
        <div class="cols">
            <section class="col">
                <h2><span>Falta pagar</span><span>${euro(sum(left))}</span></h2>
                <div class="pick">${rows(left, 'toRight') || '<p class="empty">Já passou tudo para esta pessoa.</p>'}</div>
                <button class="soft" data-act="allRight" ${left.length ? '' : 'disabled'}>Passar tudo →</button>
            </section>
            <section class="col person">
                <h2><span>Pessoa ${person}</span><span>${count(right)} ${count(right) === 1 ? 'artigo' : 'artigos'}</span></h2>
                <div class="pick">${rows(right, 'toLeft') || '<p class="empty">Toca à esquerda no que esta pessoa vai pagar.</p>'}</div>
                <div class="total"><span>A pagar</span><b>${euro(sum(right))}</b></div>
                ${right.length ? changeHtml(sum(right), split.given) : ''}
                <button class="green" data-act="payPerson" ${right.length ? '' : 'disabled'}>${left.length ? 'Pagou, próxima pessoa' : 'Pagou, fechar conta'}</button>
            </section>
        </div>`;
}

function renderMenu() {
    const row = (list, p, extra = '', canDelete = true) => `
        <div class="mrow">${extra}
            <input type="text" value="${esc(p.name)}" data-list="${list}" data-id="${p.id}" data-field="name" aria-label="Nome" maxlength="30">
            <input type="text" class="price" inputmode="decimal" value="${euro(p.cents).replace('€', '')}" data-list="${list}" data-id="${p.id}" data-field="cents" aria-label="Preço de ${esc(p.name)}">
            ${list === 'types' ? `<button class="vers ${p.versions ? 'on' : ''}" data-act="toggleVersions" data-id="${p.id}">${p.versions ? 'Com versões' : 'Versão única'}</button>` : ''}
            ${canDelete ? `<button class="del danger" data-act="delProduct" data-list="${list}" data-id="${p.id}" aria-label="Apagar ${esc(p.name)}">✕</button>` : '<span class="del"></span>'}
        </div>`;
    const m = state.menu;
    $('menu').innerHTML = `
        <section class="menu-block"><h2>Sandes</h2><p>Põe o preço da simples. Queijo, Queijo e Bacon e Especial calculam-se sozinhos com os complementos.</p>
            ${m.types.map(t => row('types', t, `<input type="text" class="letter" maxlength="2" value="${esc(t.letter)}" data-list="types" data-id="${t.id}" data-field="letter" aria-label="Letra">`)).join('')}
            <button class="soft" data-act="addProduct" data-list="types">+ Nova sandes</button></section>
        <section class="menu-block"><h2>Complementos</h2><p>Queijo, bacon e ovo fazem parte das versões, por isso não se apagam.</p>
            ${m.comps.map(c => row('comps', c, '', !FIXED_COMPS.includes(c.id))).join('')}
            <button class="soft" data-act="addProduct" data-list="comps">+ Novo complemento</button></section>
        <section class="menu-block"><h2>Bebidas e outros</h2>
            ${m.others.map(p => row('others', p)).join('')}
            <button class="soft" data-act="addProduct" data-list="others">+ Novo produto</button></section>`;
}

function renderSheet() {
    $('overlay').hidden = !custom && !pay;
    if (custom) {
        const type = state.menu.types.find(t => t.id === custom.typeId);
        const line = sandwichLine(type, custom.comps);
        $('sheet').style.setProperty('--type', colorOf(type));
        $('sheet').innerHTML = `
            <h1>${esc(line.name)}</h1>
            ${state.menu.comps.map(c => {
                const n = custom.comps[c.id] || 0;
                return `<div class="comp ${n ? 'on' : ''}"><button class="name" data-act="compPlus" data-id="${c.id}"><span>${n ? n + '× ' : ''}${esc(c.name)}</span><span>+${euro(c.cents)}</span></button><button class="less" data-act="compMinus" data-id="${c.id}" aria-label="Tirar ${esc(c.name)}" ${n ? '' : 'disabled'}>−</button></div>`;
            }).join('')}
            <div class="tags">${NOTE_TAGS.map(t => `<button data-act="tag" data-tag="${t}" class="${custom.tags.includes(t) ? 'on' : ''}">${t}</button>`).join('')}</div>
            <input type="text" id="noteText" placeholder="Outra nota" aria-label="Outra nota" value="${esc(custom.text)}" maxlength="60">
            <div class="row"><button class="soft" data-act="closeSheet" style="flex:.5">Cancelar</button><button class="green" data-act="confirmCustom">${custom.editKey ? 'Alterar' : 'Juntar'} · ${euro(line.cents)}</button></div>`;
    } else if (pay) {
        const total = payTotal();
        $('sheet').innerHTML = `
            <h1>Receber</h1><div class="big">${euro(total)}</div>
            ${changeHtml(total, pay.given)}
            <div class="row"><button class="soft" data-act="closeSheet" style="flex:.5">Cancelar</button><button class="green" data-act="confirmPay">Está pago</button></div>`;
    }
}

function payTotal() {
    if (pay.id) return sum(remaining(findOrder(pay.id)));
    const order = state.draft.editingId && findOrder(state.draft.editingId);
    return Math.max(0, sum(state.draft.items) - (order ? order.payments.reduce((t, p) => t + p.cents, 0) : 0));
}

let toastTimer;
function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2200);
}

/* ---------- O que cada botão faz ---------- */
// Um artigo já pago não pode sair do pedido
function lockedLine(line) {
    const order = state.draft.editingId && findOrder(state.draft.editingId);
    if (order && line.qty <= paidQty(order, line.key)) {
        toast('Este artigo já foi pago');
        return true;
    }
    return false;
}

const actions = {
    undo,
    go(d) { screen = d.screen; split = null; render(); $(screen).scrollTop = 0; },

    // Novo pedido
    type(d) { activeType = d.id; render(); },
    version(d) {
        const type = currentType();
        addLine(sandwichLine(type, type.versions ? toCounts(VERSIONS[d.n].comps) : {}));
    },
    other(d) { addLine(otherLine(state.menu.others.find(p => p.id === d.id))); },
    plus(d) {
        const line = state.draft.items[d.n];
        change(line.name, () => { line.qty++; });
    },
    minus(d) {
        const line = state.draft.items[d.n];
        if (!lockedLine(line)) change('tirar ' + line.name, () => takeFrom(state.draft.items, line.key));
    },
    clearDraft() {
        change(state.draft.editingId ? 'cancelar edição' : 'apagar pedido', () => { state.draft = newDraft(); $('clientName').value = ''; });
    },
    saveDraft() {
        let order;
        change('guardar pedido', () => { order = storeDraft(); });
        toast(`Guardado: #${order.num} ${order.name}`);
    },
    payDraft() { pay = { id: null, given: 0 }; render(); },
    splitDraft() { change('guardar pedido', () => { split = newSplit(storeDraft().id); screen = 'split'; }); },

    // Personalizar
    custom() { custom = { typeId: currentType().id, comps: {}, tags: [], text: '', editKey: null }; render(); },
    editLine(d) {
        const line = state.draft.items[d.n];
        if (!state.menu.types.some(t => t.id === line.typeId)) return toast('Esta sandes já não está nos produtos');
        if (lockedLine(line)) return;
        const notes = line.note ? line.note.split(', ') : [];
        custom = {
            typeId: line.typeId, comps: { ...line.comps }, editKey: line.key,
            tags: notes.filter(n => NOTE_TAGS.includes(n)), text: notes.filter(n => !NOTE_TAGS.includes(n)).join(', ')
        };
        render();
    },
    compPlus(d) { custom.comps[d.id] = (custom.comps[d.id] || 0) + 1; render(); },
    compMinus(d) { custom.comps[d.id] = Math.max(0, (custom.comps[d.id] || 0) - 1); render(); },
    tag(d) {
        custom.tags = custom.tags.includes(d.tag) ? custom.tags.filter(t => t !== d.tag) : [...custom.tags, d.tag];
        render();
    },
    confirmCustom() {
        const { typeId, comps, tags, text, editKey } = custom;
        const line = sandwichLine(state.menu.types.find(t => t.id === typeId), comps, [...tags, text.trim()].filter(Boolean).join(', '));
        custom = null;
        if (editKey === line.key) return render();
        change((editKey ? 'alterar para ' : '') + line.name, () => {
            if (editKey) takeFrom(state.draft.items, editKey);
            addTo(state.draft.items, line);
        });
    },
    closeSheet() { custom = null; pay = null; render(); },

    // Receber
    payOrder(d) { pay = { id: d.id, given: 0 }; render(); },
    money(d) {
        const target = pay || split;
        target.given = Number(d.c) ? target.given + Number(d.c) : 0;
        render();
    },
    confirmPay() {
        const id = pay.id;
        pay = null;
        let order;
        change('pagamento', () => { order = id ? findOrder(id) : storeDraft(); payRest(order); });
        toast(`#${order.num} ${order.name}: pago`);
    },

    // Pedidos
    filter(d) { filter = d.id; render(); },
    edit(d) { editOrder(d.id); },
    unpay(d) { change('marcar não pago', () => { findOrder(d.id).payments = []; }); },
    remove(d) {
        change('excluir pedido', () => {
            state.orders = state.orders.filter(o => o.id !== d.id);
            if (state.draft.editingId === d.id) { state.draft = newDraft(); $('clientName').value = ''; }
        });
        toast('Pedido excluído. Usa Retroceder para o recuperar.');
    },
    clearPaid() {
        change('limpar pagos', () => {
            if (state.draft.editingId && isPaid(findOrder(state.draft.editingId))) { state.draft = newDraft(); $('clientName').value = ''; }
            state.orders = state.orders.filter(o => !isPaid(o));
            if (!state.orders.length) state.next = 1;
        });
        toast('Pagos limpos. Usa Retroceder para os recuperar.');
    },

    // Dividir conta
    splitOrder(d) { split = newSplit(d.id); screen = 'split'; render(); },
    toRight(d) { moveSplit(sel => { sel[d.key] = (sel[d.key] || 0) + 1; }); },
    toLeft(d) { moveSplit(sel => { sel[d.key]--; }); },
    allRight() {
        const { left } = splitParts();
        moveSplit(sel => left.forEach(i => { sel[i.key] = (sel[i.key] || 0) + i.qty; }));
    },
    payPerson() {
        const { order, right } = splitParts();
        change('pagamento de ' + euro(sum(right)), () => {
            order.payments.push({ id: uid(), items: right, cents: sum(right) });
            split = newSplit(order.id);
        });
    },
    unpayOne(d) {
        const order = findOrder(split.id);
        change('anular pagamento', () => {
            order.payments = order.payments.filter(p => p.id !== d.id);
            split = newSplit(order.id);
        });
        toast('Pagamento anulado');
    },

    // Produtos
    addProduct(d) {
        change('novo produto', () => {
            const p = { id: uid(), name: 'Novo', cents: d.list === 'comps' ? 50 : d.list === 'types' ? 300 : 100 };
            if (d.list === 'types') Object.assign(p, { letter: 'N', versions: true });
            state.menu[d.list].push(p);
        });
        const inputs = document.querySelectorAll(`input[data-list="${d.list}"][data-field="name"]`);
        inputs[inputs.length - 1].select();
    },
    delProduct(d) {
        change('apagar produto', () => { state.menu[d.list] = state.menu[d.list].filter(p => p.id !== d.id); });
        toast('Produto apagado. Usa Retroceder para o recuperar.');
    },
    toggleVersions(d) {
        change('mudar versões', () => { const t = state.menu.types.find(x => x.id === d.id); t.versions = !t.versions; });
    }
};

document.addEventListener('click', e => {
    if (e.target === $('overlay')) return actions.closeSheet();
    const button = e.target.closest('[data-act]');
    if (button && !button.disabled) actions[button.dataset.act](button.dataset);
});

document.addEventListener('input', e => {
    if (e.target.id === 'clientName') { state.draft.name = e.target.value; save(); }
    if (e.target.id === 'noteText' && custom) custom.text = e.target.value;
});

// Alterar nome, letra ou preço no separador Produtos
document.addEventListener('change', e => {
    const { list, id, field } = e.target.dataset;
    if (!list) return;
    const product = state.menu[list].find(p => p.id === id);
    if (!product) return;
    const text = e.target.value.trim();
    const value = field === 'cents' ? parsePrice(text) : text;
    if (value === null || value === '') {
        e.target.value = field === 'cents' ? euro(product.cents).replace('€', '') : product[field];
        return toast(field === 'cents' ? 'Preço inválido. Escreve por exemplo 3,50' : 'O nome não pode ficar vazio');
    }
    if (value === product[field]) return;
    history.push({ label: 'alterar ' + product.name, before: JSON.stringify(state) });
    product[field] = value;
    if (field === 'cents') e.target.value = euro(value).replace('€', '');
    save();
    $('undoButton').disabled = false;
    toast('Guardado');
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && (custom || pay)) actions.closeSheet(); });

/* ---------- Arranque ---------- */
$('clientName').value = state.draft.name;
render();

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
