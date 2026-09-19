/* دليل تشغيل نظام تجوال — مساعد صغير بلا اعتماديات، يعمل من file://.
   1. يبني فهرس الصفحة من عناوين h2 داخل <div class="toc" data-auto-toc>.
   2. يرسم شريط التنقل بين الدروس من خصائص <nav class="lesson-nav">:
        data-prev="01-x.html" data-prev-title="…" data-next="…" data-next-title="…" data-index="index.html"
   3. يضيف معرّفات للعناوين h2/h3 لتعمل الروابط الداخلية. */
(function () {
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function slug(s) {
    return s.trim().replace(/[^\w؀-ۿ]+/g, '-').replace(/^-+|-+$/g, '');
  }

  document.addEventListener('DOMContentLoaded', function () {
    var heads = document.querySelectorAll('main h2, main h3');
    heads.forEach(function (h) {
      if (!h.id) h.id = slug(h.textContent);
    });

    var toc = document.querySelector('[data-auto-toc]');
    if (toc) {
      var h2s = document.querySelectorAll('main h2');
      if (h2s.length) {
        toc.appendChild(el('strong', null, 'في هذه الصفحة'));
        var ol = el('ol');
        h2s.forEach(function (h) {
          var li = el('li');
          li.appendChild(el('a', { href: '#' + h.id }, h.textContent));
          ol.appendChild(li);
        });
        toc.appendChild(ol);
      } else {
        toc.remove();
      }
    }

    /* في صفحة عربية «السابق» على اليمين و«التالي» على اليسار */
    var nav = document.querySelector('nav.lesson-nav');
    if (nav && !nav.children.length) {
      var prev = nav.getAttribute('data-prev');
      var next = nav.getAttribute('data-next');
      var idx = nav.getAttribute('data-index') || 'index.html';
      if (prev) nav.appendChild(el('a', { href: prev }, '→ ' + (nav.getAttribute('data-prev-title') || 'الدرس السابق')));
      else nav.appendChild(el('span'));
      nav.appendChild(el('a', { href: idx }, 'فهرس المرحلة'));
      if (next) nav.appendChild(el('a', { href: next }, (nav.getAttribute('data-next-title') || 'الدرس التالي') + ' ←'));
      else nav.appendChild(el('span'));
    }
  });
})();
