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

  var WA_SAMPLE_TEXT = [
    '[09.15, 30/11] Catatan: masuk dp desain landing page 750rb',
    '[11.40, 30/11] Catatan: keluar bensin motor 35k',
    '[14.05, 30/11] Catatan: beli kertas struk dan kemasan 48.000',
    '[16.20, 30/11] Catatan: lunas klien toko aksesoris 1,2jt'
  ].join('\n');

  var state = {
    activeView: 'dashboard',
    captureMode: 'quick',
    filterType: 'all',
    filterCategory: 'all',
    searchQuery: '',
    createType: 'in',
    activeReceiptId: null,
    pendingConfirmAction: null,
    quickParsed: null,
    waParsedList: [],
    isRecording: false,
    recognition: null,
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

  function formatCompactRupiah(amount) {
    var abs = Math.abs(Number(amount) || 0);
    if (abs >= 1000000) {
      var jt = abs / 1000000;
      return (jt % 1 === 0 ? String(jt) : jt.toFixed(1).replace('.', ',')) + 'jt';
    }
    if (abs >= 1000) {
      return Math.round(abs / 1000) + 'rb';
    }
    return String(Math.round(abs));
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

  function formatMonthBanner() {
    var d = new Date();
    var months = [
      'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
      'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'
    ];
    return 'RINGKASAN ARUS KAS • ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function formatDayShort(iso) {
    var parts = iso.split('-');
    var d = new Date(
      parseInt(parts[0], 10),
      parseInt(parts[1], 10) - 1,
      parseInt(parts[2], 10)
    );
    var days = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    return days[d.getDay()] + ' ' + parseInt(parts[2], 10);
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

  /* ========================================================================
     SMART TEXT PARSER (BAHASA INDONESIA: KETIK 1 BARIS, VOICE & CHAT WA)
     ======================================================================== */
  function stripWhatsAppPrefix(rawLine) {
    var line = String(rawLine || '').trim();
    // Format [13.20, 30/11/2026] Nama: pesan  atau  [13:20, 30/11] Nama: pesan
    line = line.replace(/^\[[^\]]+\]\s*[^:]{1,40}:\s*/i, '');
    // Format 30/11/26 13.20 - Nama: pesan
    line = line.replace(/^\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?,?\s+\d{1,2}[:.]\d{2}(?:\s*[AP]M)?\s*-\s*[^:]{1,40}:\s*/i, '');
    // Bullet list di awal (-, *, •, 1.)
    line = line.replace(/^([-*•]|\d+[.)])\s+/, '');
    return line.trim();
  }

  function normalizeSpokenNumbers(text) {
    var s = String(text || '');
    // Kasus populer hasil voice bahasa Indonesia
    s = s.replace(/\bsetengah\s+juta\b/gi, '500000');
    s = s.replace(/\bsejuta\b/gi, '1000000');
    s = s.replace(/\bseratus\s+ribu\b/gi, '100000');
    s = s.replace(/\bseribu\b/gi, '1000');
    s = s.replace(/\bseceng\b/gi, '1000');
    s = s.replace(/\bgoceng\b/gi, '5000');
    s = s.replace(/\bceban\b/gi, '10000');
    s = s.replace(/\bgopek\b/gi, '500');

    var satuan = {
      satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5,
      enam: 6, tujuh: 7, delapan: 8, sembilan: 9, sepuluh: 10,
      sebelas: 11, duabelas: 12, lima_belas: 15
    };

    // Pola "dua puluh lima ribu" atau "lima puluh ribu"
    s = s.replace(
      /\b(dua|tiga|empat|lima|enam|tujuh|delapan|sembilan)\s+puluh(?:\s+(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan))?\s+(ribu|rb|juta|jt)\b/gi,
      function (_, tens, ones, unit) {
        var val = (satuan[tens.toLowerCase()] || 0) * 10 + (ones ? (satuan[ones.toLowerCase()] || 0) : 0);
        var mult = unit.toLowerCase().indexOf('j') === 0 ? 1000000 : 1000;
        return String(val * mult);
      }
    );

    // Pola "lima belas ribu"
    s = s.replace(
      /\b(dua|tiga|empat|lima|enam|tujuh|delapan|sembilan)\s+belas\s+(ribu|rb|juta|jt)\b/gi,
      function (_, num, unit) {
        var val = 10 + (satuan[num.toLowerCase()] || 0);
        var mult = unit.toLowerCase().indexOf('j') === 0 ? 1000000 : 1000;
        return String(val * mult);
      }
    );

    // Pola "lima ribu", "dua juta"
    s = s.replace(
      /\b(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas)\s+(ribu|rb|juta|jt)\b/gi,
      function (_, num, unit) {
        var val = satuan[num.toLowerCase()] || 0;
        var mult = unit.toLowerCase().indexOf('j') === 0 ? 1000000 : 1000;
        return String(val * mult);
      }
    );

    return s;
  }

  function extractAmountFromText(text) {
    // 1. Nominal dengan akhiran jt / juta / rb / ribu / k (contoh: 1,2jt, 750rb, 35k, Rp 25 ribu)
    var unitRe = /(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d{1,2})?)\s*(juta|jt|ribu|rb|k)\b/i;
    var m = text.match(unitRe);
    if (m) {
      var rawNum = m[1];
      var unit = m[2].toLowerCase();
      var numeric = 0;

      if (/^\d{1,3}(?:\.\d{3})+$/.test(rawNum)) {
        numeric = parseFloat(rawNum.replace(/\./g, ''));
      } else {
        numeric = parseFloat(rawNum.replace(',', '.'));
      }

      var mult = unit === 'juta' || unit === 'jt' ? 1000000 : 1000;
      var amount = Math.round(numeric * mult);
      if (amount > 0) {
        return { amount: amount, matched: m[0] };
      }
    }

    // 2. Nominal ribuan berformat titik/koma atau angka >= 100 (contoh: Rp 48.000, 150000, 25.000)
    var plainRe = /(?:rp\.?\s*)(\d{1,3}(?:[.,]\d{3})+|\d{3,})|\b(\d{1,3}(?:\.\d{3})+|\d{4,})\b/i;
    var m2 = text.match(plainRe);
    if (m2) {
      var digits = (m2[1] || m2[2] || '').replace(/[.,]/g, '');
      var val = parseInt(digits, 10);
      if (!isNaN(val) && val > 0) {
        return { amount: val, matched: m2[0] };
      }
    }

    return null;
  }

  function detectType(lowerText) {
    var inKeywords = [
      'masuk', 'pemasukan', 'terima', 'diterima', 'dp', 'lunas', 'pelunasan',
      'jual', 'penjualan', 'order', 'pesanan', 'omzet', 'omset', 'gaji',
      'fee', 'komisi', 'transferan', 'cair', 'pendapatan', 'bayaran'
    ];
    var outKeywords = [
      'keluar', 'pengeluaran', 'beli', 'bayar', 'jajan', 'makan', 'kopi',
      'bensin', 'parkir', 'ongkir', 'kirim', 'listrik', 'pulsa', 'kuota',
      'sewa', 'belanja', 'biaya', 'tarik', 'langganan', 'domain', 'hosting'
    ];

    if (/^\+/.test(lowerText)) return 'in';
    if (/^-/.test(lowerText)) return 'out';

    for (var i = 0; i < inKeywords.length; i++) {
      var reIn = new RegExp('\\b' + inKeywords[i] + '\\b', 'i');
      if (reIn.test(lowerText)) return 'in';
    }
    for (var j = 0; j < outKeywords.length; j++) {
      var reOut = new RegExp('\\b' + outKeywords[j] + '\\b', 'i');
      if (reOut.test(lowerText)) return 'out';
    }
    return 'out';
  }

  function detectCategory(lowerText, type) {
    if (type === 'in') {
      if (/\b(dp|lunas|pelunasan|invoice|tagihan)\b/i.test(lowerText)) return 'Pelunasan';
      if (/\b(desain|web|website|jasa|editing|video|servis|service|konsultasi|foto)\b/i.test(lowerText)) return 'Jasa';
      if (/\b(modal|setor|investasi)\b/i.test(lowerText)) return 'Modal';
      return 'Penjualan';
    }

    if (/\b(bensin|bbm|parkir|tol|gojek|grab|ojol|ongkir|kirim|kurir|transport|ekspedisi)\b/i.test(lowerText)) {
      return 'Transportasi';
    }
    if (/\b(bahan|kemasan|packing|kardus|plastik|kertas|stok|kulakan|baku)\b/i.test(lowerText)) {
      return 'Bahan Baku';
    }
    if (/\b(laptop|kabel|tripod|printer|alat|mouse|keyboard|hp|monitor|lampu)\b/i.test(lowerText)) {
      return 'Peralatan';
    }
    return 'Operasional';
  }

  function parseSingleLine(rawInput) {
    var cleaned = stripWhatsAppPrefix(rawInput);
    if (!cleaned) return null;

    var normalized = normalizeSpokenNumbers(cleaned);
    var extracted = extractAmountFromText(normalized);
    if (!extracted || extracted.amount <= 0) return null;

    var lower = normalized.toLowerCase();
    var type = detectType(lower);
    var category = detectCategory(lower, type);

    // Bersihkan nominal dan kata perintah di awal agar keterangan enak dibaca
    var note = normalized.replace(extracted.matched, ' ');
    note = note.replace(/^\s*[+-]\s*/, '');
    note = note.replace(/^\s*(masuk|pemasukan|keluar|pengeluaran)\b[\s:-]*/i, '');
    note = note.replace(/\b(sebesar|senilai|rupiah)\b/gi, ' ');
    note = note.replace(/\s+/g, ' ').replace(/^[,.;:-]+|[,.;:-]+$/g, '').trim();

    if (!note) {
      note = type === 'in' ? 'Pemasukan ' + category : 'Pengeluaran ' + category;
    } else {
      note = note.charAt(0).toUpperCase() + note.slice(1);
    }

    return {
      type: type,
      amount: extracted.amount,
      category: category,
      note: note,
      date: formatISODate(new Date())
    };
  }

  function parseMultiLineWA(rawText) {
    var lines = String(rawText || '').split(/\r?\n/);
    var results = [];
    for (var i = 0; i < lines.length; i++) {
      var parsed = parseSingleLine(lines[i]);
      if (parsed) {
        results.push(parsed);
      }
    }
    return results;
  }

  /* ========================================================================
     DATA CONTOH & STORAGE ENGINE
     ======================================================================== */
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
     TOAST & MODAL HELPER
     ======================================================================== */
  function showToast(message, isError) {
    var region = document.getElementById('toast-region');
    if (!region) return;
    var el = document.createElement('div');
    el.className = 'toast' + (isError ? ' is-error' : '');
    el.textContent = message;
    region.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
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
     RENDERING QUICK CAPTURE PREVIEW (KETIK/SUARA & REKAP WA)
     ======================================================================== */
  function renderQuickPreview(text) {
    var previewEl = document.getElementById('quick-preview');
    var saveBtn = document.getElementById('btn-quick-save');
    var parsed = parseSingleLine(text);
    state.quickParsed = parsed;

    previewEl.innerHTML = '';

    if (!parsed) {
      saveBtn.disabled = true;
      var ph = document.createElement('span');
      ph.className = 'parse-placeholder';
      ph.textContent = text.trim()
        ? 'Tambahkan angka nominal (misal: 25rb, 50.000, atau 1,2jt) agar siap dicatat.'
        : 'Ketik kalimat transaksi atau tekan ikon mic, sistem akan membaca nominal dan kategori otomatis.';
      previewEl.appendChild(ph);
      return;
    }

    saveBtn.disabled = false;

    var wrap = document.createElement('div');
    wrap.className = 'parse-result';

    var left = document.createElement('div');
    left.className = 'parse-result-left';

    var tags = document.createElement('div');
    tags.className = 'parse-tags';

    var typePill = document.createElement('span');
    typePill.className = 'pill-tag ' + (parsed.type === 'in' ? 'pill-in' : 'pill-out');
    typePill.textContent = parsed.type === 'in' ? 'Pemasukan' : 'Pengeluaran';

    var catPill = document.createElement('span');
    catPill.className = 'pill-tag pill-cat';
    catPill.textContent = parsed.category;

    tags.appendChild(typePill);
    tags.appendChild(catPill);

    var noteEl = document.createElement('div');
    noteEl.className = 'parse-note';
    noteEl.textContent = parsed.note;

    left.appendChild(tags);
    left.appendChild(noteEl);

    var amtEl = document.createElement('div');
    amtEl.className = 'parse-amount tabular ' + (parsed.type === 'in' ? 'text-in' : 'text-out');
    amtEl.textContent = (parsed.type === 'in' ? '+ ' : '- ') + formatRupiah(parsed.amount);

    wrap.appendChild(left);
    wrap.appendChild(amtEl);
    previewEl.appendChild(wrap);
  }

  function renderWAPreview(text) {
    var box = document.getElementById('wa-preview-box');
    var saveBtn = document.getElementById('btn-wa-save-all');
    var list = parseMultiLineWA(text);
    state.waParsedList = list;

    box.innerHTML = '';

    if (list.length === 0) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Simpan Semua ke Kas';
      var empty = document.createElement('div');
      empty.className = 'wa-preview-empty';
      empty.textContent = text.trim()
        ? 'Belum ada baris dengan nominal valid yang terdeteksi. Pastikan setiap baris berisi angka (misal 25rb atau 50.000).'
        : 'Tempel rekap chat WA Anda di atas. Timestamp WA otomatis dibersihkan dan langsung dipisah per transaksi.';
      box.appendChild(empty);
      return;
    }

    var totalIn = 0;
    var totalOut = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].type === 'in') totalIn += list[i].amount;
      else totalOut += list[i].amount;
    }

    var summary = document.createElement('div');
    summary.className = 'wa-preview-summary tabular';
    summary.textContent =
      'Terdeteksi ' + list.length + ' transaksi • Masuk ' +
      formatCompactRupiah(totalIn) + ' • Keluar ' + formatCompactRupiah(totalOut);
    box.appendChild(summary);

    for (var j = 0; j < list.length; j++) {
      var row = document.createElement('div');
      row.className = 'wa-preview-item';

      var noteSpan = document.createElement('span');
      noteSpan.className = 'wa-preview-item-note';
      noteSpan.textContent = list[j].note + ' (' + list[j].category + ')';

      var amtSpan = document.createElement('span');
      amtSpan.className = 'wa-preview-item-amt tabular ' + (list[j].type === 'in' ? 'text-in' : 'text-out');
      amtSpan.textContent = (list[j].type === 'in' ? '+' : '-') + formatRupiah(list[j].amount);

      row.appendChild(noteSpan);
      row.appendChild(amtSpan);
      box.appendChild(row);
    }

    saveBtn.disabled = false;
    saveBtn.textContent = 'Simpan Semua (' + list.length + ' Transaksi)';
  }

  /* ========================================================================
     VOICE RECOGNITION (WEB SPEECH API id-ID)
     ======================================================================== */
  function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function updateVoiceSupportStatus() {
    var el = document.getElementById('status-voice');
    var ctor = getSpeechRecognitionCtor();
    if (el) {
      el.textContent = ctor ? 'Didukung (Bahasa Indonesia)' : 'Gunakan Chrome Android / Desktop';
    }
  }

  function stopVoiceRecording() {
    if (state.recognition && state.isRecording) {
      try {
        state.recognition.stop();
      } catch (e) {
        // Abaikan jika sudah berhenti
      }
    }
    state.isRecording = false;
    var micBtn = document.getElementById('btn-voice-mic');
    var inputBox = document.getElementById('quick-input-box');
    var statusEl = document.getElementById('voice-status');
    if (micBtn) micBtn.classList.remove('is-recording');
    if (inputBox) inputBox.classList.remove('is-listening');
    if (statusEl) statusEl.textContent = '';
  }

  function toggleVoiceRecording() {
    if (state.isRecording) {
      stopVoiceRecording();
      return;
    }

    var SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      showToast('Browser ini belum mendukung input suara. Gunakan Chrome atau ketik langsung 1 baris.', true);
      return;
    }

    var recognition = new SpeechCtor();
    recognition.lang = 'id-ID';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    state.recognition = recognition;
    state.isRecording = true;

    var micBtn = document.getElementById('btn-voice-mic');
    var inputBox = document.getElementById('quick-input-box');
    var statusEl = document.getElementById('voice-status');
    var inputEl = document.getElementById('quick-input');

    micBtn.classList.add('is-recording');
    inputBox.classList.add('is-listening');
    statusEl.textContent = 'Mendengarkan... ucapkan misal "keluar beli kopi 25 ribu"';

    recognition.onresult = function (event) {
      var transcript = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      inputEl.value = transcript.trim();
      renderQuickPreview(inputEl.value);
    };

    recognition.onerror = function (event) {
      var errCode = event && event.error ? event.error : 'unknown';
      if (errCode === 'not-allowed') {
        showToast('Izin mikrofon ditolak browser. Aktifkan izin mic untuk memakai input suara.', true);
      } else if (errCode !== 'aborted') {
        showToast('Suara tidak terdengar jelas, silakan coba ulangi atau ketik langsung.', true);
      }
      stopVoiceRecording();
    };

    recognition.onend = function () {
      stopVoiceRecording();
      if (inputEl.value.trim()) {
        renderQuickPreview(inputEl.value);
      }
    };

    try {
      recognition.start();
    } catch (err) {
      stopVoiceRecording();
      showToast('Tidak dapat menyalakan mikrofon pada perangkat ini.', true);
    }
  }

  /* ========================================================================
     RENDERING DASHBOARD, GRAFIK BER-SKALA, & LEDGER TABLE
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
    document.getElementById('dashboard-eyebrow').textContent = formatMonthBanner();
    document.title = name + ' — Pencatatan Kas Cepat & Struk Digital';
  }

  function sortTransactions(list) {
    return list.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return String(b.id).localeCompare(String(a.id));
    });
  }

  function createLedgerRow(item) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ledger-row';
    btn.setAttribute('data-open-receipt', item.id);

    var iconWrap = document.createElement('span');
    iconWrap.className = 'ledger-icon ' + (item.type === 'in' ? 'ledger-icon-in' : 'ledger-icon-out');
    iconWrap.setAttribute('aria-hidden', 'true');
    iconWrap.innerHTML = item.type === 'in'
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>';

    var body = document.createElement('div');
    body.className = 'ledger-body';

    var title = document.createElement('div');
    title.className = 'ledger-title';
    title.textContent = item.note;

    var meta = document.createElement('div');
    meta.className = 'ledger-meta tabular';
    meta.textContent = item.category + ' • ' + formatReadableDate(item.date) + ' • ' + item.id;

    body.appendChild(title);
    body.appendChild(meta);

    var amt = document.createElement('div');
    amt.className = 'ledger-amount tabular ' + (item.type === 'in' ? 'text-in' : 'text-out');
    amt.textContent = (item.type === 'in' ? '+' : '-') + formatRupiah(item.amount);

    btn.appendChild(iconWrap);
    btn.appendChild(body);
    btn.appendChild(amt);
    return btn;
  }

  function renderEmptyBox(container, text, showSampleBtn) {
    container.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'empty-box';

    var p = document.createElement('p');
    p.textContent = text;
    box.appendChild(p);

    if (showSampleBtn) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary';
      btn.textContent = 'Catat Lewat Form Detail';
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
    document.getElementById('metric-income-count').textContent = countIn + ' transaksi';
    document.getElementById('metric-expense-count').textContent = countOut + ' transaksi';
    document.getElementById('metric-count').textContent = String(list.length);
    document.getElementById('nav-trx-count').textContent = String(list.length);

    var sorted = sortTransactions(list);
    var lastCode = sorted.length > 0 ? sorted[0].id : '-';
    document.getElementById('metric-last-code').textContent = 'Kode terakhir: ' + lastCode;

    var ratioBadge = document.getElementById('hero-ratio-badge');
    var barFill = document.getElementById('hero-bar-fill');
    if (balance >= 0) {
      ratioBadge.classList.remove('is-negative');
      ratioBadge.textContent = 'Surplus ' + Math.max(0, ratio) + '%';
      barFill.style.background = '#4ADE80';
      barFill.style.width = (totalIn > 0 ? Math.min(100, Math.max(6, ratio)) : 0) + '%';
    } else {
      ratioBadge.classList.add('is-negative');
      ratioBadge.textContent = 'Defisit';
      barFill.style.background = '#FDA4AF';
      barFill.style.width = '100%';
    }

    renderChart(list);

    var recentEl = document.getElementById('recent-list');
    recentEl.innerHTML = '';
    if (sorted.length === 0) {
      renderEmptyBox(recentEl, 'Belum ada transaksi. Coba ketik di kotak Catat Cepat di atas.', false);
      return;
    }

    var limit = Math.min(4, sorted.length);
    for (var j = 0; j < limit; j++) {
      recentEl.appendChild(createLedgerRow(sorted[j]));
    }
  }

  function renderChart(list) {
    var wrap = document.getElementById('cashflow-chart');
    var hoverInfo = document.getElementById('chart-hover-info');
    wrap.innerHTML = '';

    var buckets = [];
    var bucketMap = {};
    for (var i = 6; i >= 0; i--) {
      var iso = daysAgoISO(i);
      var item = {
        iso: iso,
        label: formatDayShort(iso),
        fullDate: formatReadableDate(iso),
        income: 0,
        expense: 0
      };
      buckets.push(item);
      bucketMap[iso] = item;
    }

    for (var j = 0; j < list.length; j++) {
      var t = list[j];
      if (bucketMap[t.date]) {
        if (t.type === 'in') bucketMap[t.date].income += Number(t.amount) || 0;
        else bucketMap[t.date].expense += Number(t.amount) || 0;
      }
    }

    var maxVal = 200000;
    for (var k = 0; k < buckets.length; k++) {
      if (buckets[k].income > maxVal) maxVal = buckets[k].income;
      if (buckets[k].expense > maxVal) maxVal = buckets[k].expense;
    }
    // Bulatkan skala atas agar angka sumbu Y rapi
    var stepBase = maxVal >= 1000000 ? 500000 : 100000;
    var niceMax = Math.ceil(maxVal / stepBase) * stepBase;

    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 480 184');
    svg.setAttribute('class', 'chart-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Grafik arus kas tujuh hari terakhir');

    var leftPad = 48;
    var rightEdge = 468;
    var topY = 14;
    var bottomY = 146;
    var height = bottomY - topY;

    // Sumbu Y + Garis panduan horizontal
    var ticks = [0, 0.5, 1];
    for (var g = 0; g < ticks.length; g++) {
      var y = Math.round(bottomY - ticks[g] * height);
      var line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', String(leftPad));
      line.setAttribute('x2', String(rightEdge));
      line.setAttribute('y1', String(y));
      line.setAttribute('y2', String(y));
      line.setAttribute('stroke', g === 0 ? '#D4D4CE' : '#ECECE8');
      line.setAttribute('stroke-width', '1');
      if (g > 0) line.setAttribute('stroke-dasharray', '3 3');
      svg.appendChild(line);

      var yLabel = document.createElementNS(ns, 'text');
      yLabel.setAttribute('x', String(leftPad - 8));
      yLabel.setAttribute('y', String(y + 4));
      yLabel.setAttribute('text-anchor', 'end');
      yLabel.setAttribute('fill', '#8A8C94');
      yLabel.setAttribute('font-size', '10.5');
      yLabel.setAttribute('font-weight', '600');
      yLabel.textContent = ticks[g] === 0 ? '0' : formatCompactRupiah(niceMax * ticks[g]);
      svg.appendChild(yLabel);
    }

    var slotWidth = (rightEdge - leftPad) / buckets.length;

    for (var b = 0; b < buckets.length; b++) {
      (function (bucket, idx) {
        var xStart = leftPad + idx * slotWidth;
        var centerX = xStart + slotWidth / 2;
        var inH = bucket.income > 0 ? Math.max(6, Math.round((bucket.income / niceMax) * height)) : 3;
        var outH = bucket.expense > 0 ? Math.max(6, Math.round((bucket.expense / niceMax) * height)) : 3;

        var group = document.createElementNS(ns, 'g');
        group.setAttribute('class', 'chart-bar-hit');

        var hitBg = document.createElementNS(ns, 'rect');
        hitBg.setAttribute('class', 'bar-bg');
        hitBg.setAttribute('x', String(Math.round(xStart + 3)));
        hitBg.setAttribute('y', String(topY));
        hitBg.setAttribute('width', String(Math.round(slotWidth - 6)));
        hitBg.setAttribute('height', String(height));
        hitBg.setAttribute('rx', '8');
        hitBg.setAttribute('fill', 'transparent');
        group.appendChild(hitBg);

        var rectIn = document.createElementNS(ns, 'rect');
        rectIn.setAttribute('x', String(Math.round(centerX - 14)));
        rectIn.setAttribute('y', String(bottomY - inH));
        rectIn.setAttribute('width', '12');
        rectIn.setAttribute('height', String(inH));
        rectIn.setAttribute('rx', '4');
        rectIn.setAttribute('fill', bucket.income > 0 ? '#15803D' : '#E8E8E4');
        group.appendChild(rectIn);

        var rectOut = document.createElementNS(ns, 'rect');
        rectOut.setAttribute('x', String(Math.round(centerX + 2)));
        rectOut.setAttribute('y', String(bottomY - outH));
        rectOut.setAttribute('width', '12');
        rectOut.setAttribute('height', String(outH));
        rectOut.setAttribute('rx', '4');
        rectOut.setAttribute('fill', bucket.expense > 0 ? '#DC2626' : '#E8E8E4');
        group.appendChild(rectOut);

        var xLabel = document.createElementNS(ns, 'text');
        xLabel.setAttribute('x', String(Math.round(centerX)));
        xLabel.setAttribute('y', '168');
        xLabel.setAttribute('text-anchor', 'middle');
        xLabel.setAttribute('fill', idx === buckets.length - 1 ? '#111214' : '#8A8C94');
        xLabel.setAttribute('font-size', '10.5');
        xLabel.setAttribute('font-weight', idx === buckets.length - 1 ? '700' : '500');
        xLabel.textContent = bucket.label;
        group.appendChild(xLabel);

        var showDetail = function () {
          hoverInfo.textContent =
            bucket.fullDate + ' — Masuk ' + formatRupiah(bucket.income) +
            ' • Keluar ' + formatRupiah(bucket.expense);
        };
        group.addEventListener('mouseenter', showDetail);
        group.addEventListener('click', showDetail);

        svg.appendChild(group);
      })(buckets[b], b);
    }

    wrap.appendChild(svg);
  }

  function renderTransactionList() {
    var query = state.searchQuery.trim().toLowerCase();
    var filtered = sortTransactions(state.data.transactions).filter(function (item) {
      if (state.filterType !== 'all' && item.type !== state.filterType) return false;
      if (state.filterCategory !== 'all' && item.category !== state.filterCategory) return false;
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

    // Gunakan tabel bersih di Desktop (>= 768px) dan ledger list di Mobile
    if (window.innerWidth >= 768) {
      var table = document.createElement('table');
      table.className = 'ledger-table';

      var thead = document.createElement('thead');
      thead.innerHTML =
        '<tr>' +
        '<th>Tanggal & Kode</th>' +
        '<th>Keterangan</th>' +
        '<th>Kategori</th>' +
        '<th class="col-right">Nominal</th>' +
        '</tr>';
      table.appendChild(thead);

      var tbody = document.createElement('tbody');
      for (var j = 0; j < filtered.length; j++) {
        var item = filtered[j];
        var tr = document.createElement('tr');
        tr.setAttribute('data-open-receipt', item.id);

        var tdDate = document.createElement('td');
        var dMain = document.createElement('div');
        dMain.className = 'td-date tabular';
        dMain.textContent = formatReadableDate(item.date);
        var dCode = document.createElement('div');
        dCode.className = 'td-code tabular';
        dCode.textContent = item.id;
        tdDate.appendChild(dMain);
        tdDate.appendChild(dCode);

        var tdNote = document.createElement('td');
        var noteDiv = document.createElement('div');
        noteDiv.className = 'td-note';
        noteDiv.textContent = item.note;
        tdNote.appendChild(noteDiv);

        var tdCat = document.createElement('td');
        var catSpan = document.createElement('span');
        catSpan.className = 'td-cat';
        catSpan.textContent = item.category;
        tdCat.appendChild(catSpan);

        var tdAmt = document.createElement('td');
        tdAmt.className = 'td-amount tabular ' + (item.type === 'in' ? 'text-in' : 'text-out');
        tdAmt.textContent = (item.type === 'in' ? '+ ' : '- ') + formatRupiah(item.amount);

        tr.appendChild(tdDate);
        tr.appendChild(tdNote);
        tr.appendChild(tdCat);
        tr.appendChild(tdAmt);
        tbody.appendChild(tr);
      }

      table.appendChild(tbody);
      container.appendChild(table);
    } else {
      var listWrap = document.createElement('div');
      listWrap.className = 'ledger-list';
      for (var k = 0; k < filtered.length; k++) {
        listWrap.appendChild(createLedgerRow(filtered[k]));
      }
      container.appendChild(listWrap);
    }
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
      state.data.transactions.length + ' catatan (~' + sizeKb + ' KB)';
  }

  function renderAll() {
    renderBrand();
    renderDashboard();
    renderTransactionList();
    updateStorageStatus();
  }

  /* ========================================================================
     NAVIGASI & AKSI TRANSAKSI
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

  function switchCaptureMode(mode) {
    state.captureMode = mode;
    var tabs = document.querySelectorAll('[data-capture-mode]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('is-active', tabs[i].getAttribute('data-capture-mode') === mode);
    }
    document.getElementById('pane-quick').classList.toggle('is-active', mode === 'quick');
    document.getElementById('pane-wa').classList.toggle('is-active', mode === 'wa');
    if (mode !== 'quick') stopVoiceRecording();
  }

  function addParsedTransactions(items) {
    if (!items || items.length === 0) return false;
    var createdCodes = [];
    for (var i = 0; i < items.length; i++) {
      var row = items[i];
      var code = generateNextCode(state.data.transactions, row.date);
      state.data.transactions.unshift({
        id: code,
        type: row.type,
        amount: row.amount,
        category: row.category,
        note: row.note,
        date: row.date,
        createdAt: new Date().toISOString()
      });
      createdCodes.push(code);
    }
    if (saveData(state.data)) {
      renderAll();
      return createdCodes;
    }
    return false;
  }

  /* ========================================================================
     MODAL FORM DETAIL & STRUK DIGITAL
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
     EVENT BINDING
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
    document.addEventListener('click', function (event) {
      var navEl = event.target.closest('[data-nav]');
      if (navEl) {
        switchView(navEl.getAttribute('data-nav'));
        return;
      }

      var modeEl = event.target.closest('[data-capture-mode]');
      if (modeEl) {
        switchCaptureMode(modeEl.getAttribute('data-capture-mode'));
        return;
      }

      var exampleEl = event.target.closest('[data-example]');
      if (exampleEl) {
        var inputEl = document.getElementById('quick-input');
        inputEl.value = exampleEl.getAttribute('data-example');
        renderQuickPreview(inputEl.value);
        inputEl.focus();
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

      if (event.target.classList && event.target.classList.contains('modal-backdrop')) {
        closeModal(event.target.id);
      }
    });

    // Quick Capture: Ketik 1 baris & Voice Mic
    var quickInput = document.getElementById('quick-input');
    quickInput.addEventListener('input', function (e) {
      renderQuickPreview(e.target.value);
    });

    document.getElementById('btn-voice-mic').addEventListener('click', toggleVoiceRecording);

    document.getElementById('quick-form').addEventListener('submit', function (event) {
      event.preventDefault();
      if (!state.quickParsed) return;
      var codes = addParsedTransactions([state.quickParsed]);
      if (codes) {
        quickInput.value = '';
        renderQuickPreview('');
        showToast('Tercatat instan: ' + codes[0]);
      }
    });

    // Quick Capture: Tempel Rekap Chat WA
    var waTextarea = document.getElementById('wa-textarea');
    waTextarea.addEventListener('input', function (e) {
      renderWAPreview(e.target.value);
    });

    document.getElementById('btn-fill-wa-sample').addEventListener('click', function () {
      waTextarea.value = WA_SAMPLE_TEXT;
      renderWAPreview(waTextarea.value);
    });

    document.getElementById('btn-wa-save-all').addEventListener('click', function () {
      if (!state.waParsedList.length) return;
      var count = state.waParsedList.length;
      var codes = addParsedTransactions(state.waParsedList);
      if (codes) {
        waTextarea.value = '';
        renderWAPreview('');
        showToast(count + ' transaksi dari rekap WA berhasil disimpan.');
      }
    });

    // Modal Form Detail
    var openIds = ['btn-open-create-desktop', 'btn-open-create-mobile', 'btn-open-create-list'];
    for (var i = 0; i < openIds.length; i++) {
      var btn = document.getElementById(openIds[i]);
      if (btn) btn.addEventListener('click', openCreateModal);
    }

    document.getElementById('trx-date').addEventListener('change', function (e) {
      document.getElementById('trx-code').value = generateNextCode(
        state.data.transactions,
        e.target.value
      );
    });

    document.getElementById('trx-amount').addEventListener('input', function (e) {
      var digits = e.target.value.replace(/\D/g, '');
      e.target.value = digits ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '';
      document.getElementById('trx-amount-error').textContent = '';
    });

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

        var codes = addParsedTransactions([{
          type: state.createType,
          amount: amount,
          category: categoryVal,
          note: noteVal,
          date: dateVal
        }]);
        if (codes) {
          closeModal('modal-create');
          showToast('Transaksi ' + codes[0] + ' berhasil dicatat.');
        }
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Search & filter
    document.getElementById('search-input').addEventListener('input', function (e) {
      state.searchQuery = e.target.value;
      renderTransactionList();
    });

    document.getElementById('category-filter').addEventListener('change', function (e) {
      state.filterCategory = e.target.value;
      renderTransactionList();
    });

    // Responsif re-render tabel vs list saat resize melewati 768px
    var lastIsDesktop = window.innerWidth >= 768;
    window.addEventListener('resize', function () {
      var nowDesktop = window.innerWidth >= 768;
      if (nowDesktop !== lastIsDesktop) {
        lastIsDesktop = nowDesktop;
        renderTransactionList();
      }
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

    // Pengaturan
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

    document.getElementById('btn-confirm-cancel').addEventListener('click', function () {
      state.pendingConfirmAction = null;
      closeModal('modal-confirm');
    });

    document.getElementById('btn-confirm-ok').addEventListener('click', function () {
      var action = state.pendingConfirmAction;
      state.pendingConfirmAction = null;
      closeModal('modal-confirm');
      if (typeof action === 'function') action();
    });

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
          swStatus.textContent = 'Terdaftar & Aktif (v2)';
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
    updateVoiceSupportStatus();
    renderAll();
    registerServiceWorker();
  }

  // Ekspor parser untuk keperluan pengujian otomatis di Node bila dipanggil
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      parseSingleLine: parseSingleLine,
      parseMultiLineWA: parseMultiLineWA
    };
  } else {
    init();
  }
})();
