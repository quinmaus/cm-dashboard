(() => {
  const $ = id => document.getElementById(id);
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const monthName = key => {
    const [y, m] = key.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  };
  const shortName = email => (email || '').split('@')[0];

  let ledger = null;
  let me = '';
  let busy = false;

  async function load() {
    try {
      const res = await fetch('/api/ledger', { credentials: 'same-origin', cache: 'no-store' });
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || 'Could not load');
      ledger = body.ledger;
      me = body.me || '';
      render();
      $('status').textContent = '';
    } catch (err) {
      $('status').textContent = 'Could not load the ledger. ' + err.message;
    }
  }

  async function setPaid(month, item, paid, box) {
    if (busy) return;
    busy = true;
    box.disabled = true;
    $('status').textContent = 'Saving…';
    try {
      const res = await fetch('/api/paid', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, item, paid })
      });
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || 'Could not save');
      ledger = body.ledger;
      render();
      $('status').textContent = (paid ? 'Marked ' : 'Unmarked ') + item + ' for ' + monthName(month) + '.';
    } catch (err) {
      box.checked = !paid;
      $('status').textContent = 'Not saved. ' + err.message;
    } finally {
      busy = false;
      box.disabled = false;
    }
  }

  function cell(m, item) {
    const due = item === 'car' ? m.carDue : m.insuranceDue;
    const td = document.createElement('td');
    if (!due) { td.textContent = '—'; td.className = 'none'; return td; }
    const rec = m[item];
    const label = document.createElement('label');
    label.className = 'pay' + (rec ? ' paid' : m.isDue ? ' due' : ' upcoming');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !!rec;
    box.setAttribute('aria-label', (item === 'car' ? 'Car' : 'Insurance') + ' paid for ' + monthName(m.month));
    box.addEventListener('change', () => setPaid(m.month, item, box.checked, box));
    const amt = document.createElement('span');
    amt.textContent = money(due);
    label.append(box, amt);
    td.append(label);
    if (rec) {
      const note = document.createElement('small');
      note.textContent = 'Paid ' + rec.paidOn + ' · ' + shortName(rec.recordedBy);
      note.title = 'Recorded by ' + rec.recordedBy + ' at ' + rec.recordedAt;
      td.append(note);
    }
    return td;
  }

  function render() {
    const t = ledger.totals;
    const terms = ledger.terms;
    $('who').textContent = me ? 'Signed in as ' + me : '';
    $('owed-now').textContent = money(t.owedNow);
    $('owed-through').textContent = 'Due through ' + monthName(ledger.today.slice(0, 7));
    $('ins-owed').textContent = money(t.insuranceOwed);
    $('ins-paid').textContent = money(t.insurancePaid) + ' paid so far';
    $('car-owed').textContent = money(t.carOwed);
    $('car-paid').textContent = money(t.carPaid) + ' paid so far';
    const pct = Math.min(100, (t.carPaid / terms.carTotal) * 100);
    $('car-bar-fill').style.width = pct + '%';
    $('car-bar').setAttribute('aria-valuenow', String(t.carPaid));
    $('car-progress-text').textContent = money(t.carPaid) + ' of ' + money(terms.carTotal);
    $('car-payoff-note').textContent = t.carRemaining <= 0
      ? 'The car is paid off.'
      : money(t.carRemaining) + ' left · last scheduled payment ' + monthName(t.carPayoffMonth);

    const showUpcoming = $('show-upcoming').checked;
    const rows = $('rows');
    rows.replaceChildren();
    ledger.months.slice().reverse().forEach(m => {
      if (!m.isDue && !showUpcoming) return;
      const tr = document.createElement('tr');
      if (!m.isDue) tr.className = 'future';
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = monthName(m.month);
      const total = document.createElement('td');
      const due = m.insuranceDue + m.carDue;
      const paid = (m.insurance ? m.insurance.amount : 0) + (m.car ? m.car.amount : 0);
      total.className = 'total-cell';
      total.textContent = paid >= due ? 'Paid' : money(due - paid) + (m.isDue ? ' owed' : ' upcoming');
      if (paid >= due) total.classList.add('ok');
      tr.append(th, cell(m, 'insurance'), cell(m, 'car'), total);
      rows.append(tr);
    });

    $('summary').hidden = false;
    $('months-card').hidden = false;
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('show-upcoming').addEventListener('change', () => ledger && render());
    load();
  });
})();
