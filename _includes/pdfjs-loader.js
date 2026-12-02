{%- comment -%}
  pdfjsLoader(url, workerSrc, ready): imports the PDF.js module on first use and starts its worker,
  for every page that reads PDFs with it (Split PDF, Merge PDF, Compress PDF, Rotate PDF, PDF to
  Text, Image to Text, and PDF to JPG and PDF to PNG through _includes/pdf-pages.js), and tries
  both again after a failure.

  A page includes it in its script, where the function is to be defined, with an include tag for
  pdfjs-loader.js at the start of a line of its own. As with _includes/pdf-unlocker.js, the tag
  must sit outside the page's raw block: end the raw block just before it and open it again just
  after. The function is indented to sit inside the page's (function () { ... })() wrapper, and
  the file ends without a newline.

  pdfjsLoader(url, workerSrc, ready) -> load
    url         the address of pdf.min.js; workerSrc that of pdf.worker.min.js, which the module
                gets as GlobalWorkerOptions.workerSrc.
    ready(lib, worker)  optional: told once the module has loaded and its worker has started,
                before load's promise resolves. worker is a PDFWorker({ verbosity: 0 }), for the
                page to give getDocument.
    load()      a Promise of the module. Calls while it loads share one try, and later calls get
                the same module. When the module does not load or run, or its worker does not
                start (as a worker, nor in the page, where PDF.js then imports it), the promise
                rejects with that error, and the next call tries again under other addresses:
                url?try=2 and workerSrc?try=2, then ?try=3 and so on.
                Why other addresses: a module that arrived but could not run (a file cut short or
                changed on the way) stays failed in the page's module map, so asking for the same
                address again fails at once, however good the connection, until the page is
                reloaded (Chromium asks the network again only after a failed download). And the
                PDF.js module remembers that its worker failed, so a new try needs a new module.
{%- endcomment -%}
{% raw %}  function pdfjsLoader(url, workerSrc, ready) {
    var loading = null, failures = 0;
    function at(address, n) { return n > 1 ? address + (address.indexOf('?') < 0 ? '?' : '&') + 'try=' + n : address; }
    return function load() {
      if (loading) return loading;
      var n = failures + 1, worker = null;
      loading = import(at(url, n)).then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = at(workerSrc, n);
        worker = new lib.PDFWorker({ verbosity: 0 });
        return worker.promise.then(function () {
          if (ready) ready(lib, worker);
          return lib;
        });
      }).then(null, function (err) {
        if (worker) { try { worker.destroy(); } catch (e) { /* already gone */ } }
        loading = null;
        failures++;
        throw err;
      });
      return loading;
    };
  }{% endraw %}