'use strict';
const $ = id => document.getElementById(id);
const STATUSES = ['未投', '已投', '测评', '笔试', '一面', '二面', '三面', 'OC', '已挂'];
const LIVE = ['测评', '笔试', '一面', '二面', '三面'];
const DEFAULT_ROLES = ['具身智能算法', '机器人算法', 'VLA / 多模态算法', '机器人仿真', 'Sim2Real', '感知算法', 'SLAM / 定位', '运动规划', '运动控制', '强化学习', '大模型算法', 'AI Infra', '端侧部署', '机械工程师', '结构工程师', '软件开发'];
const emptyState = () => ({ v: 3, revision: 0, roles: [...DEFAULT_ROLES], companies: [], trash: [], history: [], notes: [], historyEdits: [], activity: [] });
let state = emptyState(), mode = 'loading', dirty = false, saving = false, generation = 0, timer, blocked = false, pending = null;
let view = 'all';
let heatmapYear = new Date().getFullYear();
let companyPage = 0, companyPageSize = 6;
let dateFilter = '';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const days = date => date ? Math.round((Date.parse(date + 'T00:00:00') - Date.parse(today() + 'T00:00:00')) / 86400000) : null;
const copy = value => JSON.parse(JSON.stringify(value));
function readStorage(key) { try {
    return JSON.parse(localStorage.getItem(key) || 'null');
}
catch {
    return null;
} }
function cacheKey() { return mode === 'server' ? 'qiuzhao-cloud-draft-v3' : 'qiuzhao-local-v3'; }
function cache() { try {
    localStorage.setItem(cacheKey(), JSON.stringify({ state, pending: dirty }));
    return true;
}
catch {
    return false;
} }
function flag(kind, message) { $('saveflag').dataset.s = kind; $('savetext').textContent = message; }
function notice(message, error = false) { $('notice').textContent = message; $('notice').className = 'notice' + (error ? ' error' : ''); $('notice').hidden = !message; }
function normalize(raw) {
    if (!raw || !Array.isArray(raw.companies) || raw.companies.length > 2000)
        throw new Error('备份缺少有效的 companies 列表，或记录超过 2000 条');
    if (new TextEncoder().encode(JSON.stringify(raw)).length > 10000000)
        throw new Error('数据量超过上限，请精简备注后重试');
    if(raw.trash!==undefined && (!Array.isArray(raw.trash)||raw.trash.length>2000))throw new Error('回收站数据无效');
    const result = { v: 3, revision: Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0, roles: [], companies: [], trash: [] };
    result.roleAliases=raw.roleAliases&&typeof raw.roleAliases==='object'?Object.fromEntries(Object.entries(raw.roleAliases).filter(([a,b])=>a.length<=100&&typeof b==='string'&&b.length<=100)):{};
    const roles = Array.isArray(raw.roles) ? raw.roles : DEFAULT_ROLES;
    for (const r of roles) {
        if (typeof r !== 'string' || !r.trim() || r.length > 100)
            throw new Error('岗位名称无效');
        if (!result.roles.includes(r.trim()))
            result.roles.push(r.trim());
    }
    const ids = new Set();
    for (const original of [...raw.companies,...(raw.trash||[])]) {
        if (!original || typeof original !== 'object' || Array.isArray(original))
            throw new Error('公司记录格式无效');
        const co = {};
        co.id = typeof original.id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(original.id) && !ids.has(original.id) ? original.id : crypto.randomUUID();
        ids.add(co.id);
        co.updatedAt = original.updatedAt ?? 0;
        if (!Number.isSafeInteger(co.updatedAt) || co.updatedAt < 0)
            throw new Error('备份中有无效的编辑时间');
        for (const f of ['name', 'link', 'deadline', 'dept', 'appliedAt', 'note']) {
            co[f] = typeof original[f] === 'string' ? original[f] : '';
            if (co[f].length > 5000)
                throw new Error('字段内容过长');
        }
        for (const date of [co.deadline, co.appliedAt])
            if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date))
                throw new Error('备份中有无效日期');
        co.status = STATUSES.includes(original.status) ? original.status : '未投';
        co.roles = [];
        for (const r of Array.isArray(original.roles) ? original.roles : []) {
            if (typeof r !== 'string' || !r.trim() || r.length > 100)
                throw new Error('公司岗位无效');
            const role = r.trim();
            if (!co.roles.includes(role))
                co.roles.push(role);
            if (raw.companies.includes(original) && !result.roles.includes(role))
                result.roles.push(role);
        }
        const deleted = !raw.companies.includes(original);
        normalizeCompanyExtras(co,original,deleted);
        (deleted?result.trash:result.companies).push(co);
    }
    if (result.roles.length > 200)
        throw new Error('岗位不能超过 200 个');
    result.notes=normalizeNotes(raw.notes,ids);
    result.history=normalizeHistory(raw.history,new Set([...result.companies,...result.trash].map(c=>c.id)));
    result.activity=normalizeHistory(raw.activity,new Set([...result.companies,...result.trash].map(c=>c.id)));
    result.historyEdits=Array.isArray(raw.historyEdits)?raw.historyEdits.filter(e=>e&&/^[a-zA-Z0-9_-]{1,100}$/.test(e.id)&&Number.isSafeInteger(e.at)&&e.at>=0):[];
    if(raw.restoreHistory)result.restoreHistory=true;
    return result;
}
async function api(path, options = {}) {
    const response = await fetch('/api/' + path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
    if (!response.headers.get('content-type')?.includes('application/json')) {
        const error = new Error('登录状态可能已过期，请刷新页面完成 Cloudflare 验证');
        error.status = 401;
        throw error;
    }
    const data = await response.json();
    if (!response.ok) {
        const error = new Error(data.error || '连接失败');
        error.status = response.status;
        throw error;
    }
    return data;
}
function changed(refresh = true) { generation++; dirty = true; blocked = false; const persisted = cache(); flag('saving', mode === 'server' ? '修改已暂存，等待同步' : '正在保存'); if (!persisted)
    notice('浏览器存储不可用，请及时导出 JSON 备份。', true); clearTimeout(timer); timer = setTimeout(save, 500); if (refresh)
    render();
else
    renderStats(); }
async function save() {
    if (!dirty || saving || blocked || mode === 'loading')
        return;
    if (mode === 'local') {
        state.historyEdits=[];
        dirty = false;
        if (cache())
            flag('ok', '已保存到此浏览器');
        else {
            dirty = true;
            flag('error', '本地保存失败，请备份');
        }
        return;
    }
    saving = true;
    const version = generation;
    const snapshot = buildSnapshot();
    const restoring = !!state.restoreHistory;
    if(restoring)snapshot.history=copy(state.history||[]);
    flag('saving', '正在同步…');
    try {
        const result = await api(restoring?'backup':'data', { method: 'PUT', body: JSON.stringify(snapshot) });
        state.revision = result.revision;
        if(restoring)delete state.restoreHistory;
        state.historyEdits=(state.historyEdits||[]).filter(e=>!snapshot.historyEdits?.some(sent=>sent.id===e.id&&sent.at===e.at));
        state.activity=(state.activity||[]).filter(e=>!snapshot.activity?.some(sent=>sent.id===e.id));
        if (generation === version)
            dirty = false;
        cache();
        flag('ok', dirty ? '继续同步新修改…' : '已同步到云端');
        if(!dirty){historyLoaded.clear();if(openedCompany)loadHistory(openedCompany,true);}
    }
    catch (error) {
        dirty = true;
        cache();
        flag('error', '修改尚未同步');
        if ([401, 409, 503, 400].includes(error.status)) {
            blocked = true;
            if (error.status === 409) {
                pending = { state: copy(state), pending: true };
                $('recovery').hidden = false;
            }
            notice(error.message + '。可在上方选择「保留本机修改并同步」或「用云端最新数据」。', true);
        }
        else {
            notice('连接中断，修改已在本机暂存，将自动重试。', true);
        }
    }
    finally {
        saving = false;
        if (dirty && !blocked) {
            clearTimeout(timer);
            timer = setTimeout(save, 1500);
        }
    }
}
async function connect() {
    const data = normalize(await api('data'));
    state = data;
    historyLoaded.clear();
    mode = 'server';
    dirty = false;
    blocked = false;
    pending = readStorage('qiuzhao-cloud-recovery-v3') || readStorage(cacheKey());
    if (pending?.pending) {
        try {
            localStorage.setItem('qiuzhao-cloud-recovery-v3', JSON.stringify(pending));
        }
        catch {
            notice('浏览器存储不可用，请先备份未同步数据。', true);
        }
    }
    $('recovery').hidden = !(pending?.pending && pending.state);
    if (!pending?.pending)
        cache();
    $('storage-label').textContent = '私人空间 · 云端同步';
    $('reload').hidden = false;
    flag('ok', '已同步到云端');
    notice('');
    render();
    const legacy = readStorage('qiuzhao-tracker-v2');
    if (!state.companies.length && !pending?.pending && legacy?.companies?.length) {
        pending = { state: legacy, pending: true };
        $('recovery').hidden = false;
        notice('发现旧版浏览器记录，点击「恢复修改」确认迁移。原备份会保留。');
    }
}
function renderStats() {
    const n = { all: state.companies.length, todo: 0, live: 0, oc: 0, sent: 0, out: 0 };
    state.companies.forEach(co => { if (co.status === '未投')
        n.todo++;
    else
        n.sent++; if (LIVE.includes(co.status))
        n.live++; if (co.status === 'OC')
        n.oc++; if (co.status === '已挂')
        n.out++; });
    $('stats').innerHTML = [[n.all, '全部投递', '把握每一个值得尝试的机会', '↗'], [n.todo, '待投递', '准备好，就向前一步', '◷'], [n.live, '进行中', '笔试与面试，持续向前', '↗'], [n.oc, '收获 Offer', '努力正在得到回响', '✧']].map(([value, label, desc, icon],index) => `<button type="button" class="stat ${view===['all','todo','live','oc'][index]?'active':''}" data-view="${['all','todo','live','oc'][index]}" aria-pressed="${view===['all','todo','live','oc'][index]}"><div class="stat-label">${label}<i>${icon}</i></div><strong>${value.toString().padStart(2, '0')}</strong><small>${desc}</small></button>`).join('');
    const stageCounts = [n.todo, n.sent - n.live - n.oc - n.out, n.live, n.oc, n.out];
    const funnel = stageCounts.map((c,i) => `<i class="funnel-seg f${i}" style="width:${n.all ? (c / n.all * 100).toFixed(1) : 0}%"></i>`).join('');
    $('pipeline').innerHTML = `<div class="funnel-bar" aria-hidden="true">${funnel}</div>` + ['待投递', '已投递', '笔试 / 面试', 'Offer', '已结束'].map((label, i) => `<div class="stage"><div class="track"><i style="width:${n.all ? Math.round(stageCounts[i] / n.all * 100) : 0}%"></i></div><span class="stage-label">${label}</span><b>${stageCounts[i].toString().padStart(2, '0')}</b></div>`).join('');
    const upcoming = state.companies.filter(co => co.status === '未投' && co.deadline && days(co.deadline) >= 0 && days(co.deadline) <= 7).sort((a, b) => a.deadline.localeCompare(b.deadline));
    $('upcoming').innerHTML = upcoming.length ? upcoming.slice(0, 3).map(co => `<div class="upcoming-item"><i></i><button data-edit="${esc(co.id)}">${esc(co.name || '未命名公司')}</button><small>${days(co.deadline) === 0 ? '今天截止' : days(co.deadline) + ' 天后截止'}</small></div>`).join('') + (upcoming.length > 3 ? `<p class="quiet">另有 ${upcoming.length - 3} 家即将截止，筛选「待投清单」查看</p>` : '') : '<p class="quiet">暂无即将截止的待投机会，按自己的节奏前进。</p>';
    $('nav-company-count').textContent = String(n.all);
    $('nav-note-count').textContent = String((state.notes || []).length);
}
function render() { renderStats(); renderHeatmap(); renderTable(); renderAgenda(); if (typeof renderReviewsPage === 'function') renderReviewsPage(); }
function renderHeatmap() {
    const node = $('heatmap'); if (!node) return;
    const year = heatmapYear;
    const counts = new Map();
    for (const co of state.companies) {
        const d = co.appliedAt;
        if (/^\d{4}-\d{2}-\d{2}$/.test(d || '') && Number.isFinite(Date.parse(d))) counts.set(d, (counts.get(d) || 0) + 1);
    }
    // Current calendar year: Jan 1 – Dec 31, expanded to full Monday-start weeks.
    const start = new Date(year, 0, 1);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const dec31 = new Date(year, 11, 31);
    const spanDays = Math.ceil((dec31 - start) / 86400000) + 1;
    const totalDays = Math.ceil(spanDays / 7) * 7;
    const end = new Date(start); end.setDate(start.getDate() + totalDays - 1);
    let max = 1, total = 0, active = 0;
    const days = [];
    for (const cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 1)) {
        const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
        const outside = cur.getFullYear() !== year;
        const c = outside ? 0 : (counts.get(key) || 0);
        if (c > max) max = c;
        if (!outside) { total += c; if (c) active++; }
        days.push({ key, c, outside, month: cur.getMonth() + 1 });
    }
    // Fixed global max ensures color depth is monotonic: more submissions can never be a lighter shade.
    const cells = days.map(({ key, c, outside }) => {
        const level = c ? Math.max(1, Math.min(4, Math.ceil(c / max * 4))) : 0;
        return `<i class="heat-cell${outside ? ' outside' : ''}" data-level="${level}" data-date="${key}" data-count="${c}" title="${key} · ${c} 份投递"></i>`;
    });
    const cols = Math.ceil(days.length / 7);
    if (node.style) node.style.gridTemplateColumns = `repeat(${cols}, minmax(11px, 1fr))`;
    node.innerHTML = cells.join('');
    // Weekday labels on the left (Mon/Wed/Fri), aligned to grid rows 1/3/5.
    const wd = $('heat-weekdays');
    if (wd) wd.innerHTML = ['一', '', '三', '', '五', '', ''].map(t => `<span>${t}</span>`).join('');
    // Month labels on top: mark the first week each month appears. Position by percentage so they follow flexible columns.
    const months = $('heat-months');
    if (months) {
        const marks = []; let lastMonth = -1;
        days.forEach(({ outside, month }, i) => {
            if (outside) return;
            if (month !== lastMonth) { marks.push({ col: Math.floor(i / 7), text: `${month}月` }); lastMonth = month; }
        });
        // Skip labels that would collide (mirrors GitHub: need ~3 columns between month marks).
        months.innerHTML = marks.filter((m, i) => i === 0 || m.col - marks[i - 1].col >= 2).map(m => `<span style="left:${(m.col / cols * 100).toFixed(2)}%">${m.text}</span>`).join('');
    }
    const yearLabel = $('heatmap-year'); if (yearLabel) yearLabel.textContent = String(year);
    const summary = $('heatmap-summary');
    if (summary) summary.innerHTML = `${year} 年共 <b>${total}</b> 份投递 · <b>${active}</b> 个活跃日`;
}
function touchCompany(co) {
    co.updatedAt = Math.max(Date.now(), ...state.companies.map(c => (c.updatedAt || 0) + 1));
}
function sortCompanies(list, sort) {
    const result = [...list];
    if (sort === 'updated')
        result.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (sort === 'applied')
        result.sort((a, b) => (b.appliedAt || '').localeCompare(a.appliedAt || ''));
    if (sort === 'deadline')
        result.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    if (sort === 'name')
        result.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    if (sort === 'status')
        result.sort((a, b) => STATUSES.indexOf(b.status) - STATUSES.indexOf(a.status));
    return result;
}
function dayLabel(date) {
    const d = new Date(date + 'T00:00:00');
    if (!Number.isFinite(d.getTime())) return date;
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    return `${d.getMonth() + 1}月${d.getDate()}日 ${wd}`;
}
function renderDateChip(count) {
    const chip = $('date-chip'); if (!chip) return;
    if (!dateFilter) { chip.hidden = true; chip.innerHTML = ''; return; }
    chip.hidden = false;
    chip.innerHTML = `<span class="dc-dot"></span>${esc(dayLabel(dateFilter))} · ${count} 条<button type="button" data-clear-date aria-label="清除日期筛选">×</button>`;
}
function hideDayPopover() {
    const pop = $('day-popover'); if (pop) { pop.hidden = true; pop.innerHTML = ''; }
}
function showDayPopover(date, cell) {
    const pop = $('day-popover'); if (!pop) return;
    const items = state.companies.filter(c => c.appliedAt === date);
    if (!items.length) { hideDayPopover(); return; }
    const list = items.map(c => {
        const meta = [c.status, c.roles.join('/') || c.dept || c.note].filter(Boolean).map(esc).join(' · ');
        return `<li><button type="button" data-day-company="${esc(c.id)}"><strong>${esc(c.name || '未命名公司')}</strong><em>${meta}</em></button></li>`;
    }).join('');
    pop.innerHTML = `<div class="dp-head"><div><b>${esc(dayLabel(date))}</b><span>${items.length} 条投递</span></div><button type="button" data-close-day aria-label="关闭">×</button></div><ul>${list}</ul><div class="dp-foot"><button type="button" class="btn" data-filter-day="${esc(date)}">在表格中筛选这一天</button></div>`;
    pop.hidden = false;
    const rect = cell.getBoundingClientRect();
    const pw = 250, ph = pop.offsetHeight || 200;
    let left = rect.left + rect.width / 2 - pw / 2;
    left = Math.max(10, Math.min(left, window.innerWidth - pw - 10));
    let top = rect.top - ph - 8;
    if (top < 60) top = rect.bottom + 8;
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
}
function paginateList(list) {
    const totalPages = companyPageSize ? Math.max(1, Math.ceil(list.length / companyPageSize)) : 1;
    companyPage = Math.max(0, Math.min(companyPage, totalPages - 1));
    const start = companyPageSize ? companyPage * companyPageSize : 0;
    return { items: companyPageSize ? list.slice(start, start + companyPageSize) : list, totalPages };
}
function renderTable() {
    const query = $('q').value.trim().toLowerCase(), status = $('statusfilter').value;
    const list = sortCompanies(state.companies.filter(co => (!dateFilter || co.appliedAt === dateFilter) && (!$('starfilter').checked||co.starred) && (view === 'all' || view === 'todo' && co.status === '未投' || view === 'live' && LIVE.includes(co.status) || view === 'oc' && co.status === 'OC') && (!status || co.status === status) && (!query || [co.name, co.dept, co.note, ...co.roles].join(' ').toLowerCase().includes(query))), $('sort').value);
    const { items: pageItems, totalPages } = paginateList(list);
    renderDateChip(list.length);
    $('view-title').innerHTML = ({ all: '全部投递', todo: '待投清单', live: '进行中', oc: '收获 Offer' }[view]) + ` <span>${list.length}</span>`;
    $('rows').innerHTML = pageItems.map(co => {
        const remaining = days(co.deadline);
        const input = (field, placeholder = '', type = 'text') => {
            const markup = `<input class="inline-input ${field === 'name' ? 'company-name' : ''}" data-field="${field}" data-id="${esc(co.id)}" aria-label="${esc(co.name || '新投递')} ${({ name: '公司名称', link: '投递链接', dept: '部门', deadline: '截止日期', appliedAt: '投递时间', note: '备注' })[field]}" type="${type}" ${type === 'date' ? 'lang="zh-CN"' : ''} value="${esc(co[field])}" placeholder="${placeholder}" maxlength="${field === 'note' ? 5000 : 2000}">`;
            return type === 'date' ? `<span class="date-field" data-date-wrap="${field}" data-id="${esc(co.id)}" data-empty="${co[field] ? 'false' : 'true'}">${markup}</span>` : markup;
        };
        return `<tr data-row="${esc(co.id)}" class="${co.starred ? 'starred-row' : ''}"><td class="company-cell"><div class="company-with-star"><button type="button" class="star-button" data-star="${esc(co.id)}" aria-label="${co.starred ? '取消' : '添加'}星标 ${esc(co.name)}" aria-pressed="${!!co.starred}">${co.starred ? '★' : '☆'}</button><div>${input('name', '公司名称…')}${input('link', '投递链接 / 来源')}</div></div></td><td class="role-cell"><details class="role-select" data-role-menu="${esc(co.id)}"><summary>${roleSummary(co)}</summary>${roleMenuMarkup(co)}</details>${input('dept', '部门 / 团队')}</td><td><select class="inline-status ${statusClass(co.status)}" data-status="${esc(co.id)}" aria-label="${esc(co.name || '新投递')} 投递状态">${STATUSES.map(s => `<option ${co.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><div class="phase-label">${phaseName(co)}</div></td><td class="meeting-cell">${renderMeetingCell(co)}</td><td class="date"><label class="date-label">截止</label>${input('deadline', '', 'date')}<span class="due ${remaining < 0 ? 'late' : ''}" data-due>${dueText(co.deadline)}</span><label class="date-label">投递</label>${input('appliedAt', '', 'date')}</td><td>${input('note', '内推码、面试安排…')}</td><td><div class="row-actions"><button type="button" class="history-button" data-history="${esc(co.id)}" aria-expanded="${openedCompany===co.id}">${openedCompany===co.id ? '收起 ⌃' : '历史 ⌄'}</button><button class="delete-row" data-delete="${esc(co.id)}" aria-label="删除 ${esc(co.name || '此记录')}">×</button></div></td></tr>` + (openedCompany===co.id ? renderCompanyDetails(co) : '');
    }).join('');
    $('empty').hidden = !!list.length;
    $('rows').closest('table').hidden = !list.length;
    $('empty').querySelector('h3').textContent = state.companies.length ? '没有匹配的投递' : '下一份机会，从这里开始';
    $('empty').querySelector('p').textContent = state.companies.length ? '试试其他关键词，或调整筛选条件。' : '记下感兴趣的公司，让每一次投递都有迹可循。';
    $('footcount').textContent = companyPageSize && list.length > companyPageSize ? `第 ${companyPage + 1} / ${totalPages} 页 · 筛选出 ${list.length} 条` : `显示 ${list.length} 条 / 共 ${state.companies.length} 条记录`;
    const pager = $('table-pager');
    if (pager) {
        if (!companyPageSize) {
            pager.innerHTML = list.length > 6 ? `<button type="button" class="text-btn" data-paginate>分页显示</button>` : '';
        } else if (totalPages > 1) {
            pager.innerHTML = `<button type="button" class="text-btn" data-page-prev ${companyPage === 0 ? 'disabled' : ''} aria-label="上一页">‹ 上一页</button><span>${companyPage + 1} / ${totalPages}</span><button type="button" class="text-btn" data-page-next ${companyPage >= totalPages - 1 ? 'disabled' : ''} aria-label="下一页">下一页 ›</button><button type="button" class="text-btn" data-page-all>查看全部</button>`;
        } else {
            pager.innerHTML = '';
        }
    }
}
function statusClass(status) { return status === 'OC' ? 'oc' : LIVE.includes(status) ? 'live' : status === '已投' ? 'sent' : status === '已挂' ? 'out' : ''; }
function dueText(date) { const n = days(date); return n === null ? '' : n < 0 ? '已截止' : n === 0 ? '今天截止' : '剩余 ' + n + ' 天'; }
function roleSummary(co) { return co.roles.length ? co.roles.map(r => `<span class="role-chip">${esc(r)}</span>`).join('') : '<span class="placeholder">选择岗位…</span>'; }
function addCompany() {
    if (mode === 'loading')
        return;
    if (state.companies.length >= 2000) {
        notice('最多保存 2000 条记录。', true);
        return;
    }
    const co = newCompany();
    addLocalHistory(co,'created');
    touchCompany(co);
    state.companies.unshift(co);
    view = 'all';
    companyPage = 0;
    $('q').value = '';
    $('statusfilter').value = '';
    $('sort').value = 'added';
    $('starfilter').checked=false;
    document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === 'all'));
    changed();
    const input = document.querySelector('[data-row="' + co.id + '"] [data-field="name"]');
    input.focus({ preventScroll: true });
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function download(name, text, mime = 'application/json') { const url = URL.createObjectURL(new Blob([text], { type: mime })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
async function backup(data = state) {
    try {
        let result=copy(data);
        if(mode==='server'){
            const remote=await api('backup');
            if(data===state && !dirty){download('投递备份-'+today()+'.json',JSON.stringify(remote,null,2));return;}
            const ids=new Set([...result.companies,...(result.trash||[])].map(c=>c.id));
            const events=new Map((remote.history||[]).filter(h=>ids.has(h.companyId)).map(h=>[h.id,h]));
            for(const h of result.history||[])if(ids.has(h.companyId))events.set(h.id,h);
            result.history=[...events.values()];
        }
        download('投递备份-'+today()+'.json',JSON.stringify(result,null,2));
    }catch(error){notice('完整备份失败：'+error.message+'。已导出本机现有数据，未载入的云端历史可能不在其中。',true);download('投递本机备份-'+today()+'.json',JSON.stringify(data,null,2));}
}
$('add').onclick = $('empty-add').onclick = addCompany;
function applyDateFilter(date) {
    dateFilter = date;
    view = 'all';
    $('q').value = ''; $('statusfilter').value = ''; $('starfilter').checked = false;
    document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === 'all'));
    companyPage = 0;
    hideDayPopover();
    render();
    document.querySelector('.records')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
document.addEventListener('click', e => {
    const heatCell = e.target.closest('.heat-cell');
    if (heatCell && Number(heatCell.dataset.count) > 0) { showDayPopover(heatCell.dataset.date, heatCell); return; }
    const dayCompany = e.target.closest('[data-day-company]');
    if (dayCompany) { hideDayPopover(); openCompany(dayCompany.dataset.dayCompany); return; }
    const filterDay = e.target.closest('[data-filter-day]');
    if (filterDay) { applyDateFilter(filterDay.dataset.filterDay); return; }
    if (e.target.closest('[data-close-day]')) { hideDayPopover(); return; }
    if (e.target.closest('[data-clear-date]')) { dateFilter = ''; render(); return; }
    if (!e.target.closest('#day-popover')) hideDayPopover();
    const pagerButton = e.target.closest('[data-page-prev], [data-page-next], [data-page-all], [data-paginate]');
    if (pagerButton && !pagerButton.disabled) {
        if (pagerButton.hasAttribute('data-page-prev')) companyPage = Math.max(0, companyPage - 1);
        if (pagerButton.hasAttribute('data-page-next')) companyPage += 1;
        if (pagerButton.hasAttribute('data-page-all')) { companyPageSize = 0; companyPage = 0; }
        if (pagerButton.hasAttribute('data-paginate')) { companyPageSize = 6; companyPage = 0; }
        render();
        return;
    }
    const nav = e.target.closest('[data-view]');
    if (nav) {
        view = nav.dataset.view;
        companyPage = 0;
        dateFilter = '';
        document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === view));
        $('q').value='';$('starfilter').checked=false;
        $('statusfilter').value = '';
        render();
    }
    const jump = e.target.closest('[data-edit]');
    if (jump) {
        view = 'all';
        $('q').value = '';
        $('statusfilter').value = '';
        document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === 'all'));
        companyPage = companyPageSize ? Math.max(0, Math.floor(sortCompanies(state.companies, 'added').findIndex(c => c.id === jump.dataset.edit) / companyPageSize)) : 0;
        render();
        const input = document.querySelector('[data-row="' + jump.dataset.edit + '"] [data-field="name"]');
        input?.focus();
    }
    const del = e.target.closest('[data-delete]');
    if (del) {
        const co = state.companies.find(c => c.id === del.dataset.delete);
        if (co) moveToTrash(co);
    }
    const add = e.target.closest('[data-add-role]');
    if (add) {
        const input = add.parentElement.querySelector('input');
        const role = existingRoleName(input.value);
        if (!role)
            return;
        if (state.roles.length >= 200 && !state.roles.includes(role)) {
            notice('最多添加 200 个岗位。', true);
            return;
        }
        if (!state.roles.includes(role))
            state.roles.push(role);
        const co = state.companies.find(c => c.id === add.dataset.addRole);
        if (!co.roles.includes(role)) {
            co.roles.push(role);
            touchCompany(co);
        }
        changed();
        document.querySelector('[data-role-menu="' + co.id + '"]').open = true;
    }
    const remove = e.target.closest('[data-delete-role]');
    if (remove) {
        const role = state.roles[Number(remove.dataset.deleteRole)];
        if (confirm('从所有投递中移除岗位「' + role + '」？')) {
            state.roles = state.roles.filter(r => r !== role);
            state.companies.forEach(c => {
                if (c.roles.includes(role)) {
                    c.roles = c.roles.filter(r => r !== role);
                    touchCompany(c);
                }
            });
            changed();
        }
    }
});
$('rows').addEventListener('input', e => {
    const field = e.target.dataset.field;
    if (!field)
        return;
    const co = state.companies.find(c => c.id === e.target.dataset.id);
    if (!co || co[field] === e.target.value)
        return;
    co[field] = e.target.value;
    touchCompany(co);
    const dateWrap = e.target.closest?.('[data-date-wrap]');
    if (dateWrap) dateWrap.dataset.empty = e.target.value ? 'false' : 'true';
    if (field === 'deadline') {
        const due = e.target.closest('td').querySelector('[data-due]');
        due.textContent = dueText(co.deadline);
        due.classList.toggle('late', days(co.deadline) < 0);
    }
    changed(false);
});
$('rows').addEventListener('change', e => {
    if (e.target.dataset.status) {
        const co = state.companies.find(c => c.id === e.target.dataset.status);
        if (co.status === e.target.value)
            return;
        const previousStatus=co.status;
        co.status = e.target.value;
        addLocalHistory(co,'status',previousStatus);
        if(co.interview?.phase==='scheduled')addLocalHistory(co,'cancel','',JSON.stringify(co.interview));
        co.interview=emptyInterview();
        touchCompany(co);
        e.target.className = 'inline-status ' + statusClass(co.status);
        if (co.status !== '未投' && !co.appliedAt) {
            co.appliedAt = today();
            e.target.closest('tr').querySelector('[data-field="appliedAt"]').value = co.appliedAt;
        }
        changed(false);
        openedCompany=co.id;
        renderTable();renderAgenda();
        if(mode==='server')loadHistory(co.id);
    }
    if (e.target.dataset.companyRole) {
        const co = state.companies.find(c => c.id === e.target.dataset.companyRole), role = state.roles[Number(e.target.dataset.roleIndex)];
        co.roles = co.roles.filter(r => r !== role);
        if (e.target.checked)
            co.roles.push(role);
        touchCompany(co);
        e.target.closest('details').querySelector('summary').innerHTML = roleSummary(co);
        changed(false);
    }
});
$('rows').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.new-role')) {
    e.preventDefault();
    e.target.parentElement.querySelector('button').click();
} });
for (const id of ['q', 'statusfilter', 'sort'])
    $(id).addEventListener(id === 'q' ? 'input' : 'change', () => { companyPage = 0; render(); });
$('statusfilter').insertAdjacentHTML('beforeend', STATUSES.map(s => `<option>${s}</option>`).join(''));
$('expjson').onclick = () => backup();
$('expcsv').onclick = () => { const cell = value => '"' + (/^[=+\-@\t\r\n]/.test(String(value)) ? "'" : '') + String(value ?? '').replace(/"/g, '""') + '"'; const rows = [['公司', '岗位', '部门', '状态', '截止日期', '投递时间', '链接', '备注'], ...state.companies.map(c => [c.name, c.roles.join(' / '), c.dept, c.status, c.deadline, c.appliedAt, c.link, c.note])]; download('投递记录-' + today() + '.csv', '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8'); };
$('impjson').onclick = () => $('fileinput').click();
$('fileinput').onchange = async (e) => { const file = e.target.files[0]; e.target.value = ''; if (!file)
    return; try {
    if (file.size > 10 * 1024 * 1024)
        throw new Error('备份文件不能超过 10 MB');
    const incoming = normalize(JSON.parse(await file.text()));
    if (!confirm(`用备份中的 ${incoming.companies.length} 条记录替换当前 ${state.companies.length} 条记录？`))
        return;
    incoming.revision = state.revision;
    incoming.activity=[];
    incoming.restoreHistory=Array.isArray(JSON.parse(await file.text()).history);
    const incomingIds=new Set([...incoming.companies,...incoming.trash].map(c=>c.id));
    incoming.trash.push(...[...state.companies,...(state.trash||[])].filter(c=>!incomingIds.has(c.id)).map(c=>({...c,deletedAt:c.deletedAt||Date.now()})));
    if(incoming.trash.length>2000)throw new Error('恢复后回收站会超过 2000 条，当前数据未更改');
    const noteIds=new Set(incoming.notes.map(n=>n.id));
    incoming.notes.push(...(state.notes||[]).filter(n=>!noteIds.has(n.id)));
    state = incoming;
    notice('已恢复备份，正在保存。');
    changed();
}
catch (error) {
    notice('恢复失败：' + error.message, true);
} };
$('recover').onclick = async () => { if (!pending?.state)
    return; try {
    const restored = normalize(pending.state);
    if (!confirm('以此浏览器中的修改为准，同步到云端？'))
        return;
    try {
        const latest = normalize(await api('data'));
        restored.revision = latest.revision;
    } catch {
        restored.revision = state.revision;
    }
    state = restored;
    $('recovery').hidden = true;
    pending = null;
    notice('');
    try {
        localStorage.removeItem('qiuzhao-cloud-recovery-v3');
    }
    catch { }
    changed();
}
catch (error) {
    notice(error.message, true);
} };
$('backup-pending').onclick = () => { if (pending?.state)
    backup(pending.state); };
function clearPendingDraft() {
    pending = null;
    dirty = false;
    blocked = false;
    $('recovery').hidden = true;
    try {
        localStorage.removeItem('qiuzhao-cloud-recovery-v3');
        localStorage.removeItem(cacheKey());
    }
    catch { }
}
if ($('discard-pending')) $('discard-pending').onclick = async () => {
    clearPendingDraft();
    notice('');
    try {
        await connect();
    }
    catch (error) {
        notice(error.message, true);
    }
};
$('reload').onclick = async () => { if (saving) {
    notice('正在保存，请稍后重新载入。');
    return;
} if (dirty && !confirm('重新载入会放弃当前未同步修改。建议先导出 JSON 备份，确定继续？'))
    return; clearTimeout(timer); clearPendingDraft(); try {
    await connect();
}
catch (error) {
    notice(error.message, true);
} };
$('local-mode').onclick = () => { if (saving || dirty) { notice('请先等待当前修改保存，或导出备份后再切换模式。', true); return; } mode = 'local'; try {
    state = normalize(readStorage(cacheKey())?.state || readStorage('qiuzhao-tracker-v2') || emptyState());
}
catch {
    state = emptyState();
    notice('本地数据格式无效，请从备份文件恢复。', true);
} dirty = false; $('recovery').hidden = true; $('reload').hidden = false; $('storage-label').textContent = '仅存于此浏览器 · 记得定期备份'; flag('ok', '浏览器模式'); render(); };
let theme;
try {
    theme = localStorage.getItem('qiuzhao-theme');
}
catch { }
if (!theme)
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
function applyTheme() {
    document.documentElement.dataset.theme = theme;
    const btn = $('theme');
    if (btn) btn.textContent = theme === 'dark' ? '◐ 浅色' : '◐ 深色';
    const meta = document.querySelector?.('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#191b18' : '#f8f7f3');
}
applyTheme();
$('theme').onclick = () => { theme = theme === 'dark' ? 'light' : 'dark'; applyTheme(); try {
    localStorage.setItem('qiuzhao-theme', theme);
}
catch { } };
if ($('heat-prev')) $('heat-prev').onclick = () => { heatmapYear -= 1; renderHeatmap(); };
if ($('heat-next')) $('heat-next').onclick = () => { heatmapYear += 1; renderHeatmap(); };
const dayPop=$('day-popover');
if(dayPop) dayPop.addEventListener('wheel', e => {
    const atTop = dayPop.scrollTop <= 0;
    const atBottom = dayPop.scrollTop + dayPop.clientHeight >= dayPop.scrollHeight - 1;
    if ((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) e.preventDefault();
}, { passive: false });
// 只在弹层「外部」滚动时才收起；弹层内部的滚动不关闭、也不传导到页面
window.addEventListener('wheel', e => {
    if (!(e.target && e.target.closest && e.target.closest('#day-popover'))) hideDayPopover();
}, { passive: true });
window.addEventListener('touchmove', e => {
    if (!(e.target && e.target.closest && e.target.closest('#day-popover'))) hideDayPopover();
}, { passive: true });
window.addEventListener('beforeunload', e => { if (dirty || saving) {
    cache();
    e.preventDefault();
    e.returnValue = '';
} });
window.addEventListener('online', () => { if (dirty && !blocked)
    save(); });
// Remove the retired application password from this tab; Cloudflare owns login.
try { sessionStorage.removeItem('qiuzhao-token'); } catch {}
initRolePicker();
initWorkbenchFeatures();
initInterviewNotes();
render();
flag('saving', '正在加载…');
connect().catch(error => {
    flag('error', '云端连接失败');
    notice(error.message + '。请刷新页面重试，或在数据管理中选择仅在此浏览器使用。', true);
});
