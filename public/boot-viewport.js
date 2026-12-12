/* global window, document */
(function () {
  try {
    var h = window.visualViewport ? Math.round(window.visualViewport.height) : window.innerHeight;
    document.documentElement.style.setProperty('--app-height', h + 'px');
  } catch {
    // Ignore viewport measurement errors on restricted environments
  }
})();

