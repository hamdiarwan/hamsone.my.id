// Admin HamsOne Store — panggil API backend (api.hamsone.my.id).
// Token login disimpan di localStorage (ingat perangkat) atau
// sessionStorage. Halaman admin (selain login) mengharuskan token;
// API yang menjawab 401 mengembalikan ke halaman login.
(function () {
  var API = "https://api.hamsone.my.id";
  var LS_KEY = "hs_admin_token";
  var isLoginPage = /login\.html$/.test(location.pathname);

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
    if (!isLoginPage) location.href = "login.html";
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
  function orderProduct(p) {
    if (p.product_id === "netflix") return "Netflix 4K × " + p.qty;
    return "Reff Muse AI × " + p.qty;
  }
  function orderBuyer(p) {
    return esc(p.buyer_phone || p.buyer_email || p.buyer_name || "-");
  }

  // Keluar: bersihkan token (semua halaman admin).
  $$("[data-logout]").forEach(function (a) {
    a.addEventListener("click", function (e) { e.preventDefault(); clearToken(); location.href = "login.html"; });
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
    if (getToken()) { location.href = "index.html"; return; }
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
        location.href = "index.html";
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
    api("/api/admin/stats").then(function (s) {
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
    }).catch(function () {});
    api("/api/admin/orders?limit=5").then(function (d) {
      var tb = $("#dash-recent-body");
      if (!tb) return;
      tb.innerHTML = d.orders.map(function (o) {
        return "<tr><td><span class=\"mono\">" + esc(o.reference) + "</span></td><td>" + esc(orderProduct(o)) + "</td><td>" + orderBuyer(o) + "</td><td>" + esc((o.payment_method || "").toUpperCase()) + "</td><td>" + rp(o.total) + "</td><td>" + orderBadge(o.status) + (o.demo ? ' <span class="badge plain">Demo</span>' : "") + "</td><td>" + fmtTime(o.created_at) + "</td></tr>";
      }).join("") || '<tr><td colspan="7" class="muted">Belum ada pesanan.</td></tr>';
    }).catch(function () {});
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
        if (q && (s.email + " " + s.profile_name).toLowerCase().indexOf(q) === -1) return false;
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
        return "<tr><td><span class=\"mono\">" + esc(s.email) + "</span></td><td>" + esc(s.profile_name) + "</td>"
          + '<td><span class="mono" data-pin="' + esc(s.pin) + '">••••</span> <button class="accent" data-show-pin style="background:none;border:0;cursor:pointer;padding:0;font-size:.8rem">Lihat</button></td>'
          + "<td>" + badge + ref + "</td><td>" + action + "</td></tr>";
      }).join("") || '<tr><td colspan="5" class="muted">Belum ada stok. Tambahkan lewat formulir di samping.</td></tr>';
      stockStats();
    };
    var loadStock = function () {
      return api("/api/admin/stock").then(function (d) { allStock = d.stock || []; renderStock(); });
    };
    stockBody.addEventListener("click", function (e) {
      var showBtn = e.target.closest("[data-show-pin]");
      if (showBtn) {
        var pinEl = showBtn.parentElement.querySelector("[data-pin]");
        if (pinEl) {
          var shown = pinEl.textContent !== "••••";
          pinEl.textContent = shown ? "••••" : pinEl.getAttribute("data-pin");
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
    var addForm = $("#stock-add-form");
    if (addForm) {
      addForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var ta = $("#stock-lines");
        var lines = ta.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
        if (!lines.length) return;
        var btn = addForm.querySelector("button[type=submit]");
        var note = $("#stock-add-note");
        btn.disabled = true; btn.textContent = "Menyimpan…";
        api("/api/admin/stock", { method: "POST", body: { product_id: "netflix", lines: lines } })
          .then(function (d) {
            ta.value = "";
            if (note) {
              note.style.display = "";
              note.textContent = d.count + " profile ditambahkan." + (d.skipped.length ? " " + d.skipped.length + " baris dilewati (format salah / duplikat)." : "");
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
      api("/api/admin/orders/" + ref).then(function (o) {
        var d = (o.deliveries && o.deliveries[0] && o.deliveries[0].payload) || {};
        var extra = "";
        if (o.product_id === "netflix" && d.email) {
          extra = '<div class="divider"></div><div class="kv"><span>Akun Netflix</span><span class="mono" style="font-size:.8rem">' + esc(d.email) + "</span></div>"
            + '<div class="kv"><span>Profile</span><span>' + esc(d.profile || d.profile_name || "-") + " · PIN " + esc(d.pin || "-") + "</span></div>";
        } else if (o.product_id === "muse-reff") {
          extra = '<div class="divider"></div><div class="kv"><span>Link/kode referral</span><span class="mono" style="font-size:.8rem">' + esc(o.buyer_note || "-") + "</span></div>"
            + '<div class="kv"><span>Status reff</span><span>' + (o.status === "paid" ? "Perlu diproses manual" : "-") + "</span></div>";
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
        card.innerHTML = '<p class="muted">Gagal memuat detail: ' + esc(err.message) + "</p>";
      });
    };
    ordersBody.addEventListener("click", function (e) {
      var tr = e.target.closest("tr[data-ref]");
      if (tr) showDetail(tr.getAttribute("data-ref"));
    });
    var searchEl = $("#orders-search");
    if (searchEl) searchEl.addEventListener("input", renderOrders);
    var filterEl = $("#orders-filter");
    if (filterEl) filterEl.addEventListener("change", renderOrders);
    api("/api/admin/orders?limit=50").then(function (d) {
      allOrders = d.orders || [];
      renderOrders();
      if (allOrders.length) showDetail(allOrders[0].reference);
    }).catch(function () {});
  }
})();
