// 現在地レポートに「選んで Claude に送る」を足す共通部品。<script src="/report-kit.js"></script> を body の最後に入れる（書き方は README）
// 送った内容は data/decisions/<案件id>.json に残り、`board wait-report <id>` で待っている Claude に届く
(() => {
  const id = location.pathname.match(/^\/report\/([^/]+)/)?.[1];
  const asks = [...document.querySelectorAll('[data-ask]')];
  if (!id || !asks.length) return;
  const API = `/api/decisions/${id}`;
  const DRAFT = `report-kit:${id}`;
  const CONSULT = 'consult';

  const css = document.createElement('style');
  css.textContent = `
    [data-ask-fallback]{display:none}
    [data-ask] label.rk-c{display:block;position:relative;border:2px solid #dcd9d1;border-radius:10px;padding:10px 14px 10px 42px;margin:8px 0;background:#fff;color:#1f2328;cursor:pointer}
    [data-ask] label.rk-c:hover{border-color:#7fb0ac}
    [data-ask] label.rk-c:has(input:checked){border-color:#2f6f6a;background:#eef6f5}
    [data-ask] label.rk-c:focus-within{outline:3px solid #9cc7c3;outline-offset:2px}
    [data-ask] label.rk-c>input{position:absolute;left:14px;top:15px;width:17px;height:17px;margin:0;accent-color:#2f6f6a}
    .rk-rec{display:inline-block;background:#2f6f6a;color:#fff;font-size:12px;font-weight:700;border-radius:999px;padding:1px 9px;margin-right:8px}
    .rk-note{display:block;width:100%;border:1px solid #cfccc4;border-radius:8px;padding:8px 10px;font:inherit;font-size:14px;background:#fff;color:#1f2328;margin-top:8px}
    .rk-state{font-size:13px;font-weight:700;margin-top:8px;color:#006c10}
    .rk-state:empty{display:none}
    .rk-state.wait{color:#7a5300}
    .rk-bar{position:fixed;left:12px;right:12px;bottom:14px;margin:0 auto;max-width:940px;z-index:999;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 14px;border-radius:12px;background:#1f2b2d;color:#fff;box-shadow:0 10px 32px rgb(0 0 0/.3);font-size:14px;line-height:1.5}
    .rk-bar span{flex:1;min-width:180px}
    .rk-bar button{border:0;border-radius:8px;padding:9px 16px;font:inherit;font-weight:700;cursor:pointer;background:#8fe0d6;color:#0e2b29}
    .rk-bar button.sub{background:#3b4c4f;color:#fff}
    .rk-bar button:disabled{background:#3b4c4f;color:#a9b6b8;cursor:default}
    body{padding-bottom:130px!important}`;
  document.head.append(css);

  let draft = {};
  try { draft = JSON.parse(sessionStorage.getItem(DRAFT)) || {}; } catch {}
  let sent = {}; // 質問ごとの、最後に送った答え
  let busy = false;
  let message = '';

  const qs = asks.map((el) => {
    const q = el.dataset.ask;
    const title = el.dataset.title || el.querySelector('legend,h3')?.textContent.trim() || q;
    const last = document.createElement('label');
    last.innerHTML = `<input type="radio" value="${CONSULT}" data-label="決める前に相談したい"><b>決める前に相談したい</b><br>聞きたいことを下の欄に書いて送ってください。`;
    el.append(last);
    const inputs = [...el.querySelectorAll('input[type=radio]')];
    for (const i of inputs) {
      i.name = `rk-${q}`;
      i.disabled = false; // レポート側は disabled で書く。ファイルを直接開いたとき、選べるのに送れない状態にしない
      const label = i.closest('label');
      label.classList.add('rk-c');
      if ('recommend' in i.dataset) i.insertAdjacentHTML('afterend', '<span class="rk-rec">おすすめ</span>');
      i.addEventListener('change', edited);
    }
    const note = document.createElement('input');
    note.type = 'text'; note.className = 'rk-note'; note.maxLength = 1000;
    note.placeholder = '補足・質問（任意）';
    note.setAttribute('aria-label', `${title} の補足・質問`);
    note.addEventListener('input', edited);
    const state = document.createElement('div');
    state.className = 'rk-state';
    el.append(note, state);
    return { q, title, inputs, note, state };
  });
  const picked = (x) => x.inputs.find((i) => i.checked);
  const isNew = (x) => { const p = picked(x); return !!p && (sent[x.q]?.choice !== p.value || (sent[x.q]?.note || '') !== x.note.value.trim()); };

  const bar = document.createElement('div');
  bar.className = 'rk-bar';
  bar.innerHTML = '<span role="status"></span><button type="button" class="sub">残りはおすすめを選ぶ</button><button type="button">送る</button>';
  document.body.append(bar);
  const [text, rec, go] = bar.children;

  function edited() {
    message = '';
    draft = Object.fromEntries(qs.filter((x) => picked(x) || x.note.value).map((x) => [x.q, { choice: picked(x)?.value, note: x.note.value }]));
    try { sessionStorage.setItem(DRAFT, JSON.stringify(draft)); } catch {}
    render();
  }
  function render() {
    const fresh = qs.filter(isNew).length;
    const none = qs.filter((x) => !picked(x)).length;
    for (const x of qs) {
      const s = sent[x.q];
      x.state.className = `rk-state${s && !s.received_at ? ' wait' : ''}`;
      x.state.textContent = !s ? '' : `${s.received_at ? '✓ 届きました' : '保存しました。受け取り待ち'}：${s.label}${isNew(x) ? '（変更あり・未送信）' : ''}`;
    }
    const waiting = qs.some((x) => sent[x.q] && !sent[x.q].received_at);
    text.textContent = message || (fresh ? `${fresh}件を送れます${none ? `（未選択 ${none}件。あとからでも送れます）` : ''}`
      : none ? `判断待ち ${none}件。選んで送ってください`
      : waiting ? '保存しました。チャットの再開時に受け取ります' : 'すべて届きました');
    rec.hidden = !qs.some((x) => !picked(x) && x.inputs.some((i) => 'recommend' in i.dataset));
    go.disabled = busy || !fresh;
    go.textContent = busy ? '送信中…' : '送る';
  }
  async function refresh(restore) {
    try {
      const r = await fetch(API);
      if (!r.ok) throw new Error();
      sent = {};
      for (const a of (await r.json()).answers) for (const p of a.picks) sent[p.q] = { ...p, received_at: a.received_at };
    } catch { if (restore) message = 'ボードのサーバーにつながりません'; }
    if (restore) for (const x of qs) {
      const v = draft[x.q] || sent[x.q];
      if (!v) continue;
      const i = x.inputs.find((n) => n.value === v.choice);
      if (i) i.checked = true;
      x.note.value = v.note || '';
    }
    render();
  }
  rec.addEventListener('click', () => {
    for (const x of qs) if (!picked(x)) { const i = x.inputs.find((n) => 'recommend' in n.dataset); if (i) i.checked = true; }
    edited();
  });
  go.addEventListener('click', async () => {
    const picks = qs.filter(isNew).map((x) => { const p = picked(x); return { q: x.q, title: x.title, choice: p.value, label: p.dataset.label || p.value, note: x.note.value.trim() }; });
    busy = true; message = ''; render();
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks }) });
      if (!r.ok) throw new Error((await r.json()).error);
      draft = {};
      try { sessionStorage.removeItem(DRAFT); } catch {}
      await refresh();
    } catch (e) { message = `送れませんでした（${e.message}）。もう一度押してください`; }
    busy = false; render();
  });
  refresh(true);
  setInterval(() => { if (Object.values(sent).some((s) => !s.received_at)) refresh(); }, 3000);
})();
