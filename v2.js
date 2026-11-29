// Device stages: thumbnails swap the screenshot, the device tilts to the pointer.
(function () {
  var reduced = matchMedia('(prefers-reduced-motion: reduce)');
  var fine = matchMedia('(hover: hover) and (pointer: fine)');
  document.querySelectorAll('[data-stage]').forEach(function (stage) {
    var device = stage.querySelector('.device');
    var shot = stage.querySelector('.device-shot');
    var thumbs = Array.prototype.slice.call(stage.querySelectorAll('.stage-thumb'));
    var timer = 0;
    function show(thumb) {
      thumbs.forEach(function (item) {
        item.classList.toggle('active', item === thumb);
        item.setAttribute('aria-pressed', item === thumb ? 'true' : 'false');
      });
      clearTimeout(timer);
      var swap = function () {
        shot.src = thumb.dataset.src;
        shot.alt = thumb.dataset.alt;
        shot.classList.remove('is-swapping');
      };
      if (reduced.matches) { swap(); return; }
      shot.classList.add('is-swapping');
      timer = setTimeout(swap, 220);
    }
    thumbs.forEach(function (thumb) { thumb.addEventListener('click', function () { show(thumb); }); });
    stage.addEventListener('pointermove', function (event) {
      if (!fine.matches || reduced.matches || event.pointerType === 'touch') return;
      var bounds = device.getBoundingClientRect();
      var x = (event.clientX - bounds.left) / bounds.width - 0.5;
      var y = (event.clientY - bounds.top) / bounds.height - 0.5;
      device.style.setProperty('--ry', Math.max(-16, Math.min(16, x * 26)) + 'deg');
      device.style.setProperty('--rx', Math.max(-8, Math.min(10, 3 - y * 12)) + 'deg');
    });
    stage.addEventListener('pointerleave', function () {
      device.style.removeProperty('--rx');
      device.style.removeProperty('--ry');
    });
  });
})();
