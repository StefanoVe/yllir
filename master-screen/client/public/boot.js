// Yllir boot: sets the boot language (it or en) on <html>.
// After 15 s, shows the fallback message if the app never started.
(function () {
  document.documentElement.dataset.bootLang = /^it/i.test(navigator.language || '') ? 'it' : 'en';
  setTimeout(function () {
    if (document.querySelector('app-root > .ms-boot-fallback')) document.body.dataset.fallback = '1';
  }, 15000);
})();
