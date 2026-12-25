/* HamsOne Store — koneksi ke backend API (https://api.hamsone.my.id).
   Harga & stok resmi diambil dari API; konstanta di bawah hanya fallback
   kalau API tidak bisa dijangkau. */
(function () {
  'use strict';

  var API = 'https://api.hamsone.my.id';
  var WA_ADMIN = 'https://wa.me/6281289002318';

  var PRODUCTS = {
    netflix: { name: 'Netflix 30 Hari', unit: 'profile', price: 24000, max: 5, group: 'netflix', emoji: '🎬' },
    vidio: { name: 'Vidio Platinum Mobile 1B', unit: 'akun', price: 18000, max: 999 },
    'muse-reff': { name: 'Reff Muse AI', unit: 'reff', price: 1800, max: 500 },
    'muse-acc': { name: 'Muse ACC + 31B', unit: 'akun', price: 50000, max: 10 },
    'muse-acc-4b': { name: 'Muse ACC + 4B', unit: 'akun', price: 15000, max: 10 }
  };
  /* Produk akun siap pakai: pola stok/garansi sama. */
  function isAcc(id) { return id === 'muse-acc' || id === 'muse-acc-4b'; }
  /* Kode referral Muse AI: selalu tepat 6 huruf/angka kapital
     (keputusan user 1 Des 2026 — link tidak lagi diterima). Satu
     konstanta supaya aturan ini gampang diubah di satu tempat. */
  /* Katalog live dari /api/products (produk utama + grup varian).
     Varian didaftarkan ke PRODUCTS supaya checkout/pembayaran/
     sukses/cek pesanan mengenal nama, harga, dan batas qty-nya.
     Harga tetap live dari API, tidak ada hardcode varian. */
  var CATALOG = { byId: {}, groups: [], categories: [] };
  var catalogPromise = null;
  function fetchProducts() {
    if (!catalogPromise) {
      catalogPromise = api('/api/products').then(function (data) {
        (data.products || []).forEach(function (p) {
          CATALOG.byId[p.id] = p;
          if (p.kind === 'variant') {
            PRODUCTS[p.id] = {
              name: p.name, unit: p.group === 'netflix' ? 'profile' : 'akun', price: p.price,
              max: p.max_qty || 5, group: p.group, emoji: p.emoji
            };
          }
        });
        CATALOG.groups = data.groups || [];
        CATALOG.categories = data.categories || [];
        return data;
      });
    }
    return catalogPromise;
  }
  var REFF_CODE_RE = /^[A-Z0-9]{6}$/;
  var STATUS = {
    pending: ['Menunggu pembayaran', 'warn'],
    paid: ['Selesai', 'ok'],
    paid_unfulfilled: ['Lunas — hubungi admin', 'warn'],
    expired: ['Kedaluwarsa', 'bad'],
    cancelled: ['Dibatalkan', 'bad'],
    failed: ['Gagal', 'bad']
  };

  /* Biaya layanan QRIS dibebankan ke pembeli (fee_bearer=customer,
     disetel di dashboard BeliBayar 30 Nov 2026): 0,7% untuk nominal
     di bawah Rp100.000, 0,71% mulai Rp100.000. BeliBayar memakai
     GROSS-UP, bukan base + ceil(base x rate): total kotor yang
     dibayar = ceil(total / (1 - rate)), fee = gross - total.
     Tier rate diambil dari total dasar (base); perilaku tepat di
     batas tier (total = Rp100.000) belum terverifikasi di gateway.
     Terverifikasi cocok dengan gateway: 1x reff Rp1.800 -> gross
     Rp1.813 (fee 13); 2x reff Rp3.600 -> Rp3.626 (fee 26);
     100x reff Rp180.000 -> Rp181.288 (fee 1.288);
     1x Netflix Rp24.000 -> Rp24.170 (fee 170);
     2x Netflix Rp48.000 -> Rp48.339 (fee 339).
     Angka di checkout ini estimasi; yang tampil di halaman
     pembayaran adalah angka persis dari BeliBayar (payment.amount
     = total kotor yang harus dibayar). */
  function qrisFee(total) {
    var rate = total < 100000 ? 0.007 : 0.0071;
    return Math.ceil(total / (1 - rate)) - total;
  }
  function qrisRateLabel(total) {
    return total < 100000 ? '0,7%' : '0,71%';
  }

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function rp(n) { return 'Rp' + Number(n || 0).toLocaleString('id-ID'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var params = new URLSearchParams(location.search);

  function fmtDate(ts) {
    if (!ts) return '—';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date(ts * 1000)) + ' WIB';
    } catch (e) {
      return new Date(ts * 1000).toLocaleString('id-ID');
    }
  }

  function api(path, opts) {
    opts = opts || {};
    if (!opts.signal && typeof AbortController !== 'undefined') {
      var ctrl = new AbortController();
      opts.signal = ctrl.signal;
      setTimeout(function () { ctrl.abort(); }, 15000);
    }
    return fetch(API + path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var msg = (data && data.detail) || ('HTTP ' + res.status);
          if (msg && typeof msg === 'object') msg = msg.error || 'stok_tidak_cukup';
          throw new Error(msg);
        }
        return data;
      });
    }).catch(function (err) {
      if (err instanceof TypeError || (err && err.name === 'AbortError')) throw new Error('Tidak bisa terhubung ke server. Periksa koneksi internet kamu lalu coba lagi.');
      throw err;
    });
  }

  /* ---- Email pembeli (sessionStorage) ----
     Kontrak backend baru: GET /api/orders/{ref} dan /refresh
     mengembalikan respons LENGKAP (PII + deliveries) hanya bila ?email=
     cocok dengan buyer_email; tanpa email yang cocok, respons
     TEREDUKSI (tanpa buyer_*, tanpa deliveries — tapi tetap membawa
     payments/QR, jadi halaman pembayaran tidak pernah diblokir).
     Email disimpan di sessionStorage (bukan localStorage): cukup hidup
     selama sesi belanja, tidak menempel permanen di perangkat. */
  var BUYER_EMAIL_KEY = 'hs_buyer_email';
  function getBuyerEmail() {
    try { return sessionStorage.getItem(BUYER_EMAIL_KEY) || ''; } catch (e) { return ''; }
  }
  function setBuyerEmail(email) {
    try {
      if (email) sessionStorage.setItem(BUYER_EMAIL_KEY, email);
      else sessionStorage.removeItem(BUYER_EMAIL_KEY);
    } catch (e) { /* storage tidak tersedia: lanjut tanpa email */ }
  }
  /* Tambah ?email=<tersimpan> ke path /api/orders/... bila ada email
     tersimpan. Path lain (produk, voucher, recent-orders) tidak disentuh. */
  function orderPath(path) {
    var email = getBuyerEmail();
    if (!email) return path;
    return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'email=' + encodeURIComponent(email);
  }

  function showErr(box, msg) {
    if (!box) return;
    box.textContent = msg;
    box.classList.add('on');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function loadingHtml(text) {
    return '<div class="card pad-lg center"><div class="spin"></div><p class="muted">' + esc(text || 'Memuat…') + '</p></div>';
  }

  function statusBadge(status) {
    var s = STATUS[status] || [status, ''];
    return '<span class="badge ' + s[1] + '">' + esc(s[0]) + '</span>';
  }

  function productName(id) {
    if (PRODUCTS[id] && PRODUCTS[id].name) return PRODUCTS[id].name;
    if (CATALOG.byId[id]) return CATALOG.byId[id].name;
    return id;
  }

  /* Halaman produk per product_id (dipakai link "Ganti pesanan" /
     "Pesan lagi" di pembayaran, sukses, dan cek pesanan). */
  function productPage(id) {
    if (id === 'netflix') return 'netflix';
    if (id === 'vidio') return 'vidio';
    if (id === 'muse-acc') return 'muse-acc';
    if (id === 'muse-acc-4b') return 'muse-acc-4b';
    if (id === 'muse-reff') return 'muse-ai';
    /* Varian: halaman grupnya (mis. capcut-7-hari -> capcut). */
    var p = CATALOG.byId[id] || PRODUCTS[id];
    if (p && p.group) return p.group;
    return './#produk';
  }

  /* Voucher pada respons order: backend mengirim field voucher
     (objek {code, discount_pct, discount_amount}) atau field datar
     voucher_code / discount_amount. Dua bentuk ditangani supaya
     tampilan tidak pecah bila backend memakai salah satunya. */
  function voucherOf(order) {
    if (!order) return null;
    var v = order.voucher;
    if (v && typeof v === 'object') {
      return { code: v.code || v.voucher_code || '', pct: v.discount_pct, amount: v.discount_amount };
    }
    if (order.voucher_code || order.discount_amount) {
      return { code: order.voucher_code || '', pct: order.discount_pct, amount: order.discount_amount };
    }
    return null;
  }

  /* Link/tombol beli yang masih .is-disabled tidak boleh bisa diklik.
     pointer-events:none di CSS hanya menahan klik mouse; Enter lewat
     keyboard tetap memicu click, jadi cegah juga di sini. */
  document.addEventListener('click', function (e) {
    var dis = e.target.closest ? e.target.closest('a.is-disabled, button.is-disabled') : null;
    if (dis) e.preventDefault();
  });

  /* Link nav/footer ke halaman yang sedang dibuka: jangan reload penuh
     (kedip/glitch + lompat ke atas), tapi scroll halus ke atas saja. */
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('.nav-links a, .footer-in a') : null;
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href.charAt(0) === '#') return;
    var u;
    try { u = new URL(href, location.href); } catch (err) { return; }
    if (u.hash) return;
    var here = location.pathname.replace(/\/$/, '');
    var there = u.pathname.replace(/\/$/, '');
    if (u.origin === location.origin && there === here) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  /* Modal reseller: klik "Reseller" (nav, footer, kartu beranda) buka
     popup berisi keuntungan, syarat, dan tombol daftar WA — tanpa
     pindah halaman. */
  function closeResellerModal() {
    var m = document.getElementById('reseller-modal');
    if (!m) return;
    m.classList.remove('open');
    document.body.style.overflow = '';
  }
  document.addEventListener('click', function (e) {
    var open = e.target.closest ? e.target.closest('[data-open-reseller]') : null;
    if (open) {
      e.preventDefault();
      var m = document.getElementById('reseller-modal');
      if (!m) return;
      m.classList.add('open');
      document.body.style.overflow = 'hidden';
      var nav = document.getElementById('nav');
      if (nav) nav.classList.remove('open');
      return;
    }
    var close = e.target.closest ? e.target.closest('[data-close-reseller]') : null;
    if (close) closeResellerModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeResellerModal();
  });

  /* Salin (untuk konten yang dirender dinamis; yang statis sudah diurus app.js) */
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-copy]') : null;
    if (!b) return;
    var text = b.getAttribute('data-copy') || '';
    function done() {
      var o = b.textContent; b.textContent = 'Tersalin';
      setTimeout(function () { b.textContent = o; }, 1200);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, done);
    } else { done(); }
  });

  /* ---- Stok live di badge produk (index, netflix, muse-ai) ---- */
  function initStock() {
    var badges = $$('[data-stock-for]');
    if (!badges.length && !$$('[data-buy-for]').length
        && !document.getElementById('catalog')) return;
    fetchProducts().then(function (data) {
      renderCatalog();
      renderReady();
      var byId = {};
      (data.products || []).forEach(function (p) { byId[p.id] = p; });
      /* Harga (price dari /api/products): elemen [data-price-for]
         diisi harga live supaya harga yang diubah dari admin langsung
         tampil di kartu produk & halaman produk, bukan cuma di
         checkout. Hardcode di HTML hanya fallback sebelum JS jalan
         atau saat API gagal. Sekalian sinkronkan PRODUCTS supaya
         hitungan JS lain pakai harga live. */
      $$('[data-price-for]').forEach(function (el) {
        var p = byId[el.getAttribute('data-price-for')];
        if (!p || typeof p.price !== 'number') return;
        if (PRODUCTS[p.id]) PRODUCTS[p.id].price = p.price;
        /* Total di halaman produk: data-total menyimpan harga satuan
           yang dipakai app.js (qty x data-total). Sinkronkan juga
           supaya total ikut harga live, bukan hardcode lama. */
        if (el.hasAttribute('data-total')) {
          el.setAttribute('data-total', String(p.price));
          var qtyInput = $('.qty input');
          var q = qtyInput ? (parseInt(qtyInput.value, 10) || 1) : 1;
          el.textContent = rp(q * p.price);
          return;
        }
        var small = el.querySelector('small');
        if (small) {
          el.innerHTML = rp(p.price) + ' <small>/ ' + (PRODUCTS[p.id] ? PRODUCTS[p.id].unit : '') + '</small>';
        } else {
          el.textContent = rp(p.price);
        }
      });
      /* Jumlah terjual (sold_count dari /api/products): elemen
         [data-sold-for] hidden di HTML; hanya tampil bila API
         mengirim sold_count > 0. API lama / nilai 0 = tetap
         hidden, tanpa placeholder rusak. Angka dari API, bukan
         hardcode. */
      $$('[data-sold-for]').forEach(function (el) {
        var p = byId[el.getAttribute('data-sold-for')];
        var n = p ? p.sold_count : null;
        if (typeof n !== 'number' || n <= 0) return;
        el.textContent = Math.floor(n).toLocaleString('id-ID') + ' terjual';
        el.hidden = false;
      });
      badges.forEach(function (el) {
        var p = byId[el.getAttribute('data-stock-for')];
        if (!p) return;
        if (p.id === 'netflix') {
          if (p.closed) {
            el.className = 'badge warn';
            el.textContent = 'Maintenance';
          } else if (p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' profile';
          } else {
            el.className = 'badge bad';
            el.textContent = 'Stok habis';
          }
        } else if (p.id === 'vidio') {
          if (p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' akun';
          } else {
            el.className = 'badge bad';
            el.textContent = 'Stok habis';
          }
        } else if (isAcc(p.id)) {
          /* available_real null = stok belum diketahui (fail-open:
             anggap tersedia, backend jadi backstop). */
          if (typeof p.available_real === 'number' && p.available_real === 0) {
            el.className = 'badge bad';
            el.textContent = 'Stok habis';
          } else if (typeof p.available_real === 'number' && p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' akun';
          } else {
            el.className = 'badge ok';
            el.textContent = 'Tersedia';
          }
        } else if (p.kind === 'variant') {
          if (p.closed) {
            el.className = 'badge warn';
            el.textContent = 'Maintenance';
          } else if (p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' akun';
          } else {
            el.className = 'badge bad';
            el.textContent = 'Stok kosong';
          }
        } else {
          el.className = 'badge ok';
          el.textContent = 'Tersedia';
        }
      });
      $$('[data-buy-for]').forEach(function (btn) {
        var p = byId[btn.getAttribute('data-buy-for')];
        if (!p) return;
        if (p.id === 'netflix' && p.available_real <= 0) {
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = p.closed ? 'Maintenance' : 'Stok habis';
          var note = $('#stock-note');
          if (note) {
            if (p.closed && p.closed_message) note.textContent = p.closed_message;
            note.hidden = false;
          }
        } else if (p.id === 'netflix') {
          /* Stok dikonfirmasi tersedia: aktifkan tombol yang sejak
             first paint nonaktif. */
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        } else if (p.id === 'vidio' && p.available_real <= 0) {
          /* Sama seperti Netflix: Vidio berbasis stok, tombol
             nonaktif saat stok habis. */
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = 'Stok habis';
          var vidioNote = $('#stock-note');
          if (vidioNote) vidioNote.hidden = false;
        } else if (p.id === 'vidio') {
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        } else if (isAcc(p.id) && p.available_real === 0) {
          /* Reff sengaja tidak masuk sini: available_real 0 dari API
             untuk reff BUKAN stok habis. */
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = 'Stok habis';
          var accNote = $('#stock-note');
          if (accNote) accNote.hidden = false;
        } else if (isAcc(p.id)) {
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        } else if (p.kind === 'variant' && p.available_real <= 0) {
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = p.closed ? 'Maintenance' : 'Stok kosong';
        } else if (p.kind === 'variant') {
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        }
      });
    }).catch(function () {
      /* API tidak terjangkau: jangan tampilkan klaim stok apa pun.
         Badge Netflix jadi netral, tombol beli tetap nonaktif —
         checkout juga butuh API, jadi tidak ada pembelian yang lolos. */
      var catalogBox = document.getElementById('catalog');
      if (catalogBox) {
        catalogBox.innerHTML = '<p class="muted">Produk belum bisa '
          + 'dimuat. Periksa koneksi internet kamu lalu muat ulang '
          + 'halaman ini.</p>';
      }
      badges.forEach(function (el) {
        if (el.getAttribute('data-stock-for') === 'netflix' || el.getAttribute('data-stock-for') === 'vidio') {
          el.className = 'badge';
          el.textContent = 'Stok tidak diketahui';
        }
      });
    });
  }

  /* ---- Social proof: "Baru saja dibeli" (beranda) ----
     Kartu di-render dari /api/recent-orders (pembelian asli saja,
     nama sudah disamarkan di backend). Section ber-hidden sampai
     fetch pertama berhasil dan orders tidak kosong; fetch gagal
     atau orders kosong = section tetap hidden. */
  function relTime(ts) {
    var diff = Math.max(0, Math.floor(Date.now() / 1000) - (ts || 0));
    if (diff < 5 * 60) return 'baru saja';
    if (diff < 60 * 60) return Math.floor(diff / 60) + ' menit lalu';
    if (diff < 24 * 3600) return Math.floor(diff / 3600) + ' jam lalu';
    if (diff < 48 * 3600) return 'kemarin';
    return Math.floor(diff / (24 * 3600)) + ' hari lalu';
  }

  var recentAnimated = false;
  function fetchRecent() {
    var list = document.getElementById('recent-list');
    if (!list) return;
    api('/api/recent-orders').then(function (data) {
      var orders = (data && data.orders) || [];
      if (!orders.length) return; /* tetap hidden */
      var cardsHtml = orders.map(function (o) {
        var initial = o.channel === 'telegram' ? 'T' : (o.name || '?').charAt(0).toUpperCase();
        return '<article class="recent-card' + (recentAnimated ? ' in' : '') + '">' +
          '<span class="recent-ava" aria-hidden="true">' + esc(initial) + '</span>' +
          '<div><b>' + esc(o.name) + '</b> <span class="recent-verified">✓ Terverifikasi</span>' +
          '<div class="muted" style="font-size:.9rem">membeli ' + esc(o.product) + ' ×' + Number(o.qty || 1) + '</div>' +
          '<div class="recent-time">' + esc(relTime(o.created_at)) + '</div></div></article>';
      }).join('');
      /* Gandakan isi sekali agar marquee bisa berputar tanpa lompat */
      list.innerHTML = cardsHtml + cardsHtml;
      startRecentAuto();
      var section = document.getElementById('recent');
      if (section) section.hidden = false;
      if (recentAnimated) return; /* re-fetch: render ulang tanpa animasi */
      recentAnimated = true;
      var cards = $$('.recent-card', list);
      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            var idx = cards.indexOf(entry.target);
            setTimeout(function () { entry.target.classList.add('in'); }, idx * 90);
            io.unobserve(entry.target);
          });
        }, { threshold: 0.2 });
        cards.forEach(function (c) { io.observe(c); });
      } else {
        cards.forEach(function (c) { c.classList.add('in'); });
      }
    }).catch(function () { /* gagal: section tetap hidden */ });
  }

  /* ---- Marquee halus + geser mouse "Baru saja dibeli" ----
     Kartu digandakan sekali saat render agar putarannya mulus tanpa
     lompat saat balik ke awal. Gerak kontinu ±50px/detik; jeda 6 detik
     setelah disentuh/diseret, dan diam kalau section tidak terlihat
     atau tab tidak aktif. Mouse bisa menyeret baris (tanpa menyeleksi
     teks); sentuhan tetap pakai swipe bawaan.
     Penggeraknya setInterval (bukan requestAnimationFrame): rAF
     di-throttle browser sampai nyaris berhenti di beberapa kondisi,
     sementara interval tetap jalan (min. 1Hz) — dengan dt dari jam
     dinding, kecepatannya tetap ±50px/detik di semua kondisi. */
  var recentTimer = null;
  var recentLastMs = 0;
  var recentSetW = 0;
  var recentPausedUntil = 0;
  var recentAutoWired = false;
  var recentDragging = false;
  function recentTick() {
    var list = document.getElementById('recent-list');
    if (!list) { if (recentTimer) { clearInterval(recentTimer); recentTimer = null; } return; }
    var now = Date.now();
    if (document.hidden || recentDragging || now < recentPausedUntil) {
      recentLastMs = now; /* jangan menumpuk dt selama jeda */
      return;
    }
    var r = list.getBoundingClientRect();
    if (r.bottom >= 0 && r.top <= window.innerHeight &&
        list.scrollWidth > list.clientWidth + 4) {
      if (recentSetW <= 0) {
        /* Section sempat hidden saat start — ukur ulang begitu terlihat */
        var cs = list.querySelectorAll('.recent-card');
        recentSetW = (cs.length > 1)
          ? cs[Math.floor(cs.length / 2)].offsetLeft - cs[0].offsetLeft
          : 0;
      }
      /* dt dari JAM DINDING (Date.now): kecepatan berbasis waktu
         nyata, bukan jumlah frame. */
      var dt = Math.min(1000, now - (recentLastMs || now));
      var next = list.scrollLeft + dt * 0.05;
      if (recentSetW > 0) next %= recentSetW;
      list.scrollLeft = next;
    }
    recentLastMs = now;
  }
  function startRecentAuto() {
    var list = document.getElementById('recent-list');
    if (!list) return;
    /* Lebar satu set kartu (jarak kartu pertama ke kartu pertama
       set ganda) — titik putar marquee yang mulus. */
    var cards = list.querySelectorAll('.recent-card');
    recentSetW = (cards.length > 1)
      ? cards[Math.floor(cards.length / 2)].offsetLeft - cards[0].offsetLeft
      : 0;
    if (recentTimer) return; /* loop sudah jalan */
    recentLastMs = 0;
    recentTimer = setInterval(recentTick, 25);
    if (recentAutoWired) return;
    recentAutoWired = true;
    /* Jeda 6 detik setelah disentuh / scroll manual */
    ['pointerdown', 'wheel', 'touchstart'].forEach(function (ev) {
      list.addEventListener(ev, function () {
        recentPausedUntil = Date.now() + 6000;
      }, { passive: true });
    });
    /* Geser pakai mouse: tahan + seret */
    var dragX = 0, dragScroll = 0;
    list.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      recentDragging = true;
      dragX = e.clientX;
      dragScroll = list.scrollLeft;
      list.classList.add('dragging');
      list.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    list.addEventListener('pointermove', function (e) {
      if (!recentDragging || e.pointerType !== 'mouse') return;
      list.scrollLeft = dragScroll - (e.clientX - dragX);
    });
    function endDrag() {
      if (!recentDragging) return;
      recentDragging = false;
      list.classList.remove('dragging');
      recentPausedUntil = Date.now() + 6000;
    }
    list.addEventListener('pointerup', endDrag);
    list.addEventListener('pointercancel', endDrag);
  }

  /* ---- Beranda: katalog per kategori ----
     Semua produk (utama + grup varian) dirender dari /api/products
     dengan satu komponen kartu yang sama: banner aspect ratio
     tetap, tinggi kartu seragam, tipografi satu keluarga font.
     Kategori: Streaming (Netflix, Disney+, YouTube), AI (Reff,
     ACC, Gemini), Musik, Editing & Desain, Lainnya. Produk utama
     di depan kategorinya; grup yang berstok & laris di depan.
     API gagal = pesan muat ulang, tanpa klaim harga/stok palsu. */
  var CATEGORY_EMOJI = {
    'Streaming': '🎬', 'AI': '🤖', 'Musik': '🎵',
    'Editing & Desain': '🎨', 'Lainnya': '🧩'
  };
  var MAIN_CARDS = {
    'muse-reff': { name: 'Reff Muse AI', unit: 'reff', price: 1800, max: 500 },
    'muse-acc': { name: 'Muse ACC + 31B', unit: 'akun', price: 50000, max: 10 },
    'muse-acc-4b': { name: 'Muse ACC + 4B', unit: 'akun', price: 15000, max: 10 }
  };
  /* Produk akun siap pakai: pola stok/garansi sama. */
  function isAcc(id) { return id === 'muse-acc' || id === 'muse-acc-4b'; }
  /* Kode referral Muse AI: selalu tepat 6 huruf/angka kapital
     (keputusan user 1 Des 2026 — link tidak lagi diterima). Satu
     konstanta supaya aturan ini gampang diubah di satu tempat. */
  /* Katalog live dari /api/products (produk utama + grup varian).
     Varian didaftarkan ke PRODUCTS supaya checkout/pembayaran/
     sukses/cek pesanan mengenal nama, harga, dan batas qty-nya.
     Harga tetap live dari API, tidak ada hardcode varian. */
  var CATALOG = { byId: {}, groups: [], categories: [] };
  var catalogPromise = null;
  function fetchProducts() {
    if (!catalogPromise) {
      catalogPromise = api('/api/products').then(function (data) {
        (data.products || []).forEach(function (p) {
          CATALOG.byId[p.id] = p;
          if (p.kind === 'variant') {
            PRODUCTS[p.id] = {
              name: p.name, unit: p.group === 'netflix' ? 'profile' : 'akun', price: p.price,
              max: p.max_qty || 5, group: p.group, emoji: p.emoji
            };
          }
        });
        CATALOG.groups = data.groups || [];
        CATALOG.categories = data.categories || [];
        return data;
      });
    }
    return catalogPromise;
  }
  var REFF_CODE_RE = /^[A-Z0-9]{6}$/;
  var STATUS = {
    pending: ['Menunggu pembayaran', 'warn'],
    paid: ['Selesai', 'ok'],
    paid_unfulfilled: ['Lunas — hubungi admin', 'warn'],
    expired: ['Kedaluwarsa', 'bad'],
    cancelled: ['Dibatalkan', 'bad'],
    failed: ['Gagal', 'bad']
  };

  /* Biaya layanan QRIS dibebankan ke pembeli (fee_bearer=customer,
     disetel di dashboard BeliBayar 30 Nov 2026): 0,7% untuk nominal
     di bawah Rp100.000, 0,71% mulai Rp100.000. BeliBayar memakai
     GROSS-UP, bukan base + ceil(base x rate): total kotor yang
     dibayar = ceil(total / (1 - rate)), fee = gross - total.
     Tier rate diambil dari total dasar (base); perilaku tepat di
     batas tier (total = Rp100.000) belum terverifikasi di gateway.
     Terverifikasi cocok dengan gateway: 1x reff Rp1.800 -> gross
     Rp1.813 (fee 13); 2x reff Rp3.600 -> Rp3.626 (fee 26);
     100x reff Rp180.000 -> Rp181.288 (fee 1.288);
     1x Netflix Rp24.000 -> Rp24.170 (fee 170);
     2x Netflix Rp48.000 -> Rp48.339 (fee 339).
     Angka di checkout ini estimasi; yang tampil di halaman
     pembayaran adalah angka persis dari BeliBayar (payment.amount
     = total kotor yang harus dibayar). */
  function qrisFee(total) {
    var rate = total < 100000 ? 0.007 : 0.0071;
    return Math.ceil(total / (1 - rate)) - total;
  }
  function qrisRateLabel(total) {
    return total < 100000 ? '0,7%' : '0,71%';
  }

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function rp(n) { return 'Rp' + Number(n || 0).toLocaleString('id-ID'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var params = new URLSearchParams(location.search);

  function fmtDate(ts) {
    if (!ts) return '—';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date(ts * 1000)) + ' WIB';
    } catch (e) {
      return new Date(ts * 1000).toLocaleString('id-ID');
    }
  }

  function api(path, opts) {
    opts = opts || {};
    if (!opts.signal && typeof AbortController !== 'undefined') {
      var ctrl = new AbortController();
      opts.signal = ctrl.signal;
      setTimeout(function () { ctrl.abort(); }, 15000);
    }
    return fetch(API + path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var msg = (data && data.detail) || ('HTTP ' + res.status);
          if (msg && typeof msg === 'object') msg = msg.error || 'stok_tidak_cukup';
          throw new Error(msg);
        }
        return data;
      });
    }).catch(function (err) {
      if (err instanceof TypeError || (err && err.name === 'AbortError')) throw new Error('Tidak bisa terhubung ke server. Periksa koneksi internet kamu lalu coba lagi.');
      throw err;
    });
  }

  /* ---- Email pembeli (sessionStorage) ----
     Kontrak backend baru: GET /api/orders/{ref} dan /refresh
     mengembalikan respons LENGKAP (PII + deliveries) hanya bila ?email=
     cocok dengan buyer_email; tanpa email yang cocok, respons
     TEREDUKSI (tanpa buyer_*, tanpa deliveries — tapi tetap membawa
     payments/QR, jadi halaman pembayaran tidak pernah diblokir).
     Email disimpan di sessionStorage (bukan localStorage): cukup hidup
     selama sesi belanja, tidak menempel permanen di perangkat. */
  var BUYER_EMAIL_KEY = 'hs_buyer_email';
  function getBuyerEmail() {
    try { return sessionStorage.getItem(BUYER_EMAIL_KEY) || ''; } catch (e) { return ''; }
  }
  function setBuyerEmail(email) {
    try {
      if (email) sessionStorage.setItem(BUYER_EMAIL_KEY, email);
      else sessionStorage.removeItem(BUYER_EMAIL_KEY);
    } catch (e) { /* storage tidak tersedia: lanjut tanpa email */ }
  }
  /* Tambah ?email=<tersimpan> ke path /api/orders/... bila ada email
     tersimpan. Path lain (produk, voucher, recent-orders) tidak disentuh. */
  function orderPath(path) {
    var email = getBuyerEmail();
    if (!email) return path;
    return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'email=' + encodeURIComponent(email);
  }

  function showErr(box, msg) {
    if (!box) return;
    box.textContent = msg;
    box.classList.add('on');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function loadingHtml(text) {
    return '<div class="card pad-lg center"><div class="spin"></div><p class="muted">' + esc(text || 'Memuat…') + '</p></div>';
  }

  function statusBadge(status) {
    var s = STATUS[status] || [status, ''];
    return '<span class="badge ' + s[1] + '">' + esc(s[0]) + '</span>';
  }

  function productName(id) {
    if (PRODUCTS[id] && PRODUCTS[id].name) return PRODUCTS[id].name;
    if (CATALOG.byId[id]) return CATALOG.byId[id].name;
    return id;
  }

  /* Halaman produk per product_id (dipakai link "Ganti pesanan" /
     "Pesan lagi" di pembayaran, sukses, dan cek pesanan). */
  function productPage(id) {
    if (id === 'netflix') return 'netflix';
    if (id === 'vidio') return 'vidio';
    if (id === 'muse-acc') return 'muse-acc';
    if (id === 'muse-acc-4b') return 'muse-acc-4b';
    if (id === 'muse-reff') return 'muse-ai';
    /* Varian: halaman grupnya (mis. capcut-7-hari -> capcut). */
    var p = CATALOG.byId[id] || PRODUCTS[id];
    if (p && p.group) return p.group;
    return './#produk';
  }

  /* Voucher pada respons order: backend mengirim field voucher
     (objek {code, discount_pct, discount_amount}) atau field datar
     voucher_code / discount_amount. Dua bentuk ditangani supaya
     tampilan tidak pecah bila backend memakai salah satunya. */
  function voucherOf(order) {
    if (!order) return null;
    var v = order.voucher;
    if (v && typeof v === 'object') {
      return { code: v.code || v.voucher_code || '', pct: v.discount_pct, amount: v.discount_amount };
    }
    if (order.voucher_code || order.discount_amount) {
      return { code: order.voucher_code || '', pct: order.discount_pct, amount: order.discount_amount };
    }
    return null;
  }

  /* Link/tombol beli yang masih .is-disabled tidak boleh bisa diklik.
     pointer-events:none di CSS hanya menahan klik mouse; Enter lewat
     keyboard tetap memicu click, jadi cegah juga di sini. */
  document.addEventListener('click', function (e) {
    var dis = e.target.closest ? e.target.closest('a.is-disabled, button.is-disabled') : null;
    if (dis) e.preventDefault();
  });

  /* Link nav/footer ke halaman yang sedang dibuka: jangan reload penuh
     (kedip/glitch + lompat ke atas), tapi scroll halus ke atas saja. */
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('.nav-links a, .footer-in a') : null;
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href.charAt(0) === '#') return;
    var u;
    try { u = new URL(href, location.href); } catch (err) { return; }
    if (u.hash) return;
    var here = location.pathname.replace(/\/$/, '');
    var there = u.pathname.replace(/\/$/, '');
    if (u.origin === location.origin && there === here) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  /* Modal reseller: klik "Reseller" (nav, footer, kartu beranda) buka
     popup berisi keuntungan, syarat, dan tombol daftar WA — tanpa
     pindah halaman. */
  function closeResellerModal() {
    var m = document.getElementById('reseller-modal');
    if (!m) return;
    m.classList.remove('open');
    document.body.style.overflow = '';
  }
  document.addEventListener('click', function (e) {
    var open = e.target.closest ? e.target.closest('[data-open-reseller]') : null;
    if (open) {
      e.preventDefault();
      var m = document.getElementById('reseller-modal');
      if (!m) return;
      m.classList.add('open');
      document.body.style.overflow = 'hidden';
      var nav = document.getElementById('nav');
      if (nav) nav.classList.remove('open');
      return;
    }
    var close = e.target.closest ? e.target.closest('[data-close-reseller]') : null;
    if (close) closeResellerModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeResellerModal();
  });

  /* Salin (untuk konten yang dirender dinamis; yang statis sudah diurus app.js) */
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-copy]') : null;
    if (!b) return;
    var text = b.getAttribute('data-copy') || '';
    function done() {
      var o = b.textContent; b.textContent = 'Tersalin';
      setTimeout(function () { b.textContent = o; }, 1200);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, done);
    } else { done(); }
  });

  /* ---- Stok live di badge produk (index, netflix, muse-ai) ---- */
  function initStock() {
    var badges = $$('[data-stock-for]');
    if (!badges.length && !$$('[data-buy-for]').length
        && !document.getElementById('catalog')) return;
    fetchProducts().then(function (data) {
      renderCatalog();
      renderReady();
      var byId = {};
      (data.products || []).forEach(function (p) { byId[p.id] = p; });
      /* Harga (price dari /api/products): elemen [data-price-for]
         diisi harga live supaya harga yang diubah dari admin langsung
         tampil di kartu produk & halaman produk, bukan cuma di
         checkout. Hardcode di HTML hanya fallback sebelum JS jalan
         atau saat API gagal. Sekalian sinkronkan PRODUCTS supaya
         hitungan JS lain pakai harga live. */
      $$('[data-price-for]').forEach(function (el) {
        var p = byId[el.getAttribute('data-price-for')];
        if (!p || typeof p.price !== 'number') return;
        if (PRODUCTS[p.id]) PRODUCTS[p.id].price = p.price;
        /* Total di halaman produk: data-total menyimpan harga satuan
           yang dipakai app.js (qty x data-total). Sinkronkan juga
           supaya total ikut harga live, bukan hardcode lama. */
        if (el.hasAttribute('data-total')) {
          el.setAttribute('data-total', String(p.price));
          var qtyInput = $('.qty input');
          var q = qtyInput ? (parseInt(qtyInput.value, 10) || 1) : 1;
          el.textContent = rp(q * p.price);
          return;
        }
        var small = el.querySelector('small');
        if (small) {
          el.innerHTML = rp(p.price) + ' <small>/ ' + (PRODUCTS[p.id] ? PRODUCTS[p.id].unit : '') + '</small>';
        } else {
          el.textContent = rp(p.price);
        }
      });
      /* Jumlah terjual (sold_count dari /api/products): elemen
         [data-sold-for] hidden di HTML; hanya tampil bila API
         mengirim sold_count > 0. API lama / nilai 0 = tetap
         hidden, tanpa placeholder rusak. Angka dari API, bukan
         hardcode. */
      $$('[data-sold-for]').forEach(function (el) {
        var p = byId[el.getAttribute('data-sold-for')];
        var n = p ? p.sold_count : null;
        if (typeof n !== 'number' || n <= 0) return;
        el.textContent = Math.floor(n).toLocaleString('id-ID') + ' terjual';
        el.hidden = false;
      });
      badges.forEach(function (el) {
        var p = byId[el.getAttribute('data-stock-for')];
        if (!p) return;
        if (p.id === 'netflix') {
          if (p.closed) {
            el.className = 'badge warn';
            el.textContent = 'Maintenance';
          } else if (p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' profile';
          } else {
            el.className = 'badge bad';
            el.textContent = 'Stok habis';
          }
        } else if (p.id === 'vidio') {
          if (p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' akun';
          } else {
            el.className = 'badge bad';
            el.textContent = 'Stok habis';
          }
        } else if (isAcc(p.id)) {
          /* available_real null = stok belum diketahui (fail-open:
             anggap tersedia, backend jadi backstop). */
          if (typeof p.available_real === 'number' && p.available_real === 0) {
            el.className = 'badge bad';
            el.textContent = 'Stok habis';
          } else if (typeof p.available_real === 'number' && p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' akun';
          } else {
            el.className = 'badge ok';
            el.textContent = 'Tersedia';
          }
        } else if (p.kind === 'variant') {
          if (p.closed) {
            el.className = 'badge warn';
            el.textContent = 'Maintenance';
          } else if (p.available_real > 0) {
            el.className = 'badge ok';
            el.textContent = 'Stok ' + p.available_real + ' akun';
          } else {
            el.className = 'badge bad';
            el.textContent = 'Stok kosong';
          }
        } else {
          el.className = 'badge ok';
          el.textContent = 'Tersedia';
        }
      });
      $$('[data-buy-for]').forEach(function (btn) {
        var p = byId[btn.getAttribute('data-buy-for')];
        if (!p) return;
        if (p.id === 'netflix' && p.available_real <= 0) {
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = p.closed ? 'Maintenance' : 'Stok habis';
          var note = $('#stock-note');
          if (note) {
            if (p.closed && p.closed_message) note.textContent = p.closed_message;
            note.hidden = false;
          }
        } else if (p.id === 'netflix') {
          /* Stok dikonfirmasi tersedia: aktifkan tombol yang sejak
             first paint nonaktif. */
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        } else if (p.id === 'vidio' && p.available_real <= 0) {
          /* Sama seperti Netflix: Vidio berbasis stok, tombol
             nonaktif saat stok habis. */
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = 'Stok habis';
          var vidioNote = $('#stock-note');
          if (vidioNote) vidioNote.hidden = false;
        } else if (p.id === 'vidio') {
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        } else if (isAcc(p.id) && p.available_real === 0) {
          /* Reff sengaja tidak masuk sini: available_real 0 dari API
             untuk reff BUKAN stok habis. */
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = 'Stok habis';
          var accNote = $('#stock-note');
          if (accNote) accNote.hidden = false;
        } else if (isAcc(p.id)) {
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        } else if (p.kind === 'variant' && p.available_real <= 0) {
          btn.classList.add('is-disabled');
          btn.setAttribute('aria-disabled', 'true');
          btn.textContent = p.closed ? 'Maintenance' : 'Stok kosong';
        } else if (p.kind === 'variant') {
          btn.classList.remove('is-disabled');
          btn.removeAttribute('aria-disabled');
        }
      });
    }).catch(function () {
      /* API tidak terjangkau: jangan tampilkan klaim stok apa pun.
         Badge Netflix jadi netral, tombol beli tetap nonaktif —
         checkout juga butuh API, jadi tidak ada pembelian yang lolos. */
      var catalogBox = document.getElementById('catalog');
      if (catalogBox) {
        catalogBox.innerHTML = '<p class="muted">Produk belum bisa '
          + 'dimuat. Periksa koneksi internet kamu lalu muat ulang '
          + 'halaman ini.</p>';
      }
      badges.forEach(function (el) {
        if (el.getAttribute('data-stock-for') === 'netflix' || el.getAttribute('data-stock-for') === 'vidio') {
          el.className = 'badge';
          el.textContent = 'Stok tidak diketahui';
        }
      });
    });
  }

  /* ---- Social proof: "Baru saja dibeli" (beranda) ----
     Kartu di-render dari /api/recent-orders (pembelian asli saja,
     nama sudah disamarkan di backend). Section ber-hidden sampai
     fetch pertama berhasil dan orders tidak kosong; fetch gagal
     atau orders kosong = section tetap hidden. */
  function relTime(ts) {
    var diff = Math.max(0, Math.floor(Date.now() / 1000) - (ts || 0));
    if (diff < 5 * 60) return 'baru saja';
    if (diff < 60 * 60) return Math.floor(diff / 60) + ' menit lalu';
    if (diff < 24 * 3600) return Math.floor(diff / 3600) + ' jam lalu';
    if (diff < 48 * 3600) return 'kemarin';
    return Math.floor(diff / (24 * 3600)) + ' hari lalu';
  }

  var recentAnimated = false;
  function fetchRecent() {
    var list = document.getElementById('recent-list');
    if (!list) return;
    api('/api/recent-orders').then(function (data) {
      var orders = (data && data.orders) || [];
      if (!orders.length) return; /* tetap hidden */
      var cardsHtml = orders.map(function (o) {
        var initial = o.channel === 'telegram' ? 'T' : (o.name || '?').charAt(0).toUpperCase();
        return '<article class="recent-card' + (recentAnimated ? ' in' : '') + '">' +
          '<span class="recent-ava" aria-hidden="true">' + esc(initial) + '</span>' +
          '<div><b>' + esc(o.name) + '</b> <span class="recent-verified">✓ Terverifikasi</span>' +
          '<div class="muted" style="font-size:.9rem">membeli ' + esc(o.product) + ' ×' + Number(o.qty || 1) + '</div>' +
          '<div class="recent-time">' + esc(relTime(o.created_at)) + '</div></div></article>';
      }).join('');
      /* Gandakan isi sekali agar marquee bisa berputar tanpa lompat */
      list.innerHTML = cardsHtml + cardsHtml;
      startRecentAuto();
      var section = document.getElementById('recent');
      if (section) section.hidden = false;
      if (recentAnimated) return; /* re-fetch: render ulang tanpa animasi */
      recentAnimated = true;
      var cards = $$('.recent-card', list);
      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            var idx = cards.indexOf(entry.target);
            setTimeout(function () { entry.target.classList.add('in'); }, idx * 90);
            io.unobserve(entry.target);
          });
        }, { threshold: 0.2 });
        cards.forEach(function (c) { io.observe(c); });
      } else {
        cards.forEach(function (c) { c.classList.add('in'); });
      }
    }).catch(function () { /* gagal: section tetap hidden */ });
  }

  /* ---- Marquee halus + geser mouse "Baru saja dibeli" ----
     Kartu digandakan sekali saat render agar putarannya mulus tanpa
     lompat saat balik ke awal. Gerak kontinu ±50px/detik; jeda 6 detik
     setelah disentuh/diseret, dan diam kalau section tidak terlihat
     atau tab tidak aktif. Mouse bisa menyeret baris (tanpa menyeleksi
     teks); sentuhan tetap pakai swipe bawaan.
     Penggeraknya setInterval (bukan requestAnimationFrame): rAF
     di-throttle browser sampai nyaris berhenti di beberapa kondisi,
     sementara interval tetap jalan (min. 1Hz) — dengan dt dari jam
     dinding, kecepatannya tetap ±50px/detik di semua kondisi. */
  var recentTimer = null;
  var recentLastMs = 0;
  var recentSetW = 0;
  var recentPausedUntil = 0;
  var recentAutoWired = false;
  var recentDragging = false;
  function recentTick() {
    var list = document.getElementById('recent-list');
    if (!list) { if (recentTimer) { clearInterval(recentTimer); recentTimer = null; } return; }
    var now = Date.now();
    if (document.hidden || recentDragging || now < recentPausedUntil) {
      recentLastMs = now; /* jangan menumpuk dt selama jeda */
      return;
    }
    var r = list.getBoundingClientRect();
    if (r.bottom >= 0 && r.top <= window.innerHeight &&
        list.scrollWidth > list.clientWidth + 4) {
      if (recentSetW <= 0) {
        /* Section sempat hidden saat start — ukur ulang begitu terlihat */
        var cs = list.querySelectorAll('.recent-card');
        recentSetW = (cs.length > 1)
          ? cs[Math.floor(cs.length / 2)].offsetLeft - cs[0].offsetLeft
          : 0;
      }
      /* dt dari JAM DINDING (Date.now): kecepatan berbasis waktu
         nyata, bukan jumlah frame. */
      var dt = Math.min(1000, now - (recentLastMs || now));
      var next = list.scrollLeft + dt * 0.05;
      if (recentSetW > 0) next %= recentSetW;
      list.scrollLeft = next;
    }
    recentLastMs = now;
  }
  function startRecentAuto() {
    var list = document.getElementById('recent-list');
    if (!list) return;
    /* Lebar satu set kartu (jarak kartu pertama ke kartu pertama
       set ganda) — titik putar marquee yang mulus. */
    var cards = list.querySelectorAll('.recent-card');
    recentSetW = (cards.length > 1)
      ? cards[Math.floor(cards.length / 2)].offsetLeft - cards[0].offsetLeft
      : 0;
    if (recentTimer) return; /* loop sudah jalan */
    recentLastMs = 0;
    recentTimer = setInterval(recentTick, 25);
    if (recentAutoWired) return;
    recentAutoWired = true;
    /* Jeda 6 detik setelah disentuh / scroll manual */
    ['pointerdown', 'wheel', 'touchstart'].forEach(function (ev) {
      list.addEventListener(ev, function () {
        recentPausedUntil = Date.now() + 6000;
      }, { passive: true });
    });
    /* Geser pakai mouse: tahan + seret */
    var dragX = 0, dragScroll = 0;
    list.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      recentDragging = true;
      dragX = e.clientX;
      dragScroll = list.scrollLeft;
      list.classList.add('dragging');
      list.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    list.addEventListener('pointermove', function (e) {
      if (!recentDragging || e.pointerType !== 'mouse') return;
      list.scrollLeft = dragScroll - (e.clientX - dragX);
    });
    function endDrag() {
      if (!recentDragging) return;
      recentDragging = false;
      list.classList.remove('dragging');
      recentPausedUntil = Date.now() + 6000;
    }
    list.addEventListener('pointerup', endDrag);
    list.addEventListener('pointercancel', endDrag);
  }

  /* ---- Beranda: katalog per kategori ----
     Semua produk (utama + grup varian) dirender dari /api/products
     dengan satu komponen kartu yang sama: banner aspect ratio
     tetap, tinggi kartu seragam, tipografi satu keluarga font.
     Kategori: Streaming (Netflix, Disney+, YouTube), AI (Reff,
     ACC, Gemini), Musik, Editing & Desain, Lainnya. Produk utama
     di depan kategorinya; grup yang berstok & laris di depan.
     API gagal = pesan muat ulang, tanpa klaim harga/stok palsu. */
  var CATEGORY_EMOJI = {
    'Streaming': '🎬', 'AI': '🤖', 'Musik': '🎵',
    'Editing & Desain': '🎨', 'Lainnya': '🧩'
  };
  var MAIN_CARDS = {
    'muse-reff': {
      brand: 'Muse AI', cls: 'brand-muse', href: 'muse-ai', unit: 'reff',
      blurb: 'Tambah referral ke akun Muse AI kamu, bebas mau berapa.',
      meta: 'Cukup kirim kode referral · tanpa minimum'
    },
    'muse-acc': {
      brand: 'Muse AI', cls: 'brand-muse', href: 'muse-acc', unit: 'akun',
      blurb: 'Akun siap pakai berisi 31B token, login OTP via mailbox.',
      meta: '31B token · dikirim instan · garansi 12 jam'
    },
    'muse-acc-4b': {
      brand: 'Muse AI', cls: 'brand-muse', href: 'muse-acc-4b', unit: 'akun',
      blurb: 'Akun siap pakai berisi 4B token, login OTP via mailbox.',
      meta: '4B token · dikirim instan · garansi 12 jam'
    }
  };

  function pcard(o) {
    var sold = o.sold > 0
      ? '<span class="sold">' + Math.floor(o.sold)
        .toLocaleString('id-ID') + ' terjual</span>' : '';
    var btn = o.available
      ? '<a class="btn btn-primary btn-sm" href="' + esc(o.href)
        + '">' + o.cta + '</a>'
      : '<a class="btn btn-primary btn-sm is-disabled" '
        + 'aria-disabled="true" href="' + esc(o.href) + '">'
        + o.ctaOff + '</a>';
    return '<article class="pcard reveal ' + o.cls + '" data-search="'
      + esc((o.brand + ' ' + o.title + ' ' + (o.meta || ''))
        .toLowerCase()) + '">'
      + '<div class="pcard-banner ' + o.cls + '">'
      + '<span class="pcard-brand">' + esc(o.brand) + '</span>'
      + brandLogo(o.logo, 'pcard-logo')
      + o.badge + '</div>'
      + '<div class="pcard-body">'
      + '<h3>' + esc(o.title) + '</h3>'
      + '<p class="pcard-blurb">' + esc(o.blurb || '') + '</p>'
      + '<p class="pcard-meta">' + esc(o.meta || '') + '</p>'
      + '<div class="pcard-foot"><div>'
      + '<div class="pcard-price">' + o.priceHtml + '</div>'
      + sold + '</div>' + btn + '</div>'
      + '</div></article>';
  }

  function mainCard(p) {
    var c = MAIN_CARDS[p.id];
    if (!c) return '';
    var badge, available = true;
    if (p.id === 'muse-reff') {
      if (p.supplier_available === false) {
        badge = '<span class="badge bad">Tutup sementara</span>';
        available = false;
      } else {
        badge = '<span class="badge ok">Tersedia</span>';
      }
    } else if (typeof p.available_real === 'number'
        && p.available_real > 0) {
      badge = '<span class="badge ok'
        + (p.available_real <= 5 ? ' low' : '') + '">Stok '
        + p.available_real + ' ' + c.unit + '</span>';
    } else if (p.available_real === null
        || typeof p.available_real === 'undefined') {
      badge = '<span class="badge ok">Tersedia</span>';
    } else {
      badge = '<span class="badge bad">Stok habis</span>';
      available = false;
    }
    return pcard({
      cls: c.cls, logo: 'muse', brand: c.brand, badge: badge,
      title: p.name,
      blurb: c.blurb, meta: c.meta, sold: p.sold_count || 0,
      priceHtml: rp(p.price) + ' <small>/ ' + c.unit + '</small>',
      href: c.href, available: available,
      cta: 'Beli sekarang →', ctaOff: 'Stok habis'
    });
  }

  var GROUP_CARD = {
    netflix: { brand: 'NETFLIX', title: 'Netflix Premium 4K' }
  };
  function groupCard(g, readyPrice) {
    var totalStock = (g.variants || []).reduce(function (sum, v) {
      return sum + (typeof v.available_real === 'number'
        && v.available_real > 0 ? v.available_real : 0);
    }, 0);
    var badge = g.closed
      ? '<span class="badge warn">Maintenance</span>'
      : g.any_stock
        ? (totalStock > 0 && totalStock <= 5
          ? '<span class="badge warn low">Stok menipis</span>'
          : '<span class="badge ok">Tersedia</span>')
        : '<span class="badge bad">Stok kosong</span>';
    var variantLabels = (g.variants || []).map(function (v) {
      return v.variant_label;
    }).join(' · ');
    var over = GROUP_CARD[g.slug] || {};
    return pcard({
      cls: 'brand-' + g.slug, logo: g.slug,
      brand: over.brand || g.name,
      badge: badge, title: over.title || g.name,
      blurb: g.blurb || '', meta: variantLabels,
      sold: g.sold_count || 0,
      /* readyPrice hanya sah bila angka positif. Penjaga ini penting:
         pemanggilan lewat Array.map menyuntikkan index (0,1,2,...)
         sebagai argumen kedua — tanpa penjaga, harga kartu tampil
         "mulai Rp0/Rp1/Rp2" (bug 13 Des 2026). */
      priceHtml: '<small>mulai</small> '
        + rp(typeof readyPrice === 'number' && readyPrice > 0
          ? readyPrice : g.min_price),
      href: g.slug, available: !!g.any_stock,
      cta: 'Lihat varian →',
      ctaOff: g.closed ? 'Maintenance' : 'Stok kosong'
    });
  }

  /* ---- Beranda: seksi "Ready Sekarang" ----
     Highlight produk yang stoknya tersedia saat ini juga, tepat
     di bawah hero, supaya pembeli tidak perlu mencari mana yang
     bisa dibeli. Prioritas: Netflix, Reff Muse AI, Muse ACC,
     lalu produk ready lain urut terjual terbanyak; maksimal 8
     kartu. Dinamis dari /api/products: stok habis = hilang dari
     seksi ini (tetap tampil di kategorinya), restock = muncul
     lagi. Nol ready = seksi disembunyikan total. Harga grup =
     varian termurah yang READY (min_price API adalah termurah
     keseluruhan, bisa jadi varian yang stoknya kosong). */
  function groupReadyPrice(g) {
    var prices = (g.variants || []).filter(function (v) {
      return typeof v.available_real === 'number'
        && v.available_real > 0 && typeof v.price === 'number';
    }).map(function (v) { return v.price; });
    return prices.length ? Math.min.apply(null, prices) : null;
  }
  function mainReady(p) {
    if (!p) return false;
    /* Maintenance supplier = pembelian ditutup = tidak ready. */
    if (p.supplier_available === false) return false;
    if (p.closed) return false;
    if (p.id === 'muse-reff') return true;
    /* ACC: available_real null = belum diketahui (fail-open,
       sama seperti badge kartu kategori); 0 = stok habis. */
    return p.available_real !== 0;
  }
  function renderReady() {
    var section = document.getElementById('ready');
    var grid = document.getElementById('ready-grid');
    if (!section || !grid) return;
    var items = [];
    CATALOG.groups.forEach(function (g) {
      var price = groupReadyPrice(g);
      if (price === null) return;
      items.push({
        prio: g.slug === 'netflix' ? 0 : 3,
        sold: g.sold_count || 0,
        html: groupCard(g, price)
      });
    });
    [['muse-reff', 1], ['muse-acc', 2], ['muse-acc-4b', 2]].forEach(function (pair) {
      var p = CATALOG.byId[pair[0]];
      if (mainReady(p) && MAIN_CARDS[p.id]) {
        items.push({
          prio: pair[1], sold: p.sold_count || 0, html: mainCard(p)
        });
      }
    });
    items.sort(function (a, b) {
      if (a.prio !== b.prio) return a.prio - b.prio;
      return b.sold - a.sold;
    });
    items = items.slice(0, 8);
    if (!items.length) {
      section.hidden = true;
      grid.innerHTML = '';
      return;
    }
    grid.innerHTML = items.map(function (i) { return i.html; }).join('');
    section.hidden = false;
    observeReveal(grid);
  }


  /* Statistik kepercayaan beranda: angka live dari /api/products
     (total sold_count semua produk, jumlah pilihan produk =
     grup + Reff + ACC, produk ready = grup berstok + Reff/ACC
     yang ready). API gagal = tanda strip tetap, tanpa angka karangan. */
  function renderTrust() {
    var soldEl = document.getElementById('trust-sold');
    if (!soldEl) return;
    var sold = 0;
    Object.keys(CATALOG.byId).forEach(function (id) {
      var n = CATALOG.byId[id].sold_count;
      if (typeof n === 'number' && n > 0) sold += Math.floor(n);
    });
    var ready = CATALOG.groups.filter(function (g) {
      return g.any_stock && !g.closed;
    }).length;
    ['muse-reff', 'muse-acc', 'muse-acc-4b'].forEach(function (id) {
      if (mainReady(CATALOG.byId[id])) ready += 1;
    });
    soldEl.textContent = sold.toLocaleString('id-ID') + '+';
    var prodEl = document.getElementById('trust-products');
    if (prodEl) prodEl.textContent = String(CATALOG.groups.length + 3);
    var readyEl = document.getElementById('trust-ready');
    if (readyEl) readyEl.textContent = String(ready);
  }

  function renderCatalog() {
    var box = document.getElementById('catalog');
    if (!box) return;
    var cats = CATALOG.categories.length
      ? CATALOG.categories
      : ['Streaming', 'AI', 'Musik', 'Editing & Desain', 'Lainnya'];
    var html = cats.map(function (cat) {
      var mains = ['muse-reff', 'muse-acc', 'muse-acc-4b']
        .map(function (id) { return CATALOG.byId[id]; })
        .filter(function (p) {
          return p && p.category === cat && MAIN_CARDS[p.id];
        });
      var groups = CATALOG.groups.filter(function (g) {
        return g.category === cat;
      }).sort(function (a, b) {
        if (!!a.any_stock !== !!b.any_stock) {
          return a.any_stock ? -1 : 1;
        }
        return (b.sold_count || 0) - (a.sold_count || 0);
      });
      if (!mains.length && !groups.length) return '';
      /* JANGAN groups.map(groupCard): map mengirim index sebagai
         argumen kedua groupCard (readyPrice) sehingga harga kartu
         kategori tampil Rp0/Rp1/Rp2 sesuai urutan kartu. */
      var cards = mains.map(mainCard).join('')
        + groups.map(function (g) {
          /* Harga kartu kategori = varian ready termurah bila ada
             stok (sama seperti seksi Ready); grup kosong total
             jatuh ke min_price lewat penjaga di groupCard. */
          return groupCard(g, groupReadyPrice(g));
        }).join('');
      return '<div class="catalog-cat"><h3 class="catalog-cat-title">'
        + (CATEGORY_EMOJI[cat] || '🛍️') + ' ' + esc(cat) + '</h3>'
        + '<div class="catalog-grid">' + cards + '</div></div>';
    }).join('');
    box.innerHTML = html
      || '<p class="muted">Produk belum bisa dimuat. '
      + 'Periksa koneksi internet kamu lalu muat ulang halaman ini.</p>';
    observeReveal(box);
    applySearch();
    renderTrust();
  }

  /* SnK varian (live dari API, sudah tersanitasi di backend)
     dirender sebagai paragraf; HTML di-escape dulu, URL https
     dijadikan tautan. Baris baru dipertahankan. */
  function termsHtml(text) {
    var clean = String(text || '').trim();
    if (!clean) return '';
    return clean.split(/\n{2,}/).map(function (para) {
      var html = para.split('\n').map(function (line) {
        return esc(line).replace(/(https?:\/\/[^\s<]+)/g,
          '<a href="$1" target="_blank" rel="noopener">$1</a>');
      }).join('<br>');
      return '<p>' + html + '</p>';
    }).join('');
  }

  /* ---- Halaman produk grup (varian) ----
     Satu halaman per grup (capcut, spotify, dst). Varian, harga,
     stok, dan SnK semuanya live dari /api/products. Varian stok
     kosong tetap bisa diklik untuk membaca harga + SnK-nya;
     tombol beli yang nonaktif saat stok kosong. */
  function initGroupPage(slug) {
    var list = document.getElementById('variant-list');
    var link = document.getElementById('buy-link');
    var qtyInput = $('.qty input');
    if (!list || !link || !qtyInput) return;
    var selected = null;
    var group = null;
    var unit = document.body.getAttribute('data-unit') || 'akun';
    var defaultVariant = document.body
      .getAttribute('data-default-variant') || '';

    /* Seksi SnK disisipkan sebelum total/tombol beli di panel beli,
       isinya mengikuti varian terpilih. Baris klaim garansi selalu
       tampil di bawahnya. */
    var aside = link.closest ? link.closest('aside') : null;
    var snkBox = document.createElement('div');
    snkBox.className = 'snk';
    snkBox.id = 'snk-box';
    snkBox.hidden = true;
    snkBox.innerHTML = '<h3 id="snk-title">Syarat &amp; Ketentuan</h3>'
      + '<div class="snk-body" id="snk-body"></div>';
    var claimLine = document.createElement('p');
    claimLine.className = 'hint snk-claim';
    claimLine.innerHTML = 'Klaim garansi lewat <a href="'
      + WA_ADMIN + '" target="_blank" rel="noopener">admin WhatsApp</a>'
      + ' dengan nomor invoice kamu.';
    var totalEl0 = document.getElementById('buy-total');
    var totalRow = totalEl0
      ? (totalEl0.closest ? totalEl0.closest('.kv') : totalEl0.parentElement)
      : null;
    var anchor = totalRow;
    if (anchor && anchor.previousElementSibling
        && anchor.previousElementSibling.className === 'divider') {
      anchor = anchor.previousElementSibling;
    }
    if (aside && anchor && anchor.parentNode === aside) {
      aside.insertBefore(snkBox, anchor);
      aside.insertBefore(claimLine, anchor);
    }

    var firstSync = true;
    function sync() {
      if (!selected) return;
      if (!firstSync) {
        ['buy-price', 'buy-total', 'snk-box'].forEach(function (id) {
          var el = document.getElementById(id);
          if (!el) return;
          el.classList.remove('swap');
          void el.offsetWidth;
          el.classList.add('swap');
        });
      }
      firstSync = false;
      var stock = typeof selected.available_real === 'number'
        ? selected.available_real : 0;
      var maxQty = Math.max(1, Math.min(5, stock));
      qtyInput.max = maxQty;
      var q = Math.max(1, Math.min(maxQty,
        parseInt(qtyInput.value, 10) || 1));
      qtyInput.value = q;
      var priceEl = document.getElementById('buy-price');
      if (priceEl) {
        priceEl.innerHTML = rp(selected.price) + ' <small>/ ' + unit + '</small>';
      }
      var specPrice = document.getElementById('spec-price');
      if (specPrice) specPrice.textContent = rp(selected.price);
      var totalEl = document.getElementById('buy-total');
      if (totalEl) {
        totalEl.setAttribute('data-total', String(selected.price));
        totalEl.textContent = rp(q * selected.price);
      }
      var badge = document.getElementById('group-badge');
      if (badge) {
        if (selected.closed) {
          badge.className = 'badge warn';
          badge.textContent = 'Maintenance';
        } else if (stock > 0) {
          badge.className = 'badge ok';
          badge.textContent = 'Stok ' + stock + ' ' + unit;
        } else {
          badge.className = 'badge bad';
          badge.textContent = 'Stok kosong';
        }
      }
      var hint = document.getElementById('stock-hint');
      if (hint) {
        if (stock > 0 && stock < 5) {
          hint.textContent = 'Stok tersisa ' + stock + ' ' + unit;
          hint.hidden = false;
        } else {
          hint.hidden = true;
        }
      }
      var note = document.getElementById('stock-note');
      if (stock > 0) {
        link.classList.remove('is-disabled');
        link.removeAttribute('aria-disabled');
        link.textContent = 'Lanjut ke pembayaran →';
        link.setAttribute('href',
          'checkout?product=' + selected.id + '&qty=' + q);
        if (note) note.hidden = true;
      } else {
        link.classList.add('is-disabled');
        link.setAttribute('aria-disabled', 'true');
        link.textContent = selected.closed ? 'Maintenance' : 'Stok kosong';
        if (note) {
          if (selected.closed && selected.closed_message) {
            note.textContent = selected.closed_message;
          }
          note.hidden = false;
        }
      }
      $$('.variant-pill', list).forEach(function (b) {
        b.classList.toggle('on',
          b.getAttribute('data-variant') === selected.id);
      });
      var snkBody = document.getElementById('snk-body');
      var snkTitle = document.getElementById('snk-title');
      var snkHtml = termsHtml(selected.terms);
      /* Garansi toko: backend mengisi store_warranty_days hanya
         untuk varian yang SnK-nya tidak menyebutkan garansi.
         Teksnya masuk seksi SnK (sudah memuat cara klaim), jadi
         baris klaim generik di bawahnya disembunyikan supaya
         tidak dobel. Varian lain: baris klaim seperti biasa. */
      var warrantyDays = selected.store_warranty_days;
      var warrantyHtml = warrantyDays
        ? '<p>Garansi toko ' + warrantyDays + ' hari sejak '
          + 'pembelian. Jika akun bermasalah dalam masa garansi, '
          + 'klaim lewat <a href="' + WA_ADMIN
          + '" target="_blank" rel="noopener">admin WhatsApp</a>'
          + ' dengan nomor invoice kamu.</p>'
        : '';
      if (claimLine) claimLine.hidden = !!warrantyDays;
      var specWarranty = document.getElementById('spec-warranty');
      if (specWarranty) {
        specWarranty.textContent = warrantyDays
          ? 'Garansi toko ' + warrantyDays + ' hari'
          : 'Mengikuti SnK';
      }
      if (snkBox && snkBody) {
        if (snkHtml || warrantyHtml) {
          if (snkTitle) {
            snkTitle.textContent = 'Syarat & Ketentuan — '
              + (selected.variant_label || selected.name || '');
          }
          snkBody.innerHTML = snkHtml + warrantyHtml;
          snkBox.hidden = false;
        } else {
          snkBox.hidden = true;
        }
      }
    }

    fetchProducts().then(function () {
      group = CATALOG.groups.filter(function (g) {
        return g.slug === slug;
      })[0];
      if (!group) {
        list.innerHTML = '<p class="muted">Produk tidak ditemukan. '
          + 'Kembali ke beranda dan pilih produk lagi.</p>';
        return;
      }
      var soldEl = document.getElementById('group-sold');
      if (soldEl && group.sold_count > 0) {
        soldEl.textContent = Math.floor(group.sold_count)
          .toLocaleString('id-ID') + ' terjual';
        soldEl.hidden = false;
      }
      list.innerHTML = group.variants.map(function (v) {
        var stock = typeof v.available_real === 'number'
          ? v.available_real : 0;
        return '<button type="button" class="variant-pill'
          + (stock > 0 ? '' : ' oos') + '"'
          + ' data-variant="' + esc(v.id) + '">'
          + '<span><span class="v-label">' + esc(v.variant_label)
          + '</span><span class="v-stock">'
          + (v.closed ? 'Maintenance'
            : stock > 0 ? 'Stok ' + stock + ' ' + unit : 'Stok kosong')
          + '</span></span>'
          + '<span class="v-price">' + rp(v.price) + '</span></button>';
      }).join('');
      $$('.variant-pill', list).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-variant');
          selected = group.variants.filter(function (v) {
            return v.id === id;
          })[0] || selected;
          sync();
        });
      });
      selected = group.variants.filter(function (v) {
        return v.id === defaultVariant && v.available_real > 0;
      })[0] || group.variants.filter(function (v) {
        return v.available_real > 0;
      })[0] || group.variants[0];
      sync();
    }).catch(function () {
      list.innerHTML = '<p class="muted">Tidak bisa memuat varian. '
        + 'Periksa koneksi internet kamu lalu muat ulang halaman ini.</p>';
    });
    qtyInput.addEventListener('input', sync);
    $$('.qty button').forEach(function (b) {
      b.addEventListener('click', function () { setTimeout(sync, 0); });
    });
  }

  /* ---- Halaman produk (netflix, vidio, muse-ai, muse-acc) ---- */
  function initProductPage(productId) {
    var qtyInput = $('.qty input');
    var link = $('#buy-link');
    if (!qtyInput || !link) return;
    var noteInput = $('#reff-code');
    var reffHint = $('#reff-hint');
    var stockHint = $('#stock-hint');
    /* Batas qty efektif: default = PRODUCTS.max; untuk Netflix dan
       Akun Muse AI dipersempit ke stok tersedia setelah
       /api/products menjawab. */
    var effectiveMax = PRODUCTS[productId].max;
    /* Reff: tombol "Lanjut ke pembayaran" tidak bisa diklik sebelum
       kode referral valid (tepat 6 huruf/angka). Pola .is-disabled
       yang sama dipakai tombol beli saat stok Netflix habis. */
    /* Supplier guard (1 Des 2026): bila Sondev down, tombol juga
       nonaktif dan pemberitahuan maintenance tampil — terlepas dari
       valid tidaknya kode. State awal fail-open: bila API tidak
       menjawab, tombol mengikuti aturan kode saja (checkout tetap
       tidak bisa lolos karena backend menolak ordernya). */
    var supplierDown = false;
    var supplierNote = isAcc(productId) ? $('#acc-note') : $('#reff-note');
    function syncReff() {
      if (!noteInput) return;
      var upper = noteInput.value.toUpperCase();
      if (upper !== noteInput.value) noteInput.value = upper;
      var code = noteInput.value.trim();
      var ok = REFF_CODE_RE.test(code);
      link.classList.toggle('is-disabled', !ok || supplierDown);
      if (!ok || supplierDown) link.setAttribute('aria-disabled', 'true');
      else link.removeAttribute('aria-disabled');
      if (reffHint) {
        if (!code) {
          reffHint.textContent = 'Kode referral terdiri dari 6 huruf/angka, contoh: JJ7P3H.';
          reffHint.style.color = '';
        } else if (!ok) {
          reffHint.textContent = 'Kode referral harus tepat 6 huruf/angka, contoh: JJ7P3H.';
          reffHint.style.color = '#fca5a5';
        } else {
          reffHint.textContent = 'Kode referral valid.';
          reffHint.style.color = '#86efac';
        }
      }
    }
    function sync() {
      var q = Math.max(1, Math.min(effectiveMax, parseInt(qtyInput.value, 10) || 1));
      var href = 'checkout?product=' + productId + '&qty=' + q;
      if (noteInput && noteInput.value.trim()) href += '&note=' + encodeURIComponent(noteInput.value.trim());
      link.setAttribute('href', href);
      syncReff();
      /* Tanpa #reff-code (muse-acc): syncReff() langsung kembali,
         jadi supplierDown tetap harus menonaktifkan tombol di sini. */
      if (!noteInput && supplierDown) {
        link.classList.add('is-disabled');
        link.setAttribute('aria-disabled', 'true');
      }
    }
    qtyInput.addEventListener('input', sync);
    $$('.qty button').forEach(function (b) { b.addEventListener('click', function () { setTimeout(sync, 0); }); });
    if (noteInput) noteInput.addEventListener('input', sync);
    sync();
    /* B2: batasi qty ke stok tersedia (available_real dari API).
       Berlaku untuk Netflix, Vidio, dan Akun Muse AI. Reff tidak punya
       batas stok, jadi tidak di-clamp. */
    if (productId === 'netflix' || productId === 'vidio' || isAcc(productId)) {
      api('/api/products').then(function (data) {
        var found = (data.products || []).filter(function (p) { return p.id === productId; })[0];
        /* SnK Netflix live (tersanitasi backend) di panel beli. */
        if (productId === 'netflix' && found) {
          var snkBox = document.getElementById('snk-box');
          var snkBody = document.getElementById('snk-body');
          var snkHtml = termsHtml(found.terms);
          if (snkBox && snkBody && snkHtml) {
            snkBody.innerHTML = snkHtml;
            snkBox.hidden = false;
          }
        }
        if (!found || typeof found.available_real !== 'number') return;
        effectiveMax = Math.max(1, Math.min(PRODUCTS[productId].max, found.available_real));
        qtyInput.max = effectiveMax;
        if (parseInt(qtyInput.value, 10) > effectiveMax) qtyInput.value = effectiveMax;
        if (found.available_real === 0) {
          link.classList.add('is-disabled');
          link.setAttribute('aria-disabled', 'true');
          var stockNote = $('#stock-note') || $('#acc-note');
          if (stockNote) stockNote.hidden = false;
          var badge = $('[data-stock-for="' + productId + '"]');
          if (badge) { badge.className = 'badge bad'; badge.textContent = 'Stok habis'; }
        } else if (stockHint && found.available_real > 0 && found.available_real < 5) {
          stockHint.textContent = 'Stok tersisa ' + found.available_real + (productId === 'netflix' ? ' profile' : ' akun');
          stockHint.hidden = false;
        }
        sync();
      }).catch(function () { /* API gagal: tetap pakai batas default (max 5). */ });
    }
    /* Guard penutupan sementara: bila API menandai produk ditutup,
       tampilkan pemberitahuan + tombol nonaktif + badge Maintenance.
       Berlaku untuk reff dan Akun Muse AI. Bila API gagal,
       fail-open: tombol mengikuti aturan biasa, backend tetap
       menolak ordernya. */
    if (productId === 'muse-reff' || isAcc(productId)) {
      api('/api/products').then(function (data) {
        var found = (data.products || []).filter(function (p) { return p.id === productId; })[0];
        if (!found || found.supplier_available !== false) return;
        supplierDown = true;
        if (supplierNote) supplierNote.hidden = false;
        var badge = $('[data-stock-for="' + productId + '"]');
        if (badge) { badge.className = 'badge warn'; badge.textContent = 'Maintenance'; }
        sync();
      }).catch(function () { /* API gagal: fail-open, lihat di atas. */ });
    }
  }

  /* ---- Checkout ---- */
  function initCheckout(retried) {
    var form = $('#checkout-form');
    if (!form) return;
    var productId = params.get('product') || 'netflix';
    var qty = Math.max(1, parseInt(params.get('qty') || '1', 10) || 1);
    var base = PRODUCTS[productId];
    var summaryBox = $('#order-summary');
    var errBox = $('#checkout-error');
    var submitBtn = $('#checkout-submit');
    var reffField = $('#field-reff');
    var reffInput = $('#f-reff');
    var product = base;
    if (!base) {
      /* Produk varian belum dikenal sebelum katalog live dimuat:
         muat dulu, lalu ulangi sekali. Masih tidak dikenal = B6,
         jangan biarkan ringkasan macet dengan tombol Bayar aktif. */
      if (!retried) {
        fetchProducts().then(function () { initCheckout(true); })
          .catch(function () { initCheckout(true); });
        return;
      }
      summaryBox.innerHTML = '<p class="muted">Produk tidak dikenal. Kembali ke beranda dan pilih produk lagi.</p>';
      submitBtn.disabled = true;
      showErr(errBox, 'Produk tidak dikenal. Kembali ke beranda dan pilih produk lagi.');
      return;
    }
    /* Produk varian: nomor WhatsApp WAJIB (pengiriman akun butuh
       kontak WA yang valid; backend menegakkan hal yang sama). */
    var isVariant = !!base.group;
    if (isVariant) {
      var phoneLabel = document.getElementById('phone-label');
      if (phoneLabel) phoneLabel.innerHTML = 'Nomor WhatsApp';
      var phoneHint = document.getElementById('phone-hint');
      if (phoneHint) phoneHint.hidden = false;
    }
    qty = Math.min(qty, base.max);
    if (productId === 'muse-reff') {
      reffField.hidden = false;
      reffInput.required = true;
      var note0 = params.get('note') || '';
      if (note0) reffInput.value = note0.toUpperCase();
      /* Huruf besar otomatis saat ketik (maxlength 6 di HTML). */
      reffInput.addEventListener('input', function () {
        var upper = reffInput.value.toUpperCase();
        if (upper !== reffInput.value) reffInput.value = upper;
      });
    }
    /* Voucher: satu kode per order. Diskon = persen × (harga × qty),
       dihitung SEBELUM fee; fee QRIS dihitung dari total setelah diskon
       (pakai qrisFee() yang sama). Voucher ikut qty baru karena
       renderSummary() selalu menghitung ulang dari qty saat ini. */
    var voucher = null; /* {code, discount_pct} atau null */
    var voucherInput = $('#f-voucher');
    var voucherApplyBtn = $('#voucher-apply');
    var voucherRemoveBtn = $('#voucher-remove');
    var voucherMsg = $('#voucher-msg');
    function setVoucherMsg(text, isErr) {
      if (!voucherMsg) return;
      voucherMsg.textContent = text || '';
      voucherMsg.style.color = isErr ? '#fca5a5' : '';
    }
    function renderSummary() {
      var subtotal = product.price * qty;
      var discount = voucher ? Math.round(subtotal * voucher.discount_pct / 100) : 0;
      var total = subtotal - discount;
      var fee = qrisFee(total);
      var ico = productId === 'netflix'
        ? '<div class="ico" style="margin:0;background:rgba(229,9,20,.15);color:var(--netflix);font-weight:800">N</div>'
        : isVariant
        ? '<div class="ico" style="margin:0">' + esc(product.emoji || base.emoji || '🛒') + '</div>'
        : productId === 'vidio'
        ? '<div class="ico" style="margin:0;background:rgba(46,124,246,.15);color:var(--vidio);font-weight:800">V</div>'
        : '<div class="ico" style="margin:0;background:rgba(139,92,246,.15);color:var(--muse);font-weight:800">M</div>';
      summaryBox.innerHTML =
        '<div class="row" style="gap:14px">' + ico + '<div><b>' + esc(product.name) + '</b>' +
        '<div class="dim" style="font-size:.84rem">' + qty + ' ' + product.unit +
        (productId === 'vidio' ? ' · Garansi 25–30 hari' : isAcc(productId) ? ' · Garansi 12 jam' : isVariant ? (product.store_warranty_days ? ' · Garansi toko ' + product.store_warranty_days + ' hari' : ' · Garansi mengikuti SnK') : '') + '</div></div></div>' +
        '<div class="divider"></div>' +
        '<div class="kv"><span>Harga</span><span>' + qty + ' × ' + rp(product.price) + '</span></div>' +
        (voucher ? '<div class="kv"><span>Diskon voucher (' + esc(voucher.code) + ')</span><span>−' + rp(discount) + '</span></div>' : '') +
        '<div class="kv"><span>Biaya layanan (QRIS ' + qrisRateLabel(total) + ')</span><span>' + rp(fee) + '</span></div>' +
        '<div class="kv total"><span>Total bayar</span><span>' + rp(total + fee) + '</span></div>';
      submitBtn.textContent = (total + fee === 0)
        ? 'Klaim gratis →'
        : 'Bayar ' + rp(total + fee) + ' →';
    }
    function applyVoucher() {
      if (!voucherInput || !voucherApplyBtn) return;
      var code = voucherInput.value.trim().toUpperCase();
      if (!code) { setVoucherMsg('Masukkan kode voucher dulu.', true); return; }
      voucherApplyBtn.disabled = true;
      voucherApplyBtn.textContent = 'Memeriksa…';
      setVoucherMsg('', false);
      api('/api/vouchers/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        /* qty ikut dikirim: voucher bertingkat menghitung potongan
           efektif dari (produk paid sejauh ini + qty order ini). */
        body: JSON.stringify({ code: code, qty: qty })
      }).then(function (data) {
        voucher = { code: data.code || code, discount_pct: data.discount_pct };
        voucherInput.value = voucher.code;
        voucherInput.disabled = true;
        voucherApplyBtn.disabled = true;
        voucherApplyBtn.textContent = 'Terapkan';
        if (voucherRemoveBtn) voucherRemoveBtn.hidden = false;
        setVoucherMsg('Voucher ' + voucher.code + ' diterapkan: diskon ' + voucher.discount_pct + '%.', false);
        renderSummary();
      }).catch(function (err) {
        setVoucherMsg(err.message, true);
        voucherApplyBtn.disabled = false;
        voucherApplyBtn.textContent = 'Terapkan';
      });
    }
    function removeVoucher() {
      voucher = null;
      if (voucherInput) { voucherInput.value = ''; voucherInput.disabled = false; }
      if (voucherApplyBtn) voucherApplyBtn.disabled = false;
      if (voucherRemoveBtn) voucherRemoveBtn.hidden = true;
      setVoucherMsg('', false);
      renderSummary();
    }
    if (voucherApplyBtn) voucherApplyBtn.addEventListener('click', applyVoucher);
    if (voucherInput) voucherInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyVoucher(); }
    });
    if (voucherRemoveBtn) voucherRemoveBtn.addEventListener('click', removeVoucher);
    /* Harga resmi dari API; kalau API tidak terjangkau, pakai harga lokal. */
    fetchProducts().then(function (data) {
      var found = (data.products || []).filter(function (p) { return p.id === productId; })[0];
      if (found) {
        product = { name: found.name, unit: base.unit, price: found.price, max: found.max_qty, emoji: found.emoji, store_warranty_days: found.store_warranty_days };
        /* B2: clamp qty ke stok tersedia untuk produk yang punya
           available_real (Netflix, Vidio, Muse ACC). Reff tidak punya
           batas stok, jadi hanya di-clamp ke max_qty. */
        var cap = found.max_qty;
        if (typeof found.available_real === 'number' && found.available_real > 0) cap = Math.min(cap, found.available_real);
        qty = Math.max(1, Math.min(qty, cap));
        /* Supplier guard: bila Sondev down, tutup checkout reff di
           sini (pesan + tombol Bayar nonaktif). Backend tetap
           menjadi penegak akhir — order yang lolos dari sini pun
           ditolak 422 sebelum charge dibuat. Bila API gagal,
           fail-open: tombol mengikuti aturan biasa. */
        if (productId === 'muse-reff' && found.supplier_available === false) {
          submitBtn.disabled = true;
          /* Tampilkan pesan tanpa scroll (showErr men-scroll; ini
             saat halaman baru dimuat, jadi jangan tarik pembeli). */
          errBox.textContent = 'Pembelian Reff Muse AI ditutup sementara, coba lagi nanti.';
          errBox.classList.add('on');
        }
        /* Guard Akun Muse AI: stok habis (available_real 0) atau
           pembelian ditutup sementara — tombol Bayar nonaktif. */
        if (isAcc(productId) && found.available_real === 0) {
          submitBtn.disabled = true;
          errBox.textContent = 'Stok produk ini sedang habis. Coba lagi nanti atau hubungi admin.';
          errBox.classList.add('on');
        }
        if (isAcc(productId) && found.supplier_available === false) {
          submitBtn.disabled = true;
          errBox.textContent = 'Pembelian ' + found.name + ' ditutup sementara, coba lagi nanti.';
          errBox.classList.add('on');
        }
        /* Guard Vidio: stok habis (available_real 0) — tombol Bayar
           nonaktif, seperti Muse ACC. Netflix tidak punya guard ini
           (order gagal ditolak backend dengan stok_tidak_cukup). */
        if (productId === 'vidio' && found.available_real === 0) {
          submitBtn.disabled = true;
          errBox.textContent = 'Stok produk ini sedang habis. Coba lagi nanti atau hubungi admin.';
          errBox.classList.add('on');
        }
        /* Guard varian: stok kosong tidak bisa dibeli. */
        if (isVariant && found.available_real === 0) {
          submitBtn.disabled = true;
          errBox.textContent = 'Stok varian ini sedang kosong. Coba varian lain atau cek lagi nanti.';
          errBox.classList.add('on');
        }
        /* Guard tutup manual (mis. Netflix maintenance 14 Des 2026):
           pesan netral dari API + tombol Bayar nonaktif. Backend
           tetap penegak akhir (422 sebelum charge dibuat). */
        if (found.closed) {
          submitBtn.disabled = true;
          errBox.textContent = found.closed_message
            || 'Pembelian produk ini ditutup sementara, coba lagi nanti.';
          errBox.classList.add('on');
        }
      }
      renderSummary();
    }).catch(function () { renderSummary(); });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      errBox.classList.remove('on');
      var name = $('#f-name').value.trim();
      var email = $('#f-email').value.trim();
      var phone = $('#f-phone').value.trim();
      var note = productId === 'muse-reff' ? reffInput.value.trim().toUpperCase() : '';
      if (!name) return showErr(errBox, 'Nama wajib diisi.');
      /* B5: validasi email dengan regex sederhana (form memakai
         novalidate, jadi validasi manual ini satu-satunya penjaga). */
      if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) return showErr(errBox, 'Email tidak valid. Cek lagi ya.');
      if (productId === 'muse-reff' && !note) return showErr(errBox, 'Kode referral wajib diisi.');
      /* Kode referral: tepat 6 huruf/angka — server menegakkan hal
         yang sama di create_order sebelum charge dibuat. */
      if (productId === 'muse-reff' && !REFF_CODE_RE.test(note)) return showErr(errBox, 'Kode referral harus tepat 6 huruf/angka, contoh: JJ7P3H.');
      if (isVariant) {
        var phoneDigits = phone.replace(/[\s\-().]/g, '');
        if (!/^(\+62|62|0)8\d{7,12}$/.test(phoneDigits)) {
          return showErr(errBox, 'Nomor WhatsApp wajib diisi untuk produk ini (format 08xxxxxxxxxx).');
        }
      }
      submitBtn.disabled = true;
      submitBtn.textContent = 'Memproses…';
      var orderBody = {
        product_id: productId, qty: qty, buyer_name: name,
        buyer_email: email, buyer_phone: phone || null,
        buyer_note: note || null, payment_method: 'qris'
      };
      if (voucher) orderBody.voucher_code = voucher.code;
      api('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderBody)
      }).then(function (data) {
        /* Simpan email pembeli agar halaman pembayaran/sukses bisa
           meminta respons lengkap (?email=) dari backend. */
        setBuyerEmail(email);
        if (data.order && data.order.status === 'paid') {
          /* Order gratis (voucher 100%): sudah lunas tanpa gateway,
             langsung ke halaman sukses — jangan ke pembayaran. */
          location.href = 'sukses?ref=' + encodeURIComponent(data.order.reference);
        } else {
          location.href = 'pembayaran?ref=' + encodeURIComponent(data.order.reference);
        }
      }).catch(function (err) {
        submitBtn.disabled = false;
        renderSummary();
        if (err.message === 'stok_tidak_cukup') {
          showErr(errBox, 'Stok produk ini sedang habis. Coba lagi nanti atau hubungi admin.');
        } else {
          showErr(errBox, err.message);
        }
      });
    });
  }

  /* ---- Pembayaran ---- */
  function initPayment() {
    fetchProducts().catch(function () { return null; })
      .then(initPaymentInner);
  }
  function initPaymentInner() {
    var box = $('#pay-box');
    if (!box) return;
    var ref = params.get('ref') || '';
    if (!ref) {
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico bad">?</div><h3>Nomor invoice tidak ada</h3><p class="muted" style="margin:8px auto 18px;max-width:380px">Link pembayaran ini tidak lengkap. Buat pesanan baru dari halaman produk.</p><a class="btn btn-primary btn-sm" href="./#produk">Lihat produk</a></div>';
      return;
    }
    var pollTimer = null, tickTimer = null, pollCount = 0, deadline = 0;
    box.innerHTML = loadingHtml('Memuat pembayaran…');

    function qrHtml(payment) {
      if (payment.qr_code) return '<div class="qr-live"><img src="' + esc(payment.qr_code) + '" alt="Kode QRIS"></div>';
      if (payment.qr_url) return '<div class="qr-live"><img src="' + esc(payment.qr_url) + '" alt="Kode QRIS"></div>';
      if (payment.qr_content) {
        return '<div class="copy"><div><small>Kode QRIS (EMV)</small><code>' + esc(payment.qr_content) + '</code></div>' +
          '<button class="btn btn-ghost btn-sm" data-copy="' + esc(payment.qr_content) + '">Salin</button></div>' +
          '<p class="muted" style="margin-top:12px;font-size:.9rem">Tempel kode ini di aplikasi pembayaran yang mendukung QRIS.</p>';
      }
      return '<p class="muted">Kode QR belum tersedia. Muat ulang halaman ini.</p>';
    }

    function render(order) {
      var pay = (order.payments || [])[0] || {};
      var p = PRODUCTS[order.product_id] || { name: order.product_id, unit: '', price: order.unit_price };
      var total = order.total;
      var v = voucherOf(order);
      /* Total kotor yang harus dibayar = payment.amount dari BeliBayar
         (harga + fee). Kalau tidak ada (order lama sebelum fee ke
         pembeli), fee 0 dan total bayar = harga. */
      var gross = (pay.amount && pay.amount > total) ? pay.amount : total;
      var fee = gross - total;
      deadline = (order.created_at || 0) + 600; /* masa bayar 10 menit sejak pesanan dibuat */
      box.innerHTML =
        '<div class="co"><div class="card pad-lg">' +
        '<div class="row between wrapf" style="margin-bottom:22px"><div><span class="badge warn">Menunggu pembayaran</span>' +
        '<h3 style="margin-top:12px">Selesaikan pembayaran</h3>' +
        '<p class="muted mono" style="font-size:.86rem">' + esc(order.reference) + '</p></div>' +
        '<div style="text-align:right"><div class="dim" style="font-size:.8rem">Bayar sebelum</div>' +
        '<div class="timer" id="pay-timer">10:00</div></div></div>' +
        '<div class="center">' + qrHtml(pay) +
        '<p class="muted" style="margin:18px auto 0;max-width:360px;font-size:.92rem">Scan pakai aplikasi e-wallet atau m-banking apa saja. Halaman ini otomatis berubah setelah pembayaran masuk.</p></div>' +
        '<div class="divider"></div>' +
        /* B2: "Ganti pesanan" kembali ke halaman PRODUK (bukan checkout
           dengan qty yang sama) supaya qty bisa diturunkan saat stok
           kurang, bukan loop gagal yang sama. */
        '<div class="row between wrapf"><a class="btn btn-ghost" href="' + productPage(order.product_id) + '">Ganti pesanan</a>' +
        '<button class="btn btn-primary" id="pay-check">Saya sudah bayar</button></div>' +
        '<div class="err" id="pay-error" style="margin-top:16px"></div>' +
        '</div>' +
        '<aside class="card pad-lg buy" style="margin-top:24px"><h3>Ringkasan</h3><div class="divider"></div>' +
        '<div class="row" style="gap:14px">' + (p.emoji
          ? '<div class="ico" style="margin:0">' + esc(p.emoji) + '</div>'
          : order.product_id === 'netflix'
          ? '<div class="ico" style="margin:0;background:rgba(229,9,20,.15);color:var(--netflix);font-weight:800">N</div>'
          : order.product_id === 'vidio'
          ? '<div class="ico" style="margin:0;background:rgba(46,124,246,.15);color:var(--vidio);font-weight:800">V</div>'
          : '<div class="ico" style="margin:0;background:rgba(139,92,246,.15);color:var(--muse);font-weight:800">M</div>') +
        '<div><b>' + esc(p.name) + '</b><div class="dim" style="font-size:.84rem">' + order.qty + ' ' + p.unit + '</div></div></div>' +
        '<div class="divider"></div>' +
        '<div class="kv"><span>Harga</span><span>' + order.qty + ' × ' + rp(order.unit_price) + '</span></div>' +
        (v ? '<div class="kv"><span>Diskon voucher (' + esc(v.code) + ')</span><span>−' + rp(v.amount) + '</span></div>' : '') +
        '<div class="kv"><span>Biaya layanan (QRIS ' + qrisRateLabel(total) + ')</span><span>' + rp(fee) + '</span></div>' +
        '<div class="kv total"><span>Total bayar</span><span>' + rp(gross) + '</span></div>' +
        '<div class="note" style="margin-top:18px"><span>Simpan nomor invoice buat cek pesanan kapan saja.</span></div></aside></div>';
      $('#pay-check').addEventListener('click', function () { checkOnce('manual'); });
      startTimers();
    }

    function renderExpired(order) {
      stopTimers();
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico bad">✕</div><h3>Waktu pembayaran habis</h3>' +
        '<p class="muted" style="margin:8px auto 18px;max-width:380px">Pesanan <span class="mono">' + esc(order.reference) + '</span> dibatalkan otomatis. Silakan buat pesanan baru.</p>' +
        '<a class="btn btn-primary btn-sm" href="' + productPage(order.product_id) + '">Pesan lagi</a></div>';
    }

    function startTimers() {
      if (tickTimer) clearInterval(tickTimer);
      tickTimer = setInterval(function () {
        var left = deadline - Math.floor(Date.now() / 1000);
        var el = $('#pay-timer');
        if (!el) { clearInterval(tickTimer); return; }
        if (left <= 0) {
          el.textContent = '00:00';
          clearInterval(tickTimer); tickTimer = null;
          checkOnce('timer'); /* polling 10 detik akan mengambil status expired dari gateway */
          return;
        }
        var m = Math.floor(left / 60), s = left % 60;
        el.textContent = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      }, 1000);
      if (!pollTimer) pollTimer = setInterval(poll, 10000);
    }
    function stopTimers() {
      if (pollTimer) clearInterval(pollTimer);
      if (tickTimer) clearInterval(tickTimer);
      pollTimer = null; tickTimer = null;
    }
    function checkOnce(source) {
      /* ?email= dari sessionStorage bila ada; tanpa email pun QR dan
         status tetap tampil karena respons tereduksi membawa payments. */
      return api(orderPath('/api/orders/' + encodeURIComponent(ref) + '/refresh')).then(function (order) {
        if (order.status === 'paid' || order.status === 'paid_unfulfilled') {
          stopTimers();
          location.href = 'sukses?ref=' + encodeURIComponent(ref);
        } else if (order.status === 'expired' || order.status === 'cancelled') {
          renderExpired(order);
        }
        /* Masih pending setelah deadline: biarkan polling mengambil
           status expired dari gateway di siklus berikutnya. */
      }).catch(function () {
        /* B3: pengecekan MANUAL yang gagal harus terlihat — sebelumnya
           tombol diam total. Polling otomatis tetap diam (interval
           10 detik akan mencoba lagi sendiri). */
        if (source === 'manual') {
          var eb = $('#pay-error');
          if (eb) {
            eb.textContent = 'Tidak bisa memeriksa pembayaran, coba lagi.';
            eb.classList.add('on');
          }
        } else if (source === 'timer') {
          poll();
        }
      });
    }
    function poll() {
      pollCount++;
      if (pollCount > 90) { stopTimers(); return; } /* ~15 menit */
      checkOnce('poll');
    }

    api(orderPath('/api/orders/' + encodeURIComponent(ref))).then(function (order) {
      if (order.status === 'paid' || order.status === 'paid_unfulfilled') {
        location.href = 'sukses?ref=' + encodeURIComponent(ref);
        return;
      }
      if (order.status === 'expired' || order.status === 'cancelled') {
        renderExpired(order);
        return;
      }
      render(order);
    }).catch(function (err) {
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico bad">?</div><h3>Pesanan tidak ditemukan</h3>' +
        '<p class="muted" style="margin:8px auto 18px;max-width:380px">' + esc(err.message) + '</p>' +
        '<a class="btn btn-primary btn-sm" href="./#produk">Lihat produk</a></div>';
    });
  }

  /* ---- Sukses ---- */
  function initSuccess() {
    fetchProducts().catch(function () { return null; })
      .then(initSuccessInner);
  }
  function initSuccessInner() {
    var box = $('#success-box');
    if (!box) return;
    var ref = params.get('ref') || '';
    if (!ref) {
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico bad">?</div><h3>Nomor invoice tidak ada</h3><p class="muted" style="margin:8px auto 18px;max-width:380px">Buka halaman ini dari link setelah pembayaran, atau lacak pesananmu lewat Cek pesanan.</p><a class="btn btn-primary btn-sm" href="cek-pesanan">Cek pesanan</a></div>';
      return;
    }
    box.innerHTML = loadingHtml('Memuat pesanan…');
    loadSuccess(false);

    /* Muat ulang detail; emailTried = true bila email sudah pernah
       dicoba untuk pesanan ini (tersimpan atau baru diketik). */
    function loadSuccess(emailTried) {
    api(orderPath('/api/orders/' + encodeURIComponent(ref))).then(function (order) {
      if (order.status === 'paid') {
        if ((order.deliveries || []).length) return renderPaid(order);
        /* Lunas tapi deliveries kosong = respons tereduksi (email belum
           diberikan / belum cocok). Minta email pembeli untuk memuat
           ulang detail pengiriman; renderPaid tetap dipakai begitu
           deliveries hadir. */
        return renderAskEmail(emailTried || !!getBuyerEmail());
      }
      /* B4: pembayaran lunas tapi stok habis — jangan jatuh ke cabang
         generik; jelaskan situasinya dan arahkan ke admin. */
      if (order.status === 'paid_unfulfilled') {
        box.innerHTML = '<div class="card pad-lg center"><div class="state-ico warn">!</div><h3>Pembayaran lunas, tapi stok habis</h3>' +
          '<p class="muted" style="margin:8px auto 18px;max-width:420px">Pembayaran untuk pesanan <span class="mono">' + esc(order.reference) + '</span> sudah kami terima, tapi stok produk habis sebelum pesananmu diproses. Hubungi admin dengan nomor invoice ini untuk refund atau info restock.</p>' +
          '<div class="row wrapf" style="justify-content:center"><button class="btn btn-primary btn-sm" id="success-recheck">Cek lagi</button>' +
          '<a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">WhatsApp admin</a></div></div>';
        $('#success-recheck').addEventListener('click', function () { location.reload(); });
        return;
      }
      if (order.status === 'pending') {
        box.innerHTML = '<div class="card pad-lg center"><div class="state-ico warn">◷</div><h3>Pembayaran belum terkonfirmasi</h3>' +
          '<p class="muted" style="margin:8px auto 18px;max-width:420px">Pesanan <span class="mono">' + esc(order.reference) + '</span> masih menunggu pembayaran. Kalau kamu sudah bayar, tunggu sebentar lalu cek lagi.</p>' +
          '<div class="row wrapf" style="justify-content:center"><a class="btn btn-primary btn-sm" href="pembayaran?ref=' + esc(order.reference) + '">Lanjut bayar</a>' +
          '<button class="btn btn-ghost btn-sm" id="success-recheck">Cek lagi</button></div></div>';
        $('#success-recheck').addEventListener('click', function () { location.reload(); });
        return;
      }
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico bad">✕</div><h3>Pesanan ' + esc((STATUS[order.status] || [''])[0] || order.status) + '</h3>' +
        '<p class="muted" style="margin:8px auto 18px;max-width:420px">Pesanan <span class="mono">' + esc(order.reference) + '</span> tidak bisa ditampilkan. Kalau saldo terpotong, hubungi admin dengan nomor invoice ini.</p>' +
        '<a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">WhatsApp admin</a></div>';
    }).catch(function () {
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico bad">?</div><h3>Pesanan tidak ditemukan</h3><p class="muted" style="margin:8px auto 18px;max-width:380px">Periksa lagi nomor invoice kamu, atau hubungi admin.</p><a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">WhatsApp admin</a></div>';
    });
    }

    /* Pembayaran lunas tapi detail pengiriman belum bisa ditampilkan
       (respons tereduksi). Minta email pembeli, simpan ke
       sessionStorage, lalu muat ulang dengan ?email= itu. */
    function renderAskEmail(emailTried) {
      var mismatch = emailTried
        ? '<p class="muted" style="margin:14px auto 0;max-width:420px">Email tidak cocok dengan pesanan ini, periksa lagi atau hubungi admin.</p>'
        : '';
      box.innerHTML = '<div class="card pad-lg center"><div class="state-ico ok">✓</div><h2>Pembayaran berhasil</h2>' +
        '<p class="muted" style="margin:8px auto 0;max-width:420px">Pesanan <span class="mono">' + esc(ref) + '</span> sudah lunas.</p>' + mismatch +
        '<p class="muted" style="margin:14px auto 0;max-width:420px">Masukkan email yang dipakai saat belanja untuk melihat detail pengiriman.</p>' +
        '<form class="row wrapf" id="success-email-form" method="post" style="justify-content:center;margin-top:18px">' +
        '<input class="input" id="success-email" type="email" placeholder="nama@email.com" autocomplete="email" value="' + esc(getBuyerEmail()) + '" style="max-width:280px">' +
        '<button class="btn btn-primary" type="submit">Tampilkan detail</button></form>' +
        '<div class="err" id="success-email-error" style="margin-top:14px"></div>' +
        '<div class="row wrapf" style="justify-content:center;margin-top:18px"><a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">WhatsApp admin</a></div></div>';
      $('#success-email-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var email = $('#success-email').value.trim();
        if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) {
          var eb = $('#success-email-error');
          if (eb) { eb.textContent = 'Email tidak valid. Cek lagi ya.'; eb.classList.add('on'); }
          return;
        }
        setBuyerEmail(email);
        box.innerHTML = loadingHtml('Memuat pesanan…');
        loadSuccess(true);
      });
    }

    function renderPaid(order) {
      var v = voucherOf(order);
      var voucherNote = v
        ? '<div class="note" style="margin-top:16px"><span>Voucher <b>' + esc(v.code) + '</b> dipakai · hemat <b>' + rp(v.amount) + '</b>.</span></div>'
        : '';
      var deliveries = (order.deliveries || []).map(function (d) {
        var p = d.payload || {};
        /* Vidio: delivery membawa Email + Password + Varian per akun
           (tanpa profile/PIN seperti Netflix). Bentuk payload yang
           didukung: {email, password, variant} langsung, atau
           {accounts:[{email, password, variant}]}. Bila backend
           hanya mengirim message, cabang p.message di bawah yang
           dipakai (fallback). */
        if (p.product === 'vidio' || order.product_id === 'vidio') {
          var vidioAccounts = [];
          if (Array.isArray(p.accounts) && p.accounts.length) vidioAccounts = p.accounts;
          else if (p.email) vidioAccounts = [p];
          if (vidioAccounts.length) {
            var vidioCards = vidioAccounts.map(function (a, i) {
              if (!a || typeof a !== 'object') return '';
              var title = 'Vidio Platinum Mobile 1B' + (vidioAccounts.length > 1 ? ' #' + (i + 1) : '');
              var rows = '';
              if (a.variant || a.varian || a.plan) {
                rows += '<div class="kv"><span>Varian</span><span>' + esc(a.variant || a.varian || a.plan) + '</span></div>';
              }
              if (a.email) {
                rows += '<div class="copy"><div><small>Email</small><code>' + esc(a.email) + '</code></div>' +
                  '<button class="btn btn-ghost btn-sm" data-copy="' + esc(a.email) + '">Salin</button></div>';
              }
              if (a.password) {
                rows += '<div class="copy" style="margin-top:10px"><div><small>Password</small><code>' + esc(a.password) + '</code></div>' +
                  '<button class="btn btn-ghost btn-sm" data-copy="' + esc(a.password) + '">Salin</button></div>';
              }
              if (a.raw) {
                rows += '<div class="copy" style="margin-top:10px"><div><code>' + esc(a.raw) + '</code></div>' +
                  '<button class="btn btn-ghost btn-sm" data-copy="' + esc(a.raw) + '">Salin</button></div>';
              }
              return '<div class="card pad-lg" style="text-align:left"><h3>' + title + '</h3>' +
                '<div class="divider"></div>' + rows + '</div>';
            }).join('');
            return vidioCards +
              '<div class="note" style="margin-top:16px"><span><b>Cara login:</b> buka aplikasi Vidio atau <b>m.vidio.com</b> di PC, login pakai email + password di atas. Akun private maks 2 user/device — jangan dibagikan. Garansi 25–30 hari sejak pengiriman — klaim via WhatsApp admin bila akun bermasalah.</span></div>';
          }
          /* Tanpa field akun terstruktur: jatuh ke p.message di bawah. */
        }
        if (isAcc(p.product) && Array.isArray(p.accounts) && p.accounts.length) {
          var accCards = p.accounts.map(function (a, i) {
            if (!a || typeof a !== 'object') return '';
            var title = (p.product === 'muse-acc-4b' ? 'Muse ACC + 4B' : 'Muse ACC + 31B') + (p.accounts.length > 1 ? ' #' + (i + 1) : '');
            var rows = '';
            if (a.email) {
              rows += '<div class="copy"><div><small>Email</small><code>' + esc(a.email) + '</code></div>' +
                '<button class="btn btn-ghost btn-sm" data-copy="' + esc(a.email) + '">Salin</button></div>';
            }
            if (a.mailbox) {
              rows += '<div class="copy" style="margin-top:10px"><div><small>Link mailbox (kode OTP)</small><code>' + esc(a.mailbox) + '</code></div>' +
                '<button class="btn btn-ghost btn-sm" data-copy="' + esc(a.mailbox) + '">Salin link</button></div>' +
                '<p style="margin-top:10px"><a href="' + esc(a.mailbox) + '" target="_blank" rel="noopener">Buka mailbox →</a></p>';
            }
            if (a.link) {
              rows += '<p style="margin-top:10px"><a href="' + esc(a.link) + '" target="_blank" rel="noopener">Buka link →</a></p>';
            }
            if (a.raw) {
              rows += '<div class="copy" style="margin-top:10px"><div><code>' + esc(a.raw) + '</code></div>' +
                '<button class="btn btn-ghost btn-sm" data-copy="' + esc(a.raw) + '">Salin</button></div>';
            }
            return '<div class="card pad-lg" style="text-align:left"><h3>' + title + '</h3>' +
              '<div class="divider"></div>' + rows + '</div>';
          }).join('');
          return accCards +
            '<div class="note" style="margin-top:16px"><span><b>Cara login:</b> buka link mailbox → salin kode OTP → login di aplikasi Muse pakai email di atas. Garansi 12 jam sejak pengiriman — klaim via WhatsApp admin bila akun bermasalah.</span></div>';
        }
        if (p.supplier_status === 'failed' && !p.message) {
          return '<div class="note warn" style="text-align:left"><span>Pembayaran diterima, tapi pesananmu sedang kami proses manual. Hubungi admin lewat WhatsApp dengan nomor invoice ini bila belum ada kabar, atau untuk refund.</span></div>';
        }
        if (p.supplier_status === 'pending' && !p.message) {
          return '<div class="note" style="text-align:left"><span>Pesanan sedang diproses. Muat ulang halaman ini sebentar lagi untuk melihat detail akunnya.</span></div>';
        }
        if (p.message) return '<div class="delivery-msg">' + esc(p.message) + '</div>';
        if (p.product === 'muse-reff') {
          return '<div class="card pad-lg" style="text-align:left"><h3>Reff Muse AI × ' + esc(p.qty || order.qty) + '</h3>' +
            '<div class="divider"></div>' +
            '<div class="kv"><span>Kode referral</span><span class="mono" style="word-break:break-all">' + esc(p.referral || '-') + '</span></div>' +
            '<p class="muted" style="margin-top:10px">' + esc(p.note || 'Reff diproses setelah pembayaran lunas.') + '</p></div>';
        }
        return '';
      }).join('');
      box.innerHTML =
        '<div class="center"><div class="state-ico ok">✓</div><h2>Pembayaran berhasil</h2>' +
        '<p class="muted" style="margin-top:10px">Pesanan <b>' + esc(productName(order.product_id)) + ' × ' + order.qty + '</b> sudah dikirim. Salinannya kami kirim ke email kamu — cek inbox (termasuk folder spam) bila belum masuk.</p></div>' +
        '<div class="invoice-big"><small>Nomor Invoice</small><strong>' + esc(order.reference) + '</strong>' +
        '<button class="btn btn-ghost btn-sm" data-copy="' + esc(order.reference) + '">Salin nomor invoice</button></div>' +
        voucherNote +
        '<div class="note" style="margin-top:16px"><span>Simpan nomor ini baik-baik, dibutuhkan untuk cek pesanan &amp; klaim garansi.</span></div>' +
        '<div class="stack" style="margin-top:24px">' + deliveries + '</div>' +
        '<div class="row wrapf" style="justify-content:center;margin-top:24px"><a class="btn btn-ghost" href="cek-pesanan?ref=' + esc(order.reference) + '">Lihat status pesanan</a>' +
        '<a class="btn btn-ghost" href="./">Kembali ke beranda</a></div>';
    }
  }

  /* ---- Cek pesanan ---- */
  function initTrack() {
    fetchProducts().catch(function () { return null; })
      .then(initTrackInner);
  }
  function initTrackInner() {
    var formInv = $('#track-invoice-form');
    var formEmail = $('#track-email-form');
    var result = $('#track-result');
    if (!formInv && !formEmail) return;

    function timelineHtml(order) {
      var items = [];
      items.push('<li class="done">Pesanan dibuat<small>' + fmtDate(order.created_at) + '</small></li>');
      var pay = (order.payments || [])[0];
      if (pay && pay.status === 'paid') {
        items.push('<li class="done">Pembayaran diterima<small>' + fmtDate(order.paid_at) + ' · QRIS</small></li>');
      } else if (order.status === 'pending') {
        items.push('<li>Pembayaran diterima<small>Menunggu</small></li>');
      }
      if (order.status === 'paid' && (order.deliveries || []).length) {
        items.push('<li class="done">Pesanan dikirim<small>' + fmtDate(order.paid_at) + '</small></li>');
      } else if (order.status === 'paid') {
        items.push('<li>Pesanan dikirim<small>Diproses</small></li>');
      } else if (order.status === 'paid_unfulfilled') {
        /* B4: jangan jatuh ke cabang generik — stok habis setelah lunas. */
        items.push('<li>Pesanan dikirim<small>Stok habis — hubungi admin</small></li>');
      } else if (order.status === 'expired' || order.status === 'cancelled') {
        items.push('<li class="done">' + (order.status === 'expired' ? 'Kedaluwarsa' : 'Dibatalkan') + '<small>' + fmtDate((order.created_at || 0) + 600) + '</small></li>');
      }
      return '<ul class="timeline">' + items.join('') + '</ul>';
    }

    function orderDetailHtml(order) {
      var v = voucherOf(order);
      var voucherLine = v
        ? '<p class="muted" style="margin-top:4px;font-size:.93rem">Diskon voucher <b>' + esc(v.code) + '</b>: −' + rp(v.amount) + '.</p>'
        : '';
      var action = '';
      if (order.status === 'pending') {
        action = '<a class="btn btn-primary btn-sm" href="pembayaran?ref=' + esc(order.reference) + '">Bayar sekarang</a>';
      } else if (order.status === 'paid') {
        action = '<a class="btn btn-primary btn-sm" href="sukses?ref=' + esc(order.reference) + '">Lihat detail akun</a>';
      } else if (order.status === 'expired' || order.status === 'cancelled') {
        action = '<a class="btn btn-primary btn-sm" href="' + productPage(order.product_id) + '">Pesan lagi</a>';
      } else {
        action = '<a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">Hubungi admin</a>';
      }
      return '<div class="card pad-lg"><div class="row between wrapf"><div><span class="mono muted" style="font-size:.86rem">' + esc(order.reference) + '</span>' +
        '<h3 style="margin-top:6px">' + esc(productName(order.product_id)) + ' × ' + order.qty + '</h3></div>' + statusBadge(order.status) + '</div><div class="divider"></div>' +
        '<div class="grid-2"><div><h3>' +
        (order.status === 'paid' ? 'Pesanan terkirim' : order.status === 'pending' ? 'Belum dibayar' : (STATUS[order.status] || [''])[0]) + '</h3>' +
        '<p class="muted" style="margin-top:8px;font-size:.93rem">Total ' + rp(order.total) + ' · Dibuat ' + fmtDate(order.created_at) + '.</p>' +
        voucherLine +
        '<div class="row wrapf" style="margin-top:18px">' + action + '<a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">Klaim garansi</a></div></div>' +
        timelineHtml(order) + '</div></div>';
    }

    function orderSummaryHtml(order) {
      /* Ringkasan lookup email (kontrak backend baru): hanya
         reference_masked, product_id, qty, status, created_at — TANPA
         total, voucher, delivered, dan reference utuh. Karena itu
         tidak ada tombol "Lihat detail": detail lengkap butuh nomor
         invoice utuh dari email struk, lewat tab invoice. */
      return '<div class="card pad-lg" style="margin-bottom:16px"><div class="row between wrapf"><div><span class="mono muted" style="font-size:.86rem">' + esc(order.reference_masked || '') + '</span>' +
        '<h3 style="margin-top:6px">' + esc(productName(order.product_id)) + ' × ' + order.qty + '</h3>' +
        '<p class="muted" style="margin-top:6px;font-size:.9rem">Dibuat ' + fmtDate(order.created_at) + '.</p>' +
        '<p class="muted" style="margin-top:6px;font-size:.9rem">Untuk melihat detail, masukkan nomor invoice dari email struk kamu.</p></div>' +
        '<div class="row wrapf">' + statusBadge(order.status) +
        '<button class="btn btn-ghost btn-sm" type="button" data-goto-tab="inv">Lihat detail pakai invoice</button></div></div></div>';
    }

    function notFoundHtml(text) {
      return '<div class="card pad-lg center"><div class="state-ico bad">?</div><h3>Tidak ditemukan</h3>' +
        '<p class="muted" style="margin:8px auto 18px;max-width:380px">' + esc(text) + '</p>' +
        '<a class="btn btn-ghost btn-sm" href="' + WA_ADMIN + '">WhatsApp admin</a></div>';
    }

    function searchByRef(ref, email) {
      result.innerHTML = loadingHtml('Mencari pesanan…');
      /* Email dari form invoice bila diisi; kalau tidak, pakai email
         tersimpan di sessionStorage (mis. dari sesi belanja). */
      var path = '/api/orders/' + encodeURIComponent(ref);
      if (email) {
        setBuyerEmail(email);
        path += '?email=' + encodeURIComponent(email);
      } else {
        path = orderPath(path);
      }
      api(path).then(function (order) {
        result.innerHTML = orderDetailHtml(order);
      }).catch(function () {
        result.innerHTML = notFoundHtml('Invoice tidak ditemukan. Periksa lagi nomor invoice kamu, atau hubungi admin.');
      });
    }

    function searchByEmail(email) {
      result.innerHTML = loadingHtml('Mencari pesanan…');
      api('/api/orders?email=' + encodeURIComponent(email)).then(function (data) {
        var orders = data.orders || [];
        if (!orders.length) {
          result.innerHTML = notFoundHtml('Tidak ada pesanan untuk email ini. Coba pakai email lain yang dipakai saat belanja.');
          return;
        }
        result.innerHTML = '<p class="muted" style="margin-bottom:16px">' + orders.length + ' pesanan ditemukan untuk ' + esc(email) + '. Nomor invoice disamarkan demi keamanan; detail lengkap (termasuk akun) hanya bisa dibuka lewat nomor invoice utuh dari email struk.</p>' +
          orders.map(orderSummaryHtml).join('');
      }).catch(function (err) {
        result.innerHTML = notFoundHtml(err.message);
      });
    }

    if (formInv) formInv.addEventListener('submit', function (e) {
      e.preventDefault();
      var ref = $('#track-invoice').value.trim();
      var emailInv = $('#track-email-inv') ? $('#track-email-inv').value.trim() : '';
      if (ref) searchByRef(ref, emailInv || null);
    });
    if (formEmail) formEmail.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = $('#track-email').value.trim();
      if (email.indexOf('@') < 0 || email.indexOf('.') < 0) {
        result.innerHTML = notFoundHtml('Masukkan email yang valid.');
        return;
      }
      searchByEmail(email);
    });

    /* Tombol "Lihat detail pakai invoice" di ringkasan email: pindah
       ke tab invoice (handler tab ada di app.js, jadi klik tombol
       tab-nya langsung) dan fokuskan input invoice. */
    result.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-goto-tab]') : null;
      if (!b) return;
      var tabBtn = $('[data-tab="' + b.getAttribute('data-goto-tab') + '"]');
      if (!tabBtn) return;
      tabBtn.click();
      var inv = $('#track-invoice');
      if (inv) inv.focus();
    });

    var ref0 = params.get('ref'), email0 = params.get('email');
    if (ref0) {
      $('#track-invoice').value = ref0;
      searchByRef(ref0);
    } else if (email0) {
      var tabBtn = $('[data-tab="email"]');
      if (tabBtn) tabBtn.click();
      $('#track-email').value = email0;
      searchByEmail(email0);
    }
  }

  /* Anchor bersih: klik link ./#... saat sudah di beranda cukup scroll halus
     dan URL tetap bersih di /store/ (tanpa #... menempel). Dari halaman lain
     biarkan navigasi biasa supaya browser bisa lompat ke anchor tujuan. */
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a[href^="./#"], a[href^="#"]') : null;
    if (!a) return;
    var href = a.getAttribute('href');
    if (href === '#') return;
    var path = location.pathname.replace(/\/$/, '');
    if (path !== '/store') return;
    var id = href.charAt(0) === '.' ? href.slice(3) : href.slice(1);
    var el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', './');
  });

  /* ---- Promo: salin kode voucher ---- */
  function initPromoCopy() {
    $$('[data-copy-code]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var code = btn.getAttribute('data-copy-code') || '';
        var fallbackCopy = function (text) {
          var ta = document.createElement('textarea');
          ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (e) {}
          document.body.removeChild(ta);
        };
        var done = function () {
          var label = btn.textContent;
          btn.textContent = 'Disalin ✓';
          toast('Kode ' + code + ' disalin');
          setTimeout(function () { btn.textContent = label; }, 2000);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).then(done, function () { fallbackCopy(code); done(); });
        } else { fallbackCopy(code); done(); }
      });
    });
  }

  /* ---- Hero: kartu melayang mengikuti produk aktif ---- */
  var HERO_ORDER = ['netflix', 'vidio', 'muse-reff', 'muse-acc', 'muse-acc-4b'];
  var HERO_FLOATS = {
    'netflix': {cls:'n', brand:'NETFLIX', brandCls:'brand-n', badge:'4K UHD', badgeCls:'plain', unit:'/ profile', desc:'Pilihan durasi 3/7/30/60/90 hari · Garansi mengikuti SnK'},
    'vidio': {cls:'v', brand:'VIDIO', brandCls:'brand-v', badge:'Mobile 1B', badgeCls:'plain', unit:'/ akun', desc:'Platinum Mobile · Garansi 25–30 hari'},
    'muse-reff': {cls:'m', brand:'Muse AI', brandCls:'brand-m', badge:'Reff', badgeCls:'plain lime', unit:'/ reff', desc:'Tinggal kirim link referral kamu'},
    'muse-acc': {cls:'m', brand:'Muse AI', brandCls:'brand-m', badge:'ACC + 31B', badgeCls:'plain lime', unit:'/ akun', desc:'Akun siap pakai · Garansi 12 jam'},
    'muse-acc-4b': {cls:'m', brand:'Muse AI', brandCls:'brand-m', badge:'ACC + 4B', badgeCls:'plain lime', unit:'/ akun', desc:'Akun siap pakai · Garansi 12 jam'}
  };
  function heroFloatCard(p) {
    var f = HERO_FLOATS[p.id] || {cls:'g', brand:p.name, brandCls:'brand-m', badge:'', badgeCls:'plain', unit:p.kind === 'account' ? '/ akun' : p.kind === 'reff' ? '/ reff' : '', desc:''};
    var badge = f.badge ? '<span class="badge ' + f.badgeCls + '">' + f.badge + '</span>' : '';
    var desc = f.desc ? '<p class="muted" style="font-size:.86rem">' + f.desc + '</p>' : '';
    var logoSlug = p.id === 'netflix' ? 'netflix'
      : p.id === 'vidio' ? 'vidio' : 'muse';
    return '<div class="float ' + f.cls + '"><div class="row between"><span class="row" style="gap:10px">'
      + brandLogo(logoSlug, 'float-logo')
      + '<span class="' + f.brandCls + '">' + f.brand + '</span></span>'
      + badge + '</div><div class="big">' + rp(p.price) + ' <small>'
      + f.unit + '</small></div>' + desc + '</div>';
  }
  function initHeroFloats() {
    var art = document.querySelector('.hero-art');
    if (!art) return;
    fetchProducts().then(function (data) {
      /* Hanya 4 produk utama di hero; varian katalog tidak ikut
         supaya kartu melayang tidak meledak jadi belasan. */
      var live = (data.products || []).filter(function (p) {
        return p.active && HERO_ORDER.indexOf(p.id) >= 0;
      });
      live.sort(function (a, b) {
        var ia = HERO_ORDER.indexOf(a.id), ib = HERO_ORDER.indexOf(b.id);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      var html = live.map(heroFloatCard).join('');
      if (html) art.innerHTML = html;
    }).catch(function () { /* API gagal: biarkan 2 kartu bawaan HTML. */ });
  }

  /* ---- Logo brand per produk (15 Des 2026) ----
     SVG putih/monokrom sederhana sebagai penanda produk di banner
     kartu + cover halaman produk. Bentuk dikenali (simbol brand),
     yang tidak yakin bentuknya memakai monogram huruf rapi.
     currentColor: warna diatur CSS (.pcard-logo/.pd-logo). */
  function mono(t, size) {
    return '<text x="12" y="17.5" text-anchor="middle" '
      + 'font-family="inherit" font-weight="800" font-size="'
      + (size || 15) + '" fill="currentColor">' + t + '</text>';
  }
  var BRAND_LOGOS = {
    netflix: '<path fill="currentColor" d="M5.5 2.5h3.4l6.2 12.6V2.5h3.4v19h-3.4L8.9 8.9v12.6H5.5z"/>',
    youtube: '<path fill="currentColor" fill-rule="evenodd" d="M21.6 7.2a2.8 2.8 0 0 0-2-2C17.9 4.8 12 4.8 12 4.8s-5.9 0-7.6.4a2.8 2.8 0 0 0-2 2A29 29 0 0 0 2 12a29 29 0 0 0 .4 4.8 2.8 2.8 0 0 0 2 2c1.7.4 7.6.4 7.6.4s5.9 0 7.6-.4a2.8 2.8 0 0 0 2-2A29 29 0 0 0 22 12a29 29 0 0 0-.4-4.8ZM10 15.2V8.8L15.5 12Z"/>',
    disney: mono('D+', 13),
    spotify: '<circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7.2 9.6c3.2-1 6.6-.8 9.5.7M7.7 12.6c2.7-.8 5.5-.6 8 .7M8.2 15.4c2.2-.6 4.4-.4 6.4.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    capcut: '<path fill="currentColor" d="M15.8 3.2 8.4 12l7.4 8.8h4L12.4 12l7.4-8.8Z"/><path fill="currentColor" opacity=".55" d="M8.2 3.2 3 9.4v5.2l5.2 6.2h3.4L5.4 12l6.2-8.8Z"/>',
    canva: mono('C', 17),
    gemini: '<path fill="currentColor" d="M12 2c.7 5.8 4.2 9.3 10 10-5.8.7-9.3 4.2-10 10-.7-5.8-4.2-9.3-10-10 5.8-.7 9.3-4.2 10-10Z"/>',
    gmail: '<path fill="currentColor" d="M3 5.5A1.5 1.5 0 0 1 4.5 4H6l6 5.2L18 4h1.5A1.5 1.5 0 0 1 21 5.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18Zm3.2 1.7V17h11.6V7.2L12 12.4Z"/>',
    meitu: mono('M', 16),
    picsart: mono('P', 16),
    remini: '<path fill="currentColor" d="M12 3l1.7 4.6L18.5 9l-4.8 1.4L12 15l-1.7-4.6L5.5 9l4.8-1.4Z"/><path fill="currentColor" opacity=".6" d="M18.6 14.4l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9Z"/>',
    scribd: mono('S', 16),
    wink: '<circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="8.6" cy="10" r="1.5" fill="currentColor"/><path d="M13.8 10h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M8 15.2c1.2 1.4 2.7 2.1 4.2 2.1s3-.7 4.2-2.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    'vpn-hma': '<path fill="currentColor" d="M12 2.5 20 5.5v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10v-6Z"/><path fill="none" stroke="rgba(0,0,0,.45)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m8.8 12 2.2 2.2 4.2-4.4"/>',
    zoom: '<rect x="2.5" y="6" width="13" height="12" rx="3.5" fill="currentColor"/><path fill="currentColor" d="M15.5 10.6 21.5 7v10l-6-3.6Z"/>',
    muse: '<g fill="currentColor"><rect x="11" y="2.5" width="2" height="19" rx="1"/><rect x="11" y="2.5" width="2" height="19" rx="1" transform="rotate(45 12 12)"/><rect x="11" y="2.5" width="2" height="19" rx="1" transform="rotate(90 12 12)"/><rect x="11" y="2.5" width="2" height="19" rx="1" transform="rotate(135 12 12)"/></g>',
    vidio: mono('V', 16)
  };
  function brandLogo(slug, cls) {
    var inner = BRAND_LOGOS[slug];
    if (!inner) return '';
    return '<span class="' + cls + '" aria-hidden="true">'
      + '<svg viewBox="0 0 24 24" focusable="false">' + inner
      + '</svg></span>';
  }

  /* ---- Toast notifikasi kecil ----
     Dedupe: pesan sama dalam 900ms tidak ditumpuk (handler salin
     lama terdaftar dobel di file ini — toast tidak boleh dobel). */
  var toastEl = null, toastTimer = null, toastLast = { msg: '', at: 0 };
  function toast(msg) {
    var now = Date.now();
    if (toastLast.msg === msg && now - toastLast.at < 900) return;
    toastLast = { msg: msg, at: now };
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    /* paksa reflow supaya transisi jalan lagi saat pesan berganti */
    toastEl.classList.remove('on');
    void toastEl.offsetWidth;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('on');
    }, 2400);
  }
  /* Aksi salin generik ([data-copy]) ikut memunculkan toast;
     penyalinannya sendiri tetap handler lama. */
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-copy]') : null;
    if (b) toast('Disalin ke clipboard');
  });

  /* ---- Reveal saat scroll (kartu & blok statis) ----
     Transform/opacity saja; prefers-reduced-motion = langsung
     tampil tanpa animasi (CSS juga mematikan transisinya). */
  var revealIO = null;
  function observeReveal(root) {
    var els = $$('.reveal:not(.in)', root || document);
    if (!els.length) return;
    if (!('IntersectionObserver' in window)
        || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach(function (el) { el.classList.add('in'); });
      return;
    }
    if (!revealIO) {
      revealIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            revealIO.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -4% 0px' });
    }
    els.forEach(function (el) { revealIO.observe(el); });
  }

  /* ---- Pencarian produk (beranda) ----
     Filter kartu kategori real-time berdasarkan nama/brand/meta.
     Kosong = tampil semua. Kategori tanpa hasil disembunyikan;
     nol hasil total = pesan rapi. Seksi Ready tidak disentuh. */
  function applySearch() {
    var input = document.getElementById('product-search');
    var box = document.getElementById('catalog');
    if (!input || !box) return;
    var q = input.value.trim().toLowerCase();
    var anyVisible = false;
    $$('.catalog-cat', box).forEach(function (cat) {
      var catVisible = false;
      $$('.pcard', cat).forEach(function (card) {
        var hay = card.getAttribute('data-search') || '';
        var show = !q || hay.indexOf(q) >= 0;
        card.hidden = !show;
        if (show) { catVisible = true; anyVisible = true; }
      });
      cat.hidden = !catVisible;
    });
    var empty = document.getElementById('search-empty');
    if (empty) empty.hidden = anyVisible || !q;
    if (q) observeReveal(box);
  }
  function initSearch() {
    var input = document.getElementById('product-search');
    if (!input) return;
    input.addEventListener('input', applySearch);
  }

  /* ---- Logo besar di cover halaman produk ---- */
  function initPdLogo() {
    var cover = document.querySelector('.pd-cover');
    if (!cover || cover.querySelector('.pd-logo')) return;
    var slug = document.body.getAttribute('data-group');
    if (!slug) {
      var m = cover.className.match(/brand-([a-z-]+)/);
      slug = m ? m[1] : '';
    }
    var html = brandLogo(slug, 'pd-logo');
    if (html) cover.insertAdjacentHTML('beforeend', html);
  }

  /* ---- Sticky buy bar (HP, halaman produk) ----
     Cermin harga/total + tombol beli; hanya tampil di viewport
     kecil (CSS). State mengikuti #buy-link & #buy-total lewat
     MutationObserver supaya tidak perlu menyentuh sync() mana pun. */
  function initStickyBar() {
    var link = document.getElementById('buy-link');
    if (!link || document.querySelector('.sticky-buy')) return;
    var bar = document.createElement('div');
    bar.className = 'sticky-buy';
    bar.innerHTML = '<div class="sticky-buy-price">'
      + '<small>Total</small><b id="sticky-buy-total">—</b></div>'
      + '<a class="btn btn-primary" id="sticky-buy-link" href="#">'
      + 'Beli sekarang</a>';
    document.body.appendChild(bar);
    document.body.classList.add('has-sticky-buy');
    var barLink = bar.querySelector('#sticky-buy-link');
    var barTotal = bar.querySelector('#sticky-buy-total');
    function syncBar() {
      var totalEl = document.getElementById('buy-total');
      var priceEl = document.getElementById('buy-price')
        || document.querySelector('.buy .price');
      var text = '';
      if (totalEl && totalEl.textContent.trim()
          && totalEl.textContent.trim() !== '—') {
        text = totalEl.textContent.trim();
      } else if (priceEl) {
        text = priceEl.textContent.trim();
      }
      if (text) barTotal.textContent = text;
      bar.querySelector('small').textContent =
        document.getElementById('buy-total') ? 'Total' : 'Harga';
      barLink.setAttribute('href', link.getAttribute('href') || '#');
      var off = link.classList.contains('is-disabled');
      barLink.classList.toggle('is-disabled', off);
      if (off) {
        barLink.setAttribute('aria-disabled', 'true');
        barLink.textContent = link.textContent.trim() || 'Stok kosong';
      } else {
        barLink.removeAttribute('aria-disabled');
        barLink.textContent = 'Beli sekarang';
      }
    }
    syncBar();
    if ('MutationObserver' in window) {
      var mo = new MutationObserver(syncBar);
      mo.observe(link, { attributes: true, childList: true,
        characterData: true, subtree: true });
      var totalEl2 = document.getElementById('buy-total');
      if (totalEl2) {
        mo.observe(totalEl2, { childList: true, characterData: true,
          subtree: true });
      }
      var priceEl2 = document.getElementById('buy-price')
        || document.querySelector('.buy .price');
      if (priceEl2) {
        mo.observe(priceEl2, { childList: true, characterData: true,
          subtree: true });
      }
    }
    /* Qty berubah tanpa mutasi total (halaman muse): dengarkan juga. */
    $$('.qty input, .qty button').forEach(function (el) {
      el.addEventListener('input', function () { setTimeout(syncBar, 0); });
      el.addEventListener('click', function () { setTimeout(syncBar, 0); });
    });
  }

  /* ---- Init ---- */
  initStock();
  initPromoCopy();
  initHeroFloats();
  initSearch();
  initPdLogo();
  initStickyBar();
  $$('.step, .feat').forEach(function (el) {
    el.classList.add('reveal');
  });
  observeReveal(document);
  if (document.getElementById('recent-list')) {
    fetchRecent();
    /* Re-fetch diam-diam tiap 5 menit; render ulang tanpa animasi. */
    setInterval(fetchRecent, 5 * 60 * 1000);
  }
  var page = document.body.getAttribute('data-page');
  if (page === 'product-vidio') initProductPage('vidio');
  if (page === 'product-reff') initProductPage('muse-reff');
  if (page === 'product-acc') initProductPage('muse-acc');
  if (page === 'product-acc-4b') initProductPage('muse-acc-4b');
  if (page === 'product-group') {
    initGroupPage(document.body.getAttribute('data-group'));
  }
  if (page === 'checkout') initCheckout();
  if (page === 'payment') initPayment();
  if (page === 'success') initSuccess();
  if (page === 'track') initTrack();
})();
