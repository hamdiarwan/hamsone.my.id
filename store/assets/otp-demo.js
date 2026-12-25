/* Demo halaman peringatan kode masuk Netflix.
   Mensimulasikan 4 keadaan: peringatan (link belum disentuh),
   kode tampil, kembali di tengah jendela 5 menit, dan hangus.
   Versi aslinya nanti: tombol tampilkan kode membuka link
   supplier dan server mencatat waktu bukanya. */
(function () {
  var WINDOW_MS = 5 * 60 * 1000;
  var deadline = null;
  var tick = null;

  var states = {
    warning: document.getElementById('state-warning'),
    code: document.getElementById('state-code'),
    reopen: document.getElementById('state-reopen'),
    expired: document.getElementById('state-expired')
  };
  var timers = [
    document.getElementById('timer-code'),
    document.getElementById('timer-reopen')
  ];

  function show(name) {
    Object.keys(states).forEach(function (key) {
      states[key].hidden = key !== name;
    });
  }

  function fmt(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function render() {
    if (!deadline) return;
    var left = deadline - Date.now();
    timers.forEach(function (el) { el.textContent = fmt(left); });
    if (left <= 0) {
      stop();
      show('expired');
    }
  }

  function start() {
    stop();
    render();
    tick = setInterval(render, 250);
  }

  function stop() {
    if (tick) clearInterval(tick);
    tick = null;
  }

  function reveal() {
    if (!deadline) deadline = Date.now() + WINDOW_MS;
    show('code');
    start();
  }

  document.getElementById('btn-reveal').addEventListener('click', reveal);
  document.getElementById('btn-reopen').addEventListener('click', reveal);
  document.getElementById('btn-back').addEventListener('click', function () {
    if (deadline && deadline - Date.now() > 0) {
      show('reopen');
      start();
    } else {
      show('expired');
    }
  });

  document.getElementById('demo-minute3').addEventListener('click', function () {
    deadline = Date.now() + 2 * 60 * 1000;
    show('reopen');
    start();
  });
  document.getElementById('demo-expire').addEventListener('click', function () {
    deadline = Date.now() - 1000;
    stop();
    show('expired');
  });
  document.getElementById('demo-reset').addEventListener('click', function () {
    deadline = null;
    stop();
    show('warning');
  });
})();
