// Admin HamsOne Store — panggil API backend (api.hamsone.my.id).
// Token login disimpan di localStorage (ingat perangkat) atau
// sessionStorage. Halaman admin (selain login) mengharuskan token;
// API yang menjawab 401 mengembalikan ke halaman login.
(function () {
  var API = "https://api.hamsone.my.id";
  var LS_KEY = "hs_admin_token";
  var isLoginPage = /login$/.test(location.pathname);

  function getToken() {
    return localStorage.getItem(LS_KEY) || sessionStorage.getItem(LS_KEY);
  }
  function saveToken(token, remember) {
    if (remember) {
      localStorage.setItem(LS_KEY, token);
      sessionStorage.removeItem(LS_KEY);
    } else {
      sessionStorage.setItem(LS_KEY, token);
      localStorage.removeItem(LS_KEY);
    }
  }
  function clearToken() {
    localStorage.removeItem(LS_KEY);
    sessionStorage.removeItem(LS_KEY);
  }
  function goLogin() {
    if (!isLoginPage) location.href = "login";
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    var token = getToken();
    if (token) headers["Authorization"] = "Bearer " + token;
    return fetch(API + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      if (r.status === 401) { clearToken(); goLogin(); throw new Error("unauthorized"); }
      return r.json().then(function (data) {
        if (!r.ok) throw new Error((data && data.detail) || ("HTTP " + r.status));
        return data;
      });
    });
  }

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var rp = function (n) { return "Rp" + Number(n || 0).toLocaleString("id-ID"); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var fmtDate = function (ts) {
    return new Date(ts * 1000).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
  };
  var fmtTime = function (ts) {
    return new Date(ts * 1000).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
  };
  var fmtDateTime = function (ts) { return fmtDate(ts) + " " + fmtTime(ts); };

  // B7: pesan error + tombol muat ulang saat API gagal (bukan diam di "Memuat…").
  var reloadHandlers = {};
  document.addEventListener("click", function (e) {
    var b = (e.target && e.target.closest) ? e.target.closest("[data-reload]") : null;
    if (b && reloadHandlers[b.getAttribute("data-reload")]) reloadHandlers[b.getAttribute("data-reload")]();
  });
  function loadErrorHtml(msg, key) {
    return esc(msg) + ' <button class="btn btn-ghost btn-sm" data-reload="' + key + '" type="button">Muat ulang</button>';
  }

  var ORDER_BADGE = {
    paid: ["ok", "Lunas"],
    paid_unfulfilled: ["bad", "Lunas - tanpa stok"],
    pending: ["warn", "Menunggu bayar"],
    expired: ["bad", "Kedaluwarsa"],
    cancelled: ["bad", "Dibatalkan"],
    failed: ["bad", "Gagal"]
  };
  function orderBadge(status) {
    var b = ORDER_BADGE[status] || ["plain", status];
    return '<span class="badge ' + b[0] + '">' + esc(b[1]) + "</span>";
  }
  var PRODUCT_NAMES = {};
  var productNamesPromise = null;
  function loadProductNames() {
    if (!productNamesPromise) {
      productNamesPromise = api("/api/products").then(function (d) {
        (d.products || []).forEach(function (pr) {
          PRODUCT_NAMES[pr.id] = pr.name;
        });
      }).catch(function () { /* fallback label di orderProduct */ });
    }
    return productNamesPromise;
  }
  function orderProduct(p) {
    if (p.product_id === "netflix") return "Netflix 4K × " + p.qty;
    if (p.product_id === "vidio") return "Vidio Platinum Mobile 1B × " + p.qty;
    if (p.product_id === "muse-acc") return "Muse ACC + 31B × " + p.qty;
    if (p.product_id === "muse-reff") return "Reff Muse AI × " + p.qty;
    return (PRODUCT_NAMES[p.product_id] || p.product_id) + " × " + p.qty;
  }
  function orderBuyer(p) {
    return esc(p.buyer_phone || p.buyer_email || p.buyer_name || "-");
  }

  // Keluar: bersihkan token (semua halaman admin).
  $$("[data-logout]").forEach(function (a) {
    a.addEventListener("click", function (e) { e.preventDefault(); clearToken(); location.href = "login"; });
  });

  // Badge jumlah pesanan pending di sidebar.
  function refreshSidebarBadge() {
    var el = $("#sidebar-pending");
    if (!el) return;
    api("/api/admin/stats").then(function (s) {
      if (s.pending_orders > 0) { el.textContent = s.pending_orders; el.style.display = ""; }
      else { el.style.display = "none"; }
    }).catch(function () {});
  }

  // ---- Halaman login ----
  var loginForm = $("#admin-login-form");
  if (loginForm) {
    if (getToken()) { location.href = "./"; return; }
    var errBox = $("#login-error");
    loginForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = $("#admin-password").value;
      var remember = $("#admin-remember") && $("#admin-remember").checked;
      var btn = loginForm.querySelector("button[type=submit]");
      btn.disabled = true; btn.textContent = "Memeriksa…";
      if (errBox) errBox.style.display = "none";
      fetch(API + "/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw })
      }).then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) throw new Error((data && data.detail) || "Login gagal");
          return data;
        });
      }).then(function (data) {
        saveToken(data.token, !!remember);
        location.href = "./";
      }).catch(function (err) {
        if (errBox) {
          errBox.style.display = "";
          var msg = errBox.querySelector("span:last-child");
          if (msg) msg.textContent = err.message === "password salah"
            ? "Password salah. Coba lagi."
            : "Tidak bisa masuk: " + err.message;
        }
        btn.disabled = false; btn.textContent = "Masuk";
      });
    });
    return;
  }

  // ---- Halaman lain: wajib login ----
  if (!getToken()) { goLogin(); return; }
  refreshSidebarBadge();

  // ---- Dashboard ----
  var dashRevenue = $("#dash-revenue");
  if (dashRevenue) {
    var todayEl = $("#dash-today");
    if (todayEl) {
      todayEl.textContent = "Ringkasan hari ini, " + new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
    }
    var loadDashStats = function () {
      api("/api/admin/stats").then(function (s) {
        var oldErr = $("#dash-stats-error");
        if (oldErr) oldErr.remove();
        $("#dash-revenue").textContent = rp(s.revenue_today);
        $("#dash-orders-today").textContent = s.orders_today;
        $("#dash-pending").textContent = s.pending_orders;
        $("#dash-netflix-stock").textContent = s.netflix_available;
        var s2 = $("#dash-netflix-stock2");
        if (s2) s2.textContent = s.netflix_available + " profile";
        var bar = $("#dash-netflix-bar");
        if (bar) bar.style.width = Math.min(100, s.netflix_available * 5) + "%";
        var warn = $("#dash-stock-warn");
        if (warn) warn.style.display = s.netflix_available === 0 ? "" : "none";
        var soldEl = $("#dash-netflix-sold");
        if (soldEl) soldEl.textContent = s.netflix_sold + " terjual";
        /* Supplier guard: tampilkan peringatan bila Sondev down
           (pembelian reff ditutup sementara oleh health guard). */
        var supWarn = $("#dash-supplier-warn");
        if (supWarn) supWarn.style.display = s.supplier_available === false ? "" : "none";
        var pwBal = $("#dash-primeware-balance");
        if (pwBal) {
          pwBal.textContent = (typeof s.primeware_balance === "number")
            ? rp(s.primeware_balance) : "—";
        }
        var pwWarn = $("#dash-primeware-warn");
        if (pwWarn) {
          pwWarn.style.display = (typeof s.primeware_balance === "number"
            && s.primeware_balance < 50000) ? "" : "none";
        }
      }).catch(function () {
        var grid = $("#dash-revenue") && $("#dash-revenue").closest(".grid-4");
        if (!grid) return;
        var oldErr = $("#dash-stats-error");
        if (oldErr) oldErr.remove();
        var div = document.createElement("div");
        div.id = "dash-stats-error";
        div.className = "note warn";
        div.style.marginBottom = "12px";
        div.innerHTML = loadErrorHtml("Gagal memuat statistik. Periksa koneksi lalu muat ulang.", "dash-stats");
        grid.parentNode.insertBefore(div, grid);
      });
    };
    reloadHandlers["dash-stats"] = loadDashStats;
    loadDashStats();
    var loadDashRecent = function () {
      var tb = $("#dash-recent-body");
      if (tb) tb.innerHTML = '<tr><td colspan="7" class="muted">Memuat…</td></tr>';
      loadProductNames().then(function () { return api("/api/admin/orders?limit=5"); }).then(function (d) {
        if (!tb) return;
        tb.innerHTML = d.orders.map(function (o) {
          return "<tr><td><span class=\"mono\">" + esc(o.reference) + "</span></td><td>" + esc(orderProduct(o)) + "</td><td>" + orderBuyer(o) + "</td><td>" + esc((o.payment_method || "").toUpperCase()) + "</td><td>" + rp(o.total) + "</td><td>" + orderBadge(o.status) + (o.demo ? ' <span class="badge plain">Demo</span>' : "") + "</td><td>" + fmtTime(o.created_at) + "</td></tr>";
        }).join("") || '<tr><td colspan="7" class="muted">Belum ada pesanan.</td></tr>';
      }).catch(function () {
        if (tb) tb.innerHTML = '<tr><td colspan="7" class="muted">' + loadErrorHtml("Gagal memuat pesanan terbaru. Periksa koneksi lalu muat ulang.", "dash-recent") + "</td></tr>";
      });
    };
    reloadHandlers["dash-recent"] = loadDashRecent;
    loadDashRecent();
  }

  // ---- Halaman stok ----
  var stockBody = $("#stock-table-body");
  if (stockBody) {
    var allStock = [];
    var stockStats = function () {
      var avail = allStock.filter(function (s) { return s.status === "available" && !s.is_demo; }).length;
      var sold = allStock.filter(function (s) { return s.status === "sold" && !s.is_demo; }).length;
      var el;
      if ((el = $("#stock-avail"))) el.textContent = avail;
      if ((el = $("#stock-sold"))) el.textContent = sold;
      if ((el = $("#stock-total"))) el.textContent = allStock.filter(function (s) { return !s.is_demo; }).length;
    };
    var renderStock = function () {
      var q = ($("#stock-search") ? $("#stock-search").value : "").toLowerCase();
      var f = $("#stock-filter") ? $("#stock-filter").value : "all";
      var rows = allStock.filter(function (s) {
        if (s.is_demo) return false;
        if (q && (s.email + " " + (s.profile_name || "") + " " + (s.variant || "")).toLowerCase().indexOf(q) === -1) return false;
        if (f === "available" && s.status !== "available") return false;
        if (f === "sold" && s.status !== "sold") return false;
        if (f === "reserved" && s.status !== "reserved") return false;
        return true;
      });
      stockBody.innerHTML = rows.map(function (s) {
        var badge = s.status === "available" ? '<span class="badge ok">Tersedia</span>'
          : s.status === "sold" ? '<span class="badge">Terjual</span>'
          : '<span class="badge warn">Dipesan</span>';
        var ref = s.order_reference ? '<div class="dim mono" style="font-size:.74rem;margin-top:4px">' + esc(s.order_reference) + "</div>" : "";
        var action = s.status === "available"
          ? '<button class="accent" data-del-stock="' + s.id + '" style="background:none;border:0;cursor:pointer;padding:0">Hapus</button>'
          : '<span class="muted">—</span>';
        /* Kolom Profile: stok Vidio tidak punya profile/PIN — tampilkan
           varian (bila ada); kolom PIN jadi "—" bila stok tanpa PIN. */
        var profileCell = esc(s.profile_name || s.variant || "—");
        var pinCell = s.pin
          ? '<span class="mono" data-pin-id="' + s.id + '">••••</span> <button class="accent" data-show-pin="' + s.id + '" style="background:none;border:0;cursor:pointer;padding:0;font-size:.8rem">Lihat</button>'
          : '<span class="muted">—</span>';
        return "<tr><td><span class=\"mono\">" + esc(s.email) + "</span></td><td>" + profileCell + "</td>"
          + "<td>" + pinCell + "</td>"
          + "<td>" + badge + ref + "</td><td>" + action + "</td></tr>";
      }).join("") || '<tr><td colspan="5" class="muted">Belum ada stok. Tambahkan lewat formulir di samping.</td></tr>';
      stockStats();
    };
    var loadStock = function () {
      stockBody.innerHTML = '<tr><td colspan="5" class="muted">Memuat…</td></tr>';
      return api("/api/admin/stock").then(function (d) { allStock = d.stock || []; renderStock(); }).catch(function () {
        stockBody.innerHTML = '<tr><td colspan="5" class="muted">' + loadErrorHtml("Gagal memuat stok. Periksa koneksi lalu muat ulang.", "stock") + "</td></tr>";
      });
    };
    reloadHandlers["stock"] = loadStock;
    stockBody.addEventListener("click", function (e) {
      var showBtn = e.target.closest("[data-show-pin]");
      if (showBtn) {
        var stockId = showBtn.getAttribute("data-show-pin");
        var item = null;
        allStock.forEach(function (s) { if (String(s.id) === stockId) item = s; });
        var pinEl = showBtn.parentElement.querySelector("[data-pin-id]");
        if (item && pinEl) {
          var shown = pinEl.textContent !== "••••";
          pinEl.textContent = shown ? "••••" : (item.pin || "-");
          showBtn.textContent = shown ? "Lihat" : "Sembunyi";
        }
        return;
      }
      var delBtn = e.target.closest("[data-del-stock]");
      if (delBtn) {
        var id = delBtn.getAttribute("data-del-stock");
        if (!confirm("Hapus stok ini?")) return;
        delBtn.disabled = true;
        api("/api/admin/stock/" + id, { method: "DELETE" }).then(loadStock).catch(function (err) {
          alert("Gagal menghapus: " + err.message);
          delBtn.disabled = false;
        });
      }
    });
    var searchEl = $("#stock-search");
    if (searchEl) searchEl.addEventListener("input", renderStock);
    var filterEl = $("#stock-filter");
    if (filterEl) filterEl.addEventListener("change", renderStock);
    /* Stok manual hanya Vidio = email|password (tanpa profile/PIN).
       Netflix stoknya live otomatis, tidak ditambah manual. */
    var stockProductSel = $("#stock-product");
    var stockFormatHint = $("#stock-format-hint");
    var stockLinesTa = $("#stock-lines");
    var syncStockFormat = function () {
      if (stockFormatHint) stockFormatHint.textContent = "Format: email|password. Netflix stoknya live otomatis, tidak ditambah manual.";
      if (stockLinesTa) stockLinesTa.placeholder = "email|password\nakun1@contoh.com|rahasia123";
    };
    if (stockProductSel) stockProductSel.addEventListener("change", syncStockFormat);
    syncStockFormat();
    var addForm = $("#stock-add-form");
    if (addForm) {
      addForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var ta = $("#stock-lines");
        var lines = ta.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
        if (!lines.length) return;
        var pid = stockProductSel ? stockProductSel.value : "vidio";
        var unit = "akun";
        var btn = addForm.querySelector("button[type=submit]");
        var note = $("#stock-add-note");
        btn.disabled = true; btn.textContent = "Menyimpan…";
        api("/api/admin/stock", { method: "POST", body: { product_id: pid, lines: lines } })
          .then(function (d) {
            ta.value = "";
            if (note) {
              note.style.display = "";
              note.textContent = d.count + " " + unit + " ditambahkan." + (d.skipped.length ? " " + d.skipped.length + " baris dilewati (format salah / duplikat)." : "");
            }
            return loadStock();
          })
          .catch(function (err) {
            if (note) { note.style.display = ""; note.textContent = "Gagal: " + err.message; }
          })
          .finally(function () { btn.disabled = false; btn.textContent = "Simpan stok"; });
      });
    }
    loadStock();
  }

  // ---- Halaman pesanan ----
  var ordersBody = $("#orders-table-body");
  if (ordersBody) {
    var allOrders = [];
    var detailSecrets = {};
    var renderOrders = function () {
      var q = ($("#orders-search") ? $("#orders-search").value : "").toLowerCase();
      var f = $("#orders-filter") ? $("#orders-filter").value : "all";
      var rows = allOrders.filter(function (o) {
        if (q && (o.reference + " " + o.buyer_email + " " + (o.buyer_phone || "")).toLowerCase().indexOf(q) === -1) return false;
        if (f !== "all" && o.status !== f) return false;
        return true;
      });
      ordersBody.innerHTML = rows.map(function (o) {
        return '<tr data-ref="' + esc(o.reference) + '" style="cursor:pointer"><td><span class="mono">' + esc(o.reference) + "</span></td><td>" + esc(orderProduct(o)) + "</td><td>" + orderBuyer(o) + "</td><td>" + esc((o.payment_method || "").toUpperCase()) + "</td><td>" + rp(o.total) + "</td><td>" + orderBadge(o.status) + (o.demo ? ' <span class="badge plain">Demo</span>' : "") + "</td><td>" + fmtDateTime(o.created_at) + "</td></tr>";
      }).join("") || '<tr><td colspan="7" class="muted">Belum ada pesanan.</td></tr>';
    };
    var showDetail = function (ref) {
      var card = $("#order-detail");
      if (!card) return;
      card.innerHTML = '<p class="muted">Memuat…</p>';
      reloadHandlers["order-detail"] = function () { showDetail(ref); };
      api("/api/admin/orders/" + ref).then(function (o) {
        var d = (o.deliveries && o.deliveries[0] && o.deliveries[0].payload) || {};
        var extra = "";
        if (o.product_id === "netflix" && d.email) {
          // B11: PIN & password hanya di memori JS (detailSecrets), tidak di atribut DOM.
          detailSecrets = { pin: d.pin || "", password: d.password || "" };
          extra = '<div class="divider"></div><div class="kv"><span>Akun Netflix</span><span class="mono" style="font-size:.8rem">' + esc(d.email) + "</span></div>"
            + '<div class="kv"><span>Profile</span><span>' + esc(d.profile || d.profile_name || "-") + "</span></div>"
            + '<div class="kv"><span>PIN</span><span><span class="mono" data-secret="pin">••••</span> <button class="accent" data-show-secret="pin" style="background:none;border:0;cursor:pointer;padding:0;font-size:.8rem">Lihat</button></span></div>'
            + '<div class="kv"><span>Password</span><span><span class="mono" data-secret="password">••••</span> <button class="accent" data-show-secret="password" style="background:none;border:0;cursor:pointer;padding:0;font-size:.8rem">Lihat</button></span></div>'
            + (d.message ? '<div class="divider"></div><p style="font-size:.88rem;white-space:pre-wrap">' + esc(d.message) + "</p>" : "");
        } else if (o.product_id === "vidio" && d.email) {
          // Vidio: email + password + varian (tanpa profile/PIN).
          // Password hanya di memori JS (detailSecrets), seperti Netflix.
          detailSecrets = { password: d.password || "" };
          extra = '<div class="divider"></div><div class="kv"><span>Akun Vidio</span><span class="mono" style="font-size:.8rem">' + esc(d.email) + "</span></div>"
            + '<div class="kv"><span>Varian</span><span>' + esc(d.variant || d.varian || d.plan || "-") + "</span></div>"
            + '<div class="kv"><span>Password</span><span><span class="mono" data-secret="password">••••</span> <button class="accent" data-show-secret="password" style="background:none;border:0;cursor:pointer;padding:0;font-size:.8rem">Lihat</button></span></div>'
            + (d.message ? '<div class="divider"></div><p style="font-size:.88rem;white-space:pre-wrap">' + esc(d.message) + "</p>" : "");
        } else if (o.product_id === "muse-reff") {
          // B9: kode referral dari buyer_note (fallback payload.referral); status otomatis Sondev.
          var referral = o.buyer_note || d.referral || "-";
          var supStatus = d.supplier_status || "";
          var sondev = Array.isArray(d.sondev_orders) ? d.sondev_orders : [];
          var sondevText = sondev.map(function (x) {
            if (x == null) return "";
            if (typeof x === "object") return x.order_id || x.id || x.reference || JSON.stringify(x);
            return String(x);
          }).filter(Boolean).join(", ");
          var reffStatus = o.status === "paid"
            ? "Diproses otomatis via Sondev" + (supStatus ? " · " + esc(supStatus) : "")
            : (ORDER_BADGE[o.status] ? ORDER_BADGE[o.status][1] : o.status);
          extra = '<div class="divider"></div><div class="kv"><span>Kode referral</span><span class="mono" style="font-size:.8rem">' + esc(referral) + "</span></div>"
            + '<div class="kv"><span>Status reff</span><span>' + reffStatus + "</span></div>"
            + (sondevText ? '<div class="kv"><span>Order Sondev</span><span class="mono" style="font-size:.8rem">' + esc(sondevText) + "</span></div>" : "");
        } else if (o.product_id === "muse-acc") {
          // Akun Muse AI: tiap akun tampilkan email + link mailbox
          // (bisa diklik); status + order Sondev mengikuti pola reff.
          var accounts = Array.isArray(d.accounts) ? d.accounts : [];
          var accStatus = d.supplier_status || "";
          var accSondev = Array.isArray(d.sondev_orders) ? d.sondev_orders : [];
          var accSondevText = accSondev.map(function (x) {
            if (x == null) return "";
            if (typeof x === "object") return x.order_id || x.id || x.reference || JSON.stringify(x);
            return String(x);
          }).filter(Boolean).join(", ");
          var accRows = accounts.map(function (a, i) {
            if (!a || typeof a !== "object") return "";
            var n = accounts.length > 1 ? " #" + (i + 1) : "";
            var parts = "";
            if (a.email) parts += '<div class="kv"><span>Email' + n + '</span><span class="mono" style="font-size:.8rem">' + esc(a.email) + "</span></div>";
            if (a.mailbox) parts += '<div class="kv"><span>Mailbox' + n + '</span><span class="mono" style="font-size:.8rem"><a href="' + esc(a.mailbox) + '" target="_blank" rel="noopener">' + esc(a.mailbox) + "</a></span></div>";
            if (a.link) parts += '<div class="kv"><span>Link' + n + '</span><span class="mono" style="font-size:.8rem"><a href="' + esc(a.link) + '" target="_blank" rel="noopener">' + esc(a.link) + "</a></span></div>";
            if (a.raw) parts += '<div class="kv"><span>Data' + n + '</span><span class="mono" style="font-size:.8rem">' + esc(a.raw) + "</span></div>";
            return parts;
          }).join("");
          extra = '<div class="divider"></div>' + accRows
            + (accStatus ? '<div class="kv"><span>Status akun</span><span>' + esc(accStatus) + "</span></div>" : "")
            + (accSondevText ? '<div class="kv"><span>Order Sondev</span><span class="mono" style="font-size:.8rem">' + esc(accSondevText) + "</span></div>" : "")
            + (d.message ? '<div class="divider"></div><p style="font-size:.88rem;white-space:pre-wrap">' + esc(d.message) + "</p>" : "");
        }
        card.innerHTML = '<div class="row between"><h3>Detail pesanan</h3>' + orderBadge(o.status) + (o.demo ? ' <span class="badge plain">Demo</span>' : "") + "</div>"
          + '<p class="mono muted" style="font-size:.84rem;margin-top:4px">' + esc(o.reference) + "</p><div class=\"divider\"></div>"
          + '<div class="kv"><span>Produk</span><span>' + esc(orderProduct(o)) + "</span></div>"
          + '<div class="kv"><span>Pembeli</span><span>' + esc(o.buyer_name) + "</span></div>"
          + '<div class="kv"><span>Email</span><span class="mono" style="font-size:.8rem">' + esc(o.buyer_email) + "</span></div>"
          + '<div class="kv"><span>Metode</span><span>' + esc((o.payment_method || "").toUpperCase()) + "</span></div>"
          + '<div class="kv"><span>Total</span><span>' + rp(o.total) + "</span></div>"
          + '<div class="kv"><span>Dibuat</span><span>' + fmtDateTime(o.created_at) + "</span></div>"
          + (o.paid_at ? '<div class="kv"><span>Dibayar</span><span>' + fmtDateTime(o.paid_at) + "</span></div>" : "")
          + extra;
      }).catch(function (err) {
        card.innerHTML = '<p class="muted">Gagal memuat detail: ' + esc(err.message) + " " + loadErrorHtml("", "order-detail").replace(/^ /, "") + "</p>";
      });
    };
    var detailCard = $("#order-detail");
    if (detailCard) detailCard.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-show-secret]");
      if (!btn) return;
      var key = btn.getAttribute("data-show-secret");
      var valEl = detailCard.querySelector('[data-secret="' + key + '"]');
      if (!valEl) return;
      var shown = valEl.textContent !== "••••";
      valEl.textContent = shown ? "••••" : (detailSecrets[key] || "-");
      btn.textContent = shown ? "Lihat" : "Sembunyi";
    });
    ordersBody.addEventListener("click", function (e) {
      var tr = e.target.closest("tr[data-ref]");
      if (tr) showDetail(tr.getAttribute("data-ref"));
    });
    var searchEl = $("#orders-search");
    if (searchEl) searchEl.addEventListener("input", renderOrders);
    var filterEl = $("#orders-filter");
    if (filterEl) filterEl.addEventListener("change", renderOrders);
    var loadOrders = function () {
      ordersBody.innerHTML = '<tr><td colspan="7" class="muted">Memuat…</td></tr>';
      loadProductNames().then(function () { return api("/api/admin/orders?limit=50"); }).then(function (d) {
        allOrders = d.orders || [];
        renderOrders();
        if (allOrders.length) showDetail(allOrders[0].reference);
      }).catch(function () {
        ordersBody.innerHTML = '<tr><td colspan="7" class="muted">' + loadErrorHtml("Gagal memuat pesanan. Periksa koneksi lalu muat ulang.", "orders") + "</td></tr>";
      });
    };
    reloadHandlers["orders"] = loadOrders;
    loadOrders();
  }

  // ---- Halaman voucher ----
  var voucherBody = $("#voucher-table-body");
  if (voucherBody) {
    var allVouchers = [];
    var voucherUsed = function (v) {
      if (typeof v.used_count === "number") return v.used_count;
      if (typeof v.used === "number") return v.used;
      if (typeof v.uses === "number") return v.uses;
      return 0;
    };
    var voucherActive = function (v) {
      if (typeof v.active === "boolean") return v.active;
      if (typeof v.status === "string") return v.status === "active";
      return true;
    };
    var renderVouchers = function () {
      var activeCount = 0, usedTotal = 0;
      allVouchers.forEach(function (v) {
        if (voucherActive(v)) activeCount++;
        usedTotal += voucherUsed(v);
      });
      var el;
      if ((el = $("#voucher-total"))) el.textContent = allVouchers.length;
      if ((el = $("#voucher-active"))) el.textContent = activeCount;
      if ((el = $("#voucher-used"))) el.textContent = usedTotal;
      voucherBody.innerHTML = allVouchers.map(function (v) {
        var used = voucherUsed(v);
        var active = voucherActive(v);
        var badge = active ? '<span class="badge ok">Aktif</span>' : '<span class="badge">Nonaktif</span>';
        /* Voucher bertingkat: tampilkan diskon dasar -> efektif saat
           ini + total produk paid lewat kode itu. */
        var pctCell = esc(v.discount_pct) + '%';
        if (v.is_tiered) {
          var eff = (typeof v.effective_discount_pct === 'number') ? v.effective_discount_pct : v.discount_pct;
          var sold = (typeof v.tiered_paid_qty === 'number') ? v.tiered_paid_qty : 0;
          pctCell = esc(v.discount_pct) + '% &rarr; <b>' + esc(eff) + '%</b><div class="dim" style="font-size:.8rem">bertingkat, terjual ' + esc(sold) + ' produk</div>';
        }
        return '<tr><td><span class="mono">' + esc(v.code) + '</span></td><td>' + pctCell + '</td>'
          + '<td>' + used + ' / ' + esc(v.max_uses) + ' <span class="dim">(sisa ' + Math.max(0, v.max_uses - used) + ')</span></td>'
          + '<td>' + badge + '</td>'
          + '<td><button class="accent" data-toggle-voucher="' + esc(v.code) + '" style="background:none;border:0;cursor:pointer;padding:0">' + (active ? 'Nonaktifkan' : 'Aktifkan') + '</button>'
          + ' · <button class="accent" data-del-voucher="' + esc(v.code) + '" style="background:none;border:0;cursor:pointer;padding:0">Hapus</button>'
          + '<div class="row" style="gap:8px;margin-top:8px"><input class="input mono" type="text" inputmode="numeric" value="' + esc(v.max_uses) + '" data-stock-input="' + esc(v.code) + '" style="width:84px" autocomplete="off" title="Stok pemakaian total"><button class="btn btn-primary btn-sm" data-save-stock="' + esc(v.code) + '" type="button">Simpan stok</button></div></td></tr>';
      }).join("") || '<tr><td colspan="5" class="muted">Belum ada voucher. Buat lewat formulir di samping.</td></tr>';
    };
    var loadVouchers = function () {
      voucherBody.innerHTML = '<tr><td colspan="5" class="muted">Memuat…</td></tr>';
      return api("/api/admin/vouchers").then(function (d) { allVouchers = d.vouchers || []; renderVouchers(); }).catch(function () {
        voucherBody.innerHTML = '<tr><td colspan="5" class="muted">' + loadErrorHtml("Gagal memuat voucher. Periksa koneksi lalu muat ulang.", "vouchers") + "</td></tr>";
      });
    };
    reloadHandlers["vouchers"] = loadVouchers;
    voucherBody.addEventListener("click", function (e) {
      var toggleBtn = e.target.closest("[data-toggle-voucher]");
      if (toggleBtn) {
        var code = toggleBtn.getAttribute("data-toggle-voucher");
        var cur = null;
        allVouchers.forEach(function (v) { if (v.code === code) cur = v; });
        toggleBtn.disabled = true;
        api("/api/admin/vouchers/" + encodeURIComponent(code), { method: "PATCH", body: { active: !voucherActive(cur || {}) } })
          .then(loadVouchers).catch(function (err) { alert("Gagal mengubah status: " + err.message); toggleBtn.disabled = false; });
        return;
      }
      var delBtn = e.target.closest("[data-del-voucher]");
      if (delBtn) {
        var code2 = delBtn.getAttribute("data-del-voucher");
        if (!confirm("Hapus voucher " + code2 + "? Pesanan yang sudah memakai voucher ini tidak berubah.")) return;
        delBtn.disabled = true;
        api("/api/admin/vouchers/" + encodeURIComponent(code2), { method: "DELETE" })
          .then(loadVouchers).catch(function (err) { alert("Gagal menghapus: " + err.message); delBtn.disabled = false; });
        return;
      }
      var stockBtn = e.target.closest("[data-save-stock]");
      if (stockBtn) {
        var code3 = stockBtn.getAttribute("data-save-stock");
        var input = voucherBody.querySelector('[data-stock-input="' + code3 + '"]');
        var cur3 = null;
        allVouchers.forEach(function (v) { if (v.code === code3) cur3 = v; });
        if (!cur3 || !input) return;
        var val3 = parseInt(String(input.value).replace(/[^\d]/g, ""), 10);
        if (!val3 || val3 < 1) { alert("Stok tidak valid: isi bilangan bulat minimal 1."); return; }
        if (val3 === cur3.max_uses) { alert("Stok tidak berubah."); return; }
        var used3 = voucherUsed(cur3);
        if (val3 < used3) { alert("Stok tidak boleh di bawah pemakaian yang sudah terjadi (" + used3 + ")."); return; }
        if (!confirm("Ubah stok voucher " + code3 + " dari " + cur3.max_uses + " menjadi " + val3 + "? Sisa pemakaian menjadi " + Math.max(0, val3 - used3) + ".")) return;
        stockBtn.disabled = true; stockBtn.textContent = "Menyimpan…";
        api("/api/admin/vouchers/" + encodeURIComponent(code3), { method: "PATCH", body: { max_uses: val3 } })
          .then(loadVouchers).catch(function (err) { alert("Gagal mengubah stok: " + err.message); })
          .finally(function () { stockBtn.disabled = false; stockBtn.textContent = "Simpan stok"; });
      }
    });
    var addForm = $("#voucher-add-form");
    if (addForm) {
      addForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var note = $("#voucher-add-note");
        var showNote = function (t) { if (note) { note.style.display = ""; note.textContent = t; } };
        var code = $("#voucher-code").value.trim().toUpperCase();
        if (!/^[A-Z0-9_-]{3,32}$/.test(code)) { showNote("Kode tidak valid: 3–32 karakter, hanya huruf, angka, - dan _."); return; }
        var pct = parseInt($("#voucher-pct").value, 10);
        var maxUses = parseInt($("#voucher-max-uses").value, 10);
        if (!maxUses || maxUses < 1) { showNote("Stok pemakaian harus bilangan bulat minimal 1."); return; }
        var tieredBox = $("#voucher-tiered");
        var isTiered = !!(tieredBox && tieredBox.checked);
        if (isTiered && pct !== 8 && pct !== 10) { showNote("Voucher bertingkat harus memakai diskon dasar 8% (pendaftar baru) atau 10% (reseller lama)."); return; }
        var btn = addForm.querySelector("button[type=submit]");
        btn.disabled = true; btn.textContent = "Menyimpan…";
        api("/api/admin/vouchers", { method: "POST", body: { code: code, discount_pct: pct, max_uses: maxUses, is_tiered: isTiered } })
          .then(function () {
            addForm.reset();
            showNote("Voucher " + code + " dibuat.");
            return loadVouchers();
          })
          .catch(function (err) { showNote("Gagal: " + err.message); })
          .finally(function () { btn.disabled = false; btn.textContent = "Buat voucher"; });
      });
    }
    loadVouchers();
  }

  // ---- Halaman produk (ubah harga) ----
  var productsBody = $("#products-table-body");
  if (productsBody) {
    var allProducts = [];
    var stockLabel = function (p) {
      if (p.kind === "reff") return '<span class="badge ok">Tersedia</span>';
      var n = (typeof p.available_real === "number") ? p.available_real : 0;
      var unit = (p.id === "netflix") ? " profile" : " akun";
      if (n <= 0) return '<span class="badge bad">Habis</span>';
      var cls = ((p.id === "netflix" || p.id === "vidio") && n <= 3) ? "warn" : "ok";
      return '<span class="badge ' + cls + '">' + n + unit + "</span>";
    };
    var renderProducts = function () {
      productsBody.innerHTML = allProducts.map(function (p) {
        var priceCell = (p.kind === "variant")
          ? '<span class="muted" style="font-size:.88rem">Otomatis · margin 35% dari modal Primeware</span>'
          : '<div class="row" style="gap:8px"><input class="input mono" type="text" inputmode="numeric" value="' + p.price + '" data-price-input="' + esc(p.id) + '" style="width:130px" autocomplete="off"><button class="btn btn-primary btn-sm" data-save-price="' + esc(p.id) + '" type="button">Simpan</button></div>';
        return "<tr><td><b>" + esc(p.name) + '</b><div class="dim" style="font-size:.8rem">' + esc(p.id) + "</div></td>"
          + "<td><b>" + rp(p.price) + "</b></td>"
          + "<td>" + (p.sold_count || 0) + "</td><td>" + stockLabel(p) + "</td>"
          + "<td>" + priceCell + "</td></tr>";
      }).join("") || '<tr><td colspan="5" class="muted">Belum ada produk.</td></tr>';
    };
    var loadProducts = function () {
      productsBody.innerHTML = '<tr><td colspan="5" class="muted">Memuat…</td></tr>';
      return api("/api/products").then(function (d) {
        allProducts = d.products || [];
        renderProducts();
      }).catch(function () {
        productsBody.innerHTML = '<tr><td colspan="5" class="muted">' + loadErrorHtml("Gagal memuat produk. Periksa koneksi lalu muat ulang.", "products") + "</td></tr>";
      });
    };
    reloadHandlers["products"] = loadProducts;
    productsBody.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-save-price]");
      if (!btn) return;
      var id = btn.getAttribute("data-save-price");
      var input = productsBody.querySelector('[data-price-input="' + id + '"]');
      var cur = null;
      allProducts.forEach(function (p) { if (p.id === id) cur = p; });
      if (!cur || !input) return;
      var note = $("#products-note");
      var showNote = function (t) { if (note) { note.style.display = ""; note.textContent = t; } };
      // Angka saja: titik ribuan ("18.000") dan "Rp" ikut dibersihkan.
      var val = parseInt(String(input.value).replace(/[^\d]/g, ""), 10);
      if (!val || val < 100 || val > 10000000) {
        showNote("Harga tidak valid: isi bilangan bulat Rp100–Rp10.000.000.");
        return;
      }
      if (val === cur.price) { showNote("Harga tidak berubah."); return; }
      if (!confirm("Ubah harga " + cur.name + " dari " + rp(cur.price) + " menjadi " + rp(val) + "? Harga baru hanya berlaku untuk pesanan baru.")) return;
      btn.disabled = true; btn.textContent = "Menyimpan…";
      api("/api/admin/products/" + encodeURIComponent(id), { method: "PATCH", body: { price: val } })
        .then(function (d) {
          showNote("Harga " + d.name + " diubah: " + rp(d.old_price) + " → " + rp(d.price) + ". Berlaku langsung di web & bot.");
          return loadProducts();
        })
        .catch(function (err) { showNote("Gagal: " + err.message); })
        .finally(function () { btn.disabled = false; btn.textContent = "Simpan"; });
    });
    loadProducts();
  }

  // ---- Halaman laporan (penghasilan bersih harian) ----
  var reportChart = $("#report-chart");
  if (reportChart) {
    var reportDays = 14;
    var rpSigned = function (n) {
      n = Number(n) || 0;
      return n < 0 ? "-Rp" + Math.abs(n).toLocaleString("id-ID") : rp(n);
    };
    var rpShort = function (n) {
      n = Number(n) || 0;
      if (n < 0) return "-" + rpShort(-n);
      if (n >= 999500) {
        var v = n / 1000000;
        var r = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
        return "Rp" + String(r).replace(".", ",") + "jt";
      }
      if (n >= 1000) return "Rp" + Math.round(n / 1000) + "rb";
      return "Rp" + n;
    };
    var fmtDayShort = function (iso) {
      var parts = iso.split("-");
      var d = new Date(Date.UTC(+parts[0], +parts[1] - 1, +parts[2]));
      return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
    };
    var fmtDayLong = function (iso) {
      var parts = iso.split("-");
      var d = new Date(Date.UTC(+parts[0], +parts[1] - 1, +parts[2]));
      return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    };
    var loadReport = function () {
      reportChart.innerHTML = '<p class="muted">Memuat…</p>';
      var tb = $("#report-table-body");
      if (tb) tb.innerHTML = '<tr><td colspan="4" class="muted">Memuat…</td></tr>';
      var pb = $("#report-products-body");
      if (pb) pb.innerHTML = '<tr><td colspan="3" class="muted">Memuat…</td></tr>';
      return api("/api/admin/report?days=" + reportDays).then(function (r) {
        var days = r.per_day || [];
        var max = 0;
        days.forEach(function (d) { if (Math.abs(d.profit || 0) > max) max = Math.abs(d.profit || 0); });
        reportChart.innerHTML = days.map(function (d) {
          var profit = d.profit || 0;
          var h = profit === 0 || max === 0 ? 3 : Math.max(8, Math.round(Math.abs(profit) / max * 140));
          var tip = fmtDayLong(d.date) + " · " + d.orders + " pesanan · bersih " + rpSigned(profit)
            + " · omzet " + rp(d.profit_revenue || 0) + " · modal " + rp(d.cost || 0);
          return '<div class="rpt-col" title="' + esc(tip) + '">'
            + '<div class="rpt-val">' + esc(rpShort(profit)) + "</div>"
            + '<div class="rpt-bar' + (profit === 0 ? " zero" : "") + '" style="height:' + h + 'px'
            + (profit < 0 ? ";background:#e5484d" : "") + '"></div>'
            + '<div class="rpt-date">' + esc(fmtDayShort(d.date)) + "</div></div>";
        }).join("");
        var setText = function (id, t) { var el = $(id); if (el) el.textContent = t; };
        setText("#report-total-profit", rpSigned(r.total_profit));
        setText("#report-omzet-modal",
          "Omzet " + rp(r.total_profit_revenue) + " · Modal " + rp(r.total_cost));
        setText("#report-total-orders", r.total_orders);
        setText("#report-avg", rpSigned(Math.round((r.total_profit || 0) / (r.days || 1))));
        setText("#report-range-label", r.days + " hari terakhir");
        setText("#report-foot-orders", r.total_orders);
        setText("#report-foot-profit", rpSigned(r.total_profit));
        setText("#report-foot-revenue", rp(r.total_profit_revenue));
        var notes = [];
        if (r.unrecorded_orders) {
          notes.push(r.unrecorded_orders + " pesanan modal tidak tercatat (omzet "
            + rp(r.unrecorded_revenue) + ") tidak masuk penghasilan bersih.");
        }
        if (r.problem_orders) {
          notes.push(r.problem_orders + " pesanan bermasalah (omzet "
            + rp(r.problem_revenue) + ") tidak masuk penghasilan bersih — cek refund manual.");
        }
        setText("#report-notes", notes.join(" "));
        if (tb) {
          tb.innerHTML = days.slice().reverse().map(function (d) {
            return "<tr><td>" + esc(fmtDayLong(d.date)) + "</td><td>" + d.orders + "</td><td>"
              + rpSigned(d.profit) + "</td><td>" + rp(d.profit_revenue || 0) + "</td></tr>";
          }).join("");
        }
        if (pb) {
          var byp = r.by_product || [];
          pb.innerHTML = byp.map(function (p) {
            var sub = "Omzet " + rp(p.revenue) + " · Modal " + rp(p.cost || 0);
            if (p.unrecorded_orders) sub += " · " + p.unrecorded_orders + " modal tidak tercatat";
            if (p.problem_orders) sub += " · " + p.problem_orders + " bermasalah";
            return "<tr><td><b>" + esc(p.name) + '</b><div class="muted" style="font-size:.78rem;white-space:normal">'
              + esc(sub) + "</div></td><td>" + p.qty + "</td><td>" + rpSigned(p.profit) + "</td></tr>";
          }).join("") || '<tr><td colspan="3" class="muted">Belum ada penjualan lunas di rentang ini.</td></tr>';
        }
      }).catch(function () {
        reportChart.innerHTML = '<p class="muted">' + loadErrorHtml("Gagal memuat laporan. Periksa koneksi lalu muat ulang.", "report") + "</p>";
        if (tb) tb.innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat.</td></tr>';
      });
    };
    reloadHandlers["report"] = loadReport;
    $$("[data-report-days]").forEach(function (b) {
      b.addEventListener("click", function () {
        $$("[data-report-days]").forEach(function (x) { x.classList.remove("on"); });
        b.classList.add("on");
        reportDays = parseInt(b.getAttribute("data-report-days"), 10) || 14;
        loadReport();
      });
    });
    loadReport();
  }
})();
