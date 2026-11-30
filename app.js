(function () {
  'use strict';

  var STORAGE_KEY = 'notakas_v1';
  var SCHEMA_VERSION = 1;

  var CATEGORIES = {
    in: ['Penjualan', 'Jasa', 'Pelunasan', 'Modal', 'Lainnya'],
    out: ['Operasional', 'Bahan Baku', 'Transportasi', 'Peralatan', 'Lainnya']
  };

  var ALL_CATEGORIES = [
    'Penjualan',
    'Jasa',
    'Pelunasan',
    'Modal',
    'Operasional',
    'Bahan Baku',
    'Transportasi',
    'Peralatan',
    'Lainnya'
  ];

  var state = {
    activeView: 'dashboard',
    filterType: 'all',
    filterCategory: 'all',
    searchQuery: '',
    createType: 'in',
    activeReceiptId: null,
    pendingConfirmAction: null,
    data: null
  };

  /* ========================================================================
     UTILITAS TANGGAL, FORMATTER & PENOMORAN OTOMATIS (MAX + 1)
     ======================================================================== */
  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function pad3(n) {
    if (n < 10) return '00' + n;
    if (n < 100) return '0' + n;
    return String(n);
  }

  function formatISODate(dateObj) {
    return (
      dateObj.getFullYear() +
      '-' +
      pad2(dateObj.getMonth() + 1) +
      '-' +
      pad2(dateObj.getDate())
    );
  }

  function daysAgoISO(daysAgo) {
    var d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return formatISODate(d);
  }

  function formatRupiah(amount) {
    var num = Number(amount) || 0;
    var prefix = num < 0 ? '-Rp ' : 'Rp ';
    var abs = Math.abs(Math.round(num));
    return prefix + abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function formatReadableDate(iso) {
    if (!iso) return '-';
    var parts = String(iso).split('-');
    if (parts.length !== 3) return iso;
    var months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
      'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
    ];
    var mIdx = parseInt(parts[1], 10) - 1;
    var mName = months[mIdx] || parts[1];
    return parseInt(parts[2], 10) + ' ' + mName + ' ' + parts[0];
  }

  function formatShortDay(iso) {
    var parts = iso.split('-');
    var d = new Date(
      parseInt(parts[0], 10),
      parseInt(parts[1], 10) - 1,
      parseInt(parts[2], 10)
    );
    var days = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    return days[d.getDay()];
  }

  function generateNextCode(transactions, dateStr) {
    var yyyymm = String(dateStr || formatISODate(new Date()))
      .replace(/-/g, '')
      .slice(0, 6);
    var prefix = 'TRX-' + yyyymm + '-';
    var maxSeq = 0;

    for (var i = 0; i < transactions.length; i++) {
      var id = String(transactions[i].id || '');
      if (id.indexOf(prefix) === 0) {
        var tail = parseInt(id.slice(prefix.length), 10);
        if (!isNaN(tail) && tail > maxSeq) {
          maxSeq = tail;
        }
      }
    }
    return prefix + pad3(maxSeq + 1);
  }

  function createSampleData() {
    var d0 = daysAgoISO(0);
    var d1 = daysAgoISO(1);
    var d2 = daysAgoISO(2);
    var d3 = daysAgoISO(3);
    var d5 = daysAgoISO(5);
    var ym = d0.replace(/-/g, '').slice(0, 6);

    return {
      version: SCHEMA_VERSION,
      settings: {
        businessName: 'NotaKas',
        tagline: 'Kas & Struk Ringkas'
      },
      transactions: [
        {
          id: 'TRX-' + ym + '-006',
          type: 'in',
          amount: 1450000,
          category: 'Jasa',
          note: 'Pembuatan Landing Page UMKM Kedai Kopi',
          date: d0,
          createdAt: new Date().toISOString()
        },
        {
          id: 'TRX-' + ym + '-005',
          type: 'out',
          amount: 215000,
          category: 'Operasional',
          note: 'Langganan domain dan keperluan kerja bulanan',
          date: d0,
          createdAt: new Date().toISOString()
        },
        {
          id: 'TRX-' + ym + '-004',
          type: 'in',
          amount: 650000,
          category: 'Penjualan',
          note: 'Pesanan 2 paket template katalog produk',
          date: d1,
          createdAt: new Date().toISOString()
        },
        {
          id: 'TRX-' + ym + '-003',
          type: 'out',
          amount: 180000,
          category: 'Bahan Baku',
          note: 'Belanja kemasan dan cetak kartu terima kasih',
          date: d2,
          createdAt: new Date().toISOString()
        },
        {
          id: 'TRX-' + ym + '-002',
          type: 'in',
          amount: 980000,
          category: 'Pelunasan',
          note: 'Pelunasan invoice klien Toko Aksesoris',
          date: d3,
          createdAt: new Date().toISOString()
        },
        {
          id: 'TRX-' + ym + '-001',
          type: 'out',
          amount: 120000,
          category: 'Transportasi',
          note: 'Pengiriman barang dan bensin operasional',
          date: d5,
          createdAt: new Date().toISOString()
        }
      ]
    };
  }

  /* ========================================================================
     STORAGE ENGINE (LOCAL-FIRST + QUOTA GUARD)
     ======================================================================== */
  function loadData() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        var initial = createSampleData();
        saveData(initial);
        return initial;
      }
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.transactions)) {
        throw new Error('Skema tidak valid');
      }
      if (!parsed.settings) {
        parsed.settings = { businessName: 'NotaKas', tagline: 'Kas & Struk Ringkas' };
      }
      return parsed;
    } catch (err) {
      var fallback = createSampleData();
      saveData(fallback);
      return fallback;
    }
  }

  function saveData(payload) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (err) {
      if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
        showToast('Penyimpanan browser penuh. Unduh backup JSON lalu bersihkan data lama.', true);
      } else {
        showToast('Gagal menyimpan data ke browser.', true);
      }
      return false;
    }
  }

  /* ========================================================================
     TOAST & KONFIRMASI KUSTOM
     ======================================================================== */
  function showToast(message, isError) {
    var region = document.getElementById('toast-region');
    if (!region) return;
    var el = document.createElement('div');
    el.className = 'toast' + (isError ? ' is-error' : '');
    el.textContent = message;
    region.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }, 3200);
  }

  function openConfirm(title, description, onConfirm) {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-desc').textContent = description;
    state.pendingConfirmAction = onConfirm;
    openModal('modal-confirm');
  }

  function openModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.add('is-open');
    el.setAttribute('aria-hidden', 'false');
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('is-open');
    el.setAttribute('aria-hidden', 'true');
  }

  /* ========================================================================
     RENDERING UI (ANTI-XSS VIA TEXTCONTENT)
     ======================================================================== */
  function renderBrand() {
    var name = state.data.settings.businessName || 'NotaKas';
    var tagline = state.data.settings.tagline || 'Kas & Struk Ringkas';

    document.getElementById('sidebar-biz-name').textContent = name;
    document.getElementById('sidebar-biz-tagline').textContent = tagline;
    document.getElementById('mobile-biz-name').textContent = name;
    document.getElementById('mobile-biz-tagline').textContent = tagline;
    document.getElementById('input-biz-name').value = name;
    document.getElementById('input-biz-tagline').value = tagline;
    document.title = name + ' — Pencatatan Kas & Struk Ringkas';
  }

  function createTransactionRow(item) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'trx-row';
    btn.setAttribute('data-open-receipt', item.id);

    var main = document.createElement('div');
    main.className = 'trx-main';

    var meta = document.createElement('div');
    meta.className = 'trx-top-meta';

    var codeTag = document.createElement('span');
    codeTag.className = 'trx-code-tag tabular';
    codeTag.textContent = item.id;

    var catTag = document.createElement('span');
    catTag.className = 'trx-cat-tag';
    catTag.textContent = item.category;

    meta.appendChild(codeTag);
    meta.appendChild(catTag);

    var noteEl = document.createElement('div');
    noteEl.className = 'trx-note';
    noteEl.textContent = item.note;

    var dateEl = document.createElement('div');
    dateEl.className = 'trx-date tabular';
    dateEl.textContent = formatReadableDate(item.date);

    main.appendChild(meta);
    main.appendChild(noteEl);
    main.appendChild(dateEl);

    var right = document.createElement('div');
    right.className = 'trx-right';

    var amountEl = document.createElement('div');
    amountEl.className = 'trx-amount tabular ' + (item.type === 'in' ? 'is-in' : 'is-out');
    amountEl.textContent = (item.type === 'in' ? '+ ' : '- ') + formatRupiah(item.amount);

    var hintEl = document.createElement('div');
    hintEl.className = 'trx-hint';
    hintEl.textContent = 'Lihat struk';

    right.appendChild(amountEl);
    right.appendChild(hintEl);

    btn.appendChild(main);
    btn.appendChild(right);
    return btn;
  }

  function renderEmptyBox(container, text, showAddBtn) {
    container.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'empty-box';

    var p = document.createElement('p');
    p.textContent = text;
    box.appendChild(p);

    if (showAddBtn) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.textContent = 'Catat Transaksi Pertama';
      btn.addEventListener('click', openCreateModal);
      box.appendChild(btn);
    }
    container.appendChild(box);
  }

  function renderDashboard() {
    var list = state.data.transactions;
    var totalIn = 0;
    var totalOut = 0;
    var countIn = 0;
    var countOut = 0;

    for (var i = 0; i < list.length; i++) {
      var amt = Number(list[i].amount) || 0;
      if (list[i].type === 'in') {
        totalIn += amt;
        countIn += 1;
      } else {
        totalOut += amt;
        countOut += 1;
      }
    }

    var balance = totalIn - totalOut;
    var ratio = totalIn > 0 ? Math.round((balance / totalIn) * 100) : 0;

    document.getElementById('metric-balance').textContent = formatRupiah(balance);
    document.getElementById('metric-income').textContent = formatRupiah(totalIn);
    document.getElementById('metric-expense').textContent = formatRupiah(totalOut);
    document.getElementById('metric-income-count').textContent = countIn + ' catatan masuk';
    document.getElementById('metric-expense-count').textContent = countOut + ' catatan keluar';
    document.getElementById('metric-count').textContent = String(list.length);
    document.getElementById('nav-trx-count').textContent = String(list.length);

    var lastCode = list.length > 0 ? list[0].id : '-';
    document.getElementById('metric-last-code').textContent = 'Nomor terakhir: ' + lastCode;

    var ratioBadge = document.getElementById('hero-ratio-badge');
    var barFill = document.getElementById('hero-bar-fill');
    if (balance >= 0) {
      ratioBadge.classList.remove('is-negative');
      ratioBadge.textContent = 'Surplus ' + Math.max(0, ratio) + '%';
      barFill.style.background = '#16A34A';
      barFill.style.width = Math.min(100, Math.max(6, ratio)) + '%';
    } else {
      ratioBadge.classList.add('is-negative');
      ratioBadge.textContent = 'Defisit';
      barFill.style.background = '#E04F5F';
      barFill.style.width = '100%';
    }

    renderChart(list);

    var recentEl = document.getElementById('recent-list');
    recentEl.innerHTML = '';
    if (list.length === 0) {
      renderEmptyBox(recentEl, 'Belum ada catatan transaksi yang tersimpan.', true);
      return;
    }

    var sorted = sortTransactions(list);
    var limit = Math.min(5, sorted.length);
    for (var j = 0; j < limit; j++) {
      recentEl.appendChild(createTransactionRow(sorted[j]));
    }
  }

  function renderChart(list) {
    var wrap = document.getElementById('cashflow-chart');
    wrap.innerHTML = '';

    var buckets = [];
    var bucketMap = {};
    for (var i = 6; i >= 0; i--) {
      var iso = daysAgoISO(i);
      var item = { iso: iso, label: formatShortDay(iso), income: 0, expense: 0 };
      buckets.push(item);
      bucketMap[iso] = item;
    }

    for (var j = 0; j < list.length; j++) {
      var t = list[j];
      if (bucketMap[t.date]) {
        if (t.type === 'in') {
          bucketMap[t.date].income += Number(t.amount) || 0;
        } else {
          bucketMap[t.date].expense += Number(t.amount) || 0;
        }
      }
    }

    var maxVal = 100000;
    for (var k = 0; k < buckets.length; k++) {
      if (buckets[k].income > maxVal) maxVal = buckets[k].income;
      if (buckets[k].expense > maxVal) maxVal = buckets[k].expense;
    }

    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 420 200');
    svg.setAttribute('class', 'chart-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Grafik arus kas tujuh hari terakhir');

    // Garis panduan horizontal tipis
    var guideY = [30, 90, 150];
    for (var g = 0; g < guideY.length; g++) {
      var line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', '12');
      line.setAttribute('x2', '408');
      line.setAttribute('y1', String(guideY[g]));
      line.setAttribute('y2', String(guideY[g]));
      line.setAttribute('stroke', '#E4E4E7');
      line.setAttribute('stroke-width', '1');
      if (g < 2) {
        line.setAttribute('stroke-dasharray', '3 3');
      }
      svg.appendChild(line);
    }

    var chartTop = 26;
    var chartBottom = 150;
    var chartHeight = chartBottom - chartTop;
    var slotWidth = 396 / buckets.length;

    for (var b = 0; b < buckets.length; b++) {
      var groupX = 12 + b * slotWidth;
      var centerX = groupX + slotWidth / 2;
      var inH = buckets[b].income > 0 ? Math.max(6, Math.round((buckets[b].income / maxVal) * chartHeight)) : 3;
      var outH = buckets[b].expense > 0 ? Math.max(6, Math.round((buckets[b].expense / maxVal) * chartHeight)) : 3;

      var rectIn = document.createElementNS(ns, 'rect');
      rectIn.setAttribute('x', String(Math.round(centerX - 15)));
      rectIn.setAttribute('y', String(chartBottom - inH));
      rectIn.setAttribute('width', '13');
      rectIn.setAttribute('height', String(inH));
      rectIn.setAttribute('rx', '4');
      rectIn.setAttribute('fill', buckets[b].income > 0 ? '#16A34A' : '#E4E4E7');
      svg.appendChild(rectIn);

      var rectOut = document.createElementNS(ns, 'rect');
      rectOut.setAttribute('x', String(Math.round(centerX + 2)));
      rectOut.setAttribute('y', String(chartBottom - outH));
      rectOut.setAttribute('width', '13');
      rectOut.setAttribute('height', String(outH));
      rectOut.setAttribute('rx', '4');
      rectOut.setAttribute('fill', buckets[b].expense > 0 ? '#E04F5F' : '#E4E4E7');
      svg.appendChild(rectOut);

      var text = document.createElementNS(ns, 'text');
      text.setAttribute('x', String(Math.round(centerX)));
      text.setAttribute('y', '174');
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('fill', '#71717A');
      text.setAttribute('font-size', '11');
      text.setAttribute('font-weight', '600');
      text.textContent = buckets[b].label;
      svg.appendChild(text);
    }

    wrap.appendChild(svg);
  }

  function sortTransactions(list) {
    return list.slice().sort(function (a, b) {
      if (a.date !== b.date) {
        return a.date < b.date ? 1 : -1;
      }
      return String(b.id).localeCompare(String(a.id));
    });
  }

  function renderTransactionList() {
    var query = state.searchQuery.trim().toLowerCase();
    var filtered = sortTransactions(state.data.transactions).filter(function (item) {
      if (state.filterType !== 'all' && item.type !== state.filterType) {
        return false;
      }
      if (state.filterCategory !== 'all' && item.category !== state.filterCategory) {
        return false;
      }
      if (query) {
        var hay = (item.id + ' ' + item.category + ' ' + item.note + ' ' + item.date).toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });

    var neto = 0;
    for (var i = 0; i < filtered.length; i++) {
      neto += filtered[i].type === 'in' ? Number(filtered[i].amount) : -Number(filtered[i].amount);
    }

    document.getElementById('filter-result-label').textContent =
      'Menampilkan ' + filtered.length + ' transaksi';
    document.getElementById('filter-result-total').textContent =
      'Neto: ' + formatRupiah(neto);

    var container = document.getElementById('full-transaction-list');
    container.innerHTML = '';

    if (filtered.length === 0) {
      renderEmptyBox(
        container,
        'Tidak ada transaksi yang cocok dengan filter atau kata pencarian Anda.',
        state.data.transactions.length === 0
      );
      return;
    }

    var listWrap = document.createElement('div');
    listWrap.className = 'trx-list';
    for (var j = 0; j < filtered.length; j++) {
      listWrap.appendChild(createTransactionRow(filtered[j]));
    }
    container.appendChild(listWrap);
  }

  function renderAll() {
    renderBrand();
    renderDashboard();
    renderTransactionList();
    updateStorageStatus();
  }

  function updateStorageStatus() {
    var sizeKb = 0;
    try {
      var raw = localStorage.getItem(STORAGE_KEY) || '';
      sizeKb = Math.max(1, Math.round(raw.length / 1024));
    } catch (e) {
      sizeKb = 0;
    }
    document.getElementById('status-storage').textContent =
      'Aktif (' + state.data.transactions.length + ' data, ~' + sizeKb + ' KB)';
  }

  /* ========================================================================
     NAVIGASI INSTAN (0 DETIK)
     ======================================================================== */
  function switchView(viewName) {
    state.activeView = viewName;
    var views = document.querySelectorAll('.view');
    for (var i = 0; i < views.length; i++) {
      views[i].classList.toggle('is-active', views[i].id === 'view-' + viewName);
    }

    var navBtns = document.querySelectorAll('[data-nav]');
    for (var j = 0; j < navBtns.length; j++) {
      var target = navBtns[j].getAttribute('data-nav');
      if (navBtns[j].classList.contains('nav-link') || navBtns[j].classList.contains('bottom-nav-item')) {
        navBtns[j].classList.toggle('is-active', target === viewName);
      }
    }

    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /* ========================================================================
     MODAL CATAT TRANSAKSI & STRUK DIGITAL
     ======================================================================== */
  function populateCreateCategories(type) {
    var select = document.getElementById('trx-category');
    select.innerHTML = '';
    var list = CATEGORIES[type] || CATEGORIES.in;
    for (var i = 0; i < list.length; i++) {
      var opt = document.createElement('option');
      opt.value = list[i];
      opt.textContent = list[i];
      select.appendChild(opt);
    }
  }

  function setCreateType(type) {
    state.createType = type;
    var pills = document.querySelectorAll('[data-trx-type]');
    for (var i = 0; i < pills.length; i++) {
      var pType = pills[i].getAttribute('data-trx-type');
      pills[i].classList.remove('is-selected-in', 'is-selected-out');
      if (pType === type) {
        pills[i].classList.add(type === 'in' ? 'is-selected-in' : 'is-selected-out');
      }
    }
    populateCreateCategories(type);
  }

  function openCreateModal() {
    var today = formatISODate(new Date());
    document.getElementById('trx-date').value = today;
    document.getElementById('trx-code').value = generateNextCode(state.data.transactions, today);
    document.getElementById('trx-amount').value = '';
    document.getElementById('trx-note').value = '';
    document.getElementById('trx-amount-error').textContent = '';
    setCreateType('in');
    openModal('modal-create');
    window.setTimeout(function () {
      document.getElementById('trx-amount').focus();
    }, 60);
  }

  function openReceiptModal(trxId) {
    var found = null;
    for (var i = 0; i < state.data.transactions.length; i++) {
      if (state.data.transactions[i].id === trxId) {
        found = state.data.transactions[i];
        break;
      }
    }
    if (!found) return;

    state.activeReceiptId = found.id;
    var badge = document.getElementById('receipt-type-badge');
    badge.textContent = found.type === 'in' ? 'BUKTI PEMASUKAN' : 'BUKTI PENGELUARAN';
    badge.classList.toggle('is-out', found.type === 'out');

    document.getElementById('receipt-biz-title').textContent =
      state.data.settings.businessName || 'NotaKas';
    document.getElementById('receipt-biz-tagline').textContent =
      state.data.settings.tagline || 'Kas & Struk Ringkas';
    document.getElementById('receipt-amount').textContent = formatRupiah(found.amount);
    document.getElementById('receipt-code').textContent = found.id;
    document.getElementById('receipt-date').textContent = formatReadableDate(found.date);
    document.getElementById('receipt-category').textContent = found.category;
    document.getElementById('receipt-note').textContent = found.note;

    openModal('modal-receipt');
  }

  function deleteTransactionById(trxId) {
    state.data.transactions = state.data.transactions.filter(function (item) {
      return item.id !== trxId;
    });
    if (saveData(state.data)) {
      closeModal('modal-receipt');
      renderAll();
      showToast('Transaksi ' + trxId + ' berhasil dihapus.');
    }
  }

  /* ========================================================================
     EXPORT / IMPORT JSON BACKUP
     ======================================================================== */
  function exportBackupJson() {
    var blob = new Blob([JSON.stringify(state.data, null, 2)], {
      type: 'application/json'
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'backup-notakas-' + formatISODate(new Date()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('File backup JSON berhasil diunduh.');
  }

  function handleImportJson(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (ev) {
      try {
        var parsed = JSON.parse(String(ev.target.result || ''));
        if (!parsed || !Array.isArray(parsed.transactions)) {
          throw new Error('Format tidak sesuai');
        }
        var cleanTransactions = [];
        for (var i = 0; i < parsed.transactions.length; i++) {
          var row = parsed.transactions[i];
          if (!row || !row.id || !row.amount) continue;
          cleanTransactions.push({
            id: String(row.id),
            type: row.type === 'out' ? 'out' : 'in',
            amount: Math.abs(Number(row.amount)) || 0,
            category: String(row.category || 'Lainnya'),
            note: String(row.note || '-'),
            date: String(row.date || formatISODate(new Date())),
            createdAt: String(row.createdAt || new Date().toISOString())
          });
        }
        state.data = {
          version: SCHEMA_VERSION,
          settings: {
            businessName: String((parsed.settings && parsed.settings.businessName) || 'NotaKas'),
            tagline: String((parsed.settings && parsed.settings.tagline) || 'Kas & Struk Ringkas')
          },
          transactions: cleanTransactions
        };
        if (saveData(state.data)) {
          renderAll();
          showToast('Backup berhasil dipulihkan (' + cleanTransactions.length + ' transaksi).');
        }
      } catch (err) {
        showToast('File backup tidak valid. Pastikan memakai file JSON dari NotaKas.', true);
      }
    };
    reader.readAsText(file);
  }

  /* ========================================================================
     EVENT BINDING (SAFE DELEGATION & ANTI-FREEZE)
     ======================================================================== */
  function initCategoryFilterOptions() {
    var select = document.getElementById('category-filter');
    for (var i = 0; i < ALL_CATEGORIES.length; i++) {
      var opt = document.createElement('option');
      opt.value = ALL_CATEGORIES[i];
      opt.textContent = ALL_CATEGORIES[i];
      select.appendChild(opt);
    }
  }

  function bindEvents() {
    // Event delegation global untuk navigasi, modal, dan klik baris transaksi
    document.addEventListener('click', function (event) {
      var navEl = event.target.closest('[data-nav]');
      if (navEl) {
        switchView(navEl.getAttribute('data-nav'));
        return;
      }

      var receiptTrigger = event.target.closest('[data-open-receipt]');
      if (receiptTrigger) {
        openReceiptModal(receiptTrigger.getAttribute('data-open-receipt'));
        return;
      }

      var closeTrigger = event.target.closest('[data-close-modal]');
      if (closeTrigger) {
        closeModal(closeTrigger.getAttribute('data-close-modal'));
        return;
      }

      var typeTrigger = event.target.closest('[data-trx-type]');
      if (typeTrigger) {
        setCreateType(typeTrigger.getAttribute('data-trx-type'));
        return;
      }

      var filterTrigger = event.target.closest('[data-type-filter]');
      if (filterTrigger) {
        state.filterType = filterTrigger.getAttribute('data-type-filter');
        var segs = document.querySelectorAll('[data-type-filter]');
        for (var i = 0; i < segs.length; i++) {
          segs[i].classList.toggle('is-active', segs[i] === filterTrigger);
        }
        renderTransactionList();
        return;
      }

      // Klik backdrop untuk tutup modal
      if (event.target.classList && event.target.classList.contains('modal-backdrop')) {
        closeModal(event.target.id);
      }
    });

    // Tombol buka modal catat
    var openIds = [
      'btn-open-create-desktop',
      'btn-open-create-mobile',
      'btn-open-create-hero',
      'btn-open-create-list'
    ];
    for (var i = 0; i < openIds.length; i++) {
      var btn = document.getElementById(openIds[i]);
      if (btn) btn.addEventListener('click', openCreateModal);
    }

    // Update kode otomatis ketika tanggal diubah di form catat
    document.getElementById('trx-date').addEventListener('change', function (e) {
      document.getElementById('trx-code').value = generateNextCode(
        state.data.transactions,
        e.target.value
      );
    });

    // Format ribuan otomatis saat mengetik nominal
    document.getElementById('trx-amount').addEventListener('input', function (e) {
      var digits = e.target.value.replace(/\D/g, '');
      e.target.value = digits ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '';
      document.getElementById('trx-amount-error').textContent = '';
    });

    // Submit form tambah transaksi
    document.getElementById('create-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var submitBtn = document.getElementById('btn-submit-trx');
      submitBtn.disabled = true;

      try {
        var rawDigits = document.getElementById('trx-amount').value.replace(/\D/g, '');
        var amount = parseInt(rawDigits, 10);
        if (isNaN(amount) || amount <= 0) {
          document.getElementById('trx-amount-error').textContent =
            'Masukkan nominal lebih besar dari 0.';
          submitBtn.disabled = false;
          return;
        }

        var dateVal = document.getElementById('trx-date').value || formatISODate(new Date());
        var categoryVal = document.getElementById('trx-category').value || 'Lainnya';
        var noteVal = document.getElementById('trx-note').value.trim();
        if (!noteVal) {
          showToast('Keterangan transaksi wajib diisi.', true);
          submitBtn.disabled = false;
          return;
        }

        var freshCode = generateNextCode(state.data.transactions, dateVal);
        state.data.transactions.unshift({
          id: freshCode,
          type: state.createType,
          amount: amount,
          category: categoryVal,
          note: noteVal,
          date: dateVal,
          createdAt: new Date().toISOString()
        });

        if (saveData(state.data)) {
          closeModal('modal-create');
          renderAll();
          showToast('Transaksi ' + freshCode + ' berhasil dicatat.');
        }
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Search & filter kategori
    document.getElementById('search-input').addEventListener('input', function (e) {
      state.searchQuery = e.target.value;
      renderTransactionList();
    });

    document.getElementById('category-filter').addEventListener('change', function (e) {
      state.filterCategory = e.target.value;
      renderTransactionList();
    });

    // Aksi struk
    document.getElementById('btn-print-receipt').addEventListener('click', function () {
      window.print();
    });

    document.getElementById('btn-delete-receipt').addEventListener('click', function () {
      var targetId = state.activeReceiptId;
      if (!targetId) return;
      openConfirm(
        'Hapus Transaksi',
        'Transaksi ' + targetId + ' akan dihapus permanen dari catatan kas Anda.',
        function () {
          deleteTransactionById(targetId);
        }
      );
    });

    // Pengaturan identitas
    document.getElementById('settings-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var nameVal = document.getElementById('input-biz-name').value.trim();
      var tagVal = document.getElementById('input-biz-tagline').value.trim();
      if (!nameVal) {
        showToast('Nama usaha tidak boleh kosong.', true);
        return;
      }
      state.data.settings.businessName = nameVal;
      state.data.settings.tagline = tagVal || 'Kas & Struk Ringkas';
      if (saveData(state.data)) {
        renderBrand();
        showToast('Identitas usaha berhasil diperbarui.');
      }
    });

    // Backup & data demo
    document.getElementById('btn-export-quick').addEventListener('click', exportBackupJson);
    document.getElementById('btn-export-json').addEventListener('click', exportBackupJson);

    document.getElementById('input-import-json').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      handleImportJson(file);
      e.target.value = '';
    });

    document.getElementById('btn-load-sample').addEventListener('click', function () {
      openConfirm(
        'Muat Data Contoh',
        'Data saat ini akan diganti dengan 6 contoh transaksi awal agar tampilan siap didemokan.',
        function () {
          state.data = createSampleData();
          if (saveData(state.data)) {
            renderAll();
            showToast('Data contoh berhasil dimuat ulang.');
          }
        }
      );
    });

    document.getElementById('btn-reset-all').addEventListener('click', function () {
      openConfirm(
        'Kosongkan Semua Data',
        'Seluruh riwayat transaksi di browser ini akan dihapus. Pastikan Anda sudah mengunduh backup JSON jika masih diperlukan.',
        function () {
          state.data.transactions = [];
          if (saveData(state.data)) {
            renderAll();
            showToast('Seluruh catatan transaksi berhasil dikosongkan.');
          }
        }
      );
    });

    // Modal konfirmasi
    document.getElementById('btn-confirm-cancel').addEventListener('click', function () {
      state.pendingConfirmAction = null;
      closeModal('modal-confirm');
    });

    document.getElementById('btn-confirm-ok').addEventListener('click', function () {
      var action = state.pendingConfirmAction;
      state.pendingConfirmAction = null;
      closeModal('modal-confirm');
      if (typeof action === 'function') {
        action();
      }
    });

    // Tombol Escape untuk menutup modal aktif
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        closeModal('modal-confirm');
        closeModal('modal-create');
        closeModal('modal-receipt');
      }
    });
  }

  function registerServiceWorker() {
    var swStatus = document.getElementById('status-sw');
    if (!('serviceWorker' in navigator)) {
      swStatus.textContent = 'Tidak didukung browser ini';
      return;
    }

    window.addEventListener('load', function () {
      navigator.serviceWorker
        .register('./sw.js')
        .then(function () {
          swStatus.textContent = 'Terdaftar & Aktif (Offline Siap)';
        })
        .catch(function () {
          swStatus.textContent = 'Aktif saat dibuka lewat HTTPS / GitHub Pages';
        });
    });
  }

  function init() {
    state.data = loadData();
    initCategoryFilterOptions();
    bindEvents();
    renderAll();
    registerServiceWorker();
  }

  init();
})();
